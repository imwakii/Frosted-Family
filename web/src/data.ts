import { useCallback, useEffect, useState } from 'react'
import type { ClanDays, Wars } from './dayplan'
import type { ClanName, LiveWar, Player, Roster, Slot, Status } from './types'

export class HttpError extends Error {
  constructor(url: string, public status: number, public problems: string[] = []) { super(`${url}: ${status}`) }
}

// The API answers JSON; anything else (a missing route serving index.html,
// a network failure) falls back to the static roster built from the CSV.
async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { Accept: 'application/json', ...init?.headers } })
  const json = res.headers.get('content-type')?.includes('json')
  if (!res.ok) {
    // Rule failures come back as 422 {detail: {problems: [...]}}.
    const body = json ? await res.json().catch(() => null) : null
    throw new HttpError(url, res.status, Array.isArray(body?.detail?.problems) ? body.detail.problems : [])
  }
  if (!json) throw new HttpError(url, 0)
  return res.json() as Promise<T>
}

let staticRoster: Promise<Roster> | null = null
const getStatic = () => (staticRoster ??= getJson<Roster>('/roster.json'))

// API shapes from the cwl-server branch (server/ in this repo).
type ApiPlayer = {
  tag: string; name: string; clan: ClanName; cwl_slot: string; transferred_from: string | null
  tier: string; final_score: number | string | null; offense_score?: number | string | null; defense_score?: number | string | null; current_th: number | string | null
  snapshot: { name?: string; town_hall?: number; clan?: string | null } | null
  left?: boolean; joined_at?: string | null; suggested_slot?: string | null; suggested_reason?: string | null; rejoined?: boolean
  days?: number[] | null
}
type ApiWar = {
  state: string; kind?: string | null; day: number | null; team_size: number; opponent: { name: string } | null
  stars: number; opponent_stars: number; attacks_used: number; attacks_allowed: number
  start_time?: string | null; end_time?: string | null; destruction?: number | null; opponent_destruction?: number | null
}

// The Clash API's time format, 20261103T080000.000Z, to epoch milliseconds.
function apiTime(t: string | null | undefined): number | null {
  const m = t?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/)
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : t ? Date.parse(t) || null : null
}

const SLOT: Record<string, Slot> = { CORE: 'CORE', SUB: 'SUB', 'Sitting Out': 'OUT', New: 'NEW' }
const STATUS: Record<string, Status> = {
  PROVEN: 'active', 'UNRELIABLE (HM)': 'highMiss', 'THIN RECORD': 'thin', LAPSING: 'inactive', DORMANT: 'inactive', 'NO DATA': 'inactive',
  NEW: 'new',
}
const CLAN_NAMES = ['Fire', 'Cake', 'Flakes']
// The API sends numeric columns as strings ("122.19").
const toNum = (v: number | string | null | undefined) => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const asClan = (c: string | null | undefined) => (c && CLAN_NAMES.includes(c) ? (c as ClanName) : null)

// The API owns placement and the live snapshot; the static file adds history,
// rates and rank. Joined on tag only.
function mergeRoster(api: { players: ApiPlayer[] }, base: Roster | null): Roster {
  const known = new Map(base?.players.map((p) => [p.tag, p]))
  // Departed players stay in the API's history but not on the roster.
  const players: Player[] = api.players.filter((a) => a.tag && asClan(a.clan) && !a.left).map((a) => {
    const b = known.get(a.tag)
    return {
      tag: a.tag,
      name: a.snapshot?.name || a.name || b?.name || a.tag,
      clan: a.clan,
      slot: SLOT[a.cwl_slot] ?? 'OUT',
      from: asClan(a.transferred_from),
      th: toNum(a.snapshot?.town_hall) ?? toNum(a.current_th) ?? b?.th ?? null,
      score: ((s) => (s === null ? null : Math.round(s * 10) / 10))(toNum(a.final_score)),
      attackScore: toNum(a.offense_score),
      defenceScore: toNum(a.defense_score),
      status: STATUS[a.tier] ?? b?.status ?? 'inactive',
      threeStar: b?.threeStar ?? null,
      missPct: b?.missPct ?? null,
      attacks: b?.attacks ?? null,
      rank: b?.rank ?? null,
      history: b?.history ?? [],
      joinedAt: a.joined_at ?? null,
      suggestedSlot: a.suggested_slot ? SLOT[a.suggested_slot] ?? null : null,
      suggestedReason: a.suggested_reason ?? null,
      rejoined: !!a.rejoined,
      inClan: asClan(a.snapshot?.clan),
      days: a.days ?? null,
    }
  })
  return {
    generatedAt: base?.generatedAt ?? new Date().toISOString(),
    cwlStart: base?.cwlStart ?? null,
    clans: base?.clans ?? { Fire: { league: null, inCwl: true }, Cake: { league: null, inCwl: true }, Flakes: { league: null, inCwl: false } },
    window: base?.window ?? null,
    cycles: base?.cycles ?? [],
    players,
  }
}

