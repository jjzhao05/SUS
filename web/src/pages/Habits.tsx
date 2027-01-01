import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Carriers, Forward, HoldTimes, Outcome, RoundList, Timeline, Together, TopSpots } from '../components/Cards.tsx'
import { Segments } from '../components/Choices.tsx'
import { HabitMap, HitMark } from '../components/HabitMap.tsx'
import { Picker } from '../components/Picker.tsx'
import { AgentButtons, PlayerCards } from '../components/PlayerCards.tsx'
import { Shell } from '../components/Shell.tsx'
import { ErrorMessage, Loading, Message, usePageTitle } from '../components/ui.tsx'
import { DataError, loadHabits, loadLeague, loadMaps, loadMapShapes, loadOperatorTargets } from '../data/source.ts'
import type { Habits, MapInfo, MapShapesFile, OperatorTargetsFile, Phase, SiteName } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { isAimed, KIND_LABEL, kindOf, KINDS } from '../lib/abilities.ts'
import { inRounds, kindsIn, mapsPlayed, narrowAbilities, narrowOperators, playerLabels, selectSample, settings, type Option } from '../lib/filters.ts'
import { openLeague } from '../lib/league.ts'
import { castMarks, facingLines, operatorHeatMarks, operatorHits, operatorRoundMarks, operatorRounds, roundMarks } from '../lib/marks.ts'
import { count, dateRange, possessive, readable, SIDE_LABEL, sidePhrase } from '../lib/names.ts'
import { forwardRounds, inSpot, inWindow, roundsOf, usedTogether, WINDOWS } from '../lib/outcomes.ts'
import { matchChoices, parseParams, toSearch, type ReportParams } from '../lib/params.ts'
import { lineup } from '../lib/plan.ts'
import { saveRecent } from '../lib/recent.ts'
import { describeSpot, PLAYER_SPOT, topSpots } from '../lib/spots.ts'
import { outOf } from '../lib/stats.ts'
import { takeaway } from '../lib/summary.ts'

export const loadMapFiles = () => Promise.all([loadMaps(), loadMapShapes(), loadOperatorTargets()])

export function HabitsPage() {
  const [search] = useSearchParams()
  const params = parseParams(search)
  const habits = useResource(params.team, loadHabits)
  const maps = useResource('maps', loadMapFiles)
  usePageTitle(habits.status === 'ready' ? `${possessive(habits.data.name)} habits` : 'Habits')

  if (!params.team) {
    return (
      <Shell {...PAGE}>
        <Message title="No opponent picked" action={<Link className="button" to="/">Pick an opponent</Link>}>
          Choose a team and a map first. Their habits will show up here.
        </Message>
      </Shell>
    )
  }
  if (habits.status === 'error') {
    return (
      <Shell {...PAGE} change={matchChoices(params)}>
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
      <Shell {...PAGE} change={matchChoices(params)}>
        <ErrorMessage error={maps.error} retry={maps.retry} what="map list" />
      </Shell>
    )
  }
  if (habits.status !== 'ready' || maps.status !== 'ready') {
    return (
      <Shell {...PAGE} change={matchChoices(params)}>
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
      <Shell {...PAGE} change={matchChoices(params)}>
        <Message title="No map data">
          {map ? `We have no site positions for ${readable(map)}.` : `${habits.data.name} has no recorded rounds.`}
        </Message>
      </Shell>
    )
  }
  return <Report habits={habits.data} map={map} info={info} shapes={maps.data[1]} targets={maps.data[2]} params={params} />
}

