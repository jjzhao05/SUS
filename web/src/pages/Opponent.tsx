import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { HowItWorks } from '../components/HowItWorks.tsx'
import { Picker } from '../components/Picker.tsx'
import { Cloud, ErrorMessage, Loading, Notice, usePageTitle } from '../components/ui.tsx'
import { APP_FULL_NAME, APP_NAME, OUR_TEAMS } from '../config.ts'
import { loadHabits, loadTeams } from '../data/source.ts'
import type { Team } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { mapsPlayed, selectSample } from '../lib/filters.ts'
import { count, dateRange, readable, readableDate, SIDE_LABEL, sidePhrase } from '../lib/names.ts'
import { matchChoices, parseParams, toSearch, type MatchWindow, type ReportParams, type SideFilter } from '../lib/params.ts'
import { clearRecent, paramsOf, readRecent } from '../lib/recent.ts'

export function OpponentPage() {
  usePageTitle('Pick an opponent')
  const teams = useResource('teams', loadTeams)
  return (
    <>
      <section className="hero">
        <Cloud className="cloud-1" />
        <Cloud className="cloud-2" />
        <Cloud className="cloud-3" />
        <p className="hero-name">{APP_FULL_NAME}</p>
        <h1 className="display">Know how to beat your next opponent</h1>
        <p className="lead">
          {APP_NAME} turns a VALORANT team's past matches into maps of their traps, smokes and Operator spots.
        </p>
      </section>
      <div className="page page-opponent">
        {teams.status === 'ready' ? (
          <NextMatch teams={teams.data} />
        ) : teams.status === 'error' ? (
          <ErrorMessage error={teams.error} retry={teams.retry} what="team list" />
        ) : (
          <div className="card">
            <Loading what="teams" />
          </div>
        )}
        <RecentReports />
        <HowItWorks />
      </div>
    </>
  )
}

const MATCH_ITEMS = [
  { value: '5', name: 'Last 5 on this map' },
  { value: '10', name: 'Last 10 on this map' },
  { value: 'all', name: 'All on this map' },
]
const SIDE_ITEMS = (['both', 'attack', 'defense'] as const).map((side) => ({ value: side, name: SIDE_LABEL[side] }))

function NextMatch({ teams }: { teams: Team[] }) {
  const [search, setSearch] = useSearchParams()
  const params = matchChoices(parseParams(search))
  const team = teams.find((t) => t.team === params.team) ?? null
  const habits = useResource(team?.team ?? null, loadHabits)
  const data = habits.status === 'ready' ? habits.data : null

  const maps = useMemo(() => (data ? mapsPlayed(data) : []), [data])
  // A map from the link, if this team has played it. Otherwise the one they play most.
  const map = maps.find((m) => m.map === params.map)?.map ?? maps[0]?.map ?? null
  const teamItems = useMemo(
    () =>
      teams.map((t) => ({
        value: t.team,
        name: t.name,
        detail: `${count(t.series, 'match', 'matches')}, last ${readableDate(t.last_played)}`,
      })),
    [teams],
  )
  const mapItems = useMemo(
    () => maps.map((m) => ({ value: m.map, name: readable(m.map), detail: count(m.matches, 'match', 'matches') })),
    [maps],
  )
  const sample = useMemo(
    () => (data && map ? selectSample(data, map, params.matches, params.side) : null),
    [data, map, params.matches, params.side],
  )
  const change = (next: Partial<ReportParams>) =>
    setSearch(toSearch({ ...params, map, ...next }), { replace: true, preventScrollReset: true })

  const ours = teams.filter((t) => OUR_TEAMS.includes(t.name))
  const wanted = Number(params.matches)
  const ready = team && map && sample && sample.rounds.length > 0

  return (
    <section className="card next-match" aria-labelledby="next-title">
      <h2 id="next-title" className="card-title">
        Next match
      </h2>
      {params.team && !team && <Notice>That link points to a team we don't have. Pick one from the list.</Notice>}
      <div className="next-fields">
        <Picker
          label="Opponent"
          pins="team"
          placeholder={`Search ${teams.length} teams`}
          value={team?.team ?? null}
          items={teamItems}
          onChange={(id) => change({ team: id, map: id === team?.team ? map : null })}
        />
        <Picker
          label="Map"
          pins="map"
          placeholder={team ? 'Loading maps' : 'Pick a team first'}
          disabled={!map}
          value={map}
          items={mapItems}
          onChange={(m) => change({ map: m })}
        />
        <Picker
          label="Matches"
          value={params.matches}
          items={MATCH_ITEMS}
          onChange={(m) => change({ matches: m as MatchWindow })}
        />
        <Picker label="Their side" value={params.side} items={SIDE_ITEMS} onChange={(side) => change({ side: side as SideFilter })} />
      </div>
      {habits.status === 'error' && (
        <ErrorMessage error={habits.error} retry={habits.retry} what={`${team?.name} report`} />
      )}
      <div className="next-result">
        <div aria-live="polite">
          {!team && ours.length > 0 && (
            <p className="self-scout">
              Or scout ourselves:
              {ours.map((t) => (
                <button key={t.team} type="button" className="text-button" onClick={() => change({ team: t.team, map: null })}>
                  {t.name}
                </button>
              ))}
            </p>
          )}
          {habits.status === 'loading' && <Loading what={`${team?.name} matches`} />}
          {team && map && sample && (
            <>
              <p className="sample">
                Uses{' '}
                <strong>
                  {count(sample.matches, 'match', 'matches')}, {count(sample.rounds.length, 'round')}
                </strong>{' '}
                of {team.name} on {readable(map)}
                {params.side !== 'both' && ` ${sidePhrase(params.side)}`}
              </p>
              {sample.dates && <p className="muted">{dateRange(sample.dates.from, sample.dates.to)}</p>}
            </>
          )}
        </div>
        {ready ? (
          <Link className="button button-main" to={`/habits${toSearch({ ...params, map })}`}>
            See their habits
          </Link>
        ) : (
          <button type="button" className="button button-main" disabled>
            See their habits
          </button>
        )}
      </div>
      {sample && map && sample.available < wanted && (
        <Notice>
          Only {count(sample.available, 'match', 'matches')} on {readable(map)} {sample.available === 1 ? 'is' : 'are'}{' '}
          available, not {wanted}.
        </Notice>
      )}
    </section>
  )
}

function RecentReports() {
  const [reports, setReports] = useState(readRecent)
  if (reports.length === 0) return null
  return (
    <section className="recent" aria-labelledby="recent-title">
      <div className="recent-head">
        <h2 id="recent-title" className="section-title">
          Recent reports
        </h2>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            clearRecent()
            setReports([])
          }}
        >
          Clear list
        </button>
      </div>
      <ul>
        {reports.map((report) => {
          const { map, matches, side } = paramsOf(report)
          return (
            <li key={report.search}>
              <Link className="card" to={`/habits${report.search}`}>
                <span>
                  <b>
                    {report.teamName} on {readable(map ?? '')}
                  </b>
                  <span className="muted">
                    {matches === 'all' ? 'All matches' : `Last ${matches} matches`}, {sidePhrase(side)}
                  </span>
                </span>
                <span className="muted">Viewed {readableDate(localDay(report.viewedAt))}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The viewer's own calendar day, as "2026-01-31". */
function localDay(time: string): string {
  const d = new Date(time)
  if (Number.isNaN(d.getTime())) return time
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}
