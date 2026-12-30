import type { AbilityUse, Habits, OperatorEntry, Round, Series } from '../data/types.ts'
import { KINDS, kindOf, type Kind } from './abilities.ts'
import { readable } from './names.ts'
import type { MatchWindow, ReportParams, SideFilter } from './params.ts'

export interface MapCount {
  map: string
  matches: number
  rounds: number
}

/** Maps this team has played, most rounds first. */
export function mapsPlayed(habits: Habits): MapCount[] {
  const found = new Map<string, { series: Set<string>; rounds: number }>()
  for (const { map, series } of habits.rounds) {
    const entry = found.get(map) ?? { series: new Set(), rounds: 0 }
    entry.series.add(series)
    entry.rounds++
    found.set(map, entry)
  }
  return [...found]
    .map(([map, { series, rounds }]) => ({ map, matches: series.size, rounds }))
    .sort((a, b) => b.rounds - a.rounds || a.map.localeCompare(b.map))
}

/** Narrows the rounds a report looks at. Null means any. */
export interface Setting {
  patch: string | null
  /** Five agents joined with "_". */
  comp: string | null
}
const ANY: Setting = { patch: null, comp: null }

export const compOf = (round: Round) => round.agents?.join('_') ?? null

const fits = (round: Round, { patch, comp }: Setting) =>
  (patch === null || round.patch === patch) && (comp === null || compOf(round) === comp)

/** The team's most recent matches that included this map, oldest first. */
export function matchesOnMap(habits: Habits, map: string, window: MatchWindow, setting = ANY): Series[] {
  const played = new Set(habits.rounds.filter((r) => r.map === map && fits(r, setting)).map((r) => r.series))
  const series = habits.series.filter((s) => played.has(s.id))
  return window === 'all' ? series : series.slice(-Number(window))
}

export interface Sample {
  rounds: Round[]
  /** Matches with at least one counted round. */
  matches: number
  /** All of the team's matches on this map, whatever the window. */
  available: number
  dates: { from: string; to: string } | null
}

export function selectSample(habits: Habits, map: string, window: MatchWindow, side: SideFilter, setting = ANY): Sample {
  const inWindow = new Set(matchesOnMap(habits, map, window, setting).map((s) => s.id))
  const rounds = habits.rounds.filter(
    (r) => r.map === map && fits(r, setting) && inWindow.has(r.series) && (side === 'both' || r.side === side),
  )
  const counted = new Set(rounds.map((r) => r.series))
  const series = habits.series.filter((s) => counted.has(s.id))
  const first = series[0]
  const last = series.at(-1)
  return {
    rounds,
    matches: series.length,
    available: matchesOnMap(habits, map, 'all', setting).length,
    dates: first && last ? { from: first.date, to: last.date } : null,
  }
}

export function inRounds<T extends { round: string }>(entries: T[], rounds: Round[]): T[] {
  const ids = new Set(rounds.map((r) => r.round))
  return entries.filter((e) => ids.has(e.round))
}

export interface Option {
  value: string
  name: string
  count: number
}

function options<T>(entries: T[], value: (entry: T) => string, label: (value: string) => string): Option[] {
  const counts = new Map<string, number>()
  for (const entry of entries) counts.set(value(entry), (counts.get(value(entry)) ?? 0) + 1)
  return [...counts]
    .map(([v, n]) => ({ value: v, name: label(v), count: n }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** Patches, newest first, and agent line-ups, most used first, that this team has played on a map. */
export function settings(habits: Habits, map: string): { patches: Option[]; comps: Option[] } {
  const rounds = habits.rounds.filter((r) => r.map === map && r.patch && r.agents)
  return {
    patches: options(rounds, (r) => r.patch!, (v) => v).sort((a, b) => b.value.localeCompare(a.value, 'en', { numeric: true })),
    comps: options(rounds, (r) => compOf(r)!, (v) => v.split('_').map(readable).join(', ')),
  }
}

/** Player names by id. Two players who share a name also get their id. */
export function playerLabels(habits: Habits): (id: string) => string {
  const times = new Map<string, number>()
  for (const name of Object.values(habits.players)) times.set(name, (times.get(name) ?? 0) + 1)
  return (id) => {
    const name = habits.players[id]
    if (!name) return `Player ${id}`
    return (times.get(name) ?? 0) > 1 ? `${name} (${id})` : name
  }
}

export interface Narrowed<T> {
  entries: T[]
  players: Option[]
  agents: Option[]
  abilities: Option[]
  /** The filters that still apply. A choice that no longer exists becomes null, meaning "All". */
  player: string | null
  agent: string | null
  ability: string | null
}

type Choice = Pick<ReportParams, 'player' | 'agent' | 'ability'>

/** Applies player, then agent, then ability. Each list only offers what the earlier choices leave. */
function narrow<T extends AbilityUse | OperatorEntry>(
  entries: T[],
  choice: Choice,
  playerLabel: (id: string) => string,
  abilityOf: ((entry: T) => string) | null,
): Narrowed<T> {
  const keep = (wanted: string | null, from: Option[]) => (from.some((o) => o.value === wanted) ? wanted : null)

  const players = options(entries, (e) => e.player, playerLabel)
  const player = keep(choice.player, players)
  const byPlayer = player === null ? entries : entries.filter((e) => e.player === player)

  const agents = options(byPlayer, (e) => e.agent, readable)
  const agent = keep(choice.agent, agents)
  const byAgent = agent === null ? byPlayer : byPlayer.filter((e) => e.agent === agent)

  const abilities = abilityOf ? options(byAgent, abilityOf, readable) : []
  const ability = keep(choice.ability, abilities)
  const byAbility = ability === null || !abilityOf ? byAgent : byAgent.filter((e) => abilityOf(e) === ability)

  return { entries: byAbility, players, agents, abilities, player, agent, ability }
}

/** The kinds of ability in these uses, in the order coaches want them. */
export const kindsIn = (entries: AbilityUse[]): Kind[] => {
  const found = new Set(entries.map((e) => kindOf(e.ability)))
  return KINDS.filter((k) => found.has(k))
}

export const narrowAbilities = (entries: AbilityUse[], choice: Choice, playerLabel: (id: string) => string) =>
  narrow(entries, choice, playerLabel, (e) => e.ability)

export const narrowOperators = (entries: OperatorEntry[], choice: Choice, playerLabel: (id: string) => string) =>
  narrow(entries, choice, playerLabel, null)
