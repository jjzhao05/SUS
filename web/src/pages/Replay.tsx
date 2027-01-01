import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Segments } from '../components/Choices.tsx'
import { HabitMap } from '../components/HabitMap.tsx'
import { Picker } from '../components/Picker.tsx'
import { AbilitiesUsed, jumpTitle, KillFeed, MapKey, nowTitle, Players, ReasonList, Result, Roster, SiteOdds } from '../components/ReplayParts.tsx'
import { Shell } from '../components/Shell.tsx'
import { ErrorMessage, Loading, Message, Notice, usePageTitle } from '../components/ui.tsx'
import { KILL_SECONDS, SPEEDS } from '../config.ts'
import { loadHabits, loadReplay, loadReplayList } from '../data/source.ts'
import type { AbilityUse, Habits, MapInfo, MapShapesFile, Replay, ReplayList, Split } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { readable, readableDate } from '../lib/names.ts'
import { pathsOf } from '../lib/motion.ts'
import { matchChoices, parseParams, toSearch, type ReportParams } from '../lib/params.ts'
import { clock, endOf, findJumps, frameAt, indexAt, killsOf, knownAt, reasonsBetween, reasonsNow, type Jump } from '../lib/replay.ts'
import { createRouter } from '../lib/route.ts'
import { siteLetters } from '../lib/spots.ts'
import { loadMapFiles } from './Habits.tsx'

export function ReplayPage() {
  const [search] = useSearchParams()
  const params = parseParams(search)
  const habits = useResource(params.team, loadHabits)
  const maps = useResource('maps', loadMapFiles)
  const list = useResource('rounds', loadReplayList)
  usePageTitle(habits.status === 'ready' ? `${habits.data.name} replay` : 'Replay')

  if (!params.team) {
    return (
      <Shell {...PAGE}>
        <Message title="No opponent picked" action={<Link className="button" to="/">Pick an opponent</Link>}>
          Choose a team and a map first. Their past rounds will show up here.
        </Message>
      </Shell>
    )
  }
  const change = matchChoices(params)
  if (habits.status === 'error') return <Shell {...PAGE} change={change}><ErrorMessage error={habits.error} retry={habits.retry} what="team report" /></Shell>
  if (maps.status === 'error') return <Shell {...PAGE} change={change}><ErrorMessage error={maps.error} retry={maps.retry} what="map list" /></Shell>
  if (list.status === 'error') return <Shell {...PAGE} change={change}><ErrorMessage error={list.error} retry={list.retry} what="replay list" /></Shell>
  if (habits.status !== 'ready' || maps.status !== 'ready' || list.status !== 'ready') {
    return (
      <Shell {...PAGE} change={change}>
        <div className="card">
          <Loading what="replays" />
        </div>
      </Shell>
    )
  }
  const rounds = (list.data[params.team] ?? []).filter((r) => maps.data[0][r.map])
  if (rounds.length === 0) {
    return (
      <Shell {...PAGE} change={change}>
        <Message title="No replays">There are no replays of {habits.data.name} on attack yet.</Message>
      </Shell>
    )
  }
  return <Rounds habits={habits.data} rounds={rounds} maps={maps.data[0]} shapes={maps.data[1]} params={params} />
}

const PAGE = { title: 'Replay', next: { path: '/plan', label: 'Game plan' } }

interface RoundsProps {
  habits: Habits
  rounds: ReplayList[string]
  maps: Record<string, MapInfo>
  shapes: MapShapesFile | null
  params: ReportParams
}

