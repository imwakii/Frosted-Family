import type { ClanName, Player, Slot } from './types'

// The day planner's rules, in priority order. Keeping the league and promoting comes first:
//   1. Only players certain to attack: high-miss and inactive players, and anyone who missed an attack this season,
//      get no suggested days, whatever their town hall. Unproven and new players count as one town hall weaker.
//      A leader who puts an inactive player in core knows better than the record, so the planner takes them as active.
//   2. Each day's lineup matches the enemy's town halls, slot by slot. Being under an enemy slot costs more than being
//      over it. The enemy is the drawn opponent, else the expected one (`upcoming`); with neither, the highest play.
//   3. Between players who fit a slot equally well, the one who needs more days for 8 stars plays. Days needed =
//      ceil((8 − stars expected so far) / 3). 8 stars never puts a weaker player ahead of a better fit.
//   4. Anyone still in the lineup's New group gets no suggested days: a leader moves them to Sub first. Those with no war
//      record yet are tried out from the first open day, so we learn early who can be counted on: up to two a day who
//      have not played yet, highest town hall first, on the weakest enemy slots and only if they are within a town hall
//      of them. One who attacks counts as proven from then on and
//      competes for days like anyone else, so a TH18 keeps playing until 8 stars. One who misses gets no more days.
//   5. Weakest of all: consecutive days are easier to remember. Between equal fits, once anyone who needs every day
//      left for 8 stars is in, a player who played the day before stays in.
// Between equal fits, core plays before subs.
// Days whose war is on or over are fixed to the game's lineup; only the days still to come are suggested.
//
// With a plan on the board, Suggest repairs it (`repair`) and leaves the leader's choices alone. It changes a day only for:
// someone who has missed this season, has left the team or is still in New; a day short of or over the war size; or a reliable player
// the plan means to play who can no longer reach 8 stars. That day comes from the latest days first, since members have
// seen those least, and from someone with days to spare.

/** The lineup you are working on in the builder, kept in this browser: tag to clan and slot. */
export const DRAFT_KEY = 'ff-plan-draft'
export function lineupDraft(): Record<string, { clan: ClanName; slot: Slot }> {
  try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') } catch { return {} }
}

export const DAYS = [1, 2, 3, 4, 5, 6, 7] as const
export const TEAM = 15  // a war's size when the month's settings give none; Cake can play 30
export const TARGET = 8
export const TRIALS_A_DAY = 2
export type DayWar = {
  state: 'preparation' | 'inWar' | 'warEnded'
  opponent: string | null
  opponent_th: number[]
  lineup: string[]
  stars: Record<string, number>
  missed: string[]
}
export type ClanDays = Record<string, string[]>  // "1".."7" → tags
export type Wars = Record<string, DayWar>

export const locked = (w: DayWar | undefined) => !!w && w.state !== 'preparation'

/** Stars each player has, or is counted on for: a war on now credits 3 to anyone in it who has not attacked yet. */
export function expected(wars: Wars): Record<string, number> {
  const out: Record<string, number> = {}
  for (const w of Object.values(wars)) {
    if (!locked(w)) continue
    for (const t of w.lineup) out[t] = (out[t] ?? 0) + (w.stars[t] ?? (w.state === 'inWar' ? 3 : 0))
  }
  return out
}

export const earned = (wars: Wars, tag: string) =>
  Object.values(wars).reduce((s, w) => s + (locked(w) && w.state === 'warEnded' ? w.stars[tag] ?? 0 : 0), 0)

export const missedThisSeason = (wars: Wars) => new Set(Object.values(wars).flatMap((w) => w.missed))

/** A player as the planner reads them, once the lineup is applied. */
export const asPlanned = (p: Player): Player => (p.slot === 'CORE' && p.status === 'inactive' ? { ...p, status: 'active' } : p)

/** New to us with no war record, even once a leader has placed them as a sub. */
const isNew = (p: Player) => p.slot === 'NEW' || p.status === 'new'

/** A new member who has yet to attack in a war this season. */
export const onTrial = (p: Player, wars: Wars) =>
  isNew(p) && !Object.values(wars).some((w) => locked(w) && w.stars[p.tag] !== undefined)

/** 0 proven, 1 unproven or new, null not suggested. */
export function tier(p: Player, missed: Set<string>, wars: Wars): number | null {
  if (missed.has(p.tag) || p.status === 'highMiss' || p.status === 'inactive') return null
  return p.status === 'active' || (isNew(p) && !onTrial(p, wars)) ? 0 : 1
}

const daysFor = (stars: number) => Math.max(0, Math.ceil((TARGET - stars) / 3))

/** Can this plan still get the player to 8 stars? */
export function onTrack(tag: string, plan: ClanDays, wars: Wars) {
  const open = DAYS.filter((d) => !locked(wars[d]) && plan[d]?.includes(tag)).length
  return (expected(wars)[tag] ?? 0) + 3 * open >= TARGET
}

