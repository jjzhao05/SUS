/** Small pixel pictures for the five steps. The map in them is invented: it is not a real map and shows no data. */
export const THUMB_WIDTH = 200
export const THUMB_HEIGHT = 120

type Point = [x: number, y: number]

const NIGHT = '#16293c'
const NIGHT_LIGHT = '#1e3a56'
const FLOOR = '#4c6379'
const PLANT = '#6f879d'
const WALL = '#cfdce8'
const INK = '#0f2233'
const STEEL = '#3d6a94'
const SKY = '#4daae9'
const SKY_PALE = '#cfe9f8'
const PAPER = '#f4f9fd'
const GRAY = '#a9bccd'
const WHITE = '#ffffff'
const CORAL = '#f56b6b'
const HEAT = ['#8a2a45', '#bd4259', '#f56b6b', '#ffa78f', '#ffe9dc']

/** Which pixels turn on first when two colors blend. */
const DITHER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

class Picture {
  readonly pixels = new Uint8ClampedArray(THUMB_WIDTH * THUMB_HEIGHT * 4)

  /** Colors every pixel the function gives a color for. */
  paint(color: (x: number, y: number) => string | null | false) {
    for (let y = 0; y < THUMB_HEIGHT; y++) {
      for (let x = 0; x < THUMB_WIDTH; x++) {
        const hex = color(x, y)
        if (!hex) continue
        const n = Number.parseInt(hex.slice(1), 16)
        this.pixels.set([n >> 16, (n >> 8) & 255, n & 255, 255], (y * THUMB_WIDTH + x) * 4)
      }
    }
  }
  rect(left: number, top: number, width: number, height: number, color: string, corner = 0) {
    this.paint((x, y) => {
      const dx = Math.min(x - left, left + width - 1 - x)
      const dy = Math.min(y - top, top + height - 1 - y)
      return dx >= 0 && dy >= 0 && dx + dy >= corner && color
    })
  }
  disc(cx: number, cy: number, radius: number, color: string) {
    this.paint((x, y) => Math.hypot(x - cx, y - cy) <= radius && color)
  }
  polygon(points: Point[], color: string) {
    this.paint((x, y) => inside(points, x + 0.5, y + 0.5) && color)
  }
  line(points: Point[], width: number, color: string, dash = 0) {
    this.paint((x, y) => {
      let before = 0
      for (let i = 1; i < points.length; i++) {
        const [ax, ay] = points[i - 1]!
        const [bx, by] = points[i]!
        const length = Math.hypot(bx - ax, by - ay)
        const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length ** 2))
        const near = Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) <= width / 2
        if (near && (!dash || (before + t * length) % (2 * dash) < dash)) return color
        before += length
      }
      return null
    })
  }
}

function inside(points: Point[], x: number, y: number): boolean {
  let result = false
  points.forEach(([ax, ay], i) => {
    const [bx, by] = points[(i + 1) % points.length]!
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) result = !result
  })
  return result
}

const OUTSIDE: Point[] = [
  [24, 30], [62, 30], [62, 20], [86, 20], [94, 12], [110, 12], [118, 20], [142, 20], [142, 28], [176, 28], [176, 62],
  [168, 70], [168, 96], [130, 96], [122, 108], [82, 108], [74, 98], [38, 98], [30, 88], [30, 66], [24, 60],
]
const BLOCKS: Point[][] = [
  [[70, 34], [92, 34], [92, 52], [80, 60], [70, 60]],
  [[106, 28], [130, 28], [130, 50], [114, 50], [106, 44]],
  [[42, 68], [64, 68], [64, 84], [48, 84], [42, 78]],
  [[80, 72], [104, 64], [104, 92], [88, 92], [80, 86]],
  [[118, 64], [152, 64], [152, 80], [138, 84], [118, 84]],
]
const SITES: Point[][] = [
  [[34, 38], [58, 38], [58, 58], [34, 58]],
  [[144, 36], [168, 36], [168, 54], [150, 54], [144, 48]],
]
const onFloor = (x: number, y: number) => inside(OUTSIDE, x + 0.5, y + 0.5) && !BLOCKS.some((b) => inside(b, x + 0.5, y + 0.5))

