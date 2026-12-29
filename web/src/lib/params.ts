import type { Side } from '../data/types.ts'

export type MatchWindow = '5' | '10' | 'all'
export type SideFilter = Side | 'both'
export type View = 'abilities' | 'operator'

/** Everything a report link holds. Null means nothing chosen, or "All" for player, agent and ability. */
export interface ReportParams {
  team: string | null
  map: string | null
  matches: MatchWindow
  side: SideFilter
  view: View
  player: string | null
  agent: string | null
  ability: string | null
  hits: boolean
  /** Show which way they faced. Needs an ability, because lines for all of them would cover the map. */
  facing: boolean
}

export const DEFAULTS: ReportParams = {
  team: null,
  map: null,
  matches: '5',
  side: 'both',
  view: 'abilities',
  player: null,
  agent: null,
  ability: null,
  hits: false,
  facing: false,
}

const ID = /^[a-z0-9'/_-]{1,60}$/i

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
    view: oneOf(search.get('view'), ['abilities', 'operator'], DEFAULTS.view),
    player: id(search.get('player')),
    agent: id(search.get('agent')),
    ability: id(search.get('ability')),
    hits: search.get('hits') === '1',
    facing: search.get('facing') === '1',
  }
}

/** The opposite of parseParams. Leaves out filters set to "All" to keep links short. */
export function toSearch(p: ReportParams): string {
  const search = new URLSearchParams()
  if (p.team) search.set('team', p.team)
  if (p.map) search.set('map', p.map)
  search.set('matches', p.matches)
  search.set('side', p.side)
  search.set('view', p.view)
  if (p.player) search.set('player', p.player)
  if (p.agent) search.set('agent', p.agent)
  if (p.view === 'abilities') {
    if (p.ability) search.set('ability', p.ability)
    if (p.ability && p.facing) search.set('facing', '1')
  } else if (p.hits) search.set('hits', '1')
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