/** An earlier month's roster, as the server kept it. Its league has started, so no one is asked to move, and a clan is
 * in that league when its players have days in that month's plan. */
export function pastRoster(api: { players: ApiPlayer[] }, season: string): Roster {
  const r = mergeRoster(api, null)
  // The war's size is the most that month's plan played on one day.
  const inCwl = (c: ClanName) => {
    const days = r.players.filter((p) => p.clan === c && p.days != null).flatMap((p) => p.days ?? [])
    const most = Math.max(0, ...[1, 2, 3, 4, 5, 6, 7].map((d) => days.filter((x) => x === d).length))
    return { league: null, inCwl: days.length > 0, warSize: most > 15 ? 30 : 15 }
  }
  return { ...r, cwlStart: `${season}-01T00:00:00Z`, clans: { Fire: inCwl('Fire'), Cake: inCwl('Cake'), Flakes: inCwl('Flakes') } }
}

export type RosterMonths = { current: string; months: { season: string; league: string | null }[] }
export const loadRosterMonths = () => getJson<RosterMonths>('/api/roster/months')
export const loadRosterMonth = (season: string) =>
  getJson<{ season: string; players: ApiPlayer[]; league: string | null }>(`/api/roster/month/${season}`).then((a) => pastRoster(a, a.season))

/** A player's clan in the game and on the allocation differ. It only asks for a move until CWL starts: a sub who has signed up may go home. */
export const stillToMove = (p: Player, roster: Roster) =>
  !!p.inClan && p.inClan !== p.clan && !(roster.cwlStart && Date.parse(roster.cwlStart) <= Date.now())

export async function loadRoster(fresh = false): Promise<{ roster: Roster; live: boolean }> {
  try {
    const api = import.meta.env.DEV && new URLSearchParams(window.location.search).get('mock') === 'new'
      ? await import('./devMock').then((m) => m.mockRosterApi() as Promise<{ players: ApiPlayer[] }>)
      : await getJson<{ players: ApiPlayer[] }>('/api/roster', fresh ? { cache: 'reload' } : undefined)
    if (!Array.isArray(api.players) || !api.players.length) throw new Error('empty roster')
    const base = await getStatic().catch(() => null)
    return { roster: mergeRoster(api, base), live: true }
  } catch {
    return { roster: await getStatic(), live: false }
  }
}

export type PlayerCard = {
  heroes: {
    name: string; level: number; max: number | null; gear?: { name: string; level: number; max: number | null }[]
    /** The family's most-run pair on this hero now, how many of `of` members run it, and how many run this player's pair. */
    family?: { top: string[]; runs: number; of: number; others: number } | null
  }[]
  // Until the server has them, a card arrives without these.
  badges?: { id: string; label: string; detail: string; tier?: 'bronze' | 'silver' | 'gold' }[]
  next_badge?: { id: string; label: string; tier: 'bronze' | 'silver' | 'gold'; text: string; pct: number } | null
  eight?: { season: string; stars: number; played: number; begun: number } | null
  record?: { from: string | null; attacks: number; missed: number; three_star_rate: number | null } | null
  tracked_from?: string | null
  family_since?: string | null
  streaks?: { three_stars: number; three_stars_best: number; clean_wars: number }
  attacks: { stars: number; destruction: number; kind: string; day: number | null; opponent: string | null; target: string | null; target_th: number | null; target_position: number | null }[]
  upgrades: { unit: string; category?: string; from: number; to: number; at: string }[]
  upgrade_history?: { unit: string; category?: string; from: number; to: number; at: string }[]
  attack_history?: { war_key: string; date: string; stars: number; destruction: number; kind: string; day: number | null; opponent: string | null; target: string | null; target_th: number | null; target_position: number | null }[]
  war_stars: number | null; donations: number | null; donations_received: number | null; capital: number | null
}

