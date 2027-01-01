import { useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AgentPicture } from '../components/Agent.tsx'
import { HabitMap } from '../components/HabitMap.tsx'
import { Segments } from '../components/Choices.tsx'
import { Shell } from '../components/Shell.tsx'
import { ErrorMessage, Loading, Message, Meter, Notice, usePageTitle } from '../components/ui.tsx'
import { FEW_ROUNDS } from '../config.ts'
import { loadHabits, loadOdds } from '../data/source.ts'
import type { Habits, MapInfo, MapShapesFile, OddsFile, SiteName } from '../data/types.ts'
import { useResource, type Resource } from '../data/useResource.ts'
import { inRounds, mapsPlayed, selectSample } from '../lib/filters.ts'
import { count, dateRange, readable } from '../lib/names.ts'
import { checkModel, earlySigns, mostCommonSite, switches, type ModelCheck, type Sign, type Switches } from '../lib/next.ts'
import { rate, siteResults, type Share } from '../lib/outcomes.ts'
import { matchChoices, parseParams, toSearch, type MatchWindow, type ReportParams } from '../lib/params.ts'
import { outOf, percent } from '../lib/stats.ts'
import { loadMapFiles } from './Habits.tsx'

export function NextPage() {
  const [search] = useSearchParams()
  const params = parseParams(search)
  const habits = useResource(params.team, loadHabits)
  const odds = useResource(params.team, loadOdds)
  const maps = useResource('maps', loadMapFiles)
  usePageTitle(habits.status === 'ready' ? `What's next for ${habits.data.name}` : "What's next")

  if (!params.team) {
    return (
      <Shell {...PAGE}>
        <Message title="No opponent picked" action={<Link className="button" to="/">Pick an opponent</Link>}>
          Choose a team and a map first.
        </Message>
      </Shell>
    )
  }
  const change = matchChoices(params)
  if (habits.status === 'error') return <Shell {...PAGE} change={change}><ErrorMessage error={habits.error} retry={habits.retry} what="team report" /></Shell>
  if (maps.status === 'error') return <Shell {...PAGE} change={change}><ErrorMessage error={maps.error} retry={maps.retry} what="map list" /></Shell>
  if (habits.status !== 'ready' || maps.status !== 'ready') {
    return (
      <Shell {...PAGE} change={change}>
        <div className="card">
          <Loading what="what's next" />
        </div>
      </Shell>
    )
  }
  const played = mapsPlayed(habits.data)
  const map = played.find((m) => m.map === params.map)?.map ?? played[0]?.map
  const info = map && maps.data[0][map]
  if (!map || !info) {
    return (
      <Shell {...PAGE} change={change}>
        <Message title="No map data">
          {map ? `We have no site positions for ${readable(map)}.` : `${habits.data.name} has no recorded rounds.`}
        </Message>
      </Shell>
    )
  }
  return <Forecast key={habits.data.team + map} habits={habits.data} odds={odds} map={map} info={info} shapes={maps.data[1]} params={{ ...params, map }} />
}

const PAGE = { title: "What's next", next: { path: '/replay', label: 'Replay' } }

interface ForecastProps {
  habits: Habits
  odds: Resource<OddsFile>
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  params: ReportParams
}

const MATCHES: { value: MatchWindow; label: string }[] = [
  { value: '5', label: 'Last 5' },
  { value: '10', label: 'Last 10' },
  { value: 'all', label: 'All' },
]

