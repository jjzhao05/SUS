import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Agent, AgentPicture } from '../components/Agent.tsx'
import { HabitMap } from '../components/HabitMap.tsx'
import { ErrorMessage, Loading, Message, Meter, usePageTitle } from '../components/ui.tsx'
import { loadHabits, loadLeague } from '../data/source.ts'
import type { Habits, MapInfo, MapShapesFile, SiteName } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { KIND_LABEL, kindOf } from '../lib/abilities.ts'
import { mapsPlayed, playerLabels, selectSample } from '../lib/filters.ts'
import { backtest } from '../lib/backtest.ts'
import { openLeague, type League } from '../lib/league.ts'
import { castMarks } from '../lib/marks.ts'
import { count, dateRange, readable, readableDate, SIDE_LABEL } from '../lib/names.ts'
import { useNotes } from '../lib/notes.ts'
import { rate, roundsWon, type Share } from '../lib/outcomes.ts'
import { matchChoices, parseParams, toSearch, type ReportParams } from '../lib/params.ts'
import { lineup, sidePlan, type SidePlan } from '../lib/plan.ts'
import { describeSpot } from '../lib/spots.ts'
import { outOf, percent } from '../lib/stats.ts'
import { loadMapFiles } from '../components/Report.tsx'

export function PlanPage() {
  const [search] = useSearchParams()
  const params = parseParams(search)
  const habits = useResource(params.team, loadHabits)
  const maps = useResource('maps', loadMapFiles)
  usePageTitle(habits.status === 'ready' ? `Game plan for ${habits.data.name}` : 'Game plan')

  const body = () => {
    if (!params.team) {
      return (
        <Message title="No opponent picked" action={<Link className="button" to="/">Pick an opponent</Link>}>
          Choose a team and a map first.
        </Message>
      )
    }
    if (habits.status === 'error') return <ErrorMessage error={habits.error} retry={habits.retry} what="team report" />
    if (maps.status === 'error') return <ErrorMessage error={maps.error} retry={maps.retry} what="map list" />
    if (habits.status !== 'ready' || maps.status !== 'ready') {
      return (
        <div className="card">
          <Loading what="game plan" />
        </div>
      )
    }
    const played = mapsPlayed(habits.data)
    const map = played.find((m) => m.map === params.map)?.map ?? played[0]?.map
    const info = map && maps.data[0][map]
    if (!map || !info) return <Message title="No map data">There are no site positions for this map.</Message>
    return <Sheet key={`${params.team}|${map}`} habits={habits.data} map={map} info={info} shapes={maps.data[1]} params={params} />
  }
  return <div className="page plan">{body()}</div>
}

interface SheetProps {
  habits: Habits
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  params: ReportParams
}

