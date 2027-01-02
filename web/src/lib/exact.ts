import type { AbilityUse, OperatorEntry, Round, XY } from '../data/types.ts'
import { isAimed, kindOf } from './abilities.ts'
import type { Mark } from './marks.ts'
import type { Where } from './params.ts'
import { describeSpot, distance, onFloor } from './spots.ts'

/** One use of an ability, or one recorded moment of a player with the Operator. Positions are in centimeters. */
export interface Use {
  round: string
  player: string
  agent: string
  /** The ability, or the player for a weapon. Only uses of the same thing are ever grouped. */
  what: string
  ability: string | null
  t: number
  xy: XY
  aim: XY | null
  landing: XY | null
  /** The landing is a rough guess. */
  rough?: boolean
}

/** Rough guesses are only for pages that mark them. */
export const abilityUses = (uses: AbilityUse[], guesses = false): Use[] =>
  uses.map((u) => ({
    round: u.round, player: u.player, agent: u.agent, what: u.ability, ability: u.ability, t: u.t,
    xy: u.cast_xy, aim: u.aim, landing: u.landing_estimate_xy ?? (guesses ? u.landing_guess_xy : null) ?? null,
    rough: guesses && !u.landing_estimate_xy && Boolean(u.landing_guess_xy),
  }))

export const weaponUses = (entries: OperatorEntry[]): Use[] =>
  entries.filter((e) => e.had_at_start).flatMap((e) =>
    e.positions.map(([t, x, y]): Use => ({
      round: e.round, player: e.player, agent: e.agent, what: e.player, ability: null, t, xy: [x, y], aim: null, landing: null,
    })),
  )

/**
 * spot: the same lineup. smoke: about the same landing estimate. area: several spots close together,
 * for the zoomed-out map. circle: everything around a place on the heatmap.
 */
export interface Group {
  kind: 'spot' | 'smoke' | 'area' | 'circle'
  xy: XY
  radius: number
  place: string
  what: string | null
  uses: Use[]
  rounds: number
  /** The way they usually face, with length 1. Null when that says nothing. */
  facing: XY | null
  /** The spots inside an area. */
  parts: Group[]
}

/** Whether most of a spot's landings are rough guesses. */
export const isRough = (group: Group) => group.kind === 'smoke' && 2 * group.uses.filter((u) => u.rough).length > group.uses.length

export const roundCount = (uses: Use[]) => new Set(uses.map((u) => u.round)).size

/** Traps are put down next to the player, so only the Turret has a direction that means something. */
export const hasDirection = (ability: string | null) =>
  ability !== null && isAimed(ability) && (kindOf(ability) !== 'traps' || ability === 'turret')

/** Anything with a known landing spot belongs there, not where the player stood. */
export const landsAway = (use: Use) => use.landing !== null && use.ability !== null

/** Used on the player, or starting right there, such as Viper's wall and dashes. */
const AT_PLAYER = new Set(
  (
    "toxic-screen viper's-pit tailwind updraft high-gear light-speed refract double-tap dimensional-drift regrowth devour " +
    "not-dead-yet pick-me-up null-cmd headhunter tour-de-force hunter's-fury nightfall rolling-thunder contingency convergent-paths"
  ).split(' '),
)

/** Whether the map can show where a use ended up. Traps and what happens at the player can, anything else needs a landing spot. */
export const endKnown = ({ ability, landing }: Use) =>
  ability === null || landing !== null || kindOf(ability) === 'traps' || AT_PLAYER.has(ability)

/** Where a use is drawn. */
export const placeOf = (use: Use, where: Where): XY =>
  use.landing && (where === 'landed' || (where === 'exact' && landsAway(use))) ? use.landing : use.xy

/** For the heatmap: every use counts, and a player with a weapon counts once per round in the same place. */
export const heatMarks = (uses: Use[], where: Where): Mark[] =>
  uses.map((use, i) => ({ xy: placeOf(use, where), unit: use.ability ? String(i) : `${use.round}|${use.player}` }))

const DEGREES = 180 / Math.PI
/** How far apart two uses can be and still be the same lineup. Repeated lineups are within a few cm and about 1.5 degrees. */
const SAME = { ability: 30, weapon: 100, turn: 2, height: 3 }

/** Degrees between two directions on the map. */
function turn(a: XY, b: XY): number {
  const cos = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b))
  return Math.acos(Math.min(1, Math.max(-1, cos))) * DEGREES
}

const aimOf = (use: Use) => (hasDirection(use.ability) && use.aim && Math.hypot(...use.aim) > 0 ? use.aim : null)

/** Degrees from level. The aim is a full direction seen from above, so the steeper it is, the shorter. It can't say up or down. */
export const aimHeight = (aim: XY) => Math.acos(Math.min(1, Math.hypot(...aim))) * DEGREES

