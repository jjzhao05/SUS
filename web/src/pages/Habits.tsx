import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Carriers, Forward, HoldTimes, Outcome, RoundList, Timeline, Together, TopSpots } from '../components/Cards.tsx'
import { Segments } from '../components/Choices.tsx'
import { Grip } from '../components/Grip.tsx'
import { HitMark } from '../components/HabitMap.tsx'
import { KindTiles, PlayerTiles, type PlayerChoice } from '../components/HabitFilters.tsx'
import { Picker } from '../components/Picker.tsx'
import { Shell } from '../components/Shell.tsx'
import { SpotMap, type SpotMapHandle } from '../components/SpotMap.tsx'
import { OpenSpot, SpotList, SpotTip, type SpotFacts } from '../components/SpotPanel.tsx'
import { TimeBar } from '../components/TimeBar.tsx'
import { Credits, ErrorMessage, Loading, Message, usePageTitle } from '../components/ui.tsx'
import { PLAYER_HEAT } from '../config.ts'
import { DataError, loadHabits, loadLeague, loadMaps, loadMapShapes, loadOperatorTargets } from '../data/source.ts'
import type { Habits, MapInfo, MapShapesFile, OperatorTargetsFile, Phase, SiteName, XY } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { isAimed, KIND_LABEL, kindOf, type Kind } from '../lib/abilities.ts'
import {
  abilityUses, agentsPlayed, areas, belongs, circle, exactSpots, heatMarks, landsAway, placeOf, roundCount, roundsWith, toFloor, weaponUses,
  type Group,
} from '../lib/exact.ts'
import { inRounds, kindsIn, mapsPlayed, options, playerLabels, selectSample, settings, type Option } from '../lib/filters.ts'
import { openLeague } from '../lib/league.ts'
import { facingLines, operatorHits, operatorRoundMarks, operatorRounds, roundMarks } from '../lib/marks.ts'
import { count, possessive, readable, SIDE_LABEL, sidePhrase } from '../lib/names.ts'
import { forwardRounds, roundsOf, usedTogether } from '../lib/outcomes.ts'
import { FIRST_KINDS, matchChoices, parseParams, toSearch, type MatchWindow, type ReportParams, type Where } from '../lib/params.ts'
import { lineup } from '../lib/plan.ts'
import { saveRecent } from '../lib/recent.ts'
import { scores } from '../lib/score.ts'
import { describeSpot, distance, PLAYER_SPOT, topSpots } from '../lib/spots.ts'
import { outOf } from '../lib/stats.ts'
import { takeaway } from '../lib/summary.ts'
import { inRange, roundsPerStep, timeSteps, type TimeRange } from '../lib/times.ts'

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

const MATCHES: { value: MatchWindow; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: '10', label: 'Last 10' },
  { value: '5', label: 'Last 5' },
]
const LISTED = 5
/** A spot used in fewer rounds than this is no habit. */
const REPEATED = 3
/** Positions in these matches were recorded about once a second instead of five times. */
const isCoarse = ({ event, date }: Habits['series'][number]) => event.startsWith('VCT Americas') && date.startsWith('2025')

