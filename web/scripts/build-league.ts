/**
 * Builds data/export/league/<map>.json: what every team did on a map, to compare one team with the rest.
 * Reads the team files from habits.py and build-events.ts, and positions from data/processed.
 * The output comes from licensed match data. It stays in data/, which git ignores.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import type { ExtrasFile, LeagueFile, OperatorEntry, SiteName } from '../src/data/types.ts'
import { kindOf } from '../src/lib/abilities.ts'
import { withExtras, type TeamFile } from '../src/lib/extras.ts'
import { readNpz } from './npz.ts'

const data = new URL('../../data/', import.meta.url)
const SITES: SiteName[] = ['A', 'B', 'C']
const PHASES = ['before', 'during', 'after']
/** Positions are kept to this many units, which makes the files smaller. */
const ROUNDING = 10

/** Size of one square when deciding whose ground it is, in game units. */
const GROUND_STEP = 500
/** Only this early in the round, in seconds. Later the attackers are on the sites. */
const GROUND_UNTIL = 30
/** Fewer records than this around a square say nothing. */
const GROUND_LEAST = 200

const maps = new Map<string, LeagueFile & { index: Map<string, number> }>()
const mapFile = (map: string) => {
  const known = maps.get(map)
  if (known) return known
  const file: LeagueFile & { index: Map<string, number> } = { version: 1, teams: [], rounds: [], abilities: [], uses: [], operator: [], odin: [], ground: { step: GROUND_STEP, cells: [] }, index: new Map() }
  maps.set(map, file)
  return file
}
const place = (list: string[], value: string) => (list.includes(value) ? list.indexOf(value) : list.push(value) - 1)

const teams = (await readdir(new URL('export/habits/', data)).catch(() => [])).filter((f) => f.endsWith('.json')).sort()
if (teams.length === 0) {
  console.error('No team files in data/export/habits. Create them first; see web/README.md.')
  process.exit(1)
}
const json = async <T>(path: string) => JSON.parse(await readFile(new URL(path, data), 'utf8')) as T
for (const name of teams) {
  const extras = await json<ExtrasFile>(`export/extras/${name}`).catch(() => null)
  if (!extras) {
    console.error(`No extras for ${name}. Run "npm run events" first.`)
    process.exit(1)
  }
  const team = withExtras(await json<TeamFile>(`export/habits/${name}`), extras)
  for (const r of team.rounds) {
    const file = mapFile(r.map)
    const site = r.attack_site ? SITES.indexOf(r.attack_site) : -1
    file.index.set(r.round, file.rounds.push([place(file.teams, team.team), r.side === 'attack' ? 0 : 1, site, r.won ? 1 : 0]) - 1)
  }
  for (const use of team.abilities) {
    if (kindOf(use.ability) === 'other') continue
    const file = mapFile(use.map)
    const [x, y] = use.cast_xy.map((v) => Math.round(v / ROUNDING)) as [number, number]
    file.uses.push(file.index.get(use.round)!, place(file.abilities, use.ability), PHASES.indexOf(use.phase), x, y)
  }
  const follow = (entries: OperatorEntry[], weapon: 'operator' | 'odin') => {
    for (const { had_at_start, map, round, positions } of entries) {
      if (!had_at_start) continue
      const file = mapFile(map)
      for (const [t, x, y] of positions) file[weapon].push(file.index.get(round)!, t, Math.round(x / ROUNDING), Math.round(y / ROUNDING))
    }
  }
  follow(team.operators, 'operator')
  follow(team.odin, 'odin')
}

/** For each square: how often attackers and defenders were there early in a round. */
const presence = new Map<string, Map<string, [attackers: number, defenders: number]>>()
const NAMES = ['map', 'start', 'n_steps', 'step_time', 'step_xy', 'step_health']
const matches = (await readdir(new URL('processed/', data))).filter((f) => f.endsWith('.npz'))
for (const name of matches) {
  const z = readNpz(await readFile(new URL(`processed/${name}`, data)), NAMES)
  const [start, steps, time, xy, health] = NAMES.slice(1).map((n) => z[n]!.data as ArrayLike<number>)
  const players = z.step_xy!.shape[1]!
  ;(z.map!.data as string[]).forEach((map, r) => {
    const squares = presence.get(map) ?? new Map<string, [number, number]>()
    presence.set(map, squares)
    for (let s = start![r]!; s < start![r]! + steps![r]! && time![s]! <= GROUND_UNTIL; s++) {
      for (let p = 0; p < players; p++) {
        const at = s * players + p
        const [x, y] = [xy![at * 2]!, xy![at * 2 + 1]!]
        if (!(health![at]! > 0) || Number.isNaN(x)) continue
        const key = `${Math.floor(x / GROUND_STEP)},${Math.floor(y / GROUND_STEP)}`
        const square = squares.get(key) ?? [0, 0]
        square[p < players / 2 ? 0 : 1]++
        squares.set(key, square)
      }
    }
  })
}

await mkdir(new URL('export/league/', data), { recursive: true })
for (const [map, { index: _, ...file }] of maps) {
  const squares = presence.get(map) ?? new Map<string, [number, number]>()
  for (const key of squares.keys()) {
    const [ix, iy] = key.split(',').map(Number) as [number, number]
    let [attackers, defenders] = [0, 0]
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const near = squares.get(`${ix + dx},${iy + dy}`)
        attackers += near?.[0] ?? 0
        defenders += near?.[1] ?? 0
      }
    }
    if (attackers + defenders >= GROUND_LEAST) file.ground.cells.push([ix, iy, attackers > defenders ? 1 : 0])
  }
  await writeFile(new URL(`export/league/${map}.json`, data), JSON.stringify(file satisfies LeagueFile))
  console.log(`${map}: ${file.teams.length} teams, ${file.rounds.length} rounds, ${file.uses.length / 5} uses`)
}
