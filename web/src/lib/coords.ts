import { MAP_PADDING } from '../config.ts'
import type { MapInfo, MapShape, XY } from '../data/types.ts'
import { siteEntries } from './spots.ts'

export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export function grow(box: Box, points: Iterable<XY>): Box {
  let { minX, minY, maxX, maxY } = box
  for (const [x, y] of points) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return { minX, minY, maxX, maxY }
}

/** The area to draw: the walls, or the listed bounds without them, stretched to fit every site and point, plus padding. */
export function drawnArea(map: MapInfo, shape: MapShape | null, points: Iterable<XY>): Box {
  const { min, max } = map.bounds
  let box: Box = shape?.walls.length
    ? grow({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }, shape.walls.flat())
    : { minX: min.x, minY: min.y, maxX: max.x, maxY: max.y }
  box = grow(box, siteEntries(map.sites).map(([, xy]) => xy))
  box = grow(box, points)
  return {
    minX: box.minX - MAP_PADDING,
    minY: box.minY - MAP_PADDING,
    maxX: box.maxX + MAP_PADDING,
    maxY: box.maxY + MAP_PADDING,
  }
}

export interface Projection {
  width: number
  height: number
  toScreen: (xy: XY) => { x: number; y: number }
  toGame: (x: number, y: number) => XY
  /** Closed lines as an SVG path. */
  toPath: (rings: XY[][]) => string
}

/**
 * The only place game positions become screen positions.
 * Screen right is game y and screen up is game x, at the same scale. Drawing x to the right and y up would mirror the map.
 */
export function createProjection(box: Box): Projection {
  const toScreen = ([x, y]: XY) => ({ x: y - box.minY, y: box.maxX - x })
  return {
    width: box.maxY - box.minY,
    height: box.maxX - box.minX,
    toScreen,
    toGame: (x, y) => [box.maxX - y, x + box.minY],
    toPath: (rings) =>
      rings
        .map((ring) => {
          const points = ring.map(toScreen).map(({ x, y }) => `${x} ${y}`)
          return `M${points.join('L')}Z`
        })
        .join(''),
  }
}