function Report({ habits, map, info, shapes, targets, params }: ReportProps) {
  const [search, setSearch] = useSearchParams()
  const { matches, side, view, time } = params
  const isWeapon = view !== 'abilities'
  const where: Where = isWeapon && params.where === 'landed' ? 'stood' : params.where

  const choices = useMemo(() => settings(habits, map), [habits, map])
  const patch = choices.patches.find((p) => p.value === params.patch)?.value ?? null
  const comp = choices.comps.find((c) => c.value === params.comp)?.value ?? null
  const sample = useMemo(() => selectSample(habits, map, matches, side, { patch, comp }), [habits, map, matches, side, patch, comp])
  const label = useMemo(() => playerLabels(habits), [habits])
  const weapons = view === 'odin' ? habits.odin : habits.operators
  const weapon = view === 'odin' ? 'Odin' : 'Operator'

  // Everyone who played in these matches, on either side, so the tiles stay when the side changes.
  const players = useMemo((): PlayerChoice[] => {
    const { rounds } = selectSample(habits, map, matches, 'both', { patch, comp })
    const latest = habits.series.findLast((s) => habits.rounds.some((r) => r.map === map && r.series === s.id))?.id
    const inLatest = new Set(lineup(habits, habits.rounds.filter((r) => r.map === map && r.series === latest)).map((p) => p.player))
    const carried = new Set(inRounds(weapons, rounds).filter((e) => e.had_at_start).map((e) => e.player))
    return lineup(habits, rounds)
      .filter((p) => !isWeapon || carried.has(p.player))
      .map(({ player, agents }) => ({ player, name: label(player), agents: agents.map((a) => a.agent), past: !inLatest.has(player) }))
  }, [habits, map, matches, patch, comp, weapons, isWeapon, label])

  // Choices that don't exist here are left out.
  const known = params.players?.filter((id) => players.some((p) => p.player === id)) ?? null
  const lost = known?.length === 0 && params.players!.length > 0
  const chosen = known === null || lost || known.length === players.length ? null : known
  const pickedKey = chosen?.join('_') ?? null
  const picked = useMemo(() => (pickedKey === null ? null : pickedKey.split('_').filter(Boolean)), [pickedKey])
  const agent = players.some((p) => (!picked || picked.includes(p.player)) && p.agents.includes(params.agent ?? '')) ? params.agent : null
  const { ability: wantedAbility, when: wantedWhen } = params
  const kindKey = (params.kinds ?? (wantedAbility ? [kindOf(wantedAbility)] : FIRST_KINDS)).join('_')
  const kinds = useMemo(() => kindKey.split('_').filter(Boolean) as Kind[], [kindKey])

  /** What the players did, before the time is chosen. */
  const found = useMemo(() => {
    const mine = <T extends { player: string; agent: string }>(entries: T[]) =>
      entries.filter((e) => (!picked || picked.includes(e.player)) && (!agent || e.agent === agent))
    const everything = mine(inRounds(habits.abilities, sample.rounds))
    const ofKinds = everything.filter((u) => kinds.includes(kindOf(u.ability)))
    const phases = new Set(ofKinds.map((u) => u.phase))
    const when: ReportParams['when'] = wantedWhen !== 'all' && phases.has(wantedWhen) ? wantedWhen : 'all'
    const inPhase = when === 'all' ? ofKinds : ofKinds.filter((u) => u.phase === when)
    const abilities = options(inPhase, (u) => u.ability, readable)
    const ability = abilities.find((a) => a.value === wantedAbility)?.value ?? null
    return {
      used: kindsIn(everything),
      phases, when, abilities, ability,
      uses: ability ? inPhase.filter((u) => u.ability === ability) : inPhase,
      entries: mine(inRounds(weapons, sample.rounds)),
    }
  }, [habits, sample, weapons, picked, agent, kinds, wantedWhen, wantedAbility])
  const { ability, when } = found

  // A new object every time the link is read, so it is compared by what it says.
  const [from, to] = [time?.from, time?.to]
  const range = useMemo((): TimeRange | null => (from === undefined || to === undefined ? null : { from, to }), [from, to])
  const all = useMemo(() => (isWeapon ? weaponUses(found.entries) : abilityUses(found.uses)), [isWeapon, found])
  const uses = useMemo(() => all.filter((u) => inRange(u.t, range)), [all, range])
  const timed = useMemo(
    () => ({
      uses: found.uses.filter((u) => inRange(u.t, range)),
      entries: found.entries.map((e) => ({
        ...e,
        positions: e.positions.filter(([t]) => inRange(t, range)),
        shots: e.shots.filter(({ t }) => inRange(t, range)),
      })),
    }),
    [found, range],
  )

  const exact = where === 'exact'
  const spots = useMemo(() => {
    if (!exact) return null
    const walls = shapes?.maps[map]?.walls
    const floor = (xy: XY) => (walls ? toFloor(walls, xy) : xy)
    const exactly = exactSpots(uses, map, floor)
    return { exact: exactly, areas: areas(exactly, map, floor) }
  }, [exact, uses, map, shapes])
  const marks = useMemo(() => heatMarks(uses, where), [uses, where])

  /** The same circles as on Game plan. Always where they stood, unless the map shows where it landed. */
  const top = useMemo(() => {
    const places = isWeapon
      ? operatorRoundMarks(timed.entries)
      : where === 'landed' ? uses.map((u) => ({ xy: placeOf(u, where), unit: u.round })) : roundMarks(timed.uses)
    return topSpots(places, PLAYER_SPOT).map((s) => ({ ...s, label: describeSpot(s.xy, map) }))
  }, [isWeapon, timed, uses, where, map])
  const total = isWeapon ? operatorRounds(timed.entries.filter((e) => e.positions.length > 0)) : roundsOf(timed.uses, sample.rounds).length
  const common = useMemo(
    () => top.flatMap((s) => circle(uses, s.xy, s.radius, exact ? 'stood' : where, map) ?? []),
    [top, uses, exact, where, map],
  )
  const listed = useMemo(() => spots?.exact.filter((g) => g.rounds >= REPEATED).slice(0, LISTED) ?? common, [spots, common])

  // The open spot belongs to what is shown, so it closes when a filter changes.
  const [opened, setOpened] = useState<{ group: Group | null; from: unknown } | null>(null)
  const spot = params.spot && top[params.spot - 1] ? params.spot : null
  const open = opened?.from === uses ? opened.group : !exact && spot ? (common[spot - 1] ?? null) : null
  const [hovered, setHovered] = useState<Group | null>(null)
  const [pointed, setPointed] = useState<Group | null>(null)
  const mapHandle = useRef<SpotMapHandle>(null)
  const rightPanel = useRef<HTMLElement>(null)

  const facing = useMemo(
    () => (!isWeapon && !exact && params.facing && ability && isAimed(ability) ? facingLines(timed.uses) : NOTHING),
    [isWeapon, exact, params.facing, ability, timed],
  )
  const hits = useMemo(() => operatorHits(timed.entries, view === 'operator' ? targets : null), [timed, view, targets])
  const showHits = isWeapon && params.hits && hits.hits.length > 0

  // The report doesn't wait for this file, and works without it.
  const leagueFile = useResource(map, loadLeague)
  const league = useMemo(
    () => (leagueFile.status === 'ready' && leagueFile.data ? openLeague(leagueFile.data, habits.team) : null),
    [leagueFile, habits],
  )
  const others = useMemo(() => {
    // The file has no times for abilities, and no landing spots.
    if (!league || (!isWeapon && (range || where === 'landed'))) return null
    return top.map((s) => (isWeapon ? league.weaponAt(view, side, range, s) : league.abilityAt({ side, ability, kinds, when }, s)))
  }, [league, top, view, isWeapon, side, ability, kinds, when, range, where])

  // The link always says what is shown: choices that don't exist here are replaced, without a new history step.
  const shown: ReportParams = {
    ...params, map, patch, comp, players: picked, agent, where,
    ability: isWeapon ? params.ability : ability, when: isWeapon ? params.when : when, spot: exact ? null : spot,
  }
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
  const change = (next: Partial<ReportParams>, replace = false) =>
    setSearch(toSearch({ ...shown, spot: null, ...next }), { preventScrollReset: true, replace })
  /** For choices that change what the map is about. */
  const restart = (next: Partial<ReportParams>) => {
    mapHandle.current?.home()
    change(next)
  }
  function choose(group: Group | null) {
    setOpened({ group, from: uses })
    setPointed(null)
    if (group) {
      mapHandle.current?.show(group)
      rightPanel.current?.scrollTo(0, 0)
    }
  }

  const what = isWeapon ? weapon : ability ? readable(ability) : kinds.length === 6 ? 'Utility' : kinds.map((k) => KIND_LABEL[k]).join(', ') || 'Utility'
  const inText = isWeapon ? `the ${weapon}` : ability ? readable(ability) : kinds.length === 1 && kinds[0] !== 'other' ? KIND_LABEL[kinds[0]!].toLowerCase() : 'this utility'
  const facts = useMemo((): SpotFacts => {
    const played = agentsPlayed([...habits.abilities, ...habits.operators, ...habits.odin], sample.rounds)
    const shownRounds = roundsOf(uses, sample.rounds)
    return {
      habits,
      label,
      scores: scores(habits.rounds),
      steps: timeSteps(!isWeapon && all.some((u) => u.t < 0)),
      hits: isWeapon
        ? (group, player) => timed.entries.filter((e) => e.player === player).flatMap((e) => e.shots).filter((h) => distance(h.xy, group.xy) <= group.radius).length
        : null,
      outOf: ({ kind, uses: [first] }) => {
        if (kind === 'circle') return { rounds: shownRounds, text: `${count(shownRounds.length, 'round')} with ${inText}` }
        const { ability, agent, player } = first!
        const rounds = ability
          ? roundsWith(agent, picked, sample.rounds, played)
          : roundsOf(found.entries.filter((e) => e.had_at_start && e.player === player), sample.rounds)
        return { rounds, text: ability ? `${count(rounds.length, 'round')} with ${readable(agent)}` : count(rounds.length, `${weapon} round`) }
      },
    }
  }, [habits, label, sample, uses, all, isWeapon, timed, found, picked, inText, weapon])
  const { steps } = facts

  const perStep = useMemo(() => roundsPerStep(all, steps), [all, steps])
  const focus = hovered ?? pointed ?? open
  const spotSteps = useMemo(
    () =>
      focus &&
      // With a time chosen, the spot's other times still show on the timeline.
      roundsPerStep(range ? all.filter((u) => belongs(focus, u, where)) : focus.uses, steps),
    [focus, range, all, where, steps],
  )
  const playedRounds = useMemo(() => {
    if (!picked) return sample.rounds.length
    return roundsWith(null, picked, sample.rounds, agentsPlayed([...habits.abilities, ...habits.operators], sample.rounds)).length
  }, [picked, sample, habits])

  const coarse = useMemo(() => {
    const counted = new Set(sample.rounds.map((r) => r.series))
    return habits.series.some((s) => counted.has(s.id) && isCoarse(s))
  }, [habits, sample])

  const [names, setNames] = useState(false)
  const [showPast, setShowPast] = useState(() => players.some((p) => p.past && params.players?.includes(p.player)))
  const [sizes, setSizes] = useState<Record<'left' | 'right' | 'below', number | null>>({ left: null, right: null, below: null })
  const resize = (panel: keyof typeof sizes, size: number | null) => setSizes((old) => ({ ...old, [panel]: size }))
  const below = useMatch('(max-width: 940px)')

  const groupAt = useCallback((xy: XY) => circle(uses, xy, PLAYER_HEAT.reach, where, map), [uses, where, map])

  const hidden = [view === 'odin', !isWeapon && when !== 'all', !isWeapon && ability, comp, patch, facing.length > 0, showHits].filter(Boolean).length
  const compItems = useMemo(() => withRounds(choices.comps).map((c) => ({ ...c, agents: c.value.split('_') })), [choices])
  const phrase = sidePhrase(side)
  const who = picked?.length === 1 ? label(picked[0]!) : habits.name
  const title = `${who}: ${what} ${phrase}`

  return (
    <div
      className="habits"
      style={{ '--left': sizes.left ? `${sizes.left}px` : undefined, '--right': sizes.right ? `${sizes.right}px` : undefined, '--below': sizes.below ? `${sizes.below}px` : undefined } as React.CSSProperties}
    >
      <section className="habits-left" aria-label="Filters">
        <div>
          <h1>
            {habits.name} on {readable(map)}
          </h1>
          <p className="muted">
            {matches === 'all' && !patch && !comp ? `All ${count(sample.matches, 'match', 'matches')}` : matches === 'all' ? count(sample.matches, 'match', 'matches') : `Last ${count(sample.matches, 'match', 'matches')}`}, {count(sample.rounds.length, 'round')}
          </p>
        </div>
        <div className="first-filters">
          <Segments
            label="Show"
            value={view}
            choices={[
              { value: 'abilities', label: 'Utility' },
              { value: 'operator', label: 'Operator' },
            ]}
            onChange={(v) => restart({ view: v, players: null, agent: null, time: null })}
          />
          <Segments
            label="Their side"
            value={side}
            choices={(['attack', 'defense', 'both'] as const).map((s) => ({ value: s, label: SIDE_LABEL[s] }))}
            onChange={(s) => restart({ side: s })}
          />
        </div>
        {!isWeapon && <KindTiles chosen={kinds} used={found.used} onChange={(k) => change({ kinds: k, ability: null })} />}
        <PlayerTiles
          players={players}
          chosen={picked}
          agent={agent}
          showPast={showPast}
          onShowPast={setShowPast}
          onChange={(p) => change({ players: p, agent: null })}
          onAgent={(a) => change({ agent: a })}
        />
        <Segments label="Matches" value={matches} choices={MATCHES} onChange={(m) => restart({ matches: m })} />
        <Segments
          label="Map shows"
          value={where}
          choices={[
            { value: 'exact', label: 'Exact spots' },
            { value: 'stood', label: 'Heatmap' },
            ...(isWeapon ? [] : [{ value: 'landed' as const, label: 'Landed' }]),
          ]}
          // Aim lines belong to the heatmap.
          onChange={(w) => restart({ where: w, facing: w === 'stood' && params.facing })}
        />
        <details className="more-filters">
          <summary>More{hidden > 0 && ` (${hidden})`}</summary>
          <div>
            {habits.complete && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={view === 'odin'}
                  onChange={(e) => restart({ view: e.target.checked ? 'odin' : 'operator', players: null, agent: null, time: null })}
                />
                Show the Odin
              </label>
            )}
            {isWeapon && hits.hits.length > 0 && (
              <label className="check">
                <input type="checkbox" checked={params.hits} onChange={(e) => change({ hits: e.target.checked }, true)} />
                {view === 'odin' ? `Show kills (${hits.kills})` : `Show hits (${hits.hits.length})`}
              </label>
            )}
            {!isWeapon && ability && isAimed(ability) && (
              <label className="check">
                <input type="checkbox" checked={facing.length > 0} onChange={(e) => change({ facing: e.target.checked, where: 'stood' })} />
                Show aim direction on the heatmap
              </label>
            )}
            {!isWeapon && found.abilities.length > 0 && (
              <Picker label="Ability" all="All" pins="ability" value={ability} items={found.abilities} onChange={(v) => change({ ability: v, facing: false })} />
            )}
            {!isWeapon && habits.complete && (
              <Segments
                label="When"
                value={when}
                choices={[
                  { value: 'all' as const, label: 'All' },
                  ...(['before', 'during', 'after'] as const).map((p) => ({ value: p, label: PHASE_LABEL[p], disabled: !found.phases.has(p) })),
                ]}
                onChange={(w) => change({ when: w })}
              />
            )}
            {choices.comps.length > 0 && (
              <>
                <Picker label="Team comp" all="All" value={comp} items={compItems} onChange={(v) => change({ comp: v })} />
                <Picker label="Patch" all="All" value={patch} items={withRounds(choices.patches)} onChange={(v) => change({ patch: v })} />
              </>
            )}
          </div>
        </details>
      </section>

      <div className="habits-middle">
        <SpotMap
          key={map}
          ref={mapHandle}
          map={map}
          info={info}
          shapes={shapes}
          marks={marks}
          spots={spots}
          open={open}
          pointed={pointed}
          hits={showHits ? hits.hits : NOTHING}
          facing={facing}
          description={`Map of ${readable(map)}. ${title}. Use the arrow keys, plus and minus to move and zoom.`}
          names={names}
          onNames={setNames}
          groupAt={groupAt}
          onHover={setHovered}
          onOpen={choose}
          tip={(groups, touch) => <SpotTip groups={groups} touch={touch} facts={facts} />}
        />
        <TimeBar
          title={focus?.place ?? (isWeapon ? 'Time in round' : 'When they use it')}
          steps={steps}
          rounds={perStep}
          total={playedRounds}
          spot={spotSteps}
          time={range}
          chosen={roundCount(uses)}
          onTime={(t) => change({ time: t }, true)}
          legend={
            <>
              <Key where={where} open={open} uses={uses} empty={uses.length === 0} />
              {showHits && (
                <span className="key-hits">
                  <HitMark kind="shooter" /> Shooter <HitMark kind="death" /> Death ({hits.kills})
                  {hits.hits.length > hits.kills && (
                    <>
                      <HitMark kind="hit" /> Hit, survived ({hits.hits.length - hits.kills})
                    </>
                  )}
                </span>
              )}
            </>
          }
        />
      </div>

      <section className="habits-right" aria-label="Details" ref={rightPanel}>
        {open ? (
          <OpenSpot
            group={open}
            facts={facts}
            onClose={() => {
              setOpened({ group: null, from: uses })
              if (exact) mapHandle.current?.home()
            }}
          />
        ) : picked?.length === 0 ? (
          <div>
            <h2>Pick a player</h2>
            <p className="muted">Choose one or more on the left, or check "Select all".</p>
          </div>
        ) : uses.length === 0 ? (
          <NothingFound
            title={isWeapon ? `No ${weapon} rounds here` : kinds.length === 0 ? 'Pick some utility' : picked?.length === 1 ? `${who} used none of this here` : 'None of this utility here'}
            kinds={isWeapon ? [] : found.used.filter((k) => !kinds.includes(k))}
            onKind={(k) => change({ kinds: [...kinds, k], ability: null, when: 'all' })}
            actions={[
              range && { label: 'Show all times', go: () => change({ time: null }) },
              (ability || patch || comp || (when !== 'all' && !isWeapon)) && { label: 'Clear "More"', go: () => change({ ability: null, patch: null, comp: null, when: 'all' }) },
              side !== 'both' && { label: 'Show both sides', go: () => restart({ side: 'both' }) },
              matches !== 'all' && sample.available > Number(matches) && { label: 'Use all matches', go: () => restart({ matches: 'all' }) },
            ]}
          />
        ) : (
          <div>
            <h2>{exact ? 'Most used spots' : 'Most common habits'}</h2>
            {listed.length > 0 ? (
              <SpotList groups={listed} facts={facts} most={exact ? listed[0]!.rounds : null} onOpen={choose} onPoint={setPointed} />
            ) : (
              <p className="muted">
                No exact spot was used in {REPEATED} or more rounds.{' '}
                <button type="button" className="text-button" onClick={() => restart({ where: 'stood' })}>
                  Show the heatmap
                </button>
              </p>
            )}
            <p className="muted panel-note">
              {isWeapon ? 'Times show when they usually get to the spot.' : 'Half of the uses fall inside the time shown.'}
            </p>
          </div>
        )}
        {coarse && uses.length > 0 && (
          <p className="muted">VCT Americas 2025 matches have about one recorded position a second, not five. Spots are less exact when the player was moving.</p>
        )}
        {uses.length > 0 && (
          <MoreDetails
            {...{ habits, sample, info, side, view, weapon, label, league, timed, entries: found.entries, top, total, others, spot, ability, open }}
            sentence={takeaway({
              favorite: isWeapon ? `${possessive(who)} favorite ${weapon} spot` : `${possessive(who)} favorite spot for ${inText === 'this utility' ? 'utility' : inText}`,
              side: phrase,
              spots: top,
              total,
              unit: 'rounds',
            })}
            onSpot={(n) => restart({ where: where === 'landed' ? where : 'stood', spot: n })}
          />
        )}
        <Credits />
      </section>

      <Grip side="left" label="Resize the filters" onSize={(px) => resize('left', px)} />
      <Grip side="right" label="Resize the details" below={below} onSize={(px) => resize(below ? 'below' : 'right', px)} />
    </div>
  )
}

