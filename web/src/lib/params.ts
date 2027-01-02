import type { Phase, Side } from '../data/types.ts'
import { KINDS, type Kind } from './abilities.ts'
import { parseRange, rangeText, type TimeRange } from './times.ts'

export type MatchWindow = '5' | '10' | 'all'
export type SideFilter = Side | 'both'
export type View = 'abilities' | 'operator' | 'odin'
/** What the map shows: exact spots, a heatmap of where they stood, or a heatmap of where it landed. */
export type Where = 'exact' | 'stood' | 'landed'

const VIEWS: View[] = ['abilities', 'operator', 'odin']

/** The types of utility that are on before anyone changes them. */
export const FIRST_KINDS: readonly Kind[] = ['smokes', 'traps']

/** Everything a report link holds. Null means nothing chosen, or "All" for players, agent and ability. */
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
  /** Null means the first kinds, or the kind of the chosen ability. */
  kinds: readonly Kind[] | null
  when: Phase | 'all'
  time: TimeRange | null
  /** Empty means that everyone is off. */
  players: string[] | null
  agent: string | null
  ability: string | null
  hits: boolean
  /** Show which way they faced. Needs an ability, because lines for all of them would cover the map. */
  facing: boolean
  where: Where
  /** The chosen top spot, counted from 1. */
  spot: number | null
  round: string | null
  /** The open site on Sites. */
  site: string | null
  /** The early sign on Sites, such as "paranoia.A". */
  sign: string | null
}

export const DEFAULTS: ReportParams = {
  team: null,
  map: null,
  matches: 'all',
  side: 'both',
  patch: null,
  comp: null,
  view: 'abilities',
  kinds: null,
  when: 'all',
  time: null,
  players: null,
  agent: null,
  ability: null,
  hits: false,
  facing: false,
  where: 'exact',
  spot: null,
  round: null,
  site: null,
  sign: null,
}

const ID = /^[a-z0-9'/._-]{1,80}$/i

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.find((option) => option === value) ?? fallback
}

const id = (value: string | null) => (value !== null && ID.test(value) ? value : null)

/** Several choices are joined with "_", and "none" means none of them. */
const list = (value: string | null) => (value === null ? null : value === 'none' ? [] : value.split('_').filter((v) => ID.test(v)))
const listText = (values: readonly string[]) => values.join('_') || 'none'

function parseKinds(value: string | null): Kind[] | null {
  if (value === 'all') return [...KINDS]
  const wanted = list(value)
  const kinds = wanted && KINDS.filter((k) => wanted.includes(k))
  // A link with only unknown types is a mistake, not a choice.
  return kinds?.length || value === 'none' ? kinds : null
}

function parsePlayers(value: string | null): string[] | null {
  const players = list(value)
  return players?.length || value === 'none' ? players : null
}

/** Numbered spots are circles on the heatmap, and so are the aim lines. */
const firstWhere = ({ spot, facing }: Pick<ReportParams, 'spot' | 'facing'>): Where => (spot || facing ? 'stood' : DEFAULTS.where)

export function parseParams(search: URLSearchParams): ReportParams {
  const team = search.get('team')
  const spot = ['1', '2', '3'].includes(search.get('spot') ?? '') ? Number(search.get('spot')) : null
  const facing = search.get('facing') === '1'
  return {
    team: team !== null && /^\d{1,12}$/.test(team) ? team : null,
    map: id(search.get('map')),
    matches: oneOf(search.get('matches'), ['5', '10', 'all'], DEFAULTS.matches),
    side: oneOf(search.get('side'), ['attack', 'defense', 'both'], DEFAULTS.side),
    patch: id(search.get('patch')),
    comp: id(search.get('comp')),
    view: oneOf(search.get('view'), VIEWS, DEFAULTS.view),
    kinds: parseKinds(search.get('kind')),
    when: oneOf(search.get('when'), ['before', 'during', 'after', 'all'], DEFAULTS.when),
    time: parseRange(search.get('time')),
    players: parsePlayers(search.get('player')),
    agent: id(search.get('agent')),
    ability: id(search.get('ability')),
    hits: search.get('hits') === '1',
    facing,
    where: oneOf(search.get('where'), ['exact', 'stood', 'landed'], firstWhere({ spot, facing })),
    spot,
    round: id(search.get('round')),
    site: id(search.get('site')),
    sign: id(search.get('sign')),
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
  if (p.players) search.set('player', listText(p.players))
  if (p.agent) search.set('agent', p.agent)
  if (p.view === 'abilities') {
    if (p.kinds) search.set('kind', listText(p.kinds))
    if (p.when !== 'all') search.set('when', p.when)
    if (p.ability) search.set('ability', p.ability)
    if (p.ability && p.facing) search.set('facing', '1')
  } else {
    if (p.hits) search.set('hits', '1')
  }
  if (p.time) search.set('time', rangeText(p.time))
  // Left out when the link would show the same thing without it.
  if (p.where !== firstWhere({ spot: p.spot, facing: search.has('facing') })) search.set('where', p.where)
  if (p.spot) search.set('spot', String(p.spot))
  if (p.round) search.set('round', p.round)
  if (p.site) search.set('site', p.site)
  if (p.sign) search.set('sign', p.sign)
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