// One request per player, kept a few minutes: a card opened twice opens at once, and a tap starts loading before the sheet does.
type PlayerAnswer = { tag: string; snapshot: { name?: string; town_hall?: number } | null; card: PlayerCard | null }
const PLAYER_KEEP_MS = 5 * 60_000
const players = new Map<string, { at: number; answer?: PlayerAnswer | null; loading: Promise<PlayerAnswer | null> }>()

export function fetchPlayer(tag: string) {
  const had = players.get(tag)
  if (had && Date.now() - had.at < PLAYER_KEEP_MS) return had.loading
  const entry: { at: number; answer?: PlayerAnswer | null; loading: Promise<PlayerAnswer | null> } = {
    at: Date.now(),
    loading: getJson<PlayerAnswer>(`/api/player/${encodeURIComponent(tag)}`).then((x) => (x.tag === tag ? x : null)).catch(() => null)
      .then((x) => { entry.answer = x; if (!x) players.delete(tag); return x }),
  }
  players.set(tag, entry)
  return entry.loading
}

const extraOf = (x: PlayerAnswer | null | undefined): Partial<Player> | null => (x?.snapshot
  ? { tag: x.tag, ...(x.snapshot.name ? { name: x.snapshot.name } : {}), ...(x.snapshot.town_hall ? { th: x.snapshot.town_hall } : {}) }
  : null)

/** What is already here for a player, so a card seen recently draws whole on its first frame. */
export function playerNow(tag: string) {
  const had = players.get(tag)
  return had && 'answer' in had && Date.now() - had.at < PLAYER_KEEP_MS ? { card: had.answer?.card ?? null, extra: extraOf(had.answer) } : null
}

export const loadPlayerAll = (tag: string) => fetchPlayer(tag).then((x) => ({ card: x?.card ?? null, extra: extraOf(x) }))

type LiveMap = Partial<Record<ClanName, LiveWar | null>>

export async function loadWar(): Promise<LiveMap> {
  try {
    const data = await getJson<{ clans: { clan: string; war: ApiWar | null }[] }>('/api/war/live')
    const out: LiveMap = {}
    for (const c of data.clans ?? []) {
      const clan = asClan(c.clan)
      const w = c.war
      if (!clan) continue
      out[clan] = w && ['preparation', 'inWar', 'warEnded'].includes(w.state)
        ? {
            state: w.state as LiveWar['state'], day: w.day ?? null, opponent: w.opponent?.name ?? '',
            stars: w.stars ?? 0, opponentStars: w.opponent_stars ?? 0,
            attacks: w.attacks_used ?? 0, teamSize: w.attacks_allowed || w.team_size || 15,
            kind: w.kind === 'cwl' || w.kind === 'regular' ? w.kind : null,
            startTime: apiTime(w.start_time), endTime: apiTime(w.end_time),
            destruction: w.destruction ?? null, opponentDestruction: w.opponent_destruction ?? null,
          }
        : null
    }
    return out
  } catch {
    return {}
  }
}