function drawMap(p: Picture) {
  p.paint((x, y) => (x % 20 === 0 || y % 20 === 0 ? NIGHT_LIGHT : NIGHT))
  p.paint((x, y) => {
    if (!onFloor(x, y)) return null
    const edge = !onFloor(x - 1, y) || !onFloor(x + 1, y) || !onFloor(x, y - 1) || !onFloor(x, y + 1)
    return edge ? WALL : SITES.some((s) => inside(s, x + 0.5, y + 0.5)) ? PLANT : FLOOR
  })
}

function player(p: Picture, x: number, y: number, color: string) {
  p.disc(x, y, 4.3, INK)
  p.disc(x, y, 3.2, color)
  p.rect(x - 1, y - 2, 2, 1, WHITE)
}

function crest(p: Picture, x: number, y: number, color: string, light: string) {
  const shield = (g: number): Point[] => [
    [x - 7 - g, y - 8 - g], [x + 7 + g, y - 8 - g], [x + 7 + g, y + 2], [x, y + 9 + g], [x - 7 - g, y + 2],
  ]
  p.polygon(shield(1), INK)
  p.polygon(shield(0), color)
  p.polygon([[x - 7, y - 8], [x, y - 8], [x, y + 9], [x - 7, y + 2]], light)
}

function pickOpponent(p: Picture) {
  // Sky in dithered bands, with clouds.
  p.paint((x, y) => (y / 7 > DITHER[(y % 4) * 4 + (x % 4)]! ? SKY_PALE : SKY))
  for (const [cx, cy] of [[22, 30], [182, 22], [178, 92]] as const) {
    p.disc(cx, cy, 8, WHITE)
    p.disc(cx + 9, cy + 2, 6, WHITE)
    p.disc(cx - 9, cy + 3, 5, WHITE)
    p.rect(cx - 13, cy + 3, 28, 6, WHITE, 2)
  }
  p.rect(39, 13, 128, 98, STEEL, 2)
  p.rect(36, 10, 128, 98, INK, 2)
  p.rect(38, 12, 124, 94, PAPER, 1)
  p.rect(44, 18, 112, 15, STEEL, 1)
  p.rect(46, 20, 108, 11, WHITE)
  p.disc(53, 25, 3.5, STEEL)
  p.disc(53, 25, 1.8, WHITE)
  p.line([[56, 28], [58, 30]], 1.5, STEEL)
  p.rect(63, 24, 34, 3, GRAY)
  const rows = [[CORAL, '#ffa78f', 44, 26], [STEEL, SKY, 56, 32], ['#4a8f7b', '#7cc2ab', 38, 22]] as const
  rows.forEach(([color, light, name, detail], i) => {
    const y = 37 + i * 23
    p.rect(44, y, 112, 21, i === 1 ? SKY_PALE : WHITE, 1)
    if (i === 1) p.paint((x, py) => x >= 44 && x < 156 && py >= y && py < y + 21 && (x < 46 || x > 153 || py < y + 2 || py > y + 18) && STEEL)
    crest(p, 58, y + 10, color, light)
    p.rect(72, y + 6, name, 4, INK)
    p.rect(72, y + 13, detail, 2, GRAY)
  })
  const cursor: Point[] = [[138, 66], [138, 88], [143, 83], [153, 82]]
  p.polygon(cursor, WHITE)
  p.line([...cursor, cursor[0]!], 1.8, INK)
}

function habits(p: Picture) {
  drawMap(p)
  const spots = [[50, 50, 15, 1], [99, 56, 10, 0.7], [156, 46, 13, 0.95], [112, 98, 12, 0.5], [160, 84, 9, 0.5], [36, 82, 8, 0.45]]
  p.paint((x, y) => {
    if (!onFloor(x, y) || !onFloor(x - 1, y) || !onFloor(x + 1, y) || !onFloor(x, y - 1) || !onFloor(x, y + 1)) return null
    const heat = spots.reduce((sum, [cx, cy, r, w]) => sum + w! * Math.exp(-((x - cx!) ** 2 + (y - cy!) ** 2) / (r! * r!)), 0)
    const level = heat * 6 - 1 + (DITHER[(y % 4) * 4 + (x % 4)]! / 16 - 0.5) * 0.7
    return level > 0 && HEAT[Math.min(4, Math.floor(level))]!
  })
  for (const [cx, cy, r] of [[50, 50, 17], [156, 46, 15]] as const) {
    p.paint((x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) < 0.8 && WHITE)
  }
}

