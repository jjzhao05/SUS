import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { chooseOpponent } from '../components/Header.tsx'
import { HomeMap } from '../components/HomeMap.tsx'
import { Picker } from '../components/Picker.tsx'
import { ErrorMessage, Loading, Notice, usePageTitle } from '../components/ui.tsx'
import { EXAMPLE_MAP, EXAMPLE_TEAM, FEW_ROUNDS } from '../config.ts'
import { loadHabits, loadReplay, loadReplayList, loadTeams } from '../data/source.ts'
import type { Replay, Team } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { mapsPlayed, selectSample } from '../lib/filters.ts'
import { homeView, type HomeView, type PinType } from '../lib/home.ts'
import { count, readable, readableDate, SIDE_LABEL } from '../lib/names.ts'
import { DEFAULTS, matchChoices, parseParams, toSearch, type MatchWindow, type ReportParams, type SideFilter } from '../lib/params.ts'
import { clearRecent, paramsOf, readRecent } from '../lib/recent.ts'
import { percent } from '../lib/stats.ts'
import { STEPS } from '../steps.ts'
import { loadMapFiles } from '../components/Report.tsx'

const MATCH_ITEMS = [
  { value: '5', name: 'Last 5' },
  { value: '10', name: 'Last 10' },
  { value: 'all', name: 'All' },
]
const SIDE_ITEMS = (['both', 'attack', 'defense'] as const).map((side) => ({ value: side, name: SIDE_LABEL[side] }))
const NO_TEAMS: Team[] = []

