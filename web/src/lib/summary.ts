import { FAVORITE_SHARE } from '../config.ts'
import { outOf, percent } from './stats.ts'
import type { Spot } from './spots.ts'

export interface SummaryInput {
  /** What the top spot is, such as "Testers' favorite Operator spot". */
  favorite: string
  /** "on attack" */
  side: string
  spots: (Spot & { label: string })[]
  total: number
  /** "uses" or "rounds" */
  unit: string
  /** Whether each unit counts for one spot at most. Only then can the spots be added up. */
  countedOnce: boolean
}

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** "A", "A and B" or "A, B and C". Two spots can share a closest location, so names are listed once. */
function listNames(spots: SummaryInput['spots']): string {
  const names = [...new Set(spots.map((s) => s.label))]
  const last = names.pop()
  return names.length > 0 ? `${names.join(', ')} and ${last}` : `${last}`
}

/** What they do most, in a sentence or two. It only calls a spot a favorite when the numbers support that. */
export function takeaway({ favorite, side, spots, total, unit, countedOnce }: SummaryInput): string | null {
  const [top] = spots
  if (!top || total <= 0) return null
  const start = upperFirst(side)
  const share = (n: number) => `${outOf(n, total)} ${unit} (${percent(n, total)})`
  const tied = spots.filter((s) => s.count === top.count)
  const isFavorite = top.count / total >= FAVORITE_SHARE
  if (!isFavorite && countedOnce && spots.length > 1) {
    const together = spots.reduce((sum, s) => sum + s.count, 0)
    return `${start}, their top spots are ${listNames(spots)}. Together that's ${share(together)}.`
  }
  if (tied.length > 1) return `${start}, their top spots are tied: ${listNames(tied)}, each with ${share(top.count)}.`
  return `${start}, ${isFavorite ? favorite : 'their busiest spot'} is ${top.label}: ${share(top.count)}.`
}
