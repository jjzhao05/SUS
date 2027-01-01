/**
 * Builds data/export/map-shapes.json: the walls, boxes and plant zones of each map, traced from the game's own minimaps.
 * The minimaps belong to Riot Games. They and the output stay in data/, which git ignores.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { MapShapesFile, XY } from '../src/data/types.ts'
import { traceMap } from '../src/lib/traceMap.ts'
import { readPng } from './png.ts'

/** The VALORANT wiki keeps every version of each minimap. */
const WIKI = 'https://static.wikia.nocookie.net/valorant/images/'

/**
 * Riot changes maps now and then. These are the versions that the recorded positions of the players fit best, so check
 * them again when newer matches come in. Abyss, Corrode and Pearl have a newer version that most matches weren't played on.
 * The numbers turn game positions into places on the minimap. They come from valorant-api.com/v1/maps.
 */
const MAPS: Record<string, { image: string; scale: number; right: number; down: number }> = {
  abyss: { image: '5/5f/Abyss_minimap.png/revision/20251014172731', scale: 0.000081, right: 0.5, down: 0.5 },
  ascent: { image: '0/04/Ascent_minimap.png/revision/latest?cb=20250318173950', scale: 0.000070, right: 0.813895, down: 0.573242 },
  bind: { image: 'e/e6/Bind_minimap.png/revision/latest?cb=20260203205623', scale: 0.000059, right: 0.576941, down: 0.967566 },
  breeze: { image: '7/78/Breeze_minimap.png/revision/latest?cb=20260106180018', scale: 0.000070, right: 0.465123, down: 0.833078 },
  corrode: { image: '4/46/Corrode_minimap.png/revision/latest?cb=20250624201827', scale: 0.000070, right: 0.526158, down: 0.5 },
  fracture: { image: '1/18/Fracture_minimap.png/revision/latest?cb=20250430170805', scale: 0.000078, right: 0.556952, down: 1.155886 },
  haven: { image: '2/25/Haven_minimap.png/revision/latest?cb=20250402173211', scale: 0.000075, right: 1.09345, down: 0.642728 },
  icebox: { image: 'c/cf/Icebox_minimap.png/revision/latest?cb=20250415175128', scale: 0.000072, right: 0.460214, down: 0.304687 },
  lotus: { image: 'b/be/Lotus_minimap.png/revision/latest?cb=20260317170753', scale: 0.000072, right: 0.454789, down: 0.917752 },
  pearl: { image: '6/63/Pearl_minimap.png/revision/20251014172756', scale: 0.000078, right: 0.480469, down: 0.916016 },
  split: { image: 'f/ff/Split_minimap.png/revision/latest?cb=20250402173223', scale: 0.000078, right: 0.842188, down: 0.697578 },
  summit: { image: 'c/cd/Summit_minimap.png/revision/latest?cb=20260811011424', scale: 0.000075, right: 0.047401, down: 0.978891 },
  sunset: { image: '7/7b/Sunset_minimap.png/revision/latest?cb=20250415175133', scale: 0.000078, right: 0.5, down: 0.515625 },
}

const images = new URL('../../data/minimaps/', import.meta.url)
const output = new URL('../../data/export/map-shapes.json', import.meta.url)

/** Downloads a minimap once and keeps it. */
async function minimap(map: string, image: string): Promise<Buffer> {
  const file = new URL(`${map}.png`, images)
  const saved = await readFile(file).catch(() => null)
  if (saved) return saved
  const response = await fetch(`${WIKI}${image}${image.includes('?') ? '&' : '?'}format=original`)
  if (!response.ok) throw new Error(`The minimap of ${map} answered with status ${response.status}.`)
  const picture = Buffer.from(await response.arrayBuffer())
  await writeFile(file, picture)
  return picture
}

await mkdir(images, { recursive: true })
const result: MapShapesFile = { version: 3, maps: {} }
for (const [map, { image, scale, right, down }] of Object.entries(MAPS)) {
  const picture = readPng(await minimap(map, image))
  const { walls, boxes, plants } = traceMap(picture)
  // Right on the minimap is game y, and down is less of game x.
  const toGame = (rings: XY[][]) =>
    rings.map((ring) => ring.map(([x, y]): XY => [Math.round((down - y / picture.height) / scale), Math.round((x / picture.width - right) / scale)]))
  result.maps[map] = { walls: toGame(walls), boxes: toGame(boxes), plants: toGame(plants) }
  console.log(`${map}: ${walls.length} outlines, ${boxes.length} boxes and ledges, ${plants.length} plant zone outlines`)
}
await writeFile(output, JSON.stringify(result))
console.log('Wrote data/export/map-shapes.json')
