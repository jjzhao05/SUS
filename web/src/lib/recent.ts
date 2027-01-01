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

/** Each team and map is listed once, with the filters used last. */
function placeOf(report: RecentReport): string | null {
  const { team, map } = paramsOf(report)
  return team && map ? `${team}|${map}` : null
}

export function readRecent(store = browserStore()): RecentReport[] {
  try {
    const saved: unknown = JSON.parse(store?.getItem(KEY) ?? '[]')
    if (!Array.isArray(saved)) return []
    const places = new Set<string>()
    return saved
      .filter(isReport)
      .filter((r) => {
        const place = placeOf(r)
        if (!place || places.has(place)) return false
        places.add(place)
        return true
      })
      .slice(0, RECENT_LIMIT)
  } catch {
    return []
  }
}

export function saveRecent(params: ReportParams, teamName: string, now = new Date(), store = browserStore()): void {
  const search = toSearch(matchChoices(params))
  const report = { teamName, search, viewedAt: now.toISOString() }
  const rest = readRecent(store).filter((r) => placeOf(r) !== placeOf(report))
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
