/**
 * Adds what the team files leave out, straight from the match events:
 * - operator-targets.json: where players stood when an Operator shot hit them
 * - tracks/<round>.json: where everyone was at every event of the rounds that have a replay
 * - extras/<team>.json: setups placed before the round, everything after the spike plant, the Odin, patches and agents
 * The output comes from licensed match data. It stays in data/, which git ignores.
 */
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { createZstdDecompress } from 'node:zlib'
import type { ExtrasFile, OperatorTargetsFile, ReplayList, Track, TracksFile, XY } from '../src/data/types.ts'
import { MAP_REACH } from '../src/config.ts'
import { SETUP_LIMIT } from '../src/lib/abilities.ts'

const folder = process.env.STL_DATA_DIR ?? new URL('../../stl-hackathon-2026-grid-starter', import.meta.url).pathname
const input = `${folder}/val`
const output = new URL('../../data/export/', import.meta.url)

/** Rounds with a replay. Only these get tracks. */
const replays = new Set(
  existsSync(new URL('rounds.json', output))
    ? Object.values(JSON.parse(readFileSync(new URL('rounds.json', output), 'utf8')) as ReplayList).flatMap((list) => list.map((r) => r.round))
    : [],
)

/** Two events for one target this close together, in seconds, are the same shot. */
const SAME_SHOT = 0.1
/** Positions are noted this often, in seconds, and only when they are at most this old. The same as in habits.py. */
const STEP = 2
/** Lines without any of these rarely matter, and reading them takes most of the time. */
const NEEDED = [
  'round-started-freezetime', 'round-ended-freezetime', 'game-!started-round', 'round-!ended-freezetime', 'team-won-round',
  'player-damaged-player', 'player-killed-player', 'player-completed-plantBomb', 'player-used-ability',
].map((type) => Buffer.from(`"${type}"`))

/** The feed has no types. */
type Feed = any
type Shot = ExtrasFile['shots'][number]
type Odin = ExtrasFile['odin'][number]

interface Player {
  id: string
  team: string
  agent: string
}
interface Cast {
  id: string
  player: string
  ability: string
  at: number
}

/** One round as it is being read. */
interface Live {
  key: string
  start: number
  players: Map<string, Player>
  planted: boolean
  casts: (Cast & { phase: 0 | 1 })[]
  /** What each side used before the plant, to compare rounds that were won and lost. */
  used: Map<string, Set<string>>
  hits: [target: string, t: number, x: number, y: number][]
  shots: Shot[]
  odin: Map<string, Odin>
  next: number
  patch: string
  /** By player. Null for a round without a replay. */
  tracks: Map<string, Track> | null
  dead: Set<string>
  kills: TracksFile['kills']
  plant: TracksFile['plant']
  /** Everyone's position at the last event, to notice when nothing is new. */
  places: string
}

interface Found {
  tracks: Record<string, TracksFile>
  targets: OperatorTargetsFile['rounds']
  teams: Record<string, Pick<ExtrasFile, 'rounds' | 'abilities' | 'shots' | 'odin'>>
}

/** The files unpack to several hundred megabytes, so they are read a line at a time. */
async function* lines(path: string, wanted: (line: Buffer) => boolean): AsyncGenerator<string> {
  let rest: Buffer[] = []
  for await (const chunk of createReadStream(path).pipe(createZstdDecompress({ chunkSize: 1 << 20 }))) {
    let from = 0
    for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
      const line = Buffer.concat([...rest, chunk.subarray(from, end)])
      rest = []
      from = end + 1
      if (line.length > 0 && wanted(line)) yield line.toString('utf8')
    }
    rest.push(Buffer.from(chunk.subarray(from)))
  }
  const line = Buffer.concat(rest)
  if (line.length > 0 && wanted(line)) yield line.toString('utf8')
}

const point = (p: { x: number; y: number }): XY => [Math.round(p.x), Math.round(p.y)]
const onMap = (p: Feed) => p && Math.abs(p.x) < MAP_REACH && Math.abs(p.y) < MAP_REACH
const tenth = (v: number) => Math.round(v * 10) / 10
const hundredth = (v: number) => Math.round(v * 100) / 100