const NOTHING: never[] = []
const PHASE_LABEL: Record<Phase, string> = { before: 'Setup', during: 'Before plant', after: 'After plant' }
const withRounds = (options: Option[]) => options.map((o) => ({ value: o.value, name: o.name, detail: count(o.count, 'round') }))

function useMatch(query: string): boolean {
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

/** What the colors and marks on the map mean right now. */
function Key({ where, open, uses, empty }: { where: Where; open: Group | null; uses: ReturnType<typeof abilityUses>; empty: boolean }) {
  if (open && open.kind !== 'circle') {
    return (
      <>
        <span>
          <i className="key-use" /> Where they stood
        </span>
        {open.kind === 'smoke' && (
          <span>
            <i className="key-land" /> About where it landed (estimated)
          </span>
        )}
        {open.facing && (
          <span>
            <svg className="key-facing" viewBox="-15 -15 38 30" aria-hidden="true">
              <circle r="12" />
              <path d="M14-8 23 0 14 8Z" />
            </svg>
            Which way they faced
          </span>
        )}
      </>
    )
  }
  if (empty) return null
  const away = uses.filter(landsAway).length
  const smokes = uses.filter((u) => u.ability && kindOf(u.ability) === 'smokes').length
  const text =
    where === 'landed'
      ? 'Smokes and walls show an estimated landing spot, the rest where the player stood'
      : where === 'stood' || away === 0
        ? 'Shows where the player stood'
        : away === uses.length
          ? 'Smokes show about where they land'
          : `${away < smokes ? 'Most smokes' : 'Smokes'} show about where they land, the rest where the player stood`
  return (
    <>
      <span>{text}</span>
      <span className="key-heat">
        Rarely {where === 'exact' && <i className="key-small" />}
        <i className="key-ramp" />
        {where === 'exact' && <i className="key-big" />} Most often
      </span>
    </>
  )
}

interface NothingFoundProps {
  title: string
  /** Types they do use. */
  kinds: Kind[]
  onKind: (kind: Kind) => void
  actions: (false | null | '' | { label: string; go: () => void })[]
}

function NothingFound({ title, kinds, onKind, actions }: NothingFoundProps) {
  return (
    <div role="status">
      <h2>{title}</h2>
      {kinds.length > 0 && (
        <>
          <p className="muted">They do use:</p>
          <div className="picks">
            {kinds.map((k) => (
              <button key={k} type="button" className="pick" onClick={() => onKind(k)}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="picks">
        {actions.map(
          (a) =>
            a && (
              <button key={a.label} type="button" className="pick" onClick={a.go}>
                {a.label}
              </button>
            ),
        )}
      </div>
    </div>
  )
}

interface MoreDetailsProps {
  habits: Habits
  sample: ReturnType<typeof selectSample>
  info: MapInfo
  side: ReportParams['side']
  view: ReportParams['view']
  weapon: string
  label: (player: string) => string
  league: ReturnType<typeof openLeague> | null
  timed: { uses: Habits['abilities']; entries: Habits['operators'] }
  /** Before a time is chosen, because some cards compare times. */
  entries: Habits['operators']
  top: (ReturnType<typeof topSpots>[number] & { label: string })[]
  total: number
  others: ReturnType<ReturnType<typeof openLeague>['abilityAt']>[] | null
  spot: number | null
  ability: string | null
  open: Group | null
  sentence: string | null
  onSpot: (spot: number | null) => void
}

/** The cards that go deeper than the map. */
function MoreDetails({ habits, sample, info, side, view, weapon, label, league, timed, entries, top, total, others, spot, ability, open, sentence, onSpot }: MoreDetailsProps) {
  const isWeapon = view !== 'abilities'
  // The open spot's rounds, or all of them.
  const rounds = roundsOf(open?.uses ?? (isWeapon ? timed.entries.filter((e) => e.had_at_start && e.positions.length > 0) : timed.uses), sample.rounds)
  const together = ability && !isWeapon ? usedTogether(timed.uses, inRounds(habits.abilities, sample.rounds), ability) : []
  const outcome = (
    <Outcome
      title={open ? `Rounds from ${open.place}` : 'In these rounds'}
      rounds={rounds}
      usual={sample.rounds}
      side={side}
      sites={Object.keys(info.sites) as SiteName[]}
    />
  )
  return (
    <details className="more-details">
      <summary>More details</summary>
      <div>
        <section className="card" aria-labelledby="spots-title">
          <div className="card-head">
            <h2 id="spots-title" className="card-title">
              Top areas
            </h2>
            <span className="muted">{outOf(total, sample.rounds.length)} rounds</span>
          </div>
          <p className="muted">{sentence}</p>
          <TopSpots spots={top} total={total} others={others} chosen={spot} onChoose={onSpot} />
        </section>
        {isWeapon ? (
          <>
            <HoldTimes entries={entries} spots={top} />
            <Carriers entries={entries} sample={sample} habits={habits} weapon={weapon} label={label}>
              {side === 'defense' && league && <Forward mine={forwardRounds(entries, league.isForward)} others={league.weaponForward(view)} />}
              {outcome}
            </Carriers>
          </>
        ) : (
          <>
            {outcome}
            <Timeline uses={timed.uses} />
            {ability && together.length > 0 && <Together ability={ability} found={together} />}
          </>
        )}
        <RoundList rounds={rounds} habits={habits} title={open ? `Rounds from ${open.place}` : 'Rounds'} />
      </div>
    </details>
  )
}