function Sheet({ habits, map, info, shapes, params }: SheetProps) {
  const { matches } = params
  const leagueFile = useResource(map, loadLeague)
  const league = useMemo(
    () => (leagueFile.status === 'ready' && leagueFile.data ? openLeague(leagueFile.data, habits.team) : null),
    [leagueFile, habits],
  )
  const { sample, defense, attack, players, check } = useMemo(() => {
    const sample = selectSample(habits, map, matches, 'both')
    const sites = Object.keys(info.sites) as SiteName[]
    return {
      sample,
      defense: sidePlan(habits, sample.rounds, map, 'defense', sites, league),
      attack: sidePlan(habits, sample.rounds, map, 'attack', sites, league),
      players: lineup(habits, sample.rounds),
      check: backtest(habits, sample.rounds),
    }
  }, [habits, map, matches, info, league])
  const label = useMemo(() => playerLabels(habits), [habits])
  const [notes, setNotes] = useNotes(`${habits.team}|${map}`)
  const link = (more: Partial<ReportParams>) => `/habits${toSearch({ ...matchChoices(params), map, ...more })}`

  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            {habits.name} on {readable(map)}
          </h1>
          <p className="lead">
            {count(sample.matches, 'match', 'matches')}, {count(sample.rounds.length, 'round')}
            {sample.dates && `, ${dateRange(sample.dates.from, sample.dates.to)}`}
          </p>
        </div>
        <div className="page-links">
          <Link className="button button-light" to={link({})}>
            Habits
          </Link>
          <button type="button" className="button" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </div>
      <div className="plan-sides">
        {[defense, attack].map((plan) => (
          <Side key={plan.side} plan={plan} name={habits.name} map={map} info={info} shapes={shapes} league={league} link={link} />
        ))}
      </div>
      <div className="plan-foot">
        <section className="card" aria-labelledby="players-title">
          <h2 id="players-title" className="card-title">
            Players and agents
          </h2>
          <table className="plain-table lineup">
            <thead>
              <tr>
                <th scope="col">Player</th>
                <th scope="col">Share of rounds, and how many</th>
              </tr>
            </thead>
            <tbody>
              {players.map((p) => (
                <tr key={p.player}>
                  <th scope="row">{label(p.player)}</th>
                  <td>
                    <span className="chips">
                      {p.agents.map((a) => (
                        <span key={a.agent} className="chip">
                          <Agent agent={a.agent} /> <strong>{percent(a.rounds, p.rounds)}</strong> <span className="muted">{a.rounds}</span>
                        </span>
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <div className="side">
          {check && (
            <section className="card check-card" aria-labelledby="check-title">
              <h2 id="check-title" className="card-title">
                Did it hold in their last match?
              </h2>
              <p className="muted">
                Top spots from earlier matches, checked against {check.match.opponent_name} on {readableDate(check.match.date)}
              </p>
              <div className="scroll">
                <table className="plain-table">
                  <thead>
                    <tr>
                      <th scope="col">Habit</th>
                      <th scope="col">Spot</th>
                      <th scope="col">Earlier</th>
                      <th scope="col">Last match (line: earlier)</th>
                      {league && <th scope="col">Others</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {check.results.map(({ side, kind, spot, before, latest }) => {
                      const others = league?.abilityAt({ side, kinds: [kind], ability: null, when: 'all' }, spot)
                      return (
                        <tr key={side + kind}>
                          <th scope="row">
                            {SIDE_LABEL[side]} {KIND_LABEL[kind].toLowerCase()}
                          </th>
                          <td>{describeSpot(spot.xy, map)}</td>
                          <td>{percent(before.part, before.whole)}</td>
                          <td>
                            <Numbers share={latest} compare={rate(before)} />
                          </td>
                          {others && <td>{percent(others.part, others.whole)}</td>}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <section className="card" aria-labelledby="notes-title">
            <h2 id="notes-title" className="card-title">
              Our notes
            </h2>
            <textarea aria-labelledby="notes-title" rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <p className="notes-print">{notes}</p>
          </section>
        </div>
      </div>
    </>
  )
}

/** A bar, a percentage and the count behind it. */
function Numbers({ share, compare }: { share: Share; compare?: number | null }) {
  return (
    <span className="numbers">
      <Meter share={rate(share)} compare={compare} />
      <strong>{percent(share.part, share.whole)}</strong>
      <span className="muted">{outOf(share.part, share.whole)}</span>
    </span>
  )
}

interface SideProps extends Omit<SheetProps, 'habits' | 'params'> {
  plan: SidePlan
  name: string
  league: League | null
  link: (more: Partial<ReportParams>) => string
}

const NOTHING: never[] = []
const SIDE_TITLE = { attack: 'When they attack', defense: 'When they defend' }

function Side({ plan, name, map, info, shapes, league, link }: SideProps) {
  const { side, rounds, sites, suggestions, unusual, kinds, shown } = plan
  const won = roundsWon(rounds)
  const id = `plan-${side}`
  const marks = useMemo(() => castMarks(shown?.uses ?? []), [shown])
  if (rounds.length === 0) {
    return <Message title={SIDE_TITLE[side]}>No rounds on this side.</Message>
  }
  return (
    <section className="card plan-side" aria-labelledby={id}>
      <div className="plan-title">
        <h2 id={id} className="card-title">
          {SIDE_TITLE[side]}
        </h2>
        <p>
          Won <strong>{percent(won.part, won.whole)}</strong> <span className="muted">{outOf(won.part, won.whole)}</span>
        </p>
      </div>
      {suggestions.length > 0 && (
        <ol className="tips">
          {suggestions.map((s, i) => (
            <li key={s.text}>
              {s.agent ? <AgentPicture agent={s.agent} size={32} /> : <span className="tip-number">{i + 1}</span>}
              <b>{s.text}</b>
              <span>{s.evidence}</span>
              {s.link && <Link to={link(s.link)}>See the map</Link>}
            </li>
          ))}
        </ol>
      )}
      {unusual.length > 0 && (
        <div>
          <h3>What sets them apart</h3>
          <table className="plain-table">
            <thead>
              <tr>
                <th scope="col">Ability</th>
                <th scope="col">Them (line: others)</th>
                <th scope="col">Others</th>
              </tr>
            </thead>
            <tbody>
              {unusual.map((u) => (
                <tr key={u.ability}>
                  <th scope="row">
                    <AgentPicture agent={u.agent} size={28} />
                    <Link to={link({ side, kinds: [kindOf(u.ability)], ability: u.ability, where: 'stood', spot: 1 })}>{readable(u.ability)}</Link>{' '}
                    <span className="muted">{u.place}</span>
                  </th>
                  <td>
                    <Numbers share={u.mine} compare={rate(u.others)} />
                  </td>
                  <td>{percent(u.others.part, u.others.whole)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown && (
        <>
          <h3>{KIND_LABEL[shown.kind]}</h3>
          <HabitMap
            map={map}
            info={info}
            shapes={shapes}
            marks={marks}
            spots={shown.spots}
            hits={NOTHING}
            facing={NOTHING}
            unit={(n) => count(n, 'use')}
            description={`Map of where ${name} use ${KIND_LABEL[shown.kind].toLowerCase()} on ${side}.`}
          />
        </>
      )}
      <table className="plain-table">
        <thead>
          <tr>
            <th scope="col">Site</th>
            <th scope="col">Attacked</th>
            <th scope="col">They won</th>
            {league && <th scope="col">Others won</th>}
          </tr>
        </thead>
        <tbody>
          {sites.map(({ site, attacked, won }) => (
            <tr key={site}>
              <th scope="row">{site}</th>
              <td>
                <Numbers share={attacked} />
              </td>
              <td>
                <Numbers share={won} />
              </td>
              {league && <td>{((o) => percent(o.part, o.whole))(league.sites(side, site).won)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <table className="plain-table">
        <thead>
          <tr>
            <th scope="col">Type</th>
            <th scope="col">Top spot</th>
            <th scope="col">Rounds</th>
          </tr>
        </thead>
        <tbody>
          {kinds.map((k) => (
            <tr key={k.kind}>
              <th scope="row">
                <Link to={link({ side, kinds: [k.kind], where: 'stood', spot: 1 })}>{KIND_LABEL[k.kind]}</Link>
              </th>
              <td>
                {k.place}{' '}
                <span className="muted with-picture">
                  <AgentPicture agent={k.agent} size={20} />
                  {readable(k.ability)}
                </span>
              </td>
              <td>
                {k.rounds} of {k.whole}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
