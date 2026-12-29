/**
 * Builds data/export/map-shapes.json: the walls and plant zones of each map, traced from where players
 * walked and planted in every match. No game artwork is used.
 * The output comes from licensed match data. It stays in data/, which git ignores.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import type { MapShapesFile, XY } from '../src/data/types.ts'
import { createGrid, type Grid } from '../src/lib/outline.ts'
import { traceMap, type Recorded } from '../src/lib/traceMap.ts'
import { readNpz } from './npz.ts'

/** Size of one grid square, in game units. */
const CELL = 25
/** Squares per side. Maps lie within 25,000 units of the origin. */
const SIZE = 2000
/** Moves longer than this between two records are a teleport or a gap. */
const LONGEST_MOVE = 600
/** Below this many records on a map, walls can't be told from places nobody happened to go. */
const SPARSE_VISITS = 50_000

const input = new URL('../../data/processed/', import.meta.url)
const output = new URL('../../data/export/map-shapes.json', import.meta.url)

const files = (await readdir(input).catch(() => [])).filter((name) => name.endsWith('.npz'))
if (files.length === 0) {
  console.error('No files in data/processed. Create them first; see web/README.md.')
  process.exit(1)
}

const maps = new Map<string, Recorded>()
const cell = (v: number) => Math.floor(v / CELL) + SIZE / 2
function add(grid: Grid, x: number, y: number) {
  const [ix, iy] = [cell(x), cell(y)]
  if (ix >= 0 && iy >= 0 && ix < SIZE && iy < SIZE) grid.data[ix * SIZE + iy]!++
}

const NAMES = ['map', 'start', 'n_steps', 'plant_xy', 'step_xy', 'step_health']
for (const name of files) {
  const z = readNpz(await readFile(new URL(name, input)), NAMES)
  const [start, steps, plant, xy, health] = NAMES.slice(1).map((n) => z[n]!.data as ArrayLike<number>) as [
    ArrayLike<number>, ArrayLike<number>, ArrayLike<number>, ArrayLike<number>, ArrayLike<number>,
  ]
  const players = z.step_xy!.shape[1]!
  ;(z.map!.data as string[]).forEach((map, r) => {
    const recorded = maps.get(map) ?? { visits: createGrid(SIZE, SIZE), paths: createGrid(SIZE, SIZE), plants: createGrid(SIZE, SIZE) }
    maps.set(map, recorded)
    if (!Number.isNaN(plant[r * 2]!)) add(recorded.plants, plant[r * 2]!, plant[r * 2 + 1]!)
    for (let s = start[r]!; s < start[r]! + steps[r]!; s++) {
      for (let p = s * players; p < (s + 1) * players; p++) {
        if (!(health[p]! > 0)) continue
        const [x, y] = [xy[p * 2]!, xy[p * 2 + 1]!]
        const before = p - players
        if (s === start[r]! || !(health[before]! > 0)) {
          add(recorded.visits, x, y)
          continue
        }
        const [ax, ay] = [xy[before * 2]!, xy[before * 2 + 1]!]
        const move = Math.hypot(x - ax, y - ay)
        // Records without movement only repeat the last position.
        if (!(move > 0)) continue
        add(recorded.visits, x, y)
        if (move >= LONGEST_MOVE) continue
        const parts = Math.ceil(move / CELL)
        for (let i = 0; i <= parts; i++) add(recorded.paths, ax + ((x - ax) * i) / parts, ay + ((y - ay) * i) / parts)
      }
    }
  })
}

/** Space around the map, so shapes at the edge can still grow. */
const MARGIN = 20
/** Cuts all layers to the part of the grid that has records. */
function crop(recorded: Recorded): { cut: Recorded; x0: number; y0: number } {
  let [x0, x1, y0, y1] = [SIZE, 0, SIZE, 0]
  recorded.visits.data.forEach((n, i) => {
    if (!n) return
    const [x, y] = [Math.floor(i / SIZE), i % SIZE]
    ;[x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)]
  })
  ;[x0, y0] = [Math.max(0, x0 - MARGIN), Math.max(0, y0 - MARGIN)]
  ;[x1, y1] = [Math.min(SIZE, x1 + MARGIN), Math.min(SIZE, y1 + MARGIN)]
  const cut = (from: Grid) => {
    const to = createGrid(x1 - x0, y1 - y0)
    for (let x = x0; x < x1; x++) to.data.set(from.data.subarray(x * SIZE + y0, x * SIZE + y1), (x - x0) * to.ny)
    return to
  }
  return { cut: { visits: cut(recorded.visits), paths: cut(recorded.paths), plants: cut(recorded.plants) }, x0, y0 }
}

const result: MapShapesFile = { version: 3, maps: {} }
for (const [map, recorded] of [...maps].sort(([a], [b]) => a.localeCompare(b))) {
  const { cut, x0, y0 } = crop(recorded)
  const total = cut.visits.data.reduce((sum, n) => sum + n, 0)
  const sparse = total < SPARSE_VISITS
  const { walls, boxes, plants } = traceMap(cut, sparse)
  const toGame = (rings: XY[][]) =>
    rings.map((ring) =>
      ring.map(([x, y]): XY => [Math.round((x + x0 - SIZE / 2) * CELL), Math.round((y + y0 - SIZE / 2) * CELL)]),
    )
  result.maps[map] = { walls: toGame(walls), boxes: toGame(boxes), plants: toGame(plants), sparse }
  console.log(
    `${map}: ${total} records, ${walls.length} outlines, ${boxes.length} boxes, ${plants.length} plant zones` +
      (sparse ? ' - little data, shape is incomplete' : ''),
  )
}
await writeFile(output, JSON.stringify(result))
console.log(`Read ${files.length} matches, wrote data/export/map-shapes.json`)