/** Where each ability was used from. The rule for gaps is the same as in build_dataset.py. */
async function readCasts(series: string) {
  const casts = new Map<string, { xy: XY; aim: XY }>()
  const path = `${folder}/val-ability-supplements/${series}.jsonl.zst`
  if (!existsSync(path)) return casts
  for await (const line of lines(path, () => true)) {
    const cast: Feed = JSON.parse(line)
    let state = cast.interpolated
    if (cast.quality === 'gap_exceeded') {
      state = Math.abs(cast.frame_before.offset_ms) <= Math.abs(cast.frame_after.offset_ms) ? cast.frame_before : cast.frame_after
    }
    if (!cast.in_grid || !state || !onMap(state.position)) continue
    casts.set(cast.grid_event_id, { xy: point(state.position), aim: [state.view.x, state.view.y].map((v) => Math.round(v * 1000) / 1000) as XY })
  }
  return casts
}

const carries = (player: Feed, weapon: string) => (player.inventory?.items ?? []).some((i: Feed) => i.id === weapon)

function startRound(series: string, game: Feed, at: number, waiting: Cast[]): Live {
  const key = `${series}_${game.map.name}_${game.segments.at(-1).sequenceNumber}`
  const players = new Map<string, Player>()
  const odin: Live['odin'] = new Map()
  for (const team of game.teams) {
    for (const p of team.players) {
      const player = { id: p.id, team: team.id, agent: p.character?.name ?? '' }
      players.set(p.id, player)
      if (carries(p, 'odin')) odin.set(p.id, [player.id, player.agent, 1, [], [], key])
    }
  }
  // Players move their traps around before the round. The last ones stay.
  const kept = new Map<string, Cast[]>()
  for (const cast of waiting) {
    const mine = kept.get(`${cast.player}|${cast.ability}`) ?? []
    kept.set(`${cast.player}|${cast.ability}`, [...mine, cast].slice(-SETUP_LIMIT[cast.ability]!))
  }
  return {
    key, start: at, players, planted: false, used: new Map(), hits: [], shots: [], odin, next: 0,
    casts: [...kept.values()].flat().map((c) => ({ ...c, phase: 0 })),
    patch: game.titleVersion?.name ?? '',
    tracks: replays.has(key) ? new Map() : null,
    dead: new Set(),
    kills: [],
    plant: null,
    places: '',
  }
}

/** Notes where everyone with an Odin is, every two seconds, while they are alive. */
function followOdins(live: Live, game: Feed, at: number) {
  const t = (at - live.start) / 1000
  if (live.odin.size === 0 || live.planted || t < live.next) return
  const time = Math.floor(t / STEP) * STEP
  live.next = time + STEP
  for (const team of game?.teams ?? []) {
    for (const p of team.players ?? []) {
      const entry = live.odin.get(p.id)
      if (entry && p.alive !== false && (p.currentHealth ?? 1) > 0 && onMap(p.position)) entry[3].push([time, ...point(p.position)])
    }
  }
}

/** Only the players an event is about have a reliable state. The list of all players can lag behind. The same as in build_dataset.py. */
function noteDeaths(live: Live, ends: Feed[]) {
  for (const end of ends) {
    const state = end?.type === 'player' ? end.state?.game : undefined
    if (state?.currentHealth === undefined) continue
    if (state.alive === false) live.dead.add(end.id)
    else live.dead.delete(end.id)
  }
}

/** Notes where everyone is at this event. The dead stay where they fell until someone revives them. */
function followEveryone(live: Live, game: Feed, at: number) {
  if (!live.tracks) return
  const t = hundredth((at - live.start) / 1000)
  // Some events repeat old positions. Ten players never all stand still, so those say nothing new.
  const places = JSON.stringify((game?.teams ?? []).flatMap((team: Feed) => (team.players ?? []).map((p: Feed) => p.position)))
  const isNew = places !== live.places
  live.places = places
  for (const team of game?.teams ?? []) {
    for (const p of team.players ?? []) {
      if (!onMap(p.position)) continue
      const track = live.tracks.get(p.id) ?? { points: [], down: [] }
      live.tracks.set(p.id, track)
      const alive = !live.dead.has(p.id)
      const last = track.down.at(-1)
      const wasDown = last !== undefined && last[1] === null
      if (wasDown && !alive) continue
      if (!isNew && alive === !wasDown) continue
      if (wasDown) last[1] = t
      if (!alive) track.down.push([t, null])
      const [x, y] = point(p.position)
      const [before, now] = track.points.slice(-2)
      // Several events can share a moment, and someone who stands still only needs a start and an end.
      if (track.points.at(-1)?.[0] === t) track.points.pop()
      else if (now && before![1] === x && before![2] === y && now[1] === x && now[2] === y) track.points.pop()
      track.points.push([t, x, y])
    }
  }
}

