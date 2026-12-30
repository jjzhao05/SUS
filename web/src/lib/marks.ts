import { FACING_LENGTH, MAP_REACH } from '../config.ts'
import type { AbilityUse, OperatorEntry, OperatorHit, OperatorTargetsFile, XY } from '../data/types.ts'

/** A position, plus what it counts towards. Marks with the same unit in the same place count once. */
export interface Mark {
  xy: XY
  unit: string
}

/** Every cast counts. */
export const castMarks = (uses: AbilityUse[]): Mark[] => uses.map((use, i) => ({ xy: use.cast_xy, unit: String(i) }))

/** For the spot list: each round counts once per spot, however many were used there. */
export const roundMarks = (uses: AbilityUse[]): Mark[] => uses.map((use) => ({ xy: use.cast_xy, unit: use.round }))

/** A line from where the player stood, pointing the way they faced. It does not show where the ability landed. */
export const facingLines = (uses: AbilityUse[]): [from: XY, to: XY][] =>
  uses.flatMap(({ cast_xy: [x, y], aim }): [XY, XY][] => {
    const size = aim ? Math.hypot(...aim) : 0
    if (!aim || size === 0) return []
    return [[[x, y], [x + (aim[0] / size) * FACING_LENGTH, y + (aim[1] / size) * FACING_LENGTH]]]
  })

/** Only rounds the player started with the Operator have positions we can use. */
export const startedWith = (entries: OperatorEntry[]) => entries.filter((e) => e.had_at_start)

function positionMarks(entries: OperatorEntry[], unit: (entry: OperatorEntry) => string): Mark[] {
  return startedWith(entries).flatMap((e) =>
    e.positions.map(([, x, y]): Mark => ({ xy: [x, y], unit: unit(e) })),
  )
}

/** For the heatmap: each player counts once per round in the same place. */
export const operatorHeatMarks = (entries: OperatorEntry[]) => positionMarks(entries, (e) => `${e.round}|${e.player}`)

/** For the spot list: each round counts once per spot, even with two Operators. */
export const operatorRoundMarks = (entries: OperatorEntry[]) => positionMarks(entries, (e) => e.round)

export const operatorRounds = (entries: OperatorEntry[]) => new Set(startedWith(entries).map((e) => e.round)).size

export interface Hits {
  hits: OperatorHit[]
  kills: number
}

/** Hit times in the team files are rounded to a tenth of a second. */
const SAME_TIME = 0.06

const onMap = (xy: XY) => xy.every((v) => Math.abs(v) < MAP_REACH)

function targetPosition(round: string, hit: OperatorHit, targets: OperatorTargetsFile): XY | undefined {
  const found = targets.rounds[round]?.find(([target, t]) => target === hit.target && Math.abs(t - hit.t) <= SAME_TIME)
  return found && onMap([found[2], found[3]]) ? [found[2], found[3]] : undefined
}

export function operatorHits(entries: OperatorEntry[], targets: OperatorTargetsFile | null = null): Hits {
  const hits = entries.flatMap((e) =>
    e.shots.filter((hit) => onMap(hit.xy)).map((hit) => {
      if (hit.target_xy) return onMap(hit.target_xy) ? hit : { ...hit, target_xy: undefined }
      const target_xy = targets ? targetPosition(e.round, hit, targets) : undefined
      return target_xy ? { ...hit, target_xy } : hit
    }),
  )
  return {
    hits,
    kills: hits.filter((h) => h.kill).length,
  }
}
