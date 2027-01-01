import { EARLY_CALL, JUMP, REASONS, SMOKE_SECONDS } from '../config.ts'
import type { AbilityUse, MapInfo, Outcome, Replay, SiteName, Snapshot, XY } from '../data/types.ts'
import { realign } from './callouts.ts'
import { placeAt, type Path, type Place } from './motion.ts'
import { readable } from './names.ts'
import { describeSpot, distance, siteEntries } from './spots.ts'

export const SIGN_LABEL: Record<string, string> = {
  "attackers' smokes and walls": 'Smokes and walls',
  "attackers' ability use": 'Attacker abilities',
  "defenders' own ability use": 'Defender abilities',
  'where the last fight was': 'Last fight',
  'where attackers were last seen': 'Where attackers were last seen',
  'where the defenders stand': 'Defender positions',
  'map, clock, score and players alive': 'Clock, score and players alive',
  'money, buys and ultimates': 'Money and ultimates',
  'earlier rounds in this match': 'Earlier rounds in this match',
  "these players' habits on the map": "These players' habits",
  "this team's habits on the map": "This team's habits",
}
const SIGNS = Object.keys(SIGN_LABEL)
const USUAL = 'usual odds'

export const signLabel = (sign: string) =>
  sign === USUAL ? "What's usual at this time" : (SIGN_LABEL[sign] ?? sign.charAt(0).toUpperCase() + sign.slice(1))

export const outcomesOf = ({ odds }: Snapshot) => Object.keys(odds) as Outcome[]
const sitesOf = (snapshot: Snapshot) => outcomesOf(snapshot).filter((o): o is SiteName => o !== 'nowhere')

export const favorite = (snapshot: Snapshot): Outcome =>
  outcomesOf(snapshot).reduce((a, b) => (snapshot.odds[b]! > snapshot.odds[a]! ? b : a))

export function earlyCall(snapshot: Snapshot, { players, map }: Pick<Replay, 'players' | 'map'>, info: MapInfo): SiteName | null {
  const site = favorite(snapshot)
  if (site === 'nowhere' || Math.round(snapshot.odds[site]! * 100) < EARLY_CALL.odds * 100) return null
  const listed = info.sites[site]
  const target = listed && realign(listed, map)
  const attackers = snapshot.xy.filter((_, p) => players[p]?.side === 'attack' && snapshot.health[p]! > 0)
  if (!target || attackers.length === 0) return null
  const near = attackers.filter((xy) => distance(xy, target) < EARLY_CALL.near).length
  return near * 2 > attackers.length ? null : site
}