function addHit(live: Live, type: string, actor: Feed, target: Feed, at: number) {
  const change = actor.stateDelta?.round ?? {}
  const kill = type === 'player-killed-player'
  const used: string[] = kill
    ? Object.keys(change.weaponKills ?? {})
    : (change.damageDealtSources ?? []).map((s: Feed) => s.source.name)
  const to = target.state?.game?.position
  const from = actor.state?.game?.position
  const t = (at - live.start) / 1000
  const shooter = live.players.get(actor.id)
  if (used.includes('operator')) {
    if (to && !live.hits.some((s) => s[0] === target.id && Math.abs(s[1] - t) < SAME_SHOT)) {
      live.hits.push([target.id, t, ...point(to)])
    }
    // The team files already have the shots before the plant.
    if (live.planted && shooter && onMap(from)) {
      const same = live.shots.find((s) => s[5] === target.id && Math.abs(s[2] - t) < SAME_SHOT)
      if (same) same[8] = kill ? 1 : same[8]
      else live.shots.push([shooter.id, shooter.agent, tenth(t), ...point(from), target.id, ...(onMap(to) ? point(to) : ([null, null] as const)), kill ? 1 : 0, live.key])
    }
  }
  // The Odin fires bursts, so only its kills say something.
  if (kill && used.includes('odin') && shooter && onMap(from)) {
    const entry = live.odin.get(shooter.id) ?? ([shooter.id, shooter.agent, 0, [], [], live.key] satisfies Odin)
    entry[4].push([tenth(t), ...point(from), target.id, ...(onMap(to) ? point(to) : ([null, null] as const))])
    live.odin.set(shooter.id, entry)
  }
}

async function readSeries(file: string): Promise<Found> {
  const series = file.split('_')[1]!
  const places = await readCasts(series)
  const rounds = new Map<string, Live>()
  let live: Live | null = null
  let waiting: Cast[] | null = null
  const wanted = (line: Buffer) => Boolean(live?.tracks) || (live !== null && live.odin.size > 0 && !live.planted) || NEEDED.some((type) => line.includes(type))
  for await (const line of lines(`${input}/${file}`, wanted)) {
    const envelope: Feed = JSON.parse(line)
    const at = Date.parse(envelope.occurredAt)
    for (const { id, type, actor, target, seriesState } of envelope.events as Feed[]) {
      if (type === 'round-started-freezetime') {
        live = null
        waiting = []
      } else if (type === 'round-ended-freezetime') {
        const game = seriesState.games.findLast((g: Feed) => !g.finished)
        if (!game) continue
        live = startRound(series, game, at, waiting ?? [])
        waiting = null
        // A replayed round replaces the first try.
        rounds.set(live.key, live)
        followOdins(live, game, at)
        followEveryone(live, game, at)
      } else if (type === 'game-!started-round' || type === 'round-!ended-freezetime') {
        if (live) rounds.delete(live.key)
        live = null
      } else if (type === 'team-won-round') {
        live = null
      } else if (type === 'player-used-ability') {
        const cast = { id, player: actor.id, ability: target.id, at }
        if (live === null) {
          if (waiting && target.id in SETUP_LIMIT) waiting.push(cast)
        } else if (live.planted) live.casts.push({ ...cast, phase: 1 })
        else {
          const team = live.players.get(actor.id)?.team
          if (team) live.used.set(team, (live.used.get(team) ?? new Set()).add(target.id))
        }
      } else if (live && type === 'player-completed-plantBomb') {
        live.planted = true
        const place = actor.state?.game?.position
        if (onMap(place)) live.plant = [hundredth((at - live.start) / 1000), ...point(place)]
      }
      else if (live && (type === 'player-damaged-player' || type === 'player-killed-player')) addHit(live, type, actor, target, at)
      if (live && type === 'player-killed-player') {
        // Kills with abilities don't say which one.
        const weapon = Object.keys(actor.stateDelta?.round?.weaponKills ?? {})[0] ?? null
        live.kills.push([hundredth((at - live.start) / 1000), actor.id, target.id, weapon])
      }
      if (live && type !== 'round-ended-freezetime') {
        const game = seriesState?.games?.findLast((g: Feed) => !g.finished)
        noteDeaths(live, [actor, target])
        followOdins(live, game, at)
        followEveryone(live, game, at)
      }
    }
  }

  const found: Found = { targets: {}, teams: {}, tracks: {} }
  for (const round of rounds.values()) {
    const { key, players, start } = round
    if (round.tracks) found.tracks[key] = { version: 2, players: Object.fromEntries(round.tracks), kills: round.kills, plant: round.plant }
    if (round.hits.length > 0) found.targets[key] = round.hits
    const teams = [...new Set([...players.values()].map((p) => p.team))]
    for (const team of teams) {
      const mine = (found.teams[team] ??= { rounds: {}, abilities: [], shots: [], odin: [] })
      const other = teams.find((t) => t !== team)
      mine.rounds[key] = [
        round.patch,
        [...players.values()].filter((p) => p.team === team).map((p) => p.agent).sort(),
        [...((other && round.used.get(other)) ?? [])].sort(),
      ]
      const isMine = (id: string) => players.get(id)?.team === team
      for (const cast of round.casts) {
        const place = places.get(cast.id)
        if (!place || !isMine(cast.player)) continue
        mine.abilities.push([key, cast.phase, cast.player, players.get(cast.player)!.agent, cast.ability, tenth((cast.at - start) / 1000), ...place.xy, ...place.aim])
      }
      mine.shots.push(...round.shots.filter(([id]) => isMine(id)))
      mine.odin.push(...[...round.odin.values()].filter(([id]) => isMine(id)))
    }
  }
  return found
}

