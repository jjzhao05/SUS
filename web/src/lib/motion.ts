import type { Replay, Snapshot, Track, XY } from '../data/types.ts'
import type { Router } from './route.ts'
import { distance } from './spots.ts'

/** Farther and faster than anyone runs, in game units and units a second. This is a teleport. */
const TELEPORT = { distance: 1000, speed: 1100 }
/** A player fades out before a teleport and in after it, for this long in seconds. */
const FADE = 0.25

type Point = Track['points'][number]

/** A track with the way around the walls filled in. */
export interface Path extends Track {
  /** The times of the points that a teleport starts from. */
  hops: number[]
}

export interface Place {
  xy: XY
  alive: boolean
  /** Below 1 around a teleport. */
  opacity: number
}

/** The track from the 2-second updates, for a replay without tracks. Updates can repeat old positions, so each counts from when it was new. */
function trackFromSnapshots(snapshots: Snapshot[], player: number): Track {
  const track: Track = { points: [], down: [] }
  for (const { t, position_age = 0, xy, health } of snapshots) {
    const alive = health[player]! > 0
    const last = track.down.at(-1)
    const wasDown = last !== undefined && last[1] === null
    if (wasDown && !alive) continue
    if (wasDown) last[1] = t
    if (!alive) track.down.push([t, null])
    const at = Math.max(0, Math.round((t - position_age) * 10) / 10)
    if (track.points.length === 0 || at > track.points.at(-1)![0]) track.points.push([at, ...xy[player]!])
  }
  return track
}

const xyOf = (p: Point): XY => [p[1], p[2]]

/** Fills in the way around the walls between real positions, and finds teleports. The real positions stay as they are. */
export function pathOf({ points: all, down }: Track, router: Router | null): Path {
  // A few events arrive late, with older positions.
  const points = all.filter((p, i) => all.slice(0, i).every((q) => q[0] < p[0]))
  const filled: Point[] = points.slice(0, 1)
  const hops: number[] = []
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!]
    const seconds = b[0] - a[0]
    const straight = distance(xyOf(a), xyOf(b))
    const way = (straight > 0 && router?.route(xyOf(a), xyOf(b))) || [xyOf(a), xyOf(b)]
    const parts = way.slice(1).map((xy, k) => distance(way[k]!, xy))
    const length = parts.reduce((n, part) => n + part, 0)
    if (straight > TELEPORT.distance && length / seconds > TELEPORT.speed) hops.push(a[0])
    // Short steps through a thin wall are recording noise, or a jump.
    else if (length / seconds <= TELEPORT.speed) {
      let gone = 0
      for (let k = 1; k < way.length - 1; k++) {
        gone += parts[k - 1]!
        const t = a[0] + (gone / length) * seconds
        if (t > filled.at(-1)![0] && t < b[0]) filled.push([t, ...way[k]!])
      }
    }
    filled.push(b)
  }
  return { points: filled, down, hops }
}

/** One path per player, in the order of the replay's players. */
export function pathsOf({ tracks, players, snapshots }: Pick<Replay, 'tracks' | 'players' | 'snapshots'>, router: Router | null): Path[] {
  return players.map(({ id }, i) => {
    const track = tracks?.players[id]
    const updates = trackFromSnapshots(snapshots, i)
    if (!track || track.points.length === 0) return pathOf(updates, router)
    // The events miss a few deaths that the updates have.
    return pathOf(track.down.length > 0 ? track : { points: track.points, down: updates.down }, router)
  })
}

/** Speed along one axis at a point. It never makes a player overshoot the next point. */
function speedAt({ points, hops }: Path, i: number, axis: 1 | 2): number {
  const [before, at, after] = [points[i - 1], points[i], points[i + 1]]
  if (!before || !at || !after || hops.includes(before[0]) || hops.includes(at[0])) return 0
  const [h0, h1] = [at[0] - before[0], after[0] - at[0]]
  const [v0, v1] = [(at[axis] - before[axis]) / h0, (after[axis] - at[axis]) / h1]
  if (v0 * v1 <= 0) return 0
  return (3 * (h0 + h1)) / ((2 * h1 + h0) / v0 + (h1 + 2 * h0) / v1)
}

/** Where a player is at a moment. Goes through every point, and moves smoothly from one to the next. */
export function placeAt(path: Path, t: number): Place {
  const { points, down, hops } = path
  const fallen = down.find(([from, to]) => t >= from && (to === null || t < to))
  const time = fallen ? fallen[0] : t
  const i = Math.max(0, points.findLastIndex((p) => p[0] <= time))
  const [a, b] = [points[i]!, points[i + 1]]
  const alive = !fallen
  if (!b || time <= a[0]) return { xy: xyOf(a), alive, opacity: 1 }
  const h = b[0] - a[0]
  const s = (time - a[0]) / h
  if (hops.includes(a[0])) {
    return { xy: xyOf(s < 0.5 ? a : b), alive, opacity: Math.min(1, (Math.abs(s - 0.5) * h) / Math.min(FADE, h / 2)) }
  }
  const along = (axis: 1 | 2) => {
    const [from, to] = [speedAt(path, i, axis), speedAt(path, i + 1, axis)]
    return a[axis] * (1 + 2 * s) * (1 - s) ** 2 + from * h * s * (1 - s) ** 2 + b[axis] * s * s * (3 - 2 * s) + to * h * s * s * (s - 1)
  }
  return { xy: [along(1), along(2)], alive, opacity: 1 }
}
