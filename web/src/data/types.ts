export type XY = [x: number, y: number]
export type Side = 'attack' | 'defense'
export type SiteName = 'A' | 'B' | 'C'

export interface Team {
  team: string
  name: string
  series: number
  rounds: number
  maps: string[]
  last_played: string
}

export interface MapInfo {
  sites: Partial<Record<SiteName, XY>>
  bounds: { min: { x: number; y: number }; max: { x: number; y: number } }
}
export type MapsFile = Record<string, MapInfo>

export interface Series {
  id: string
  event: string
  date: string
  opponent: string
  opponent_name: string
}

export interface Round {
  round: string
  map: string
  side: Side
  series: string
  number: number
  won: boolean
  attack_site: SiteName | null
  planted: boolean
  seconds: number
}

export interface AbilityUse {
  round: string
  map: string
  side: Side
  player: string
  agent: string
  ability: string
  t: number
  /** Where the player stood. */
  cast_xy: XY
  /** The way the player faced. Null when it was not recorded. */
  aim: XY | null
}

export interface OperatorHit {
  t: number
  /** Where the shooter stood. */
  xy: XY
  target: string
  kill: boolean
  /** Where the player who was hit stood. Added from the targets file, so it can be missing. */
  target_xy?: XY
}

/** Written by scripts/build-operator-targets.ts. */
export interface OperatorTargetsFile {
  version: 1
  /** Hits by round. The time is in seconds, like in the team files, but not rounded. */
  rounds: Record<string, [target: string, seconds: number, x: number, y: number][]>
}

export interface OperatorEntry {
  round: string
  map: string
  side: Side
  player: string
  agent: string
  had_at_start: boolean
  positions: [seconds: number, x: number, y: number][]
  shots: OperatorHit[]
}

export interface Habits {
  team: string
  name: string
  /** Oldest to newest. */
  series: Series[]
  players: Record<string, string>
  rounds: Round[]
  abilities: AbilityUse[]
  operators: OperatorEntry[]
}

/** Written by scripts/build-map-shapes.ts. Closed lines in game positions; a line inside another is a hole. */
export interface MapShape {
  walls: XY[][]
  /** Boxes and other things standing on the floor. */
  boxes: XY[][]
  /** Where the spike has been planted. */
  plants: XY[][]
  /** True when too few positions were recorded to show the whole map. */
  sparse: boolean
}
export interface MapShapesFile {
  version: 3
  maps: Record<string, MapShape>
}