export function useRoster() {
  const [state, setState] = useState<{ roster: Roster | null; live: boolean; error: boolean }>({ roster: null, live: false, error: false })
  // A failed refresh keeps a live roster on screen rather than swapping it for the saved one, and an unchanged answer changes
  // nothing, so the Plan tab doesn't start over.
  const keep = useCallback(({ roster, live }: { roster: Roster; live: boolean }) => setState((s) => {
    if (s.live && !live) return s
    if (s.roster && s.live === live && JSON.stringify(s.roster) === JSON.stringify(roster)) return s
    return { roster, live, error: false }
  }), [])
  useEffect(() => {
    loadRoster().then(keep, () => setState({ roster: null, live: false, error: true }))
    const tick = () => { loadRoster().then(keep, () => {}) }
    const back = () => { if (document.visibilityState === 'visible') tick() }
    const id = window.setInterval(tick, 300_000)
    document.addEventListener('visibilitychange', back)
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', back) }
  }, [keep])
  // After a publish: past the browser's short cache, and keeping what is on screen if this fails.
  const reload = useCallback(() => loadRoster(true).then(keep, () => {}), [keep])
  return { ...state, reload }
}

export function useWar() {
  const [war, setWar] = useState<LiveMap>({})
  useEffect(() => {
    let stop = false
    const tick = () => loadWar().then((w) => { if (!stop) setWar(w) })
    tick()
    const id = window.setInterval(tick, 60_000)
    return () => { stop = true; window.clearInterval(id) }
  }, [])
  return war
}

export function useWide(query = '(min-width: 768px)') {
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return wide
}

// Writes under /plan and /auth/logout need the CSRF token from /auth/me.
export type PlanMove = { tag: string; clan: ClanName; slot: Slot }

const send = <T,>(url: string, method: string, csrf: string | null, body?: unknown) =>
  getJson<T>(url, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

export const checkPlan = (moves: PlanMove[], overrideValve: boolean, csrf: string | null) =>
  send<{ ok: boolean; problems: string[] }>('/api/plan/check', 'POST', csrf, { moves, ...(overrideValve ? { override_valve: true } : {}) })
export const publishPlan = (moves: PlanMove[], overrideValve: boolean, csrf: string | null) =>
  send<{ ok: boolean }>('/api/plan/publish', 'POST', csrf, { moves, ...(overrideValve ? { override_valve: true } : {}) })

// The day planner under /plan/days: one shared draft per CWL season, and the publish members see.
type DayClans = Partial<Record<ClanName, ClanDays>>
type DaySaved = { clans: DayClans; updated_at: string; updated_by: string | null }
export type DayPlans = { season: string; draft: DaySaved | null; published: DaySaved | null; wars: Partial<Record<ClanName, Wars>>; upcoming?: Partial<Record<ClanName, number[]>> }
export const getDays = () => getJson<DayPlans>('/api/plan/days', { credentials: 'same-origin' })
export const publishDays = (season: string, clans: DayClans, csrf: string | null) => send<DayPlans>('/api/plan/days/publish', 'POST', csrf, { season, clans })

// Leaders' proposals under /plan/proposals: one open per leader, readable by all, decided by the publisher.
export type ProposalKind = 'days' | 'lineup'
export type Proposal<B> = {
  id: number; kind: ProposalKind; season: string; author: string; mine: boolean; body: B
  status: 'open' | 'accepted' | 'rejected'; updated_at: string; decided_by: string | null; decided_at: string | null
}
export type DayBody = { clans: DayClans }
export type LineupBody = { moves: PlanMove[] }
export const getProposals = <B,>(kind: ProposalKind) =>
  getJson<{ season: string; open: Proposal<B>[]; decided: Proposal<B>[] }>(`/api/plan/proposals?kind=${kind}`, { credentials: 'same-origin' })
export const saveProposal = <B,>(kind: ProposalKind, season: string, body: B, csrf: string | null) =>
  send<Proposal<B>>('/api/plan/proposals', 'PUT', csrf, { kind, season, body })
export const withdrawProposal = (id: number, csrf: string | null) => send<{ ok: boolean }>(`/api/plan/proposals/${id}`, 'DELETE', csrf)
export const acceptProposal = (id: number, override: boolean, csrf: string | null) =>
  send<{ ok: boolean }>(`/api/plan/proposals/${id}/accept`, 'POST', csrf, { override_valve: override })
export const rejectProposal = (id: number, csrf: string | null) => send<{ ok: boolean }>(`/api/plan/proposals/${id}/reject`, 'POST', csrf)
