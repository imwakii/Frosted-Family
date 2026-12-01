import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import { useSheetMotion } from '../sheetMotion'
import { thIcon, useClans } from '../clash'
import { useWarBoard } from '../explore'
import { setWarClan, thisMonths, useCwlGroups } from '../leaders'
import { go } from '../route'
import { CLAN } from '../theme'
import type { ClanName, Roster } from '../types'
import { clanFacts } from './CwlTab'
import { ClanBadge, Eyebrow, LeaguePill, RowChevron } from './ui'
import Info from './Info'

// A clan's card, as a player has one: its size and place, how strong it is at war and its town halls.

const num = (v: number | null, digits = 0) => (v === null ? '—' : v.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits }))
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`)
const per = (a: number, b: number) => (b ? a / b : null)

/** The sheet a clan's card sits in: ours or a league group clan's. */
// Every sheet is the player card's height, whatever is inside, so moving between them never shifts the card.
export function CardSheet({ label, wide, onClose, head, children }: { label: string; wide: boolean; onClose: () => void; head: ReactNode; children: ReactNode }) {
  const motion = useSheetMotion()
  const close = useRef<HTMLButtonElement>(null)
  // Runs once per sheet, so a page refresh behind it can't pull someone reading further down back to the top.
  const latest = useRef(onClose)
  latest.current = onClose

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') latest.current() }
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; prev?.focus?.() }
  }, [])

  return (
    <div className="fixed inset-0 z-40">
      <div className={`${motion.fade} absolute inset-0 bg-[rgba(43,33,20,.35)]`} onClick={onClose} aria-hidden="true" />
      <section role="dialog" aria-modal="true" aria-label={label}
        className={wide
          ? `${motion.sheet} absolute left-1/2 top-1/2 flex h-[min(720px,90vh)] w-[min(440px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-auto [scrollbar-gutter:stable] rounded-[22px] bg-white p-6 shadow-[0_20px_50px_rgba(43,33,20,.25)]`
          : `${motion.sheet} absolute inset-x-0 bottom-0 flex h-[calc(100dvh-64px)] flex-col gap-4 overflow-auto [scrollbar-gutter:stable] rounded-t-[22px] bg-white px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-8px_30px_rgba(43,33,20,.18)]`}>
        {!wide && <span aria-hidden="true" className="h-[5px] w-10 flex-none self-center rounded-[3px] bg-[#D5C8AC]" />}
        <div className="flex items-center gap-3">
          {head}
          <button ref={close} type="button" aria-label="Close" onClick={onClose}
            className="ml-auto flex size-11 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-[#F6EEDC] text-muted hover:bg-well">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}

export default function ClanSheet({ clan, roster, wide, onClose }: { clan: ClanName; roster: Roster; wide: boolean; onClose: () => void }) {
  const f = clanFacts(roster, clan, useClans()[clan])
  const c = CLAN[clan]
  // Last month's group stops counting once the roster is for the next month.
  const drawn = useCwlGroups().data?.clans.find((x) => x.clan === clan)?.group
  const group = thisMonths(drawn, roster.cwlStart) ? drawn : undefined
  const place = group ? group.table.findIndex((r) => r.ours) : -1
  const players = roster.players.filter((p) => p.clan === clan)
  const ths = [...new Set(players.flatMap((p) => (p.th ? [p.th] : [])))].sort((a, b) => b - a)
  const record = useWarBoard('all').data
  // Every current member's war history added up, so a rate weighs each attack alike rather than each player.
  const strength = useMemo(() => {
    const tags = new Set(players.map((p) => p.tag))
    const rows = record?.players.filter((r) => tags.has(r.tag)) ?? []
    const sum = (v: (r: (typeof rows)[number]) => number | null | undefined) => rows.reduce((n, r) => n + (v(r) ?? 0), 0)
    const attacks = sum((r) => r.war?.attacks), defenses = sum((r) => r.war?.defense?.defenses)
    const known = rows.filter((r) => r.war_stars != null).length
    return {
      warStars: per(sum((r) => r.war_stars), known),
      threeStar: per(100 * sum((r) => r.war?.three_stars), attacks),
      stars: per(sum((r) => r.war?.stars), attacks),
      missed: per(100 * sum((r) => r.war?.missed), attacks + sum((r) => r.war?.missed)),
      conceded: per(sum((r) => r.war?.defense?.stars_conceded), defenses),
      threeStarred: per(100 * sum((r) => r.war?.defense?.three_stars_conceded), defenses),
    }
  }, [record, players])
  const top15 = place >= 0 ? group?.table[place].strength : null

  const facts = [
    { label: f.inCwl ? 'Core avg score' : 'Top 15 avg score', value: f.avg },
    { label: 'Members', value: String(players.length) },
    ...(place >= 0 && group ? [{ label: 'CWL stars', value: String(group.table[place].stars) }] : []),
  ]

  return (
    <CardSheet label={f.name} wide={wide} onClose={onClose} head={<>
      <ClanBadge src={f.badge} size={60} />
      <div className="flex min-w-0 flex-auto flex-col gap-1">
        <span className="font-display truncate text-[26px] leading-tight" style={{ color: c.deep }}>{f.name}</span>
        <LeaguePill league={f.league} text={f.format.replace('League ', '')} />
      </div>
    </>}>
        <dl className={`m-0 grid gap-2 ${facts.length > 2 ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {facts.map((x) => (
            <div key={x.label} className="flex flex-col items-center gap-0.5 rounded-xl px-1 py-2" style={{ background: c.tint }}>
              <dd className="font-display m-0 whitespace-nowrap text-[19px] leading-none" style={{ color: c.deep }}>{x.value}</dd>
              <dt className="whitespace-nowrap text-[11px] font-semibold text-muted">{x.label}</dt>
            </div>
          ))}
        </dl>

        <section aria-label="Strength" className="flex flex-col gap-1.5">
          <span className="flex items-center justify-between px-0.5"><Eyebrow>Strength</Eyebrow><Info topic="clan" /></span>
          <dl className="m-0 grid grid-cols-6 gap-2">
            {[
              { label: 'Avg war stars', value: num(strength.warStars) },
              { label: '3★ rate', value: pct(strength.threeStar) },
              { label: 'Stars per attack', value: num(strength.stars, 2) },
              { label: 'Miss rate', value: pct(strength.missed) },
              { label: 'Stars given up', value: num(strength.conceded, 2) },
              { label: 'Bases 3-starred', value: pct(strength.threeStarred) },
              ...(top15 ? [
                { label: 'Heroes, top 15', value: num(top15.heroes), wide: true },
                { label: 'Equipment, top 15', value: num(top15.equipment), wide: true },
              ] : []),
            ].map((x) => (
              <div key={x.label} className={`flex flex-col items-center gap-0.5 rounded-xl bg-[#F6EEDC] px-1 py-2 ${'wide' in x ? 'col-span-3' : 'col-span-2'}`}>
                <dd className="m-0 whitespace-nowrap text-[17px] font-bold leading-none tabular-nums text-ink">{x.value}</dd>
                <dt className="whitespace-nowrap text-[11px] font-semibold text-muted">{x.label}</dt>
              </div>
            ))}
          </dl>
        </section>

        <section aria-label="Town halls" className="flex flex-col gap-1.5">
          <Eyebrow>Town halls</Eyebrow>
          <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1.5 p-0">
            {ths.map((th) => (
              <li key={th} className="flex items-center gap-1 text-sm font-bold tabular-nums text-ink">
                {thIcon(th) ? <img src={thIcon(th)!} alt={`Town hall ${th}`} width={28} height={28} className="size-7 object-contain" /> : <span className="text-xs text-faint">TH{th}</span>}
                {players.filter((p) => p.th === th).length}
              </li>
            ))}
          </ul>
        </section>

        <button type="button" onClick={() => { setWarClan(clan); go.to('#/war/log') }}
          className="mt-auto flex min-h-11 w-full flex-none cursor-pointer items-center justify-between gap-2 rounded-xl border-0 bg-[#F6EEDC] px-3 text-left text-sm font-bold text-ink hover:bg-well">
          War log
          <RowChevron />
        </button>
    </CardSheet>
  )
}