/** A missing aim matches any. */
function sameAim(a: Use, b: Use): boolean {
  const [from, to] = [aimOf(a), aimOf(b)]
  return !from || !to || (turn(from, to) <= SAME.turn && Math.abs(aimHeight(from) - aimHeight(to)) <= SAME.height)
}

const reachOf = (use: Use) => (use.ability ? SAME.ability : SAME.weapon)

const average = (places: XY[]): XY => [
  places.reduce((sum, [x]) => sum + x, 0) / places.length,
  places.reduce((sum, [, y]) => sum + y, 0) / places.length,
]

function usualFacing(uses: Use[]): XY | null {
  const [x, y] = average(uses.map(aimOf).filter((aim) => aim !== null))
  const length = Math.hypot(x, y)
  return length > 0 ? [x / length, y / length] : null
}

/** Uses of one thing from the same spot, aimed the same way. The busiest spot claims its uses first. */
function lineups(uses: Use[], map: string): Group[] {
  const reach = reachOf(uses[0]!)
  const cell = ([x, y]: XY) => [Math.floor(x / reach), Math.floor(y / reach)] as const
  const cells = Map.groupBy(uses, (u) => cell(u.xy).join())
  const around = (use: Use) => {
    const [cx, cy] = cell(use.xy)
    const found: Use[] = []
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const other of cells.get(`${x},${y}`) ?? []) {
          if (distance(use.xy, other.xy) <= reach && sameAim(use, other)) found.push(other)
        }
      }
    }
    return found
  }
  const taken = new Set<Use>()
  return uses
    .map((use) => ({ use, rounds: roundCount(around(use)) }))
    .sort((a, b) => b.rounds - a.rounds)
    .flatMap(({ use }): Group[] => {
      if (taken.has(use)) return []
      // The middle one goes first, so the others can be compared with it.
      const mine = [use, ...around(use).filter((u) => u !== use && !taken.has(u))]
      for (const u of mine) taken.add(u)
      return [{
        kind: 'spot', xy: use.xy, radius: reach, place: describeSpot(use.xy, map), what: use.what,
        uses: mine, rounds: roundCount(mine), facing: usualFacing(mine), parts: [],
      }]
    })
}

/** Landing spots this close count as one. Omen's are at least 7 m apart, so two doorways never join. */
const SAME_LANDING = 500
const SMOKE_RADIUS = 600

/** Uses of one ability that land close together. The group sits on its most used landing spot, not in between. */
function smokes(uses: Use[], map: string, floor: (xy: XY) => XY): Group[] {
  let squares = [...Map.groupBy(uses, (u) => u.landing!.join()).values()].sort((a, b) => roundCount(b) - roundCount(a))
  const groups: { middle: XY; mine: Use[] }[] = []
  while (squares.length > 0) {
    const middle = squares[0]![0]!.landing!
    const near = (square: Use[]) => distance(square[0]!.landing!, middle) <= SAME_LANDING
    groups.push({ middle, mine: squares.filter(near).flat() })
    squares = squares.filter((square) => !near(square))
  }
  return groups.map(({ middle, mine }): Group => ({
    kind: 'smoke', xy: floor(middle), radius: SMOKE_RADIUS, place: describeSpot(middle, map), what: mine[0]!.what,
    uses: mine, rounds: roundCount(mine), facing: null, parts: [],
  }))
}

export interface Stand {
  xy: XY
  uses: Use[]
  rounds: number
}

/** The places a landing spot was thrown from, busiest first. Single throws from elsewhere are left out when one place was used more. */
export function standsOf(uses: Use[], reach: number): Stand[] {
  let left = uses
  const found: Stand[] = []
  while (left.length > 0) {
    const around = (use: Use) => left.filter((u) => distance(u.xy, use.xy) <= reach)
    const mine = left.map(around).reduce((a, b) => (roundCount(b) > roundCount(a) ? b : a))
    found.push({ xy: average(mine.map((u) => u.xy)), uses: mine, rounds: roundCount(mine) })
    left = left.filter((u) => !mine.includes(u))
  }
  const repeated = found.filter((s) => s.rounds > 1)
  return repeated.length > 0 ? repeated : found
}

const byRounds = (a: Group, b: Group) => b.rounds - a.rounds

/** Every exact spot, most rounds first. */
export function exactSpots(uses: Use[], map: string, floor: (xy: XY) => XY = (xy) => xy): Group[] {
  const groups = [...Map.groupBy(uses, (u) => `${u.what}|${landsAway(u)}`).values()]
  return groups.flatMap((mine) => (landsAway(mine[0]!) ? smokes(mine, map, floor) : lineups(mine, map))).sort(byRounds)
}

const AREA = 800