export function clock(seconds: number): string {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function indexAt(snapshots: Snapshot[], t: number): number {
  return Math.max(0, snapshots.findLastIndex((s) => s.t <= t))
}

export interface Frame {
  odds: Partial<Record<Outcome, number>>
  players: Place[]
  carrier: number | null
  spike: XY | null
}

/** Everything the map and the odds show at one moment. Odds slide between updates, players follow their paths. */
export function frameAt({ snapshots, tracks }: Pick<Replay, 'snapshots' | 'tracks'>, paths: Path[], t: number): Frame {
  const i = indexAt(snapshots, t)
  const from = snapshots[i]!
  const to = snapshots[i + 1] ?? from
  const part = to === from ? 0 : Math.min(1, Math.max(0, (t - from.t) / (to.t - from.t)))
  const planted = tracks?.plant && t >= tracks.plant[0] ? tracks.plant : null
  return {
    odds: Object.fromEntries(outcomesOf(from).map((o) => [o, from.odds[o]! + ((to.odds[o] ?? 0) - from.odds[o]!) * part])),
    players: paths.map((path) => placeAt(path, t)),
    carrier: planted ? null : from.spike_carrier,
    spike: planted ? [planted[1], planted[2]] : from.spike_xy?.some((v) => v !== 0) ? from.spike_xy : null,
  }
}

/** When the round was won. The odds stop earlier, around the spike plant. */
export function endOf({ snapshots, tracks }: Pick<Replay, 'snapshots' | 'tracks'>): number {
  const last = Object.values(tracks?.players ?? {}).map(({ points }) => points.at(-1)?.[0] ?? 0)
  return Math.max(snapshots.at(-1)!.t, ...last, ...(tracks?.kills ?? []).map(([t]) => t))
}

export interface Kill {
  t: number
  /** Places in the replay's list of players. */
  killer: number
  victim: number
  weapon: string | null
}

export function killsOf({ players, tracks }: Pick<Replay, 'players' | 'tracks'>): Kill[] {
  return (tracks?.kills ?? []).flatMap(([t, by, of, weapon]) => {
    const [killer, victim] = [by, of].map((id) => players.findIndex((p) => p.id === id)) as [number, number]
    if (killer < 0 || victim < 0) return []
    return [{ t, killer, victim, weapon }]
  })
}

export interface Reason {
  sign: string
  change: number
}

export interface Reasons {
  site: Outcome
  before: number
  after: number
  helped: Reason[]
  against: Reason | null
  exact: boolean
}

function choose(all: Reason[], up: boolean): Pick<Reasons, 'helped' | 'against'> {
  const ranked = all.filter((r) => Math.abs(r.change) >= REASONS.least).sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
  return {
    helped: ranked.filter((r) => r.change > 0 === up).slice(0, REASONS.shown),
    against: ranked.find((r) => r.change > 0 !== up) ?? null,
  }
}

export function reasonsNow(snapshot: Snapshot): Reasons {
  const site = favorite(snapshot)
  const all = snapshot.reasons.map(({ sign, change }) => ({ sign, change: change[site] ?? 0 }))
  const [before, after] = [snapshot.usual_odds[site]!, snapshot.odds[site]!]
  return { site, before, after, ...choose(all, after >= before), exact: true }
}

export function withEveryReason(replay: Replay): Replay {
  const { signs } = replay
  if (!signs) return replay
  return {
    ...replay,
    snapshots: replay.snapshots.map(({ changes, ...snapshot }) => {
      if (!changes) return snapshot
      const reasons = signs.map((sign, i) => ({
        sign,
        change: Object.fromEntries(outcomesOf(snapshot).map((o) => [o, changes[o]?.[i] ?? 0])),
      }))
      return { ...snapshot, reasons }
    }),
  }
}

const isComplete = ({ reasons }: Snapshot) => SIGNS.every((sign) => reasons.some((r) => r.sign === sign))

const smallest = ({ reasons }: Snapshot) =>
  Math.min(...reasons.map(({ change }) => Math.max(...Object.values(change).map(Math.abs))))

export function reasonsBetween(from: Snapshot, to: Snapshot, site: Outcome): Reasons {
  const exact = isComplete(from) && isComplete(to)
  const find = (s: Snapshot, sign: string) => s.reasons.find((r) => r.sign === sign)?.change[site]
  const signs = [...new Set([...from.reasons, ...to.reasons].map((r) => r.sign))]
  const all = signs.flatMap((sign): Reason[] => {
    const [a, b] = [find(from, sign), find(to, sign)]
    const change = (b ?? 0) - (a ?? 0)
    if (exact) return [{ sign, change }]
    const unknown = (a === undefined ? smallest(from) : 0) + (b === undefined ? smallest(to) : 0)
    return Math.abs(change) > unknown ? [{ sign, change }] : []
  })
  all.push({ sign: USUAL, change: to.usual_odds[site]! - from.usual_odds[site]! })
  const [before, after] = [from.odds[site]!, to.odds[site]!]
  return { site, before, after, ...choose(all, after > before), exact }
}

export interface Jump {
  from: number
  to: number
  site: SiteName
}

export function findJumps(snapshots: Snapshot[]): Jump[] {
  const found: (Jump & { size: number })[] = []
  snapshots.forEach((start, from) => {
    for (let to = from + 1; to <= from + JUMP.steps && to < snapshots.length; to++) {
      const end = snapshots[to]!
      const moves = sitesOf(start).map((site) => ({ site, move: end.odds[site]! - start.odds[site]! }))
      const most = moves.reduce((a, b) => (Math.abs(b.move) > Math.abs(a.move) ? b : a))
      const rise = moves.reduce((a, b) => (b.move > a.move ? b : a))
      const { site, move } = rise.move >= Math.abs(most.move) * 0.75 ? rise : most
      const size = Math.abs(move)
      const steady = snapshots
        .slice(from, to)
        .every((s, k) => (snapshots[from + k + 1]!.odds[site]! - s.odds[site]!) * Math.sign(move) >= size * JUMP.steady)
      if (size >= JUMP.size && steady) found.push({ from, to, site, size })
    }
  })
  const kept: Jump[] = []
  for (const { size: _, ...jump } of found.sort((a, b) => b.size - a.size || a.from - b.from)) {
    if (kept.every((k) => jump.to <= k.from || jump.from >= k.to)) kept.push(jump)
  }
  return kept.sort((a, b) => a.to - b.to)
}

export interface Verdict {
  right: number
  total: number
  since: number | null
}

export function verdict(snapshots: Snapshot[]): Verdict {
  const hits = snapshots.map((s) => favorite(s) === s.next_site)
  const lastMiss = hits.lastIndexOf(false)
  return {
    right: hits.filter(Boolean).length,
    total: hits.length,
    since: lastMiss === hits.length - 1 ? null : snapshots[lastMiss + 1]!.t,
  }
}

export interface Known {
  seen: { player: number; xy: XY; ago: number }[]
  smokes: { ability: string; xy: XY }[]
  used: AbilityUse[]
}

export function knownAt(replay: Replay, t: number, casts: AbilityUse[]): Known {
  const now = replay.snapshots[indexAt(replay.snapshots, t)]!
  const attackers = replay.players.flatMap(({ side }, p) => (side === 'attack' ? [p] : []))
  const used = casts.filter((c) => c.t <= t).sort((a, b) => b.t - a.t)
  return {
    seen: attackers.flatMap((player, i) => {
      const last = now.last_seen[i]
      return last && now.health[player]! > 0 ? [{ player, xy: [last[0], last[1]] as XY, ago: last[2] + t - now.t }] : []
    }),
    smokes: used.flatMap(({ ability, t: at, landing_estimate_xy: xy }) => (xy && t - at < SMOKE_SECONDS ? [{ ability, xy }] : [])),
    used,
  }
}

const ago = (seconds: number) => (seconds < 1 ? 'just now' : `${Math.round(seconds)}s ago`)

export function evidence(sign: string, replay: Replay, index: number, casts: AbilityUse[], info: MapInfo): string | null {
  const now = replay.snapshots[index]!
  const alive = now.health.map((h) => h > 0)
  if (sign === 'where the last fight was' || sign === 'where attackers were last seen') {
    const seen = now.last_seen.filter((s) => s !== null).sort((a, b) => a[2] - b[2])[0]
    return seen ? `${describeSpot([seen[0], seen[1]], replay.map)}, ${ago(seen[2])}` : 'Nobody seen yet'
  }
  if (sign === 'where the defenders stand') {
    const sites = siteEntries(info.sites).map(([name, xy]) => ({ name, xy: realign(xy, replay.map), count: 0 }))
    now.xy.forEach((xy, p) => {
      if (replay.players[p]?.side !== 'defense' || !alive[p]) return
      sites.reduce((a, b) => (distance(b.xy, xy) < distance(a.xy, xy) ? b : a)).count++
    })
    return `Closest site: ${sites.map(({ name, count }) => `${count} at ${name}`).join(', ')}`
  }
  if (sign === 'map, clock, score and players alive') {
    const count = (side: string) => alive.filter((up, p) => up && replay.players[p]?.side === side).length
    return `${clock(now.t)}, ${count('attack')} attackers against ${count('defense')} defenders`
  }
  const isSmoke = sign === "attackers' smokes and walls"
  if (isSmoke || sign === "attackers' ability use") {
    const last = casts.filter((c) => c.t <= now.t && isSmoke === Boolean(c.landing_estimate_xy)).sort((a, b) => b.t - a.t)[0]
    if (!last) return 'None used yet'
    const spot = last.landing_estimate_xy ? ` near ${describeSpot(last.landing_estimate_xy, replay.map)}` : ''
    return `Last: ${readable(last.ability)}${spot}, ${ago(now.t - last.t)}`
  }
  return null
}
