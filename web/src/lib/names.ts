import type { Side } from '../data/types.ts'

/** Names that do not follow the usual pattern. */
const EXACT: Record<string, string> = {
  'kay/o': 'KAY/O',
  'flash-drive': 'FLASH/drive',
  'frag-ment': 'FRAG/ment',
  'null-cmd': 'NULL/cmd',
  'zero-point': 'ZERO/point',
  'm-pulse': 'M-pulse',
}
const SMALL_WORDS = new Set(['the', 'of', 'and'])

/** "dark-cover" becomes "Dark Cover". Works for maps, agents and abilities. */
export function readable(id: string): string {
  return (
    EXACT[id] ??
    id
      .split('-')
      .filter(Boolean)
      .map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
      .join(' ')
  )
}

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export function readableDate(day: string): string {
  const date = new Date(`${day.slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(date.getTime()) ? day : dateFormat.format(date)
}

export const dateRange = (from: string, to: string) =>
  from === to ? readableDate(from) : `${readableDate(from)} to ${readableDate(to)}`

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`)

export const SIDE_LABEL: Record<Side | 'both', string> = { attack: 'Attack', defense: 'Defense', both: 'Both' }
export const sidePhrase = (side: Side | 'both') =>
  ({ attack: 'on attack', defense: 'on defense', both: 'on both sides' })[side]

/** The icon's file name: "viper's-pit" is "viper-s-pit", and "KAY/O" and "kay/o" are both "kay-o". */
export const iconFile = (id: string) => id.toLowerCase().replace(/[^a-z0-9]+/g, '-')
export const agentFile = iconFile
