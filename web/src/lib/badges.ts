import { overlap, touches, type Rect } from './labels.ts'

export interface Spot {
  x: number
  y: number
  radius: number
  agent: string
}

/** Free space between two badges, and between a badge and everything else, in pixels. */
const GAP = 4
/** So one agent's abilities don't fill the map. */
const PER_AGENT = 2

/**
 * Up to `most` spots that fit in the area without touching each other or something blocked, in order from top to bottom.
 * They come busiest first, and one agent gets at most two. Returns their places in the list.
 */
export function pickBadges(spots: Spot[], most: number, area: Rect, blocked: Rect[]): number[] {
  const picked: number[] = []
  const fits = ({ x, y, radius: own }: Spot) => {
    const radius = own + GAP
    const box = { x: x - radius, y: y - radius, width: 2 * radius, height: 2 * radius }
    return (
      overlap(box, area) >= box.width * box.height - 0.01 &&
      !blocked.some((rect) => touches(rect, { x, y, radius })) &&
      picked.every((k) => Math.hypot(spots[k]!.x - x, spots[k]!.y - y) >= spots[k]!.radius + radius)
    )
  }
  spots.forEach((spot, i) => {
    if (picked.length < most && picked.filter((k) => spots[k]!.agent === spot.agent).length < PER_AGENT && fits(spot)) picked.push(i)
  })
  return picked.sort((a, b) => spots[a]!.y - spots[b]!.y)
}

/** All badges are in at this share of the pause. */
const ALL_IN = 0.75

const clamp = (v: number) => Math.max(0, Math.min(1, v))

/** How visible badge i of n is, counted from the top. They come one by one in the pause, and go from the last one while leaving. Both from 0 to 1. */
export const badgeShown = (i: number, n: number, pause: number, leaving: number) =>
  leaving > 0 ? 1 - clamp(leaving * n - (n - 1 - i)) : clamp((pause / ALL_IN) * n - i)