export function OpponentPage() {
  usePageTitle('Pick an opponent')
  const [search, setSearch] = useSearchParams()
  const params = matchChoices(parseParams(search))
  const teams = useResource('teams', loadTeams)
  const { state } = useLocation()
  // "Change opponent" on the other pages opens the picker, once it is there and the page has settled.
  const choose = teams.status === 'ready' && state?.choose === true
  useEffect(() => {
    if (!choose) return
    const wait = requestAnimationFrame(chooseOpponent)
    return () => cancelAnimationFrame(wait)
  }, [choose])
  const list = teams.status === 'ready' ? teams.data : NO_TEAMS
  const team = list.find((t) => t.team === params.team) ?? null
  const habits = useResource(team?.team ?? null, loadHabits)
  const data = team && habits.status === 'ready' ? habits.data : null
  const maps = useMemo(() => (data ? mapsPlayed(data) : []), [data])
  // A map from the link, if this team has played it. Otherwise the one they play most.
  const map = maps.find((m) => m.map === params.map)?.map ?? maps[0]?.map ?? null
  const { matches, side } = params
  const sample = useMemo(() => (data && map ? selectSample(data, map, matches, side) : null), [data, map, matches, side])

  const change = (next: Partial<ReportParams>) => setSearch(toSearch({ ...params, ...next }), { replace: true, preventScrollReset: true })

  // The map behind the form always shows the same example, so nobody takes this page for the report.
  const example = list.find((t) => t.name === EXAMPLE_TEAM) ?? null
  const exampleHabits = useResource(example?.team ?? null, loadHabits)
  const files = useResource('maps', loadMapFiles)
  const replays = useResource('rounds', loadReplayList)
  const shownData = exampleHabits.status === 'ready' ? exampleHabits.data : null
  const shownMap = useMemo(() => {
    const played = shownData ? mapsPlayed(shownData) : []
    return (played.find((m) => m.map === EXAMPLE_MAP) ?? played[0])?.map ?? null
  }, [shownData])
  const [info, shape] = useMemo(
    () =>
      files.status === 'ready' && shownMap
        ? [files.data[0][shownMap] ?? null, files.data[1]?.maps[shownMap] ?? null]
        : [null, null],
    [files, shownMap],
  )
  const view = useMemo(
    () => (shownData && shownMap && info ? homeView(shownData, shownMap, DEFAULTS, info, shape) : null),
    [shownData, shownMap, info, shape],
  )
  const roundId = (replays.status === 'ready' && example && replays.data[example.team]?.find((r) => r.map === shownMap)?.round) || null
  const round = useResource(roundId, loadReplay)
  const replay = round.status === 'ready' ? round.data : null
  const where = example && shownMap ? `${example.name} on ${readable(shownMap)}` : null
  const failed = habits.status === 'error' ? { ...habits, what: `${team?.name} report` } : exampleHabits.status === 'error' ? { ...exampleHabits, what: 'example' } : null

  const teamItems = useMemo(
    () =>
      list.map((t) => ({
        value: t.team,
        name: t.name,
        detail: `${count(t.series, 'match', 'matches')}, last ${readableDate(t.last_played)}`,
      })),
    [list],
  )
  const mapItems = useMemo(
    () => maps.map((m) => ({ value: m.map, name: readable(m.map), detail: count(m.matches, 'match', 'matches') })),
    [maps],
  )
  const [habitsStep, sitesStep, replayStep, planStep] = STEPS as [Step, Step, Step, Step]

  return (
    <div className="home">
      <HomeMap
        info={info}
        shape={shape}
        view={view}
        replay={replay}
        description={where ? `Map of ${where}, with where they use abilities and the Operator.` : 'Map'}
        caption={
          where && view ? (
            <>
              <b>{where}</b>, {count(view.sample.matches, 'match', 'matches')}, {count(view.sample.rounds.length, 'round')}
            </>
          ) : (
            exampleHabits.status === 'loading' && 'Loading the example'
          )
        }
        tip={(type) => pinTip(type, view!, { ...DEFAULTS, team: example!.team, map: shownMap })}
      >
        <section className="home-hero">
          <div>
            <h1>Scout your next VALORANT opponent</h1>
          </div>
          {teams.status === 'ready' ? (
            <form className="dock" aria-label="Next match" onSubmit={(e) => e.preventDefault()}>
              {params.team && !team && <Notice>Team not found</Notice>}
              <div className="dock-fields">
                <Picker
                  label="Opponent"
                  pins="team"
                  placeholder="Choose a team"
                  value={team?.team ?? null}
                  items={teamItems}
                  onChange={(id) => change({ team: id })}
                />
                <Picker
                  label="Map"
                  pins="map"
                  placeholder={!team ? 'Choose a team first' : habits.status === 'loading' ? 'Loading maps' : 'No maps'}
                  disabled={!map}
                  value={map}
                  items={mapItems}
                  onChange={(m) => change({ map: m })}
                />
                <Picker label="Matches" value={matches} items={MATCH_ITEMS} onChange={(m) => change({ matches: m as MatchWindow })} />
                <Picker label="Their side" value={side} items={SIDE_ITEMS} onChange={(s) => change({ side: s as SideFilter })} />
                {sample && sample.rounds.length > 0 ? (
                  <Link className="button" to={`/habits${toSearch({ ...params, map })}`}>
                    Open report
                  </Link>
                ) : (
                  <button type="button" className="button" disabled>
                    Open report
                  </button>
                )}
              </div>
              {failed && <ErrorMessage error={failed.error} retry={failed.retry} what={failed.what} />}
              {files.status === 'error' && <ErrorMessage error={files.error} retry={files.retry} what="map list" />}
              {map && sample && sample.available < Number(matches) && (
                <Notice>
                  Only {count(sample.available, 'match', 'matches')} on {readable(map)}
                </Notice>
              )}
              <div className="dock-foot">
                <Recent onPick={(report) => change(matchChoices(paramsOf(report)))} />
              </div>
            </form>
          ) : (
            <div className="dock">
              {teams.status === 'error' ? <ErrorMessage error={teams.error} retry={teams.retry} what="team list" /> : <Loading what="teams" />}
            </div>
          )}
        </section>
        <div className="home-stops">
          <Panel step={habitsStep}>
            <div className="home-heat" aria-hidden="true" />
            <div className="home-heat-ends">
              <span>Rarely</span>
              <span>Often</span>
            </div>
          </Panel>
          <Panel step={sitesStep}>{view && <Odds view={view} />}</Panel>
          <Panel step={replayStep}>
            {replay ? <RoundKey replay={replay} /> : replays.status === 'ready' && !roundId && where && <p className="home-note">No replay of {where}</p>}
          </Panel>
          <Panel step={planStep}>
            {view &&
              (view.plan.length > 0 ? (
                <ol>
                  {view.plan.map(({ text }, i) => (
                    <li key={text}>
                      <span>{i + 1}</span>
                      <span>{text}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="home-note">Not enough rounds</p>
              ))}
          </Panel>
        </div>
      </HomeMap>
    </div>
  )
}

type Step = (typeof STEPS)[number]

function Panel({ step, children }: { step: Step; children: ReactNode }) {
  return (
    <section className="home-stop" id={step.path.slice(1)} data-stop>
      <div className="home-hold">
        <div className="home-panel">
          <h2>{step.name}</h2>
          {children}
        </div>
      </div>
    </section>
  )
}

function Odds({ view: { odds, common } }: { view: HomeView }) {
  const top = odds.find((s) => s.site === common)?.attacked
  if (!top) return <p className="home-note">No site attacks</p>
  return (
    <>
      <p className="home-expect">
        Most likely:{' '}
        <span>
          {common}, {percent(top.part, top.whole)}
        </span>
      </p>
      <p className="home-note">{count(top.whole, 'attack round')}</p>
      {top.whole < FEW_ROUNDS && <p className="home-note">Small sample</p>}
    </>
  )
}

function RoundKey({ replay }: { replay: Replay }) {
  return (
    <ul className="home-key">
      <li>
        <i data-key="attack" /> Attackers: {replay.attack.name}
      </li>
      <li>
        <i data-key="defense" /> Defenders: {replay.defense.name}
      </li>
      <li>Scroll to play</li>
    </ul>
  )
}

function pinTip(type: PinType, { pins }: HomeView, report: ReportParams) {
  const { place, rounds, icon } = pins.find((p) => p.type === type)!
  const to = (choice: Partial<ReportParams>) => `/habits${toSearch({ ...report, ...choice })}`
  switch (type) {
    case 'smoke':
      return {
        title: `${readable(icon)} at ${place}`,
        text: `${count(rounds, 'round')}, estimated landing spot`,
        link: <Link to={to({ kinds: ['smokes'] })}>All smokes</Link>,
      }
    case 'trap':
      return {
        title: `${readable(icon)} at ${place}`,
        text: `Placed from here in ${count(rounds, 'round')}`,
        link: <Link to={to({ kinds: ['traps'] })}>All traps</Link>,
      }
    case 'operator':
      return {
        title: `Operator at ${place}`,
        text: `Held in ${count(rounds, 'round')}`,
        link: <Link to={to({ view: 'operator' })}>All Operator spots</Link>,
      }
  }
}

function Recent({ onPick }: { onPick: (report: ReturnType<typeof readRecent>[number]) => void }) {
  const [reports, setReports] = useState(readRecent)
  if (reports.length === 0) return null
  return (
    <div className="dock-recent">
      Last viewed:
      {reports.map((report) => (
        <button key={report.search} type="button" className="text-button" onClick={() => onPick(report)}>
          {report.teamName} on {readable(paramsOf(report).map ?? '')}
        </button>
      ))}
      <button
        type="button"
        className="text-button dock-clear"
        onClick={() => {
          clearRecent()
          setReports([])
        }}
      >
        Clear list
      </button>
    </div>
  )
}