const PAGE = { title: 'Habits', next: { path: '/plan', label: 'Game plan' } }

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
  const isWeapon = view !== 'abilities'

  const choices = useMemo(() => settings(habits, map), [habits, map])
  const patch = choices.patches.find((p) => p.value === params.patch)?.value ?? null
  const comp = choices.comps.find((c) => c.value === params.comp)?.value ?? null
  const sample = useMemo(() => selectSample(habits, map, matches, side, { patch, comp }), [habits, map, matches, side, patch, comp])
  const label = useMemo(() => playerLabels(habits), [habits])

  const { player: wantedPlayer, agent: wantedAgent, ability: wantedAbility, kind: wantedKind, when: wantedWhen, time } = params
  const choice = useMemo(() => ({ player: wantedPlayer, agent: wantedAgent, ability: null }), [wantedPlayer, wantedAgent])

  const uses = useMemo(() => {
    const byPlayer = narrowAbilities(inRounds(habits.abilities, sample.rounds), choice, label)
    const kinds = kindsIn(byPlayer.entries)
    const first = wantedAbility ? 'all' : (kinds.find((k) => k !== 'other') ?? 'all')
    const kind = wantedKind === 'all' || (wantedKind && kinds.includes(wantedKind)) ? wantedKind : first
    const byKind = kind === 'all' ? byPlayer.entries : byPlayer.entries.filter((u) => kindOf(u.ability) === kind)
    const phases = new Set(byKind.map((u) => u.phase))
    const when: ReportParams['when'] = wantedWhen !== 'all' && phases.has(wantedWhen) ? wantedWhen : 'all'
    const byPhase = when === 'all' ? byKind : byKind.filter((u) => u.phase === when)
    const last = narrowAbilities(byPhase, { ...choice, ability: wantedAbility }, label)
    return { ...byPlayer, entries: last.entries, abilities: last.abilities, ability: last.ability, kinds, kind, phases, when }
  }, [habits, sample, choice, label, wantedAbility, wantedKind, wantedWhen])

  const holds = useMemo(() => {
    const found = narrowOperators(inRounds(view === 'odin' ? habits.odin : habits.operators, sample.rounds), choice, label)
    if (time === 'all') return { ...found, whole: found.entries }
    const entries = found.entries.map((e) => ({
      ...e,
      positions: e.positions.filter(([t]) => inWindow(t, time)),
      shots: e.shots.filter(({ t }) => inWindow(t, time)),
    }))
    return { ...found, entries, whole: found.entries }
  }, [habits, view, sample, choice, label, time])
  const { players, agents, player, agent } = isWeapon ? holds : uses
  const { ability, abilities, kind, when } = uses

  const canFace = !isWeapon && ability !== null && isAimed(ability)
  const facing = useMemo(() => (canFace ? facingLines(uses.entries) : []), [canFace, uses])
  const hits = useMemo(() => operatorHits(holds.entries, view === 'operator' ? targets : null), [holds, view, targets])

  // The report doesn't wait for this file, and works without it.
  const leagueFile = useResource(map, loadLeague)
  const league = useMemo(
    () => (leagueFile.status === 'ready' && leagueFile.data ? openLeague(leagueFile.data, habits.team) : null),
    [leagueFile, habits],
  )

  const { heat, top, total } = useMemo(() => {
    if (isWeapon) {
      const present = holds.entries.filter((e) => e.positions.length > 0)
      return {
        heat: operatorHeatMarks(present),
        top: topSpots(operatorRoundMarks(present), PLAYER_SPOT),
        total: operatorRounds(present),
      }
    }
    return {
      heat: castMarks(uses.entries),
      top: topSpots(roundMarks(uses.entries), PLAYER_SPOT),
      total: roundsOf(uses.entries, sample.rounds).length,
    }
  }, [isWeapon, holds, uses, sample])
  const spots = useMemo(() => top.map((s) => ({ ...s, label: describeSpot(s.xy, map) })), [top, map])
  const others = useMemo(
    () =>
      league &&
      top.map((s) => (view === 'abilities' ? league.abilityAt({ side, ability, kind, when }, s) : league.weaponAt(view, side, time, s))),
    [league, top, view, side, ability, kind, when, time],
  )
  const spot = params.spot && spots[params.spot - 1] ? params.spot : null
  const chosen = spot ? spots[spot - 1]! : null

  /** The rounds behind what is shown, or behind the chosen spot. */
  const rounds = useMemo(() => {
    const entries = isWeapon
      ? holds.entries.filter((e) => e.had_at_start && (chosen ? e.positions.some(([, x, y]) => inSpot(chosen, [x, y])) : e.positions.length > 0))
      : uses.entries.filter((u) => !chosen || inSpot(chosen, u.cast_xy))
    return roundsOf(entries, sample.rounds)
  }, [isWeapon, holds, uses, chosen, sample])

  // The link always says what is shown: choices that don't exist here are replaced, without a new history step.
  const shown: ReportParams = { ...params, map, patch, comp, player, agent, ability: isWeapon ? params.ability : ability, kind: isWeapon ? params.kind : kind, when: isWeapon ? params.when : when, spot }
  const link = toSearch(shown)
  const current = `?${search}`
  useEffect(() => {
    if (link !== current) setSearch(link, { replace: true, preventScrollReset: true })
  }, [link, current, setSearch])

  useEffect(() => {
    saveRecent({ ...matchChoices(params), map }, habits.name)
    // Only the match choices belong in the list.
  }, [habits, map, matches, side])

  // Another filter means other spots, so the chosen one is let go.
  const change = (next: Partial<ReportParams>) => setSearch(toSearch({ ...shown, spot: null, ...next }), { preventScrollReset: true })

  const weapon = view === 'odin' ? 'Odin' : 'Operator'
  const who = player ? label(player) : agent ? `${possessive(habits.name)} ${readable(agent)}` : habits.name
  const what = isWeapon ? weapon : ability ? readable(ability) : kind === 'all' ? 'All abilities' : KIND_LABEL[kind]
  const phrase = sidePhrase(side)
  const title = `${who}: ${what} ${phrase}`
  const sentence = takeaway({
    favorite: isWeapon
      ? `${possessive(who)} favorite ${weapon} spot`
      : `${possessive(who)} favorite spot for ${ability ? readable(ability) : kind === 'all' || kind === 'other' ? 'abilities' : KIND_LABEL[kind].toLowerCase()}`,
    side: phrase,
    spots,
    total,
    unit: 'rounds',
  })
  const filtered = player !== null || agent !== null || ability !== null || patch !== null || comp !== null || time !== 'all' || when !== 'all'
  const showFacing = facing.length > 0 && params.facing
  const showHits = isWeapon && params.hits && hits.hits.length > 0
  const together = useMemo(
    () => (ability && !isWeapon ? usedTogether(uses.entries, inRounds(habits.abilities, sample.rounds), ability) : []),
    [ability, isWeapon, uses, habits, sample],
  )

  // Players and agents have buttons of their own, so only the choices nobody can see are counted.
  const hidden = [!isWeapon && when !== 'all', !isWeapon && ability, comp, patch].filter(Boolean).length
  const [more, setMore] = useState(hidden > 0)
  const compItems = useMemo(() => withRounds(choices.comps).map((c) => ({ ...c, agents: c.value.split('_') })), [choices])
  const cards = useMemo(() => {
    const everyone = inRounds(habits.abilities, sample.rounds)
    const weapons = inRounds(view === 'odin' ? habits.odin : habits.operators, sample.rounds)
    const shownFor = (p: string) =>
      isWeapon
        ? weapons.filter((e) => e.player === p && e.had_at_start && (!agent || e.agent === agent))
        : everyone.filter(
            (u) =>
              u.player === p && (!agent || u.agent === agent) && (!ability || u.ability === ability) &&
              (kind === 'all' || kindOf(u.ability) === kind) && (when === 'all' || u.phase === when),
          )
    return lineup(habits, sample.rounds).map(({ player, agents }) => {
      const mine = shownFor(player)
      const used = new Set(mine.map((e) => e.agent))
      return {
        player,
        name: label(player),
        // The agents behind the number, or everyone they played when there is no number.
        agents: agents.map((a) => a.agent).filter((a) => used.size === 0 || used.has(a)),
        count: isWeapon ? new Set(mine.map((e) => e.round)).size : mine.length,
      }
    })
  }, [habits, sample, view, isWeapon, agent, ability, kind, when, label])

  const outcome = (
    <Outcome
      title={chosen ? `Rounds from ${chosen.label}` : 'In these rounds'}
      rounds={rounds}
      usual={sample.rounds}
      side={side}
      sites={Object.keys(info.sites) as SiteName[]}
    />
  )

  return (
    <Shell
      {...PAGE}
      title={`${habits.name} on ${readable(map)}`}
      change={matchChoices(shown)}
      lead={
        <>
          {count(sample.matches, 'match', 'matches')}, {count(sample.rounds.length, 'round')}
          {sample.dates && `, ${dateRange(sample.dates.from, sample.dates.to)}`}
        </>
      }
    >
      <PlayerCards
        cards={cards}
        total={isWeapon ? sample.rounds.length : cards.reduce((n, c) => n + c.count, 0)}
        chosen={player}
        unit={isWeapon ? 'round' : 'use'}
        onChoose={(v) => change({ player: v })}
      />
      <AgentButtons agents={agents.map((a) => a.value)} chosen={agent} onChoose={(v) => change({ agent: v })} />
      <section className="card filters" aria-label="Filters">
        <div className="filter-row">
          <Segments
            label="Show"
            value={view}
            choices={[
              { value: 'abilities', label: 'Abilities' },
              { value: 'operator', label: 'Operator' },
              ...(habits.complete ? [{ value: 'odin' as const, label: 'Odin' }] : []),
            ]}
            onChange={(v) => change({ view: v })}
          />
          <Segments
            label="Their side"
            value={side}
            choices={(['attack', 'defense', 'both'] as const).map((s) => ({ value: s, label: SIDE_LABEL[s] }))}
            onChange={(s) => change({ side: s })}
          />
          {isWeapon ? (
            <Segments
              label="Time in round"
              value={time}
              choices={[...WINDOWS.map(({ value, label }) => ({ value, label })), { value: 'all' as const, label: 'All' }]}
              onChange={(t) => change({ time: t })}
            />
          ) : (
            <Segments
                label="Type"
                value={kind}
                choices={[
                  ...KINDS.filter((k) => k !== 'other').map((k) => ({ value: k, label: KIND_LABEL[k], disabled: !uses.kinds.includes(k) })),
                  { value: 'all' as const, label: 'All' },
                ]}
                onChange={(k) => change({ kind: k, ability: null })}
              />
          )}
          <button type="button" className="button button-light more-button" aria-expanded={more} aria-controls="more-filters" onClick={() => setMore(!more)}>
            More filters{hidden > 0 && ` (${hidden})`}
          </button>
        </div>
        <div className="filter-row" id="more-filters" hidden={!more}>
          {!isWeapon && habits.complete && (
            <Segments
              label="When"
              value={when}
              choices={[
                ...(['before', 'during', 'after'] as const).map((p) => ({ value: p, label: PHASE_LABEL[p], disabled: !uses.phases.has(p) })),
                { value: 'all' as const, label: 'All' },
              ]}
              onChange={(w) => change({ when: w })}
            />
          )}
          {!isWeapon && abilities.length > 0 && (
            <Picker label="Ability" all="All" pins="ability" value={ability} items={abilities} onChange={(v) => change({ ability: v })} />
          )}
          {players.length > 0 && (
            <>
              <Picker label="Player" all="All" pins="player" value={player} items={players} onChange={(v) => change({ player: v })} />
            </>
          )}
          {choices.comps.length > 0 && (
            <>
              <Picker label="Team comp" all="All" value={comp} items={compItems} onChange={(v) => change({ comp: v })} />
              <Picker label="Patch" all="All" value={patch} items={withRounds(choices.patches)} onChange={(v) => change({ patch: v })} />
            </>
          )}
        </div>
      </section>

      <div className="report">
        <section className="card map-card" aria-labelledby="map-title">
          <div className="map-head">
            <h2 id="map-title" className="card-title">
              {title}
            </h2>
            {facing.length > 0 && (
              <label className="check">
                <input type="checkbox" checked={showFacing} onChange={(e) => change({ facing: e.target.checked, spot })} />
                Show aim direction
              </label>
            )}
            {isWeapon && hits.hits.length > 0 && (
              <label className="check">
                <input type="checkbox" checked={params.hits} onChange={(e) => change({ hits: e.target.checked, spot })} />
                {view === 'odin' ? `Show kills (${hits.kills})` : `Show hits (${hits.hits.length})`}
              </label>
            )}
          </div>
          <HabitMap
            map={map}
            info={info}
            shapes={shapes}
            marks={heat}
            spots={spots}
            selected={spot}
            hits={showHits ? hits.hits : NOTHING}
            facing={showFacing ? facing : NOTHING}
            unit={(n) => count(n, isWeapon ? 'time' : 'use')}
            description={`Map of ${readable(map)}. ${title}. ${sentence ?? 'Nothing to show.'}`}
            legend={
              showHits && (
                <p className="hit-legend">
                  <span>
                    <HitMark kind="shooter" /> Shooter
                  </span>
                  <span>
                    <HitMark kind="death" /> Death ({hits.kills})
                  </span>
                  {hits.hits.length > hits.kills && (
                    <span>
                      <HitMark kind="hit" /> Hit, survived ({hits.hits.length - hits.kills})
                    </span>
                  )}
                </p>
              )
            }
          />
        </section>

        <div className="side">
          {total === 0 ? (
            <NothingFound
              what={isWeapon ? weapon : null}
              onlyHits={isWeapon && hits.hits.length > 0}
              place={`${readable(map)} ${phrase}`}
              actions={[
                filtered && {
                  label: 'Clear filters',
                  go: () => change({ player: null, agent: null, ability: null, patch: null, comp: null, time: 'all', when: 'all' }),
                },
                side !== 'both' && { label: 'Show both sides', go: () => change({ side: 'both' }) },
                matches !== 'all' &&
                  sample.available > Number(matches) && { label: 'Use all matches', go: () => change({ matches: 'all' }) },
              ]}
            />
          ) : (
            <>
              <section className="card" aria-labelledby="spots-title">
                <div className="card-head">
                  <h2 id="spots-title" className="card-title">
                    Top spots
                  </h2>
                  <span className="muted">{outOf(total, sample.rounds.length)} rounds</span>
                </div>
                <p className="muted" aria-live="polite">
                  {sentence}
                </p>
                <TopSpots spots={spots} total={total} others={others} chosen={spot} onChoose={(n) => change({ spot: n })} />
              </section>
              {isWeapon && <HoldTimes entries={holds.whole} spots={spots} />}
              {!isWeapon && outcome}
            </>
          )}
        </div>
      </div>
      {total > 0 && (
        <div className="more">
          {isWeapon ? (
            <Carriers entries={holds.whole} sample={sample} habits={habits} weapon={weapon} label={label}>
              {side === 'defense' && league && (
                <Forward mine={forwardRounds(holds.whole, league.isForward)} others={league.weaponForward(view)} />
              )}
              {outcome}
            </Carriers>
          ) : (
            <>
              <Timeline uses={uses.entries} />
              {ability && together.length > 0 && <Together ability={ability} found={together} />}
            </>
          )}
          <RoundList rounds={rounds} habits={habits} title={chosen ? `Rounds from ${chosen.label}` : 'Rounds'} />
        </div>
      )}
    </Shell>
  )
}

const NOTHING: never[] = []
const PHASE_LABEL: Record<Phase, string> = { before: 'Setup', during: 'Before plant', after: 'After plant' }
const withRounds = (options: Option[]) => options.map((o) => ({ value: o.value, name: o.name, detail: count(o.count, 'round') }))

interface NothingFoundProps {
  /** The weapon, or null for abilities. */
  what: string | null
  onlyHits: boolean
  place: string
  actions: (false | { label: string; go: () => void })[]
}

function NothingFound({ what, onlyHits, place, actions }: NothingFoundProps) {
  return (
    <Message
      title={what ? `No ${what} rounds` : 'No ability uses'}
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
      {what
        ? `Nobody here started a round with it on ${place}.${onlyHits ? ' They did get hits with one they picked up.' : ''}`
        : `Nothing was recorded on ${place}.`}
    </Message>
  )
}