async function main() {
  const files = (await readdir(input).catch(() => [])).filter((name) => /^events_\w+_grid\.jsonl\.zst$/.test(name))
  if (files.length === 0) {
    console.error(`No match events in ${input}. See web/README.md.`)
    process.exit(1)
  }
  const targets: Found['targets'] = {}
  const teams: Found['teams'] = {}
  const tracks: Found['tracks'] = {}
  const waiting = [...files]
  const readers = Math.min(8, Math.max(1, availableParallelism() - 2), files.length)
  await Promise.all(
    Array.from(
      { length: readers },
      () =>
        new Promise<void>((resolve, reject) => {
          const reader = new Worker(new URL(import.meta.url), { workerData: waiting.pop() })
          reader.on('error', reject)
          reader.on('exit', () => resolve())
          reader.on('message', (found: Found) => {
            Object.assign(targets, found.targets)
            Object.assign(tracks, found.tracks)
            for (const [team, more] of Object.entries(found.teams)) {
              const all = (teams[team] ??= { rounds: {}, abilities: [], shots: [], odin: [] })
              Object.assign(all.rounds, more.rounds)
              for (const list of ['abilities', 'shots', 'odin'] as const) for (const row of more[list]) (all[list] as unknown[]).push(row)
            }
            reader.postMessage(waiting.pop() ?? null)
          })
        }),
    ),
  )
  await mkdir(new URL('extras/', output), { recursive: true })
  await writeFile(new URL('operator-targets.json', output), JSON.stringify({ version: 1, rounds: targets } satisfies OperatorTargetsFile))
  await Promise.all(
    Object.entries(teams).map(([team, found]) =>
      writeFile(new URL(`extras/${team}.json`, output), JSON.stringify({ version: 1, ...found } satisfies ExtrasFile)),
    ),
  )
  await mkdir(new URL('tracks/', output), { recursive: true })
  await Promise.all(Object.entries(tracks).map(([round, file]) => writeFile(new URL(`tracks/${round}.json`, output), JSON.stringify(file))))
  const sum = (count: (t: Found['teams'][string]) => number) => Object.values(teams).reduce((n, t) => n + count(t), 0).toLocaleString('en-US')
  console.log(
    `Read ${files.length} matches. Added for ${Object.keys(teams).length} teams: ` +
      `${sum((t) => t.abilities.filter((a) => a[1] === 0).length)} setups before the round, ` +
      `${sum((t) => t.abilities.filter((a) => a[1] === 1).length)} abilities and ${sum((t) => t.shots.length)} Operator hits after the plant, ` +
      `${sum((t) => t.odin.length)} Odin rounds. ` +
      `Movement for ${Object.keys(tracks).length} of ${replays.size} replays.`,
  )
}

/** Reads one match at a time until the main thread has no more. */
const work = async (file: string) => parentPort!.postMessage(await readSeries(file))

if (isMainThread) await main()
else {
  parentPort!.on('message', (file: string | null) => (file === null ? parentPort!.close() : void work(file)))
  void work(workerData as string)
}