function Forecast({ habits, odds, map, info, shapes, params }: ForecastProps) {
  const [, setSearch] = useSearchParams()
  const { matches } = params
  const { sample, sites, attacks, signs, common } = useMemo(() => {
    const sample = selectSample(habits, map, matches, 'attack')
    const sites = siteResults(sample.rounds, Object.keys(info.sites) as SiteName[])
    return {
      sample,
      sites,
      attacks: sites[0]?.attacked.whole ?? 0,
      signs: earlySigns(sample.rounds, inRounds(habits.abilities, sample.rounds), info, map),
      common: mostCommonSite(sample.rounds),
    }
  }, [habits, map, matches, info])
  const played = useMemo(
    () => (odds.status === 'ready' ? inRounds(odds.data.rounds, sample.rounds) : []),
    [odds, sample],
  )
  const moves = useMemo(() => switches(played), [played])
  const model = useMemo(() => (common ? checkModel(played, common) : null), [played, common])
  const change = matchChoices(params)
  const nowhere = sample.rounds.length - attacks

  /** The parts that need the odds file. The rest of the page doesn't wait for it. */
  const withOdds = (show: () => ReactNode) =>
    odds.status === 'error' ? (
      <ErrorMessage error={odds.error} retry={odds.retry} what="site odds" />
    ) : odds.status === 'ready' ? (
      show()
    ) : (
      <div className="card">
        <Loading what="site odds" />
      </div>
    )

  return (
    <Shell
      {...PAGE}
      title={`${habits.name} on ${readable(map)}`}
      change={change}
      lead={
        <>
          {count(sample.matches, 'match', 'matches')}, {count(sample.rounds.length, 'attack round')}
          {sample.dates && `, ${dateRange(sample.dates.from, sample.dates.to)}`}
        </>
      }
    >
      <section className="card filters" aria-label="Filters">
        <Segments
          label="Matches"
          value={matches}
          choices={MATCHES}
          onChange={(value) => setSearch(toSearch({ ...params, matches: value }), { preventScrollReset: true })}
        />
      </section>
      {attacks === 0 ? (
        <Message title="No attacks">
          {sample.rounds.length === 0 ? 'They have no attack rounds in these matches.' : 'They never reached a site in these matches.'}
        </Message>
      ) : (
        <>
          <section className="card next-card" aria-labelledby="sites-title">
            <h2 id="sites-title" className="card-title">
              Most likely site
            </h2>
            {attacks < FEW_ROUNDS && <Notice>Only {count(attacks, 'round')}, so this can easily change.</Notice>}
            <ul className="bars">
              {sites.map(({ site, attacked }) => (
                <Bar key={site} label={site} share={attacked} unit="round" top={site === common} />
              ))}
            </ul>
            {nowhere > 0 && <p className="muted">They never reached a site in {count(nowhere, 'other round')}.</p>}
          </section>
          <Signs key={matches} signs={signs} map={map} info={info} shapes={shapes} />
          <div className="next-pair">
            {withOdds(() => (
              <SwitchCard moves={moves} />
            ))}
            {odds.status !== 'error' && withOdds(() => <ModelCard check={model} common={common!} replays={`/replay${toSearch(change)}`} />)}
          </div>
        </>
      )}
    </Shell>
  )
}

/** "C: 25 of 51 rounds, 49%" with a bar. */
function Bar({ label, share, unit, top }: { label: string; share: Share; unit: string; top?: boolean }) {
  return (
    <li data-top={top || undefined}>
      <span>
        <b>{label}</b>
        <span className="visually-hidden">: </span>
        <span className="muted">
          {outOf(share.part, share.whole)} {share.whole === 1 ? unit : `${unit}s`}
          <span className="visually-hidden">, </span>
        </span>
        <strong>{percent(share.part, share.whole)}</strong>
      </span>
      <Meter share={rate(share)} />
    </li>
  )
}

const Few = ({ rounds }: { rounds: number }) => (rounds < FEW_ROUNDS ? <span className="few">Few rounds</span> : null)

const NOTHING: never[] = []