function prediction(p: Picture) {
  drawMap(p)
  const [cx, cy] = [156, 45]
  p.paint((x, y) => {
    const away = Math.hypot(x - cx, y - cy)
    return onFloor(x, y) && (away < 11 ? CORAL : Math.abs(away - 15) < 1 && CORAL)
  })
  const route: Point[] = [[104, 101], [111, 92], [111, 57], [136, 57], [147, 50]]
  p.line(route, 7, INK)
  p.line(route, 3.4, WHITE, 5)
  p.polygon([[138, 47], [157, 43], [148, 60]], INK)
  p.polygon([[141, 49], [154, 45], [148, 57]], WHITE)
  for (const [x, y] of [[90, 101], [98, 104], [106, 101], [114, 104], [122, 99]] as const) player(p, x, y, SKY)
}

function replay(p: Picture) {
  drawMap(p)
  p.line([[50, 90], [36, 82], [36, 62], [44, 50]], 1.6, SKY, 3)
  p.line([[72, 92], [72, 66], [62, 50]], 1.6, SKY, 3)
  p.line([[100, 24], [99, 50], [92, 58]], 1.6, CORAL, 3)
  for (const [x, y] of [[44, 50], [62, 52]] as const) player(p, x, y, SKY)
  for (const [x, y] of [[92, 58], [150, 45], [40, 35]] as const) player(p, x, y, CORAL)
  p.rect(0, 88, 200, 32, INK)
  p.rect(0, 87, 200, 1, STEEL)
  p.disc(20, 104, 10, WHITE)
  p.polygon([[17, 98], [17, 110], [27, 104]], INK)
  p.rect(40, 102, 146, 4, STEEL, 1)
  p.rect(40, 102, 82, 4, SKY, 1)
  for (const x of [66, 98, 150]) p.rect(x, 97, 2, 3, CORAL)
  p.disc(122, 104, 5.4, INK)
  p.disc(122, 104, 4.2, WHITE)
}

function gamePlan(p: Picture) {
  p.paint((x, y) => (y > 92 ? ((y - 92) % 9 === 0 ? '#234464' : '#294f73') : (x + y) % 24 === 0 ? NIGHT_LIGHT : NIGHT))
  p.rect(58, 11, 92, 106, INK, 2)
  p.rect(54, 7, 92, 106, STEEL, 2)
  p.rect(58, 13, 84, 96, PAPER)
  p.rect(84, 3, 32, 11, INK, 2)
  p.rect(86, 5, 28, 7, GRAY, 1)
  p.rect(64, 20, 46, 5, INK)
  p.rect(64, 28, 30, 2, GRAY)
  // A small copy of the map.
  p.rect(64, 34, 72, 32, NIGHT)
  p.paint((x, y) => {
    const [mx, my] = [(x - 71) * 3.4, (y - 32) * 3.4]
    if (x < 64 || x > 135 || y < 34 || y > 65 || !onFloor(mx, my)) return null
    return SITES.some((s) => inside(s, mx, my)) ? CORAL : PLANT
  })
  for (const [i, width] of [44, 52, 38].entries()) {
    const y = 72 + i * 12
    p.rect(64, y, 8, 8, STEEL)
    p.rect(65, y + 1, 6, 6, WHITE)
    if (i < 2) p.line([[66, y + 4], [68, y + 6], [73, y]], 1.6, CORAL)
    p.rect(78, y + 1, width, 2, INK)
    p.rect(78, y + 5, width - 14, 2, GRAY)
  }
  // Pencil
  p.line([[134, 104], [170, 62]], 9, INK)
  p.line([[137, 100], [166, 66]], 6, CORAL)
  p.line([[137, 98], [165, 65]], 1.5, '#ffa78f')
  p.line([[166, 66], [169, 62.5]], 6, GRAY)
  p.polygon([[126, 112], [132, 98], [141, 106]], INK)
  p.polygon([[130, 107], [133, 101], [138, 105]], '#ffe9dc')
}

const PICTURES = [pickOpponent, habits, prediction, replay, gamePlan]

/** The colors of every pixel, row by row, as red, green, blue and opacity. */
export function drawThumbnail(step: number): Uint8ClampedArray {
  const picture = new Picture()
  PICTURES[step]?.(picture)
  return picture.pixels
}
