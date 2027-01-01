import type { XY } from '../data/types.ts'

export interface Teleporter {
  /** From the way in to the way out. The line runs around the map, so it doesn't look like a path to walk. */
  line: XY[]
  /** The middle of the arrows at both ends, and the way they point as a step in game units. */
  arrows: { xy: XY; to: XY }[]
}

const LEFT: XY = [0, -1]

/** Only Bind has them. The one on A leads to B Exit and the one on B to A Exit, and the players' positions in the replays agree. */
const TELEPORTERS: Record<string, Teleporter[]> = {
  bind: [
    {
      line: [[9480, 50], [9480, -580], [8940, -580], [8940, -990]],
      arrows: [{ xy: [9480, 220], to: LEFT }, { xy: [8940, -1180], to: LEFT }],
    },
    {
      line: [[9080, -7800], [9080, -8170], [4150, -8170], [4150, 6840], [7670, 6840], [7670, 6530]],
      arrows: [{ xy: [9080, -7610], to: LEFT }, { xy: [7670, 6360], to: LEFT }],
    },
  ],
}

export const teleportersOn = (map: string): Teleporter[] => TELEPORTERS[map] ?? []

/** Everything that has to fit on the drawn map. */
export const teleporterPoints = (map: string): XY[] => teleportersOn(map).flatMap(({ line, arrows }) => [...line, ...arrows.map(({ xy }) => xy)])

const WIDE = 130
const LONG = 130
/** An arrow fits in a circle this big, in game units. */
export const ARROW = 185

/** An arrow head with a notch at the back, as a closed line in game positions. */
export function arrowHead({ xy: [x, y], to: [dx, dy] }: Teleporter['arrows'][number]): XY[] {
  const at = (along: number, side: number): XY => [x + dx * along - dy * side, y + dy * along + dx * side]
  return [at(LONG, 0), at(0, WIDE), at(-LONG, WIDE), at(0, 0), at(-LONG, -WIDE), at(0, -WIDE)]
}
