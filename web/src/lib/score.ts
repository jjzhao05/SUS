import type { Round } from '../data/types.ts'
import type { Share } from './outcomes.ts'

/** When a round started, this team first. */
export interface Score {
  us: number
  them: number
}

/** The score at the start of every round. Null when an earlier round of that map is missing. Needs all of a team's rounds, before any filters. */
export function scores(rounds: Round[]): Map<string, Score | null> {
  const found = new Map<string, Score | null>()
  for (const played of Map.groupBy(rounds, (r) => `${r.series}|${r.map}`).values()) {
    let [us, them] = [0, 0]
    for (const round of played.toSorted((a, b) => a.number - b.number)) {
      found.set(round.round, us + them === round.number - 1 ? { us, them } : null)
      if (round.won) us++
      else them++
    }
  }
  return found
}

export const STANDINGS = ['Ahead', 'Tied', 'Behind'] as const
export type Standing = (typeof STANDINGS)[number]

export const standing = ({ us, them }: Score): Standing => (us > them ? 'Ahead' : us < them ? 'Behind' : 'Tied')

/** "Behind 3–6" */
export const scoreText = (score: Score | null | undefined) => (score ? `${standing(score)} ${score.us}–${score.them}` : 'Score unknown')

/** In how many rounds they did something, by the score when the round started. */
export function byScore(used: Set<string>, rounds: Round[], all: Map<string, Score | null>): { standing: Standing | null; share: Share }[] {
  const groups = Map.groupBy(rounds, (r) => {
    const score = all.get(r.round)
    return score ? standing(score) : null
  })
  return [...STANDINGS, null].flatMap((name) => {
    const here = groups.get(name) ?? []
    // Every standing has a row, but missing scores only when there are some.
    return name || here.length ? [{ standing: name, share: { part: here.filter((r) => used.has(r.round)).length, whole: here.length } }] : []
  })
}
