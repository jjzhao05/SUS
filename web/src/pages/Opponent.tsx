import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { chooseOpponent } from '../components/Header.tsx'
import { HomeMap } from '../components/HomeMap.tsx'
import { Picker } from '../components/Picker.tsx'
import { ErrorMessage, Loading, Notice, usePageTitle } from '../components/ui.tsx'
import { EXAMPLE, FEW_ROUNDS } from '../config.ts'
import { loadHabits, loadReplay, loadReplayList, loadTeams } from '../data/source.ts'
import type { Replay, Team } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { mapsPlayed } from '../lib/filters.ts'
import { homeView, type HomeView, type PinType } from '../lib/home.ts'
import { count, readable, readableDate, SIDE_LABEL, sidePhrase } from '../lib/names.ts'
import { matchChoices, parseParams, toSearch, type MatchWindow, type ReportParams, type SideFilter } from '../lib/params.ts'
import { clearRecent, paramsOf, readRecent } from '../lib/recent.ts'
import { percent } from '../lib/stats.ts'
import { STEPS } from '../steps.ts'
import { loadMapFiles } from '../components/Report.tsx'

const MATCH_ITEMS = [
  { value: '5', name: 'Last 5 on this map' },
  { value: '10', name: 'Last 10 on this map' },
  { value: 'all', name: 'All on this map' },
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
  /** Before anyone picks a team, the map shows an example with real matches. */
  const shown = team ?? list.find((t) => t.name === EXAMPLE.team) ?? null
  const habits = useResource(shown?.team ?? null, loadHabits)
  const files = useResource('maps', loadMapFiles)
  const replays = useResource('rounds', loadReplayList)

  const data = habits.status === 'ready' ? habits.data : null
  const maps = useMemo(() => (data ? mapsPlayed(data) : []), [data])
  // A map from the link, if this team has played it. Otherwise the one they play most.
  const wantedMap = params.map ?? (team ? null : EXAMPLE.map)
  const map = maps.find((m) => m.map === wantedMap)?.map ?? maps[0]?.map ?? null
  const { matches, side } = params

  const [info, shape, targets] = useMemo(
    () =>
      files.status === 'ready' && map
        ? [files.data[0][map] ?? null, files.data[1]?.maps[map] ?? null, files.data[2]]
        : [null, null, null],
    [files, map],
  )
  const view = useMemo(
    () => (data && map && info ? homeView(data, map, { matches, side }, info, shape, targets) : null),
    [data, map, info, shape, targets, matches, side],
  )
  const roundId = (replays.status === 'ready' && shown && replays.data[shown.team]?.find((r) => r.map === map)?.round) || null
  const round = useResource(roundId, loadReplay)
  const replay = round.status === 'ready' ? round.data : null

  const change = (next: Partial<ReportParams>) => setSearch(toSearch({ ...params, ...next }), { replace: true, preventScrollReset: true })
  const report: ReportParams = { ...params, team: shown?.team ?? null, map }
  const where = shown && map ? `${shown.name} on ${readable(map)}` : null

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
  const [usual, next, past, plan] = STEPS.slice(1) as [Step, Step, Step, Step]

  return (
    <div className="home">
      <HomeMap
        info={info}
        shape={shape}
        view={view}
        replay={replay}
        description={where ? `Map of ${where}, with where they use abilities and the Operator.` : 'Map'}
        tip={(type) => pinTip(type, view!, report)}
      >
        <section className="home-hero">
          <div>
            <h1>Scout any VALORANT team before you play them</h1>
            <p className="home-lead">{STEPS[0]!.detail}</p>
            <p className="home-shown" role="status">
              {where && view ? (
                <>
                  {!team && 'Example: '}
                  <b>{where}</b>
                  {side !== 'both' && ` ${sidePhrase(side)}`}, {count(view.sample.matches, 'match', 'matches')}, {count(view.sample.rounds.length, 'round')}
                </>
              ) : (
                habits.status === 'loading' && `Loading ${shown?.name}`
              )}
            </p>
          </div>
          {teams.status === 'ready' ? (
            <form className="dock" aria-label="Next match" onSubmit={(e) => e.preventDefault()}>
              {params.team && !team && <Notice>That link points to a team we don't have. Pick one from the list.</Notice>}
              <div className="dock-fields">
                <Picker
                  label="Opponent"
                  pins="team"
                  placeholder="Choose a team"
                  value={team?.team ?? null}
                  items={teamItems}
                  onChange={(id) => change({ team: id, map })}
                />
                <Picker
                  label="Map"
                  pins="map"
                  placeholder={habits.status === 'loading' ? 'Loading maps' : 'No maps'}
                  disabled={!map}
                  value={map}
                  items={mapItems}
                  onChange={(m) => change({ map: m })}
                />
                <Picker label="Matches" value={matches} items={MATCH_ITEMS} onChange={(m) => change({ matches: m as MatchWindow })} />
                <Picker label="Their side" value={side} items={SIDE_ITEMS} onChange={(s) => change({ side: s as SideFilter })} />
                {team && map && view && view.sample.rounds.length > 0 ? (
                  <Link className="button" to={`/habits${toSearch(report)}`}>
                    Get scouting report
                  </Link>
                ) : (
                  <button type="button" className="button" disabled>
                    Get scouting report
                  </button>
                )}
              </div>
              {habits.status === 'error' && <ErrorMessage error={habits.error} retry={habits.retry} what={`${shown?.name} report`} />}
              {files.status === 'error' && <ErrorMessage error={files.error} retry={files.retry} what="map list" />}
              {team && map && view && view.sample.available < Number(matches) && (
                <Notice>
                  Only {count(view.sample.available, 'match', 'matches')} on {readable(map)} {view.sample.available === 1 ? 'is' : 'are'} available, not {matches}.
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
          <Panel step={usual}>
            <div className="home-heat" aria-hidden="true" />
            <div className="home-heat-ends">
              <span>Rarely</span>
              <span>Often</span>
            </div>
          </Panel>
          <Panel step={next}>{view && <Odds view={view} />}</Panel>
          <Panel step={past}>
            {replay ? <RoundKey replay={replay} /> : replays.status === 'ready' && !roundId && where && <p className="home-note">There is no replay of {where} yet.</p>}
          </Panel>
          <Panel step={plan} paper>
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
                <p className="home-note">There are too few rounds here to suggest anything.</p>
              ))}
          </Panel>
        </div>
      </HomeMap>
      <section className="home-end">
        <div>
          <h2>{STEPS[0]!.question}</h2>
          <button type="button" onClick={chooseOpponent}>
            Choose an opponent
          </button>
        </div>
      </section>
    </div>
  )
}

type Step = (typeof STEPS)[number]

function Panel({ step, paper, children }: { step: Step; paper?: boolean; children: ReactNode }) {
  return (
    <section className="home-stop" data-stop>
      <div className="home-hold">
        <div className="home-panel" data-paper={paper}>
          <h2>{step.question}</h2>
          <p>{step.detail}</p>
          {children}
        </div>
      </div>
    </section>
  )
}

function Odds({ view: { odds, common } }: { view: HomeView }) {
  const top = odds.find((s) => s.site === common)?.attacked
  if (!top) return <p className="home-note">They never attacked a site in these matches.</p>
  return (
    <>
      <p className="home-expect">
        Most likely:{' '}
        <span>
          {common}, {percent(top.part, top.whole)}
        </span>
      </p>
      <p className="home-note">Based on {count(top.whole, 'attack round')}</p>
      {top.whole < FEW_ROUNDS && <p className="home-note">So few rounds can easily mislead.</p>}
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
    </ul>
  )
}

function pinTip(type: PinType, { pins }: HomeView, report: ReportParams) {
  const { place, times } = pins.find((p) => p.type === type)!
  const to = (choice: Partial<ReportParams>) => `/habits${toSearch({ ...report, ...choice })}`
  switch (type) {
    case 'smoke':
      return {
        title: `Smokes from ${place}`,
        text: `They used ${count(times, 'smoke')} while standing here.`,
        link: <Link to={to({ kinds: ['smokes'] })}>See all smokes</Link>,
      }
    case 'trap':
      return {
        title: `Traps at ${place}`,
        text: `They placed ${count(times, 'trap')} while standing here.`,
        link: <Link to={to({ kinds: ['traps'] })}>See all traps</Link>,
      }
    case 'operator':
      return {
        title: `Operator at ${place}`,
        text: `They got ${count(times, 'kill')} with it from here.`,
        link: <Link to={to({ view: 'operator', hits: true })}>See Operator spots</Link>,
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
