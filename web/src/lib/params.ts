import type { Phase, Side } from '../data/types.ts'
import { KINDS, type Kind } from './abilities.ts'
import { WINDOWS, type TimeWindow } from './outcomes.ts'

export type MatchWindow = '5' | '10' | 'all'
export type SideFilter = Side | 'both'
export type View = 'abilities' | 'operator' | 'odin'

const VIEWS: View[] = ['abilities', 'operator', 'odin']

/** Everything a report link holds. Null means nothing chosen, or "All" for player, agent and ability. */
export interface ReportParams {
  team: string | null
  map: string | null
  matches: MatchWindow
  side: SideFilter
  /** Game version, such as "11.00". */
  patch: string | null
  /** Five agents joined with "_". */
  comp: string | null
  view: View
  /** Null picks the first kind this team uses, starting with traps. */
  kind: Kind | 'all' | null
  when: Phase | 'all'
  /** For weapons: part of the round. */
  time: TimeWindow | 'all'
  player: string | null
  agent: string | null
  ability: string | null
  hits: boolean
  /** Show which way they faced. Needs an ability, because lines for all of them would cover the map. */
  facing: boolean
  /** The chosen top spot, counted from 1. */
  spot: number | null
  round: string | null
}

export const DEFAULTS: ReportParams = {
  team: null,
  map: null,
  matches: '5',
  side: 'both',
  patch: null,
  comp: null,
  view: 'abilities',
  kind: null,
  when: 'all',
  time: 'all',
  player: null,
  agent: null,
  ability: null,
  hits: false,
  facing: false,
  spot: null,
  round: null,
}

const ID = /^[a-z0-9'/._-]{1,80}$/i

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.find((option) => option === value) ?? fallback
}

const id = (value: string | null) => (value !== null && ID.test(value) ? value : null)

export function parseParams(search: URLSearchParams): ReportParams {
  const team = search.get('team')
  return {
    team: team !== null && /^\d{1,12}$/.test(team) ? team : null,
    map: id(search.get('map')),
    matches: oneOf(search.get('matches'), ['5', '10', 'all'], DEFAULTS.matches),
    side: oneOf(search.get('side'), ['attack', 'defense', 'both'], DEFAULTS.side),
    patch: id(search.get('patch')),
    comp: id(search.get('comp')),
    view: oneOf(search.get('view'), VIEWS, DEFAULTS.view),
    kind: [...KINDS, 'all' as const].find((k) => k === search.get('kind')) ?? null,
    when: oneOf(search.get('when'), ['before', 'during', 'after', 'all'], DEFAULTS.when),
    time: oneOf(search.get('time'), [...WINDOWS.map((w) => w.value), 'all'], DEFAULTS.time),
    player: id(search.get('player')),
    agent: id(search.get('agent')),
    ability: id(search.get('ability')),
    hits: search.get('hits') === '1',
    facing: search.get('facing') === '1',
    spot: ['1', '2', '3'].includes(search.get('spot') ?? '') ? Number(search.get('spot')) : null,
    round: id(search.get('round')),
  }
}

/** The opposite of parseParams. Leaves out filters set to "All" to keep links short. */
export function toSearch(p: ReportParams): string {
  const search = new URLSearchParams()
  if (p.team) search.set('team', p.team)
  if (p.map) search.set('map', p.map)
  search.set('matches', p.matches)
  search.set('side', p.side)
  if (p.patch) search.set('patch', p.patch)
  if (p.comp) search.set('comp', p.comp)
  search.set('view', p.view)
  if (p.player) search.set('player', p.player)
  if (p.agent) search.set('agent', p.agent)
  if (p.view === 'abilities') {
    if (p.kind) search.set('kind', p.kind)
    if (p.when !== 'all') search.set('when', p.when)
    if (p.ability) search.set('ability', p.ability)
    if (p.ability && p.facing) search.set('facing', '1')
  } else {
    if (p.time !== 'all') search.set('time', p.time)
    if (p.hits) search.set('hits', '1')
  }
  if (p.spot) search.set('spot', String(p.spot))
  if (p.round) search.set('round', p.round)
  return `?${search}`
}

/** Just the match choices, for moving between pages. */
export const matchChoices = ({ team, map, matches, side }: ReportParams): ReportParams => ({
  ...DEFAULTS,
  team,
  map,
  matches,
  side,
})
