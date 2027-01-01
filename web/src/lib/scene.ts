import { CAST_SECONDS, KILL_SECONDS, SMOKES } from '../config.ts'
import type { AbilityUse, Replay, SiteName, Snapshot, XY } from '../data/types.ts'
import { clock, endOf, findJumps, indexAt, knownAt, type Frame, type Jump, type Kill } from './replay.ts'

export type ReplayView = 'everyone' | 'defenders'

/** The replay stops at the plant. Without one it goes on until the round is won. */
export const stopAt = (replay: Pick<Replay, 'plant_time' | 'snapshots' | 'tracks'>) => replay.plant_time ?? endOf(replay)

export interface BigMoment {
  t: number
  site: SiteName
  /** Shares from 0 to 1. */
  before: number
  after: number
  jump: Jump
}

/** Jumps in the odds, without those that happen together with the plant. */
export function bigMoments({ snapshots, plant_time }: Pick<Replay, 'snapshots' | 'plant_time'>): BigMoment[] {
  return findJumps(snapshots).flatMap((jump) => {
    const { t, odds } = snapshots[jump.to]!
    if (plant_time !== null && t > plant_time - 1) return []
    return [{ t, site: jump.site, before: snapshots[jump.from]!.odds[jump.site]!, after: odds[jump.site]!, jump }]
  })
}

const points = (share: number) => `${Math.round(share * 100)}%`
export const momentText = ({ t, site, before, after }: BigMoment) => `${clock(t)}: ${site} went from ${points(before)} to ${points(after)}`

/** One site's odds over the round. The last ones hold until the end. */
export const oddsLine = (snapshots: Snapshot[], site: SiteName, end: number): [t: number, share: number][] => {
  const line = snapshots.filter((s) => s.t <= end).map((s): [number, number] => [s.t, s.odds[site]!])
  return line.at(-1)![0] < end ? [...line, [end, line.at(-1)![1]]] : line
}

export interface Head {
  player: number
  xy: XY
  opacity: number
  /** Seconds since the defenders saw them. Null when this is where they really are. */
  ago: number | null
  hasSpike: boolean
  /** They just got a kill. */
  killed: boolean
  /** What they just used. */
  ability: string | null
}

export interface Scene {
  heads: Head[]
  /** Where players died, and whether it just happened. */
  fallen: { player: number; xy: XY; fresh: boolean }[]
  /** On the ground or planted. */
  spike: XY | null
  smokes: { ability: string; xy: XY; size: number }[]
}

interface Moment {
  replay: Replay
  frame: Frame
  kills: Kill[]
  /** Both teams' abilities in this round. */
  casts: AbilityUse[]
  t: number
  view: ReplayView
}

const isSoon = (t: number, since: number, seconds: number) => t >= since && t - since < seconds

/** The smokes in the air, where they probably landed. Walls are left out, because we don't know their shape. */
export function smokesAt(casts: AbilityUse[], t: number): Scene['smokes'] {
  return casts.flatMap(({ ability, t: cast, landing_estimate_xy: xy }) => {
    const smoke = SMOKES[ability]
    return xy && smoke && isSoon(t, cast + 1, smoke.seconds) ? [{ ability, xy, size: smoke.size }] : []
  })
}

/**
 * Everything on the map at one moment. For "What defenders knew" it starts from what they saw, so the real place
 * of an attacker, what they use and who has the spike never get this far.
 */
export function sceneAt({ replay, frame, kills, casts, t, view }: Moment): Scene {
  const { players, plant_time: planted } = replay
  const isPlanted = planted !== null && t >= planted
  const hidden = (player: number) => view === 'defenders' && players[player]!.side === 'attack'
  const justKilled = (player: number) => kills.some((k) => k.killer === player && isSoon(t, k.t, KILL_SECONDS))
  const justUsed = (player: number) =>
    casts.findLast((c) => c.player === players[player]!.id && isSoon(t, c.t, CAST_SECONDS))?.ability ?? null

  const heads = frame.players.flatMap(({ xy, alive, opacity }, player): Head[] =>
    alive && !hidden(player)
      ? [{ player, xy, opacity, ago: null, hasSpike: view === 'everyone' && !isPlanted && frame.carrier === player, killed: justKilled(player), ability: justUsed(player) }]
      : [],
  )
  if (view === 'defenders') {
    for (const { player, xy, ago } of knownAt(replay, t).seen) {
      if (frame.players[player]!.alive) heads.push({ player, xy, opacity: 1, ago, hasSpike: false, killed: false, ability: null })
    }
  }
  return {
    heads,
    fallen: frame.players.flatMap(({ xy, alive }, player) =>
      alive ? [] : [{ player, xy, fresh: kills.some((k) => k.victim === player && isSoon(t, k.t, KILL_SECONDS)) }],
    ),
    spike: isPlanted || (view === 'everyone' && frame.carrier === null) ? frame.spike : null,
    smokes: smokesAt(casts, t),
  }
}

/** Where the odds were updated last. */
export const snapshotAt = (snapshots: Snapshot[], t: number) => snapshots[indexAt(snapshots, t)]!