function Signs({ signs, map, info, shapes }: { signs: Sign[]; map: string; info: MapInfo; shapes: MapShapesFile | null }) {
  const [chosen, setChosen] = useState(0)
  const sign = signs[chosen]
  if (!sign) {
    return (
      <section className="card next-card" aria-labelledby="signs-title">
        <h2 id="signs-title" className="card-title">
          Early signs
        </h2>
        <p>No ability in the first 20 seconds clearly points to a site in these matches.</p>
      </section>
    )
  }
  const name = `${readable(sign.ability)} near ${sign.near}`
  return (
    <div className="report">
      <section className="card map-card" aria-labelledby="map-title">
        <h2 id="map-title" className="card-title">
          {name}
        </h2>
        <HabitMap
          map={map}
          info={info}
          shapes={shapes}
          marks={sign.uses}
          spots={NOTHING}
          hits={NOTHING}
          facing={NOTHING}
          unit={(n) => count(n, 'use')}
          description={`Map of ${readable(map)} with ${count(sign.uses.length, 'use')} of ${name} in the first 20 seconds.`}
          legend={<p>{sign.estimated ? 'Estimated landing spots' : 'Where the player stood'}</p>}
        />
      </section>
      <section className="card" aria-labelledby="signs-title">
        <h2 id="signs-title" className="card-title">
          Early signs
        </h2>
        <p className="muted">Abilities in the first 20 seconds. Line: usual.</p>
        <ol className="signs">
          {signs.map((s, i) => (
            <li key={s.ability + s.near}>
              <button type="button" aria-pressed={i === chosen} onClick={() => setChosen(i)}>
                <AgentPicture agent={s.agent} size={32} />
                <b>
                  {readable(s.ability)} near {s.near}
                </b>
                <span>
                  They attacked {s.site} in {outOf(s.seen.part, s.seen.whole)} rounds, usually {percent(s.usual.part, s.usual.whole)}{' '}
                  <Few rounds={s.seen.whole} />
                </span>
                <Meter share={rate(s.seen)} compare={rate(s.usual)} />
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}

function SwitchCard({ moves: { any, pairs } }: { moves: Switches }) {
  return (
    <section className="card" aria-labelledby="switch-title">
      <h2 id="switch-title" className="card-title">
        Switches
      </h2>
      {any.whole === 0 ? (
        <p>The odds file has none of these rounds.</p>
      ) : (
        <>
          <p>
            They showed up at one site, then attacked another in <strong>{outOf(any.part, any.whole)} {any.whole === 1 ? 'round' : 'rounds'}</strong> ({percent(any.part, any.whole)}).{' '}
            <Few rounds={any.whole} />
          </p>
          {pairs.length > 0 && (
            <table className="plain-table">
              <thead>
                <tr>
                  <th scope="col">Showed up at</th>
                  <th scope="col">Then attacked</th>
                  <th scope="col">How often</th>
                </tr>
              </thead>
              <tbody>
                {pairs.map(({ from, to, part, whole }) => (
                  <tr key={from + to}>
                    <th scope="row">{from}</th>
                    <td>{to}</td>
                    <td>
                      <strong>{percent(part, whole)}</strong> <span className="muted">{outOf(part, whole)} {whole === 1 ? 'round' : 'rounds'}</span> <Few rounds={whole} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  )
}

function ModelCard({ check, common, replays }: { check: ModelCheck | null; common: SiteName; replays: string }) {
  return (
    <section className="card next-card" aria-labelledby="model-title">
      <h2 id="model-title" className="card-title">
        Can we trust the model?
      </h2>
      {check ? (
        <>
          <p>How often it named the site they showed up at next, in the middle of a round.</p>
          <ul className="bars">
            <Bar label="Model's top site" share={check.model} unit="moment" top />
            <Bar label={`Always guessing ${common}`} share={check.guess} unit="moment" />
          </ul>
          <p className="muted">
            From {count(check.rounds, 'round')}
            {check.unseen && ' in matches the model never saw'}, checked every 2 seconds
          </p>
          {!check.unseen && <Notice>The model learned from these matches, so it looks better here than it really is.</Notice>}
          {check.rounds < FEW_ROUNDS && <Notice>Only {count(check.rounds, 'round')}, so this can easily change.</Notice>}
        </>
      ) : (
        <p>None of these rounds have mid-round odds to check.</p>
      )}
      <Link className="text-button" to={replays}>
        See it in a replay
      </Link>
    </section>
  )
}