/** For the zoomed-out map: spots for the same ability that are close together become one. */
export function areas(spots: Group[], map: string, floor: (xy: XY) => XY = (xy) => xy): Group[] {
  const taken = new Set<Group>()
  return spots
    .flatMap((spot): Group[] => {
      if (spot.kind === 'smoke') return [spot]
      if (taken.has(spot)) return []
      const parts = spots.filter(
        (s) => s.kind === 'spot' && s.what === spot.what && !taken.has(s) && distance(s.xy, spot.xy) <= (s.place === spot.place ? 2 * AREA : AREA),
      )
      for (const part of parts) taken.add(part)
      if (parts.length === 1) return [spot]
      const uses = parts.flatMap((p) => p.uses)
      const middle = floor(average(uses.map((u) => u.xy)))
      // On its busiest spot, so the badge stays there when the area splits up.
      return [{ kind: 'area', xy: spot.xy, radius: AREA, place: describeSpot(middle, map), what: spot.what, uses, rounds: roundCount(uses), facing: null, parts }]
    })
    .sort(byRounds)
}

/** Everything within a distance of a place. */
export function circle(uses: Use[], xy: XY, radius: number, where: Where, map: string): Group | null {
  const mine = uses.filter((u) => distance(placeOf(u, where), xy) <= radius)
  return mine.length === 0
    ? null
    : { kind: 'circle', xy, radius, place: describeSpot(xy, map), what: null, uses: mine, rounds: roundCount(mine), facing: null, parts: [] }
}

/** Whether a use is from this group, also when it was left out of it by the chosen time. */
export function belongs(group: Group, use: Use, where: Where): boolean {
  if (group.what !== null && use.what !== group.what) return false
  switch (group.kind) {
    case 'area':
      return group.parts.some((part) => belongs(part, use, where))
    case 'smoke':
      return landsAway(use) && group.uses.some((u) => u.landing!.join() === use.landing!.join())
    case 'spot':
      return !landsAway(use) && distance(use.xy, group.xy) <= group.radius && sameAim(group.uses[0]!, use)
    case 'circle':
      return distance(placeOf(use, where), group.xy) <= group.radius
  }
}

export interface Match {
  /** The furthest anyone stood from the middle, in centimeters. */
  standing: number
  /** Degrees. Null when the ability has no direction, or it wasn't recorded. */
  facing: number | null
  height: number | null
}

/** How closely the uses of a spot match. */
export function closeness({ xy, uses, facing }: Group): Match {
  const aims = uses.map(aimOf).filter((aim) => aim !== null)
  const middle = aimOf(uses[0]!) ?? facing
  const heights = aims.map(aimHeight).sort((a, b) => a - b)
  return {
    standing: Math.max(...uses.map((u) => distance(u.xy, xy))),
    facing: middle && aims.length > 0 ? Math.max(...aims.map((aim) => turn(aim, middle))) : null,
    height: heights.length > 0 ? heights[heights.length >> 1]! : null,
  }
}

/** Uses by what was used, most rounds first. */
export const byWhat = (uses: Use[]): { what: string; uses: Use[]; rounds: number }[] =>
  [...Map.groupBy(uses, (u) => u.what)]
    .map(([what, mine]) => ({ what, uses: mine, rounds: roundCount(mine) }))
    .sort((a, b) => b.rounds - a.rounds || b.uses.length - a.uses.length)

/** Moves a place that falls in a wall to the closest floor, up to 10 m away. */
export function toFloor(walls: XY[][], [x, y]: XY): XY {
  const room = 90
  for (let away = 0; away <= 1000; away += 50) {
    for (let step = 0; step < (away ? 16 : 1); step++) {
      const angle = (step * Math.PI) / 8
      const [a, b] = [x + away * Math.cos(angle), y + away * Math.sin(angle)]
      if (([[0, 0], [room, 0], [-room, 0], [0, room], [0, -room]] as XY[]).every(([i, j]) => onFloor(walls, [a + i, b + j]))) return [a, b]
    }
  }
  return [x, y]
}

/** The rounds in which an agent was played, by one of these players when some are chosen. */
export function roundsWith(agent: string | null, players: string[] | null, rounds: Round[], who: Map<string, Map<string, string>>): Round[] {
  return rounds.filter((r) => {
    const played = who.get(`${r.series}|${r.map}`)
    // The list of agents is complete, and the one from uses misses an agent who did nothing.
    if (!players && agent && r.agents) return r.agents.includes(agent)
    return [...(played ?? [])].some(([player, mine]) => (!agent || mine === agent) && (!players || players.includes(player)))
  })
}

/** Which agent each player had in each match on a map. */
export function agentsPlayed(entries: { round: string; player: string; agent: string }[], rounds: Round[]): Map<string, Map<string, string>> {
  const gameOf = new Map(rounds.map((r) => [r.round, `${r.series}|${r.map}`]))
  const found = new Map<string, Map<string, string>>()
  for (const { round, player, agent } of entries) {
    const game = gameOf.get(round)
    if (!game) continue
    const known = found.get(game) ?? new Map<string, string>()
    found.set(game, known.set(player, agent))
  }
  return found
}