function Rounds({ habits, rounds, maps, shapes, params }: RoundsProps) {
  const [search, setSearch] = useSearchParams()
  const onMap = rounds.filter((r) => r.map === params.map)
  const chosen = rounds.find((r) => r.round === params.round) ?? onMap[0] ?? rounds[0]!
  const replay = useResource(chosen.round, loadReplay)
  const [view, setView] = useState<View>('everyone')
  const [wanted] = useState(params.map)
  const missing = wanted !== null && !rounds.some((r) => r.map === wanted)

  const link = toSearch({ ...params, map: chosen.map, round: chosen.round })
  const current = `?${search}`
  useEffect(() => {
    if (link !== current) setSearch(link, { replace: true, preventScrollReset: true })
  }, [link, current, setSearch])

  const items = useMemo(() => {
    const played = new Map(habits.rounds.map((r) => [r.round, r]))
    const matches = new Map(habits.series.map((s) => [s.id, s]))
    return rounds.map(({ round, map }) => {
      const number = played.get(round)?.number ?? Number(round.split('_').at(-1))
      const match = matches.get(played.get(round)?.series ?? '')
      return {
        value: round,
        name: `${readable(map)}, round ${number}`,
        detail: match && `${match.opponent_name}, ${readableDate(match.date)}`,
      }
    })
  }, [habits, rounds])
  const casts = useMemo(
    () => habits.abilities.filter((use) => use.round === chosen.round && use.phase === 'during'),
    [habits, chosen.round],
  )

  return (
    <Shell
      {...PAGE}
      title={`${habits.name} on ${readable(chosen.map)}`}
      change={matchChoices({ ...params, map: chosen.map })}
      lead="Attack rounds"
    >
      <section className="card filters replay-pick" aria-label="Round">
        <Picker
          label="Round"
          value={chosen.round}
          items={items}
          onChange={(round) => {
            const next = rounds.find((r) => r.round === round)
            if (next) setSearch(toSearch({ ...params, map: next.map, round: next.round }), { preventScrollReset: true })
          }}
        />
        <div className="replay-notes">
          <Notice>{SPLIT_NOTE[chosen.split]}</Notice>
          {missing && <Notice>No replays on {readable(wanted)}</Notice>}
        </div>
      </section>
      {replay.status === 'error' ? (
        <ErrorMessage error={replay.error} retry={replay.retry} what="replay" />
      ) : replay.status === 'ready' ? (
        <Player key={chosen.round} replay={replay.data} info={maps[chosen.map]!} shapes={shapes} casts={casts} view={view} onView={setView} />
      ) : (
        <div className="card">
          <Loading what="replay" />
        </div>
      )}
    </Shell>
  )
}

const SPLIT_NOTE: Record<Split, string> = {
  train: 'Training round, odds look better than they are',
  val: 'Tuning round, odds can look better than they are',
  test: 'Match not used in training',
}

type View = 'defenders' | 'everyone'
const VIEWS: { value: View; label: string }[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'defenders', label: 'What defenders knew' },
]

interface PlayerProps {
  replay: Replay
  info: MapInfo
  shapes: MapShapesFile | null
  casts: AbilityUse[]
  view: View
  onView: (view: View) => void
}

const NOTHING: never[] = []
const CLOSE_MARKS = 0.1
/** Letting go this close to a big moment, as a share of the bar, lands on it. */
const SNAP = 0.012

