import { useEffect, useState, type ReactNode, type Ref } from 'react'
import { Link, useSearchParams } from 'react-router'
import { DataError, loadHabits, loadMaps, loadMapShapes, loadOperatorTargets } from '../data/source.ts'
import type { Habits, MapInfo, MapsFile, MapShapesFile, OperatorTargetsFile } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { mapsPlayed } from '../lib/filters.ts'
import { count, readable } from '../lib/names.ts'
import { parseParams, type MatchWindow, type ReportParams } from '../lib/params.ts'
import { Segments } from './Choices.tsx'
import { Grip } from './Grip.tsx'
import { Shell } from './Shell.tsx'
import { Credits, ErrorMessage, Loading, Message, usePageTitle } from './ui.tsx'

export const loadMapFiles = () => Promise.all([loadMaps(), loadMapShapes(), loadOperatorTargets()])

/** What every report page starts with. */
export interface ReportData {
  habits: Habits
  map: string
  info: MapInfo
  maps: MapsFile
  shapes: MapShapesFile | null
  targets: OperatorTargetsFile | null
  params: ReportParams
}

/** Loads the team and the map from the link, or says what is missing. */
export function ReportPage({ name, children }: { name: string; children: (data: ReportData) => ReactNode }) {
  const [search] = useSearchParams()
  const params = parseParams(search)
  const habits = useResource(params.team, loadHabits)
  const maps = useResource('maps', loadMapFiles)
  usePageTitle(habits.status === 'ready' ? `${name}: ${habits.data.name}` : name)

  const pick = <Link className="button" to="/">Pick an opponent</Link>
  if (!params.team) {
    return (
      <Shell title={name}>
        <Message title="No opponent picked" action={pick}>
          Choose a team and a map first.
        </Message>
      </Shell>
    )
  }
  if (habits.status === 'error') {
    return (
      <Shell title={name}>
        {habits.error instanceof DataError && habits.error.kind === 'missing' ? (
          <Message
            title="No report for this team"
            role="alert"
            action={
              <div className="message-actions">
                {pick}
                <button type="button" className="button button-light" onClick={habits.retry}>
                  Try again
                </button>
              </div>
            }
          >
            The link may be wrong, or this team's data has not been exported yet.
          </Message>
        ) : (
          <ErrorMessage error={habits.error} retry={habits.retry} what="team report" />
        )}
      </Shell>
    )
  }
  if (maps.status === 'error') {
    return (
      <Shell title={name}>
        <ErrorMessage error={maps.error} retry={maps.retry} what="map list" />
      </Shell>
    )
  }
  if (habits.status !== 'ready' || maps.status !== 'ready') {
    return (
      <Shell title={name}>
        <div className="card">
          <Loading what="the report" />
        </div>
      </Shell>
    )
  }
  const played = mapsPlayed(habits.data)
  const map = played.find((m) => m.map === params.map)?.map ?? played[0]?.map
  const info = map && maps.data[0][map]
  if (!map || !info) {
    return (
      <Shell title={name}>
        <Message title="No map data">
          {map ? `We have no site positions for ${readable(map)}.` : `${habits.data.name} has no recorded rounds.`}
        </Message>
      </Shell>
    )
  }
  return children({ habits: habits.data, map, info, maps: maps.data[0], shapes: maps.data[1], targets: maps.data[2], params })
}

type Sizes = Record<'left' | 'right' | 'below', number | null>
/** The widths stay when another page opens. */
let kept: Sizes = { left: null, right: null, below: null }

interface FrameProps {
  /** The question this page answers. */
  title: string
  team: string
  map: string
  /** How much the page is based on. */
  basis: string
  filters: ReactNode
  /** The map, and the strip below it. */
  middle: ReactNode
  details: ReactNode
  detailsRef?: Ref<HTMLElement>
}

/** Filters, map and details side by side. */
export function ReportFrame({ title, team, map, basis, filters, middle, details, detailsRef }: FrameProps) {
  const [sizes, setSizes] = useState(kept)
  const below = useMedia('(max-width: 940px)')
  const resize = (panel: keyof Sizes, size: number | null) => {
    kept = { ...kept, [panel]: size }
    setSizes(kept)
  }
  const pixels = (size: number | null) => (size ? `${size}px` : undefined)
  return (
    <div className="panes" style={{ '--left': pixels(sizes.left), '--right': pixels(sizes.right), '--below': pixels(sizes.below) } as React.CSSProperties}>
      <section className="pane-left" aria-label="Filters">
        <div>
          <h1>{title}</h1>
          <p className="muted">
            {team} on {readable(map)}
            <br />
            {basis}
          </p>
        </div>
        {filters}
      </section>
      <div className="pane-middle">{middle}</div>
      <section className="pane-right" aria-label="Details" ref={detailsRef}>
        {details}
        <Credits />
      </section>
      <Grip side="left" label="Resize the filters" onSize={(px) => resize('left', px)} />
      <Grip side="right" label="Resize the details" below={below} onSize={(px) => resize(below ? 'below' : 'right', px)} />
    </div>
  )
}

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const list = matchMedia(query)
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}

/** "All 12 matches", "Last 5 matches", or "7 matches" when another filter leaves some out. */
export const matchesText = (matches: MatchWindow, found: number, filtered = false) =>
  `${matches !== 'all' ? 'Last ' : filtered ? '' : 'All '}${count(found, 'match', 'matches')}`

const MATCHES: { value: MatchWindow; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: '10', label: 'Last 10' },
  { value: '5', label: 'Last 5' },
]

export const MatchFilter = ({ value, onChange }: { value: MatchWindow; onChange: (value: MatchWindow) => void }) => (
  <Segments label="Matches" value={value} choices={MATCHES} onChange={onChange} />
)
