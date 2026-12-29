import { useEffect, useMemo, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Segments } from '../components/Choices.tsx'
import { HabitMap, HitMark } from '../components/HabitMap.tsx'
import { Picker } from '../components/Picker.tsx'
import { ErrorMessage, Loading, Message, usePageTitle } from '../components/ui.tsx'
import { DataError, loadHabits, loadMaps, loadMapShapes, loadOperatorTargets } from '../data/source.ts'
import type { Habits, MapInfo, MapShapesFile, OperatorTargetsFile } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { inRounds, mapsPlayed, narrowAbilities, narrowOperators, playerLabels, selectSample } from '../lib/filters.ts'
import { castMarks, facingLines, operatorHeatMarks, operatorHits, operatorRoundMarks, operatorRounds } from '../lib/marks.ts'
import { count, dateRange, possessive, readable, SIDE_LABEL, sidePhrase } from '../lib/names.ts'
import { matchChoices, parseParams, toSearch, type ReportParams } from '../lib/params.ts'
import { saveRecent } from '../lib/recent.ts'
import { describeSpot, PLAYER_SPOT, topSpots } from '../lib/spots.ts'
import { outOf, percent } from '../lib/stats.ts'
import { takeaway } from '../lib/summary.ts'

const loadMapFiles = () => Promise.all([loadMaps(), loadMapShapes(), loadOperatorTargets()])

