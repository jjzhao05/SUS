import { withExtras, type TeamFile } from '../lib/extras.ts'
import { withEveryReason } from '../lib/replay.ts'
import type { ExtrasFile, Habits, LeagueFile, MapShapesFile, MapsFile, OddsFile, OperatorTargetsFile, Replay, ReplayList, Team, TracksFile } from './types.ts'

/** The only place that knows where data comes from. */
const BASE = '/data'
const TEAMS_KEPT = 4
/** The demo has compressed files, made by scripts/build-demo.ts. */
const PACKED = import.meta.env.MODE === 'demo'

export type DataErrorKind = 'missing' | 'network' | 'invalid'

export class DataError extends Error {
  readonly kind: DataErrorKind
  constructor(kind: DataErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

async function readJson(path: string): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`${BASE}/${path}${PACKED ? '.bin' : ''}`)
  } catch {
    throw new DataError('network', `Could not reach the data server for ${path}.`)
  }
  // A static host may answer a missing file with the app's HTML page.
  const type = response.headers.get('content-type')
  const isJson = PACKED ? !type?.includes('html') : type?.includes('json')
  // Closes the connection when the answer won't be read.
  if (!response.ok || !isJson) void response.body?.cancel()
  if (response.status === 404 || (response.ok && !isJson)) throw new DataError('missing', `${path} was not found.`)
  if (!response.ok) throw new DataError('network', `${path} answered with status ${response.status}.`)
  try {
    if (!PACKED) return await response.json()
    return await new Response(response.body!.pipeThrough(new DecompressionStream('gzip'))).json()
  } catch {
    throw new DataError('invalid', `${path} could not be read.`)
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const cache = new Map<string, Promise<unknown>>()

function load<T>(path: string, valid: (v: unknown) => boolean): Promise<T> {
  const known = cache.get(path)
  if (known) return known as Promise<T>
  const request = readJson(path).then((content) => {
    if (!valid(content)) throw new DataError('invalid', `${path} is not in the expected format.`)
    return content as T
  })
  cache.set(path, request)
  request.catch(() => cache.delete(path))
  return request
}

export const loadTeams = () => load<Team[]>('teams.json', Array.isArray)

export const loadMaps = () => load<MapsFile>('maps.json', isRecord)

/** Null when the shapes have not been generated yet, or are out of date. */
export const loadMapShapes = () =>
  load<MapShapesFile>('map-shapes.json', (v) => isRecord(v) && isRecord(v.maps)).then(
    // Files from an older version of the script are treated as missing.
    (file) => (file.version === 3 ? file : null),

    (error: unknown) => {
      if (error instanceof DataError && error.kind === 'missing') return null
      throw error
    },
  )

/** Null when the file has not been generated yet. */
export const loadOperatorTargets = () =>
  load<OperatorTargetsFile>('operator-targets.json', (v) => isRecord(v) && v.version === 1 && isRecord(v.rounds)).catch(
    (error: unknown) => {
      if (error instanceof DataError && error.kind === 'missing') return null
      throw error
    },
  )

export async function loadOdds(teamId: string): Promise<OddsFile> {
  if (!/^\d+$/.test(teamId)) throw new DataError('missing', 'That is not a team id.')
  return load<OddsFile>(`odds/${teamId}.json`, (v) => isRecord(v) && Array.isArray(v.rounds))
}

/** Null when the file has not been generated yet. */
export const loadLeague = (map: string) =>
  load<LeagueFile>(`league/${map}.json`, (v) => isRecord(v) && v.version === 1 && Array.isArray(v.uses)).catch((error: unknown) => {
    if (error instanceof DataError && error.kind === 'missing') return null
    throw error
  })

/** Null when the file has not been generated yet. */
const loadExtras = (teamId: string) =>
  load<ExtrasFile>(
    `extras/${teamId}.json`,
    (v) => isRecord(v) && v.version === 1 && isRecord(v.rounds) && [v.abilities, v.shots, v.odin].every(Array.isArray),
  ).catch((error: unknown) => {
    if (error instanceof DataError && error.kind === 'missing') return null
    throw error
  })

export const loadReplayList = () => load<ReplayList>('rounds.json', isRecord)

/** Null when the file has not been generated yet. */
const loadTracks = (round: string) =>
  load<TracksFile>(`tracks/${round}.json`, (v) => isRecord(v) && v.version === 2 && isRecord(v.players)).catch((error: unknown) => {
    // A file from an older version of the script is treated as missing.
    if (error instanceof DataError && error.kind !== 'network') return null
    throw error
  })

export async function loadReplay(round: string): Promise<Replay> {
  const [replay, tracks] = await Promise.all([
    load<Replay>(
      `rounds/${round}.json`,
      (v) => isRecord(v) && [v.players, v.snapshots].every((list) => Array.isArray(list) && list.length > 0),
    ),
    loadTracks(round),
  ])
  return { ...withEveryReason(replay), tracks }
}

const teams = new Map<string, Promise<Habits>>()

const isHabits = (v: unknown) =>
  isRecord(v) && isRecord(v.players) && [v.series, v.rounds, v.abilities, v.operators].every(Array.isArray)

export async function loadHabits(teamId: string): Promise<Habits> {
  if (!/^\d+$/.test(teamId)) throw new DataError('missing', 'That is not a team id.')
  const known = teams.get(teamId)
  const request =
    known ?? Promise.all([load<TeamFile>(`habits/${teamId}.json`, isHabits), loadExtras(teamId)]).then((files) => withExtras(...files))
  // Files reach 6 MB, so keep only the teams used most recently.
  teams.delete(teamId)
  teams.set(teamId, request)
  request.catch(() => teams.delete(teamId))
  // The joined team replaces both files.
  request.then(() => [`habits/${teamId}.json`, `extras/${teamId}.json`].forEach((path) => cache.delete(path)), () => {})
  for (const old of [...teams.keys()].slice(0, -TEAMS_KEPT)) teams.delete(old)
  return request
}