/** The enemy to match on a day: the opponent once drawn, else the expected one, else nothing. */
export const enemy = (war: DayWar | undefined, upcoming: number[]) =>
  war?.opponent_th.length ? war.opponent_th : upcoming

/** Who tops a day up when the reliable players run out before the war's size (a 30v30 that starts high-miss or
 * inactive players): starters first, then high miss ahead of inactive, best score first. Anyone who missed an attack
 * this season stays out. */
function fillIns(pool: Player[], missed: Set<string>, taken: (p: Player) => boolean): Player[] {
  const rank = (p: Player) => [Number(p.slot !== 'CORE'), p.status === 'inactive' ? 1 : 0, -(p.score ?? 0)]
  return pool.filter((p) => !missed.has(p.tag) && !taken(p))
    .sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] })
}

/** Every starter and sub plays at least one day still to come, for the league medals: Ka Wai's call for December 2026,
 * whatever their status, so a high-miss or inactive sub still gets a day. Each without a day takes one, spread from
 * day 7 back, from whoever has the most days still to come, lowest score first. Nobody gives up their last day, or a
 * day they need to reach 8 stars. If no one on that day can spare it, the next day is tried. Someone who missed an
 * attack this season is left out, and a leader who wants a sub to have no days marks them Not in. */
export function everySubPlays(out: ClanDays, pool: Player[], missed: Set<string>, wars: Wars): ClanDays {
  const open = DAYS.filter((d) => !locked(wars[d])).reverse()
  if (!open.length) return out
  const stars = expected(wars)
  const byTag = new Map(pool.map((p) => [p.tag, p]))
  const played = (t: string) => DAYS.some((d) => out[d]?.includes(t))
  const left = (t: string) => open.filter((d) => out[d]?.includes(t)).length
  const score = (t: string) => byTag.get(t)?.score ?? 0
  // Giving up a day keeps them at a day or more, and still at 8 stars if they could reach it before.
  const spare = (t: string) => {
    const n = left(t), had = stars[t] ?? 0
    return n > 1 && (had + 3 * (n - 1) >= TARGET || had + 3 * n < TARGET)
  }
  const waiting = pool.filter((p) => (p.slot === 'SUB' || p.slot === 'CORE') && !missed.has(p.tag) && !played(p.tag))
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  waiting.forEach((p, i) => {
    for (let k = 0; k < open.length; k++) {
      const d = open[(i + k) % open.length]
      const off = (out[d] ?? []).filter(spare).sort((a, b) => left(b) - left(a) || score(a) - score(b))[0]
      if (off) { out[d] = [...out[d].filter((t) => t !== off), p.tag].sort(); return }
    }
  })
  return out
}

export function suggest(everyone: Player[], wars: Wars, upcoming: number[] = [], size = TEAM): ClanDays {
  const pool = everyone.filter((p) => p.slot !== 'NEW')
  const missed = missedThisSeason(wars)
  const stars = expected(wars)
  // A starter is always in play: a leader put them in the core, high miss or not. Their tier is then 2, after the reliable.
  const rate = (p: Player) => tier(p, missed, wars) ?? (p.slot === 'CORE' && !missed.has(p.tag) ? 2 : null)
  const ok = pool.filter((p) => rate(p) !== null && !onTrial(p, wars))
  const need = Object.fromEntries(ok.map((p) => [p.tag, daysFor(stars[p.tag] ?? 0)]))
  const byStrength = (a: Player, b: Player) =>
    rate(a)! - rate(b)! || (b.th ?? 0) - (a.th ?? 0) || (b.score ?? 0) - (a.score ?? 0)
  // Not yet tried: one in a war still being fought is waiting on its result.
  const inGame = new Set(Object.values(wars).filter(locked).flatMap((w) => w.lineup))
  const untried = pool.filter((p) => onTrial(p, wars) && tier(p, missed, wars) !== null && !inGame.has(p.tag))
    .sort((a, b) => (b.th ?? 0) - (a.th ?? 0) || (b.score ?? 0) - (a.score ?? 0))
  const strongest = [...ok].sort(byStrength)
  const out: ClanDays = {}
  const open = DAYS.filter((d) => !locked(wars[d]))
  for (const d of DAYS) {
    if (locked(wars[d])) { out[d] = [...wars[d].lineup]; continue }
    const left = open.filter((x) => x >= d).length
    // Strongest enemy first, each slot to the best fit. With no enemy known, an out-of-reach slot picks the highest.
    const known = enemy(wars[d], upcoming)
    const foe = known.length ? known.slice(0, size) : Array<number>(size).fill(99)
    // Try new members on the weakest slots, as long as they are within a town hall of them.
    const floor = (known.length ? Math.round(Math.min(...foe)) : strongest[size - 1]?.th ?? 0) - 1
    const trial = untried.filter((p) => (p.th ?? 0) >= floor).slice(0, TRIALS_A_DAY)
    for (const p of trial) untried.splice(untried.indexOf(p), 1)
    // Matched to the enemy's town halls once known. Before the draw every slot is alike, so score decides, not town hall.
    const fit = (p: Player, slot: number) => {
      if (!known.length) return rate(p)!
      const diff = (p.th ?? 0) - slot
      return (diff >= 0 ? diff * 0.5 : -diff) + rate(p)!
    }
    const better = (a: Player, b: Player) => (known.length ? 0 : (b.score ?? 0) - (a.score ?? 0)) || byStrength(a, b)
    // Equal fits: must play for 8 stars, then still short and on a run, still short, on a run, the rest.
    const yesterday = new Set(out[d - 1] ?? [])
    const rank = (p: Player) => {
      const n = need[p.tag], run = yesterday.has(p.tag)
      return n > 0 && n >= left ? 0 : n > 0 ? (run ? 1 : 2) : run ? 3 : 4
    }
    const team: Player[] = []
    for (const slot of foe.slice(0, size - trial.length)) {
      const best = ok.filter((p) => !team.includes(p))
        .sort((a, b) => fit(a, slot) - fit(b, slot) || rank(a) - rank(b) || Number(b.slot === 'CORE') - Number(a.slot === 'CORE') || need[b.tag] - need[a.tag] || better(a, b))[0]
      if (best) team.push(best)
    }
    if (team.length + trial.length < size) team.push(...fillIns(pool, missed, (p) => team.includes(p) || trial.includes(p)).slice(0, size - team.length - trial.length))
    out[d] = [...team, ...trial].map((p) => p.tag).sort()
    for (const t of out[d]) if (need[t] > 0) need[t] -= 1
  }
  return everySubPlays(out, pool, missed, wars)
}

