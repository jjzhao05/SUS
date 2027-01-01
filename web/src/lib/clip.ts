import type { Side, XY } from '../data/types.ts'
import { placeAt, type Path } from './motion.ts'
import { distance } from './spots.ts'

/** Closer to the middle of a site than this counts as on it, in game units. */
const ON_SITE = 1500
/** Faster than this looks like a jump, in units a second. */
const TOO_FAST = 900
/** Worth more than any way someone can run in a few seconds. */
const ARRIVES = 10000
const STEP = 0.1
/** Seconds between the starts that are tried. */
const TRY = 0.5

/** When the calmest few seconds start in which attackers walk onto a site: without teleports, deaths or jumps if there are any like that. */
export function siteEntry(players: { side: Side; path: Path }[], site: XY | null, end: number, seconds: number): number {
  let best = { start: 0, score: -Infinity }
  for (let start = 0; start === 0 || start + seconds <= end; start += TRY) {
    let score = 0
    for (const { side, path } of players) {
      const first = placeAt(path, start)
      let last = first
      let fastest = 0
      for (let k = 1; k <= Math.round(seconds / STEP); k++) {
        const now = placeAt(path, start + k * STEP)
        fastest = Math.max(fastest, distance(now.xy, last.xy) / STEP)
        last = now
      }
      if (first.alive && path.hops.some((t) => t > start - 2 && t < start + seconds)) score -= 1e7
      if (first.alive !== last.alive) score -= 1e6
      if (fastest > TOO_FAST) score -= 1e5
      if (!site || side !== 'attack' || !first.alive) continue
      const [from, to] = [distance(first.xy, site), distance(last.xy, site)]
      score += from - to + (from > ON_SITE && to <= ON_SITE ? ARRIVES : 0)
    }
    if (score > best.score) best = { start, score }
  }
  return best.start
}
