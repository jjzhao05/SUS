import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { HabitMap } from '../components/HabitMap.tsx'
import { ErrorMessage, Loading, Message, usePageTitle } from '../components/ui.tsx'
import { loadHabits } from '../data/source.ts'
import type { Habits, MapInfo, MapShapesFile, SiteName } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { KIND_LABEL } from '../lib/abilities.ts'
import { mapsPlayed, playerLabels, selectSample } from '../lib/filters.ts'
import { castMarks } from '../lib/marks.ts'
import { count, dateRange, readable } from '../lib/names.ts'
import { useNotes } from '../lib/notes.ts'
import { roundsWon } from '../lib/outcomes.ts'
import { matchChoices, parseParams, toSearch, type ReportParams } from '../lib/params.ts'
import { lineup, sidePlan, type SidePlan } from '../lib/plan.ts'
import { outOf, percent } from '../lib/stats.ts'
import { loadMapFiles } from './Habits.tsx'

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
  const { sample, defense, attack, players } = useMemo(() => {
    const sample = selectSample(habits, map, matches, 'both')
    const sites = Object.keys(info.sites) as SiteName[]
    return {
      sample,
      defense: sidePlan(habits, sample.rounds, map, 'defense', sites),
      attack: sidePlan(habits, sample.rounds, map, 'attack', sites),
      players: lineup(habits, sample.rounds),
    }
  }, [habits, map, matches, info])
  const label = useMemo(() => playerLabels(habits), [habits])
  const [notes, setNotes] = useNotes(`${habits.team}|${map}`)
  const link = (more: Partial<ReportParams>) => `/habits${toSearch({ ...matchChoices(params), map, ...more })}`

  return (
    <>
      <div className="page-head">
        <div>
          <p className="step-tag">Game plan</p>
          <h1 className="display">
            {habits.name} on {readable(map)}
          </h1>
          <p className="lead">
            <strong>
              {count(sample.matches, 'match', 'matches')}, {count(sample.rounds.length, 'round')}
            </strong>
            {sample.dates && <span className="lead-dates">{dateRange(sample.dates.from, sample.dates.to)}</span>}
          </p>
        </div>
        <button type="button" className="button button-light" onClick={() => window.print()}>
          Print
        </button>
      </div>
      <div className="plan-sides">
        {[defense, attack].map((plan) => (
          <Side key={plan.side} plan={plan} name={habits.name} map={map} info={info} shapes={shapes} link={link} />
        ))}
      </div>
      <div className="plan-foot">
        <section className="card" aria-labelledby="players-title">
          <h2 id="players-title" className="card-title">
            Players
          </h2>
          <table className="plain-table">
            <tbody>
              {players.map((p) => (
                <tr key={p.player}>
                  <th scope="row">{label(p.player)}</th>
                  <td>{p.agents.map((a) => `${readable(a.agent)} ${a.rounds}`).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card" aria-labelledby="notes-title">
          <h2 id="notes-title" className="card-title">
            Our notes
          </h2>
          <textarea aria-labelledby="notes-title" rows={7} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <p className="notes-print">{notes}</p>
        </section>
      </div>
    </>
  )
}

interface SideProps extends Omit<SheetProps, 'habits' | 'params'> {
  plan: SidePlan
  name: string
  link: (more: Partial<ReportParams>) => string
}

const NOTHING: never[] = []

function Side({ plan, name, map, info, shapes, link }: SideProps) {
  const { side, rounds, sites, suggestions, kinds, shown } = plan
  const won = roundsWon(rounds)
  const id = `plan-${side}`
  const marks = useMemo(() => castMarks(shown?.uses ?? []), [shown])
  if (rounds.length === 0) {
    return <Message title={`Their ${side}`}>No rounds on this side.</Message>
  }
  return (
    <section className="card plan-side" aria-labelledby={id}>
      <div className="plan-title">
        <h2 id={id} className="card-title">
          Their {side}
        </h2>
        <p>
          Won <strong>{percent(won.part, won.whole)}</strong> <span className="muted">{outOf(won.part, won.whole)}</span>
        </p>
      </div>
      {suggestions.length > 0 && (
        <ol className="tips">
          {suggestions.map((s) => (
            <li key={s.text}>
              <b>{s.text}</b>
              <span>{s.evidence}</span>
              {s.link && <Link to={link(s.link)}>See the map</Link>}
            </li>
          ))}
        </ol>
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
          </tr>
        </thead>
        <tbody>
          {sites.map(({ site, attacked, won }) => (
            <tr key={site}>
              <th scope="row">{site}</th>
              <td>
                <strong>{percent(attacked.part, attacked.whole)}</strong> <span className="muted">{outOf(attacked.part, attacked.whole)}</span>
              </td>
              <td>
                <strong>{percent(won.part, won.whole)}</strong> <span className="muted">{outOf(won.part, won.whole)}</span>
              </td>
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
                <Link to={link({ side, kind: k.kind, spot: 1 })}>{KIND_LABEL[k.kind]}</Link>
              </th>
              <td>
                {k.place} <span className="muted">{readable(k.ability)}</span>
              </td>
              <td>
                {k.rounds} of {rounds.length}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