export function repair(everyone: Player[], wars: Wars, current: ClanDays, team = TEAM): ClanDays {
  const pool = new Map(everyone.filter((p) => p.slot !== 'NEW').map((p) => [p.tag, p]))
  const missed = missedThisSeason(wars)
  const stars = expected(wars)
  const open = DAYS.filter((d) => !locked(wars[d]))
  const out: ClanDays = Object.fromEntries(DAYS.map((d) => [d, [...(current[d] ?? (locked(wars[d]) ? wars[d].lineup : []))]]))
  for (const d of open) out[d] = out[d].filter((t) => pool.has(t) && !missed.has(t))

  const count = (t: string) => open.filter((d) => out[d].includes(t)).length
  const need = (t: string) => daysFor(stars[t] ?? 0)
  const spare = (t: string) => count(t) - need(t)
  const core = (t: string) => Number(pool.get(t)?.slot === 'CORE')
  const th = (t: string) => pool.get(t)?.th ?? 0
  const reliable = [...pool.values()].filter((p) => tier(p, missed, wars) !== null && !onTrial(p, wars))
    .sort((a, b) => core(b.tag) - core(a.tag) || (b.th ?? 0) - (a.th ?? 0) || (b.score ?? 0) - (a.score ?? 0))

  // Short of 8 stars, among core and those the plan already plays: a free place first, else someone with days to spare.
  for (const { tag } of reliable) {
    if (!core(tag) && !count(tag)) continue
    for (const d of [...open].reverse()) {
      if (need(tag) <= count(tag)) break
      if (out[d].includes(tag)) continue
      if (out[d].length >= team) {
        const off = out[d].filter((t) => spare(t) > 0).sort((a, b) => core(a) - core(b) || spare(b) - spare(a) || th(a) - th(b))[0]
        if (!off) continue
        out[d] = out[d].filter((t) => t !== off)
      }
      out[d].push(tag)
    }
  }
  // Each day to exactly the war size. The game's lineup is the first choice for a day in preparation.
  for (const d of open) {
    const inGame = (t: string) => Number(!!wars[d]?.lineup.includes(t))
    while (out[d].length > team) {
      const off = [...out[d]].sort((a, b) => inGame(a) - inGame(b) || core(a) - core(b) || spare(b) - spare(a) || th(a) - th(b))[0]
      out[d] = out[d].filter((t) => t !== off)
    }
    for (const { tag } of [...reliable].sort((a, b) => inGame(b.tag) - inGame(a.tag) || th(b.tag) - th(a.tag) || Number(spare(a.tag) >= 0) - Number(spare(b.tag) >= 0) || core(b.tag) - core(a.tag))) {
      if (out[d].length >= team) break
      if (!out[d].includes(tag)) out[d].push(tag)
    }
    for (const { tag } of fillIns([...pool.values()], missed, (p) => out[d].includes(p.tag))) {
      if (out[d].length >= team) break
      out[d].push(tag)
    }
    out[d].sort()
  }
  return everySubPlays(out, [...pool.values()], missed, wars)
}
