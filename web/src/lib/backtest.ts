import { PLAN_ROUNDS } from '../config.ts'
import type { Habits, Round, Series, Side } from '../data/types.ts'
import { kindOf, KINDS, type Kind } from './abilities.ts'
import { inRounds } from './filters.ts'
import { roundMarks } from './marks.ts'
import { inSpot, roundsOf, type Share } from './outcomes.ts'
import { PLAYER_SPOT, topSpots, type Spot } from './spots.ts'

export interface Backtest {
  side: Side
  kind: Kind
  /** Their top spot in the matches before the latest one. */
  spot: Spot
  before: Share
  /** The same spot in the latest match, which was not used to find it. */
  latest: Share
}

/** Finds top spots without the latest match, then counts how often that match had them again. */
export function backtest(habits: Habits, rounds: Round[]): { match: Series; results: Backtest[] } | null {
  const played = new Set(rounds.map((r) => r.series))
  const match = habits.series.findLast((s) => played.has(s.id))
  if (!match || played.size < 2) return null
  const results = (['defense', 'attack'] as const).flatMap((side) => {
    const old = rounds.filter((r) => r.side === side && r.series !== match.id)
    const last = rounds.filter((r) => r.side === side && r.series === match.id)
    return KINDS.filter((k) => k !== 'other').flatMap((kind): Backtest[] => {
      const share = (list: Round[], spot?: Spot) => {
        const uses = inRounds(habits.abilities, list).filter((u) => kindOf(u.ability) === kind)
        const there = spot ? uses.filter((u) => inSpot(spot, u.cast_xy)) : []
        return { uses, share: { part: roundsOf(there, list).length, whole: roundsOf(uses, list).length } }
      }
      const { uses } = share(old)
      const [spot] = topSpots(roundMarks(uses), PLAYER_SPOT, 1)
      if (!spot) return []
      const [before, latest] = [share(old, spot).share, share(last, spot).share]
      return before.whole >= PLAN_ROUNDS && latest.whole >= PLAN_ROUNDS ? [{ side, kind, spot, before, latest }] : []
    })
  })
  return results.length > 0 ? { match, results } : null
}