export function HabitsPage() {
  const [search] = useSearchParams()
  const params = parseParams(search)
  const habits = useResource(params.team, loadHabits)
  const maps = useResource('maps', loadMapFiles)
  usePageTitle(habits.status === 'ready' ? `${possessive(habits.data.name)} habits` : 'Habits')

  if (!params.team) {
    return (
      <Shell>
        <Message title="No opponent picked" action={<Link className="button" to="/">Pick an opponent</Link>}>
          Choose a team and a map first. Their habits will show up here.
        </Message>
      </Shell>
    )
  }
  if (habits.status === 'error') {
    return (
      <Shell change={matchChoices(params)}>
        {habits.error instanceof DataError && habits.error.kind === 'missing' ? (
          <Message
            title="No report for this team"
            role="alert"
            action={
              <div className="message-actions">
                <Link className="button" to="/">
                  Pick an opponent
                </Link>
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
      <Shell change={matchChoices(params)}>
        <ErrorMessage error={maps.error} retry={maps.retry} what="map list" />
      </Shell>
    )
  }
  if (habits.status !== 'ready' || maps.status !== 'ready') {
    return (
      <Shell change={matchChoices(params)}>
        <div className="card">
          <Loading what="habits" />
        </div>
      </Shell>
    )
  }
  const played = mapsPlayed(habits.data)
  const map = played.find((m) => m.map === params.map)?.map ?? played[0]?.map
  const info = map && maps.data[0][map]
  if (!map || !info) {
    return (
      <Shell change={matchChoices(params)}>
        <Message title="No map data">
          {map ? `We have no site positions for ${readable(map)}.` : `${habits.data.name} has no recorded rounds.`}
        </Message>
      </Shell>
    )
  }
  return <Report habits={habits.data} map={map} info={info} shapes={maps.data[1]} targets={maps.data[2]} params={params} />
}

function Shell({ children, change, lead }: { children: ReactNode; change?: ReportParams; lead?: ReactNode }) {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="step-tag">Step 2 of 5: Habits</p>
          <h1 className="display">What do they usually do?</h1>
          {lead}
        </div>
        {change && (
          <Link className="button button-light" to={`/${toSearch(change)}`}>
            Change opponent
          </Link>
        )}
      </div>
      {children}
    </div>
  )
}

interface ReportProps {
  habits: Habits
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  targets: OperatorTargetsFile | null
  params: ReportParams
}

function Report({ habits, map, info, shapes, targets, params }: ReportProps) {
  const [search, setSearch] = useSearchParams()
  const { matches, side, view } = params

  const sample = useMemo(() => selectSample(habits, map, matches, side), [habits, map, matches, side])
  const label = useMemo(() => playerLabels(habits), [habits])
  const inSample = useMemo(
    () => ({
      abilities: inRounds(habits.abilities, sample.rounds),
      operators: inRounds(habits.operators, sample.rounds),
    }),
    [habits, sample],
  )

  const { player: wantedPlayer, agent: wantedAgent, ability: wantedAbility } = params
  const choice = useMemo(
    () => ({ player: wantedPlayer, agent: wantedAgent, ability: wantedAbility }),
    [wantedPlayer, wantedAgent, wantedAbility],
  )
  const uses = useMemo(() => narrowAbilities(inSample.abilities, choice, label), [inSample, choice, label])
  const holds = useMemo(() => narrowOperators(inSample.operators, choice, label), [inSample, choice, label])
  const isOperator = view === 'operator'
  const { players, agents, abilities, player, agent, ability } = isOperator ? holds : uses

  const facing = useMemo(() => facingLines(uses.entries), [uses])
  const hits = useMemo(() => operatorHits(holds.entries, targets), [holds, targets])

  const { heat, top, total } = useMemo(() => {
    if (isOperator) {
      return {
        heat: operatorHeatMarks(holds.entries),
        top: topSpots(operatorRoundMarks(holds.entries), PLAYER_SPOT),
        total: operatorRounds(holds.entries),
      }
    }
    const marks = castMarks(uses.entries)
    return { heat: marks, top: topSpots(marks, PLAYER_SPOT), total: marks.length }
  }, [isOperator, holds, uses])
  const spots = useMemo(() => top.map((s) => ({ ...s, label: describeSpot(s.xy, map) })), [top, map])

  // The link always says what is shown: choices that don't exist here are replaced, without a new history step.
  const shown: ReportParams = { ...params, map, player, agent, ability }
  const link = toSearch(shown)
  const current = `?${search}`
  useEffect(() => {
    if (link !== current) setSearch(link, { replace: true, preventScrollReset: true })
  }, [link, current, setSearch])

  useEffect(() => {
    saveRecent({ ...matchChoices(params), map }, habits.name)
    // Only the match choices belong in the list.
  }, [habits, map, matches, side])

  const change = (next: Partial<ReportParams>) => setSearch(toSearch({ ...shown, ...next }), { preventScrollReset: true })

  const who = player ? label(player) : agent ? `${possessive(habits.name)} ${readable(agent)}` : habits.name
  const what = isOperator ? 'Operator' : ability ? readable(ability) : 'All abilities'
  const phrase = sidePhrase(side)
  const title = `${who}: ${what} ${phrase}`
  const unit = isOperator
    ? (n: number) => count(n, 'time')
    : (n: number) => count(n, 'use')
  const totalLabel = isOperator
    ? count(total, 'round', 'rounds')
    : count(total, 'use')
  const favorite = isOperator
    ? `${possessive(who)} favorite Operator spot`
    : `${possessive(who)} favorite spot to use ${ability ? readable(ability) : 'abilities'}`
  const sentence = takeaway({
    favorite,
    side: phrase,
    spots,
    total,
    unit: isOperator ? 'rounds' : 'uses',
    countedOnce: !isOperator,
  })
  const filtered = player !== null || agent !== null || ability !== null
  const showFacing = !isOperator && ability !== null && params.facing
  const showHits = isOperator && params.hits
  const ofAll = count(uses.entries.length, 'use')

  return (
    <Shell
      change={matchChoices(shown)}
      lead={
        <p className="lead">
          <strong>
            {habits.name} on {readable(map)}
          </strong>
          , {count(sample.matches, 'match', 'matches')}, {count(sample.rounds.length, 'round')}
          {sample.dates && <span className="lead-dates">{dateRange(sample.dates.from, sample.dates.to)}</span>}
        </p>
      }
    >
      <section className="card filters" aria-label="Filters">
        <Segments
          label="Show"
          value={view}
          choices={[
            { value: 'abilities', label: 'Abilities' },
            { value: 'operator', label: 'Operator' },
          ]}
          onChange={(v) => change({ view: v })}
        />
        <Segments
          label="Their side"
          value={side}
          choices={(['attack', 'defense', 'both'] as const).map((s) => ({ value: s, label: SIDE_LABEL[s] }))}
          onChange={(s) => change({ side: s })}
        />
        {players.length > 0 && (
          <>
            <Picker label="Player" all="All" pins="player" value={player} items={players} onChange={(v) => change({ player: v })} />
            <Picker label="Agent" all="All" pins="agent" value={agent} items={agents} onChange={(v) => change({ agent: v })} />
          </>
        )}
        {!isOperator && abilities.length > 0 && (
          <Picker label="Ability" all="All" pins="ability" value={ability} items={abilities} onChange={(v) => change({ ability: v })} />
        )}
      </section>

      <div className="report">
        <section className="card map-card" aria-labelledby="map-title">
          <h2 id="map-title" className="card-title">
            {title}
          </h2>
          {!isOperator && uses.entries.length > 0 && (
            <div className="map-options">
              <label className="check">
                <input
                  type="checkbox"
                  checked={showFacing}
                  disabled={!ability || facing.length === 0}
                  onChange={(e) => change({ facing: e.target.checked })}
                />
                Show which way they faced
              </label>
              <p className="muted">
                {!ability
                  ? 'Pick an ability to use this.'
                  : facing.length === 0
                    ? `Not recorded for these ${ofAll}.`
                    : showFacing
                      ? `Recorded for ${outOf(facing.length, uses.entries.length)} uses. The lines show direction only, not where the ability landed.`
                      : 'Draws a short line from where they stood.'}
              </p>
            </div>
          )}
          {isOperator && hits.hits.length + total > 0 && (
            <div className="map-options">
              <label className="check">
                <input
                  type="checkbox"
                  checked={params.hits}
                  disabled={hits.hits.length === 0}
                  onChange={(e) => change({ hits: e.target.checked })}
                />
                Show Operator hits ({hits.hits.length})
              </label>
              {showHits && hits.hits.length > 0 ? (
                <p className="muted hit-legend">
                  <span>
                    <HitMark kind="shooter" /> Shooter
                  </span>
                  {targets && (
                    <>
                      <span>
                        <HitMark kind="death" /> Death ({hits.kills})
                      </span>
                      <span>
                        <HitMark kind="hit" /> Hit, survived ({hits.hits.length - hits.kills})
                      </span>
                    </>
                  )}
                  <span>
                    {targets
                      ? 'Each line goes from the shooter to the player they hit.'
                      : 'Run "npm run targets" in the web folder to also see who they hit.'}{' '}
                    Misses are not recorded.
                    {hits.pickedUp > 0 && ` ${hits.pickedUp} with an Operator picked up mid-round.`}
                  </span>
                </p>
              ) : (
                <p className="muted">
                  {hits.hits.length === 0
                    ? 'No Operator hits in these rounds.'
                    : 'Each player counts once per round in the same place, while alive.'}
                </p>
              )}
            </div>
          )}
          <HabitMap
            map={map}
            info={info}
            shapes={shapes}
            marks={heat}
            spots={spots}
            hits={showHits ? hits.hits : NOTHING}
            facing={showFacing ? facing : NOTHING}
            unit={unit}
            description={`Map of ${readable(map)}. ${title}. ${sentence ?? 'Nothing to show.'}`}
          />
        </section>

        <div className="side">
          {total === 0 ? (
            <NothingFound
              isOperator={isOperator}
              onlyHits={isOperator && hits.hits.length > 0}
              place={`${readable(map)} ${phrase}`}
              actions={[
                filtered && { label: 'Clear filters', go: () => change({ player: null, agent: null, ability: null }) },
                side !== 'both' && { label: 'Show both sides', go: () => change({ side: 'both' }) },
                matches !== 'all' &&
                  sample.available > Number(matches) && { label: 'Use all matches', go: () => change({ matches: 'all' }) },
              ]}
            />
          ) : (
            <>
              <section className="card card-dark" aria-label="Summary" aria-live="polite">
                <p className="pixel-label">{isOperator ? 'Started with the Operator in' : 'Based on'}</p>
                <p className="big-number">{totalLabel}</p>
                <p>{sentence}</p>
              </section>
              <section className="card" aria-labelledby="spots-title">
                <h2 id="spots-title" className="card-title">
                  Top spots
                </h2>
                <ol className="spots">
                  {spots.map((spot, i) => (
                    <li key={i}>
                      <span className="spot-number" aria-hidden="true">
                        {i + 1}
                      </span>
                      <div className="spot-name">
                        <b>{spot.label}</b>
                      </div>
                      <span className="muted">
                        {outOf(spot.count, total)}
                      </span>
                      <Blocks share={spot.count / total} />
                      <strong className="spot-percent">{percent(spot.count, total)}</strong>
                    </li>
                  ))}
                </ol>
                <p className="muted">
                  Each spot is a numbered circle on the map, named after the closest location.
                  {isOperator && ' One round can count for more than one spot.'}
                </p>
              </section>
            </>
          )}
        </div>
      </div>
    </Shell>
  )
}

const NOTHING: never[] = []

/** Ten squares. The count and percentage beside it carry the exact value. */
function Blocks({ share }: { share: number }) {
  const filled = Math.round(share * 10)
  return (
    <span className="blocks" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} data-on={i < filled || undefined} />
      ))}
    </span>
  )
}

interface NothingFoundProps {
  isOperator: boolean
  onlyHits: boolean
  place: string
  actions: (false | { label: string; go: () => void })[]
}

function NothingFound({ isOperator, onlyHits, place, actions }: NothingFoundProps) {
  return (
    <Message
      title={isOperator ? 'No Operator rounds' : 'No ability uses'}
      role="status"
      action={
        <div className="message-actions">
          {actions.map(
            (a) =>
              a && (
                <button key={a.label} type="button" className="button button-light" onClick={a.go}>
                  {a.label}
                </button>
              ),
          )}
        </div>
      }
    >
      {isOperator
        ? `Nobody in this selection started a round with the Operator on ${place}.${onlyHits ? ' They did hit someone with one they picked up mid-round.' : ''}`
        : `No abilities were recorded for this selection on ${place}.`}
    </Message>
  )
}
