import { RECENT_LIMIT } from '../config.ts'
import { matchChoices, parseParams, toSearch, type ReportParams } from './params.ts'

const KEY = 'scouting.recent-reports'

export interface RecentReport {
  teamName: string
  search: string
  viewedAt: string
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const browserStore = (): Store | null => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export const paramsOf = (report: RecentReport) => parseParams(new URLSearchParams(report.search))

function isReport(v: unknown): v is RecentReport {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return [r.teamName, r.search, r.viewedAt].every((x) => typeof x === 'string')
}

export function readRecent(store = browserStore()): RecentReport[] {
  try {
    const saved: unknown = JSON.parse(store?.getItem(KEY) ?? '[]')
    if (!Array.isArray(saved)) return []
    return saved.filter(isReport).filter((r) => paramsOf(r).team && paramsOf(r).map).slice(0, RECENT_LIMIT)
  } catch {
    return []
  }
}

export function saveRecent(params: ReportParams, teamName: string, now = new Date(), store = browserStore()): void {
  const search = toSearch(matchChoices(params))
  const report = { teamName, search, viewedAt: now.toISOString() }
  const rest = readRecent(store).filter((r) => r.search !== search)
  try {
    store?.setItem(KEY, JSON.stringify([report, ...rest].slice(0, RECENT_LIMIT)))
  } catch {
    // Storage can be full or blocked. The list is a convenience, so carry on without it.
  }
}

export function clearRecent(store = browserStore()): void {
  try {
    store?.removeItem(KEY)
  } catch {
    // See saveRecent.
  }
}