function Player({ replay, info, shapes, casts, view, onView }: PlayerProps) {
  const { snapshots, map } = replay
  const start = snapshots[0]!.t
  const end = useMemo(() => endOf(replay), [replay])
  const oddsEnd = snapshots.at(-1)!.t
  const [t, setT] = useState(start)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>('2')
  const [autoPause, setAutoPause] = useState(false)
  const jumps = useMemo(() => findJumps(snapshots), [snapshots])
  const shape = shapes?.maps[map]
  const router = useMemo(() => (shape ? createRouter(shape) : null), [shape])
  const paths = useMemo(() => pathsOf(replay, router), [replay, router])
  const kills = useMemo(() => killsOf(replay), [replay])
  const time = useRef(start)

  const seek = useCallback((to: number) => {
    time.current = to
    setT(to)
  }, [])

  useEffect(() => {
    if (!playing) return
    let frame = 0
    let before: number | null = null
    const tick = (now: number) => {
      const from = time.current
      const next = from + (before === null ? 0 : ((now - before) / 1000) * Number(speed))
      before = now
      const stop = autoPause ? jumps.map((j) => snapshots[j.to]!.t).find((at) => at > from && at <= next) : undefined
      const to = Math.min(stop ?? next, end)
      seek(to)
      if (stop !== undefined || to >= end) setPlaying(false)
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, autoPause, jumps, snapshots, end, seek])

  function toggle() {
    if (playing) {
      setPlaying(false)
    } else {
      if (time.current >= end) seek(start)
      setPlaying(true)
    }
  }
  const jumpTo = (to: number) => {
    setPlaying(false)
    seek(to)
  }

  const scrub = (to: number) => {
    const moment = jumps.map((j) => snapshots[j.to]!.t).find((m) => Math.abs(m - to) < (end - start) * SNAP)
    // The start and the end can always be reached.
    jumpTo(to <= start || to >= end ? to : (moment ?? to))
  }
  /** The arrow keys go to the next even second, where the odds are updated. */
  function onKey(event: React.KeyboardEvent) {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[event.key]
    if (by === undefined) return
    event.preventDefault()
    const from = by < 0 ? Math.ceil(t / 2) : Math.floor(t / 2)
    jumpTo(Math.min(end, Math.max(start, (from + by) * 2)))
  }

  const index = indexAt(snapshots, t)
  const finished = t >= end
  /** Nothing is left to guess: the spike is down, or the round is won. */
  const over = finished || (t > oddsEnd && t >= (replay.plant_time ?? end))
  const marks = useMemo(() => {
    const share = (jump: Jump) => (snapshots[jump.to]!.t - start) / Math.max(1, end - start)
    let low = false
    return jumps.map((jump, i) => {
      const before = jumps[i - 1]
      low = before !== undefined && !low && share(jump) - share(before) < CLOSE_MARKS
      return { jump, share: share(jump), low }
    })
  }, [jumps, snapshots, start, end])
  const frame = frameAt(replay, paths, t)
  // Sightings end with the odds. After that, showing old ones would mislead.
  const known = view === 'defenders' && t <= oddsEnd ? knownAt(replay, t, casts) : null
  const at = (jump: Jump) => snapshots[jump.to]!.t
  const latest = jumps.findLast((j) => at(j) <= t)
  const previous = jumps.findLast((j) => at(j) < t)
  const next = jumps.find((j) => at(j) > t)
  const shownJump = latest && (playing || latest.to === index) ? latest : null
  const jumpReasons = useMemo(
    () => shownJump && reasonsBetween(snapshots[shownJump.from]!, snapshots[shownJump.to]!, shownJump.site),
    [shownJump, snapshots],
  )
  const now = useMemo(() => reasonsNow(snapshots[index]!), [snapshots, index])
  const { title, usual } = nowTitle(now)
  const reached = useMemo(() => {
    if (!finished || !replay.attack_site || replay.tracks?.plant) return null
    return siteLetters(info, shapes?.maps[map]?.plants ?? [], map).find((s) => s.name === replay.attack_site)?.xy ?? null
  }, [finished, replay, info, shapes, map])

  return (
    <>
      <div className="report">
        <section className="card map-card" aria-labelledby="map-title">
          <div className="map-head">
            <h2 id="map-title" className="card-title">
              {readable(map)}, round {replay.number}
            </h2>
            <p className="muted">
              {replay.attack.name} {replay.score[0]}–{replay.score[1]} {replay.defense.name}
            </p>
          </div>
          <Segments label="Map shows" value={view} choices={VIEWS} onChange={onView} />
          <HabitMap
            map={map}
            info={info}
            shapes={shapes}
            marks={NOTHING}
            spots={NOTHING}
            hits={NOTHING}
            facing={NOTHING}
            unit={String}
            legend={<MapKey replay={replay} known={known !== null} />}
            description={`Map of ${readable(map)} with ${known ? 'the defenders and where attackers last fought' : 'all ten players'}. ${replay.attack.name} attack and ${replay.defense.name} defend.`}
          >
            {(projection) => <Players frame={frame} replay={replay} projection={projection} reached={reached} known={known} kills={kills.filter((k) => k.t <= t && t - k.t < KILL_SECONDS)} />}
          </HabitMap>
          {replay.tracks && <KillFeed kills={kills} replay={replay} t={t} />}
          {view === 'defenders' && <AbilitiesUsed used={casts.filter((c) => c.t <= t).sort((a, b) => b.t - a.t)} />}
          <div className="replay-controls">
            <button type="button" className="button replay-play" onClick={toggle}>
              {playing ? 'Pause' : finished ? 'Replay' : 'Play'}
            </button>
            <div className="scrub">
              <div className="scrub-marks" data-rows={marks.some((m) => m.low) ? 2 : 1}>
                {marks.map(({ jump, share, low }) => {
                  const [before, after] = [jump.from, jump.to].map((i) => Math.round(snapshots[i]!.odds[jump.site]! * 100)) as [number, number]
                  const up = after > before
                  return (
                    <button
                      key={jump.to}
                      type="button"
                      data-low={low || undefined}
                      style={{ '--at': share } as React.CSSProperties}
                      aria-label={`Big moment at ${clock(at(jump))}: ${jump.site} ${up ? 'up' : 'down'}`}
                      title={`${clock(at(jump))}: the odds for ${jump.site} went from ${before}% to ${after}%`}
                      aria-pressed={!playing && latest === jump && latest.to === index}
                      onClick={() => jumpTo(at(jump))}
                    >
                      {jump.site}
                      {up ? '↑' : '↓'}
                    </button>
                  )
                })}
              </div>
              <div className="scrub-bar">
                <div className="scrub-track" style={{ '--at': (t - start) / Math.max(1, end - start) } as React.CSSProperties} aria-hidden="true">
                  {marks.map(({ jump, share }) => (
                    <i key={jump.to} className="scrub-tick" style={{ left: `${share * 100}%` }} />
                  ))}
                </div>
                <input
                  type="range"
                  aria-label="Time in the round"
                  aria-valuetext={clock(t)}
                  min={start}
                  max={end}
                  step="any"
                  value={t}
                  onKeyDown={onKey}
                  onChange={(e) => scrub(Number(e.target.value))}
                />
              </div>
            </div>
            <p className="replay-clock">
              {clock(t)} <span className="muted">/ {clock(end)}</span>
            </p>
          </div>
          <div className="replay-options">
            <Segments label="Speed" value={speed} choices={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))} onChange={setSpeed} />
            <label className="check">
              <input type="checkbox" checked={autoPause} onChange={(e) => setAutoPause(e.target.checked)} />
              Pause at big moments
              {jumps.length > 0 && <i className="scrub-tick" aria-hidden="true" />}
            </label>
            <div className="replay-jumps">
              <button type="button" className="text-button" disabled={!previous} onClick={() => previous && jumpTo(at(previous))}>
                Previous big moment
              </button>
              <button type="button" className="text-button" disabled={!next} onClick={() => next && jumpTo(at(next))}>
                Next big moment
              </button>
            </div>
          </div>
        </section>

        <div className="side">
          <SiteOdds replay={replay} odds={playing ? frame.odds : snapshots[index]!.odds} now={snapshots[index]!} info={info} over={over} />
          {over && <Result replay={replay} />}
          <section className="card replay-why" aria-live="polite" hidden={over || (playing && !shownJump)}>
            {shownJump && jumpReasons && (
              <div>
                <p className="muted">Big moment at {clock(at(shownJump))}</p>
                <h2 className="why-title">{jumpTitle(jumpReasons)}</h2>
                <ReasonList reasons={jumpReasons} replay={replay} index={shownJump.to} casts={casts} info={info} />
              </div>
            )}
            {!playing && !shownJump && (
              <div>
                <p className="muted">Paused at {clock(t)}</p>
                <h2 className="why-title">{title}</h2>
                <p>{usual}</p>
                <ReasonList reasons={now} replay={replay} index={index} casts={casts} info={info} />
              </div>
            )}
          </section>
        </div>
      </div>
      <Roster replay={replay} frame={frame} hideSpike={known !== null} />
    </>
  )
}
