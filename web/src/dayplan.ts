import type { ClanName, Player, Slot } from './types'

// The day planner's rules (Ka Wai, Dec 2026). Core means every war day: starters play every day still to come. The places
// left each day go to subs in two halves, days 1-4 and days 5-7, so a sub's days are one block and the handover is one
// announcement. Subs alternate between the halves by score, so both are about as strong. Anyone who missed an attack this
// season, or is still in New, gets no suggested days. Days whose war is on or over keep what was played.
// Suggest keeps a sub the plan already has on one half there, so a leader's picks stand.

/** The lineup you are working on in the builder, kept in this browser: tag to clan and slot. */
export const DRAFT_KEY = 'ff-plan-draft'
export function lineupDraft(): Record<string, { clan: ClanName; slot: Slot }> {
  try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') } catch { return {} }
}

export const DAYS = [1, 2, 3, 4, 5, 6, 7] as const
export const TEAM = 15  // a war's size when the month's settings give none; Cake can play 30
export const TARGET = 8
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

/** Can this plan still get the player to 8 stars? */
export function onTrack(tag: string, plan: ClanDays, wars: Wars) {
  const open = DAYS.filter((d) => !locked(wars[d]) && plan[d]?.includes(tag)).length
  return (expected(wars)[tag] ?? 0) + 3 * open >= TARGET
}

/** The enemy to match on a day: the opponent once drawn, else the expected one, else nothing. */
export const enemy = (war: DayWar | undefined, upcoming: number[]) =>
  war?.opponent_th.length ? war.opponent_th : upcoming

/** The two halves of the week for subs, days 1 to 4 and 5 to 7, so their handover is one announcement. */
export const HALVES = [[1, 2, 3, 4], [5, 6, 7]] as const

/** Suggest. Core means every war day (Ka Wai, Dec 2026): starters play every day still to come. The places left each day
 * go to subs in two halves, days 1-4 and 5-7. A sub who plays only one half of the plan already stays in it; the rest
 * alternate by score, best first, so both halves are about as strong. Someone who missed an attack this season, or is
 * still in New, gets no days. Days already begun keep what was played. With no plan given, it starts over. */
export function repair(everyone: Player[], wars: Wars, current: ClanDays = {}, size = TEAM): ClanDays {
  const missed = missedThisSeason(wars)
  const byScore = (a: Player, b: Player) => (b.score ?? -1) - (a.score ?? -1) || (b.th ?? 0) - (a.th ?? 0)
  const core = everyone.filter((p) => p.slot === 'CORE').sort(byScore).slice(0, size)
  // Inactive and high-miss subs come after the rest, then score.
  const shaky = (p: Player) => Number(p.status === 'inactive' || p.status === 'highMiss')
  const subs = everyone.filter((p) => p.slot === 'SUB' && !missed.has(p.tag)).sort((a, b) => shaky(a) - shaky(b) || byScore(a, b))
  const open = HALVES.map((h) => h.filter((d) => !locked(wars[d])))
  const room = size - core.length
  const half: Player[][] = [[], []]
  // A day already played counts too, so a sub who played days 1-4 is not given days 5-7 as well.
  const day = (d: number) => (locked(wars[d]) ? current[d] ?? wars[d].lineup : current[d]) ?? []
  const plays = (p: Player, h: number) => HALVES[h].some((d) => day(d).includes(p.tag))
  const rest: Player[] = []
  for (const p of subs) {
    const a = plays(p, 0), b = plays(p, 1)
    const h = a ? 0 : 1
    if (a === b) rest.push(p)
    else if (!open[h].length) continue  // their half is over
    else if (half[h].length < room) half[h].push(p)
    else rest.push(p)
  }
  // The rest alternate, best first, into a half with days still to come and places left.
  let turn = 0
  for (const p of rest) {
    const can = [0, 1].filter((h) => open[h].length && half[h].length < room)
    if (!can.length) break
    const h = can.includes(turn) ? turn : can[0]
    half[h].push(p)
    turn = 1 - h
  }
  // Too few subs for both halves: a short day takes the best sub not on it, so it still reaches the war size.
  return Object.fromEntries(DAYS.map((d) => {
    if (locked(wars[d])) return [d, [...(current[d] ?? wars[d].lineup)]]
    const team = [...core, ...half[d <= 4 ? 0 : 1]]
    // Subs with no half first, then the other half's, best score first.
    const placed = new Set([...half[0], ...half[1]])
    for (const p of [...subs].sort((a, b) => Number(placed.has(a)) - Number(placed.has(b)))) {
      if (team.length >= size) break
      if (!team.includes(p)) team.push(p)
    }
    return [d, team.map((p) => p.tag).sort()]
  }))
}
