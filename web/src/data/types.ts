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
  /** The rest comes from the extras file, so it can be missing. */
  patch?: string
  agents?: string[]
  /** Abilities the other team used before the plant. */
  usedAgainst?: string[]
}

/** Before the round starts, up to the spike plant, or after it. */
export type Phase = 'before' | 'during' | 'after'

export interface AbilityUse {
  round: string
  map: string
  side: Side
  player: string
  agent: string
  ability: string
  t: number
  phase: Phase
  /** Where the player stood. */
  cast_xy: XY
  /** The way the player faced. Null when it was not recorded. */
  aim: XY | null
  /** Only for smokes and walls, within about 10 m. */
  landing_estimate_xy?: XY | null
  /** A rough guess for throws without an estimate, often within 5 m but sometimes 10 m or more off. */
  landing_guess_xy?: XY | null
}

export interface OperatorHit {
  t: number
  /** Where the shooter stood. */
  xy: XY
  target: string
  kill: boolean
  /** Where the player who was hit stood. Added from the targets file, so it can be missing. */
  target_xy?: XY
  afterPlant?: boolean
}

/** Written by scripts/build-events.ts. */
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

/** Written by scripts/build-events.ts. Rows instead of objects, because there are many. */
export interface ExtrasFile {
  version: 1
  rounds: Record<string, [patch: string, agents: string[], usedAgainst: string[]]>
  abilities: [round: string, phase: 0 | 1, player: string, agent: string, ability: string, t: number, x: number, y: number, aimX: number, aimY: number, landX?: number | null, landY?: number | null, guessX?: number, guessY?: number][]
  /** Operator hits after the spike plant. */
  shots: [
    player: string, agent: string, t: number, x: number, y: number,
    target: string, targetX: number | null, targetY: number | null, kill: 0 | 1, round: string,
  ][]
  odin: [
    player: string, agent: string, hadAtStart: 0 | 1, positions: OperatorEntry['positions'],
    kills: [t: number, x: number, y: number, target: string, targetX: number | null, targetY: number | null][], round: string,
  ][]
}

/** Written by scripts/build-league.ts, one file per map. Long lists are flat to keep the files small. Positions are in tens of units. */
export interface LeagueFile {
  version: 1
  teams: string[]
  /** Side is 0 for attack and 1 for defense. Site is 0 to 2 for A to C, or -1. */
  rounds: [team: number, side: 0 | 1, site: number, won: 0 | 1][]
  abilities: string[]
  /** Five numbers per use: round, ability, phase (0 before, 1 during, 2 after), x, y. */
  uses: number[]
  /** Four numbers per position: round, seconds, x, y. */
  operator: number[]
  odin: number[]
  /** Squares of the map, and whether attackers (1) or defenders (0) are there more early in a round. */
  ground: { step: number; cells: [x: number, y: number, forward: 0 | 1][] }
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
  odin: OperatorEntry[]
  /** Whether the extras file was found. Without it there is nothing before the round or after the plant. */
  complete: boolean
}

/** Written by scripts/build-map-shapes.ts. Closed lines in game positions; a line inside another is a hole. */
export interface MapShape {
  walls: XY[][]
  /** Boxes, ledges and other things on the floor. */
  boxes: XY[][]
  /** Where the spike can be planted. Holes in a zone have their own line. */
  plants: XY[][]
}
export interface MapShapesFile {
  version: 3
  maps: Record<string, MapShape>
}

export type Outcome = SiteName | 'nowhere'
export type Split = 'train' | 'val' | 'test'
export type Odds = Partial<Record<Outcome, number>>

/** One round in odds/<team id>.json. Every list has one item for each 2 seconds. */
export interface OddsRound {
  round: string
  side: Side
  split: Split
  attack_site: SiteName | null
  odds: Partial<Record<Outcome, number[]>>
  /** 1 after first contact and before they commit to a site. */
  mid_round: (0 | 1)[]
  /** Where the attackers really showed up next. */
  next_site: Outcome[]
}
export interface OddsFile {
  team: string
  rounds: OddsRound[]
}

export type ReplayList = Record<string, { round: string; map: string; split: Split }[]>

export interface Snapshot {
  t: number
  /** How old the positions are, in seconds. */
  position_age?: number
  xy: XY[]
  health: number[]
  spike_carrier: number | null
  spike_xy: XY | null
  last_seen: ([x: number, y: number, ago: number] | null)[]
  odds: Odds
  usual_odds: Odds
  reasons: { sign: string; change: Odds }[]
  changes?: Partial<Record<Outcome, number[]>>
  next_site: Outcome
}

export interface Replay {
  round: string
  event: string
  date: string
  map: string
  number: number
  split: Split
  attack: { team: string; name: string }
  defense: { team: string; name: string }
  score: [attack: number, defense: number]
  attack_won: boolean
  attack_site: SiteName | null
  plant_time: number | null
  players: { id: string; name: string; agent: string; side: Side }[]
  signs?: string[]
  snapshots: Snapshot[]
  /** Null without the tracks file. */
  tracks?: TracksFile | null
}

/** Where a player really was, at the times the match events say so. */
export interface Track {
  points: [t: number, x: number, y: number][]
  /** From dying to being revived. Null means they stayed dead. */
  down: [from: number, to: number | null][]
}

/** One round of tracks/, made by scripts/build-events.ts. It goes on until the round is won, longer than the snapshots. */
export interface TracksFile {
  version: 2
  /** The weapon is null when the events don't name one. */
  kills: [t: number, killer: string, victim: string, weapon: string | null][]
  /** When and where the spike was planted. */
  plant: [t: number, x: number, y: number] | null
  /** By player id. */
  players: Record<string, Track>
}
