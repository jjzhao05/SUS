/**
 * Builds data/export/operator-targets.json: where players stood when an Operator shot hit them.
 * The team files only say where the shooter stood. Shots are found the same way as in habits.py.
 * The output comes from licensed match data. It stays in data/, which git ignores.
 */
import { createReadStream } from 'node:fs'
import { readdir, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { createZstdDecompress } from 'node:zlib'
import type { OperatorTargetsFile } from '../src/data/types.ts'

const folder = process.env.STL_DATA_DIR ?? new URL('../../stl-hackathon-2026-grid-starter', import.meta.url).pathname
const input = `${folder}/val`
const output = new URL('../../data/export/operator-targets.json', import.meta.url)

/** Two events for one target this close together, in seconds, are the same shot. */
const SAME_SHOT = 0.1
/** Lines without any of these can't matter, and reading them takes most of the time. */
const NEEDED = [
  'round-ended-freezetime', 'game-!started-round', 'round-!ended-freezetime', 'team-won-round',
  'player-damaged-player', 'player-killed-player',
].map((type) => Buffer.from(`"${type}"`))

/** The feed has no types. */
type Feed = any

const rounds: OperatorTargetsFile['rounds'] = {}

/** The files unpack to several hundred megabytes, so they are read a line at a time. */
async function* neededLines(path: string): AsyncGenerator<string> {
  let rest: Buffer[] = []
  for await (const chunk of createReadStream(path).pipe(createZstdDecompress({ chunkSize: 1 << 20 }))) {
    let from = 0
    for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
      const line = Buffer.concat([...rest, chunk.subarray(from, end)])
      rest = []
      from = end + 1
      if (NEEDED.some((type) => line.includes(type))) yield line.toString('utf8')
    }
    rest.push(Buffer.from(chunk.subarray(from)))
  }
  const line = Buffer.concat(rest)
  if (NEEDED.some((type) => line.includes(type))) yield line.toString('utf8')
}

async function readSeries(file: string) {
  const series = file.split('_')[1]!
  let live: { key: string; start: number; shots: [target: string, t: number, x: number, y: number][] } | null = null
  for await (const line of neededLines(`${input}/${file}`)) {
    const envelope: Feed = JSON.parse(line)
    const at = Date.parse(envelope.occurredAt)
    for (const { type, actor, target, seriesState } of envelope.events as Feed[]) {
      if (type === 'round-ended-freezetime') {
        const game = seriesState.games.findLast((g: Feed) => !g.finished)
        if (!game) continue
        live = { key: `${series}_${game.map.name}_${game.segments.at(-1).sequenceNumber}`, start: at, shots: [] }
        // A replayed round replaces the first try.
        rounds[live.key] = live.shots
      } else if (type === 'game-!started-round' || type === 'round-!ended-freezetime' || type === 'team-won-round') {
        live = null
      } else if (live && (type === 'player-damaged-player' || type === 'player-killed-player')) {
        const change = actor.stateDelta?.round ?? {}
        const used: string[] =
          type === 'player-killed-player'
            ? Object.keys(change.weaponKills ?? {})
            : (change.damageDealtSources ?? []).map((s: Feed) => s.source.name)
        const xy = target.state?.game?.position
        if (!used.includes('operator') || !xy) continue
        const t = (at - live.start) / 1000
        if (live.shots.some((s) => s[0] === target.id && Math.abs(s[1] - t) < SAME_SHOT)) continue
        live.shots.push([target.id, t, Math.round(xy.x), Math.round(xy.y)])
      }
    }
  }
}

async function main() {
  const files = (await readdir(input).catch(() => [])).filter((name) => /^events_\w+_grid\.jsonl\.zst$/.test(name))
  if (files.length === 0) {
    console.error(`No match events in ${input}. See web/README.md.`)
    process.exit(1)
  }
  const waiting = [...files]
  const readers = Math.min(6, Math.max(1, availableParallelism() - 2), files.length)
  await Promise.all(
    Array.from(
      { length: readers },
      () =>
        new Promise<void>((resolve, reject) => {
          const reader = new Worker(new URL(import.meta.url), { workerData: waiting.pop() })
          reader.on('error', reject)
          reader.on('exit', () => resolve())
          reader.on('message', (found: typeof rounds) => {
            Object.assign(rounds, found)
            reader.postMessage(waiting.pop() ?? null)
          })
        }),
    ),
  )
  const hit = Object.entries(rounds).filter(([, shots]) => shots.length > 0)
  await writeFile(output, JSON.stringify({ version: 1, rounds: Object.fromEntries(hit) } satisfies OperatorTargetsFile))
  const shots = hit.reduce((sum, [, found]) => sum + found.length, 0)
  console.log(`Read ${files.length} matches, wrote ${shots} Operator hits to data/export/operator-targets.json`)
}

/** Reads one match at a time until the main thread has no more. */
async function work(file: string) {
  for (const key of Object.keys(rounds)) delete rounds[key]
  await readSeries(file)
  parentPort!.postMessage(rounds)
}

if (isMainThread) await main()
else {
  parentPort!.on('message', (file: string | null) => (file === null ? parentPort!.close() : void work(file)))
  void work(workerData as string)
}
