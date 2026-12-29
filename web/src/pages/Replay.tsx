import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Segments } from '../components/Choices.tsx'
import { HabitMap } from '../components/HabitMap.tsx'
import { Picker } from '../components/Picker.tsx'
import { AbilitiesUsed, jumpTitle, nowTitle, Players, ReasonList, Result, Roster, SiteOdds } from '../components/ReplayParts.tsx'
import { ErrorMessage, Loading, Message, Notice, usePageTitle } from '../components/ui.tsx'
import { SPEEDS } from '../config.ts'
import { loadHabits, loadReplay, loadReplayList } from '../data/source.ts'
import type { AbilityUse, Habits, MapInfo, MapShapesFile, Replay, ReplayList, Split } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { readable, readableDate } from '../lib/names.ts'
import { matchChoices, parseParams, toSearch, type ReportParams } from '../lib/params.ts'
import { clock, findJumps, frameAt, indexAt, knownAt, nearest, reasonsBetween, reasonsNow, type Jump } from '../lib/replay.ts'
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
      <Shell>
        <Message title="No opponent picked" action={<Link className="button" to="/">Pick an opponent</Link>}>
          Choose a team and a map first. Their past rounds will show up here.
        </Message>
      </Shell>
    )
  }
  const change = matchChoices(params)
  if (habits.status === 'error') return <Shell change={change}><ErrorMessage error={habits.error} retry={habits.retry} what="team report" /></Shell>
  if (maps.status === 'error') return <Shell change={change}><ErrorMessage error={maps.error} retry={maps.retry} what="map list" /></Shell>
  if (list.status === 'error') return <Shell change={change}><ErrorMessage error={list.error} retry={list.retry} what="replay list" /></Shell>
  if (habits.status !== 'ready' || maps.status !== 'ready' || list.status !== 'ready') {
    return (
      <Shell change={change}>
        <div className="card">
          <Loading what="replays" />
        </div>
      </Shell>
    )
  }
  const rounds = (list.data[params.team] ?? []).filter((r) => maps.data[0][r.map])
  if (rounds.length === 0) {
    return (
      <Shell change={change}>
        <Message title="No replays">There are no replays of {habits.data.name} on attack yet.</Message>
      </Shell>
    )
  }
  return <Rounds habits={habits.data} rounds={rounds} maps={maps.data[0]} shapes={maps.data[1]} params={params} />
}

function Shell({ children, change, lead }: { children: ReactNode; change?: ReportParams; lead?: ReactNode }) {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="step-tag">Replay</p>
          <h1 className="display">Can we trust that?</h1>
          {lead}
        </div>
        {change && (
          <div className="page-links">
            <Link className="button button-light" to={`/${toSearch(change)}`}>
              Change opponent
            </Link>
            <Link className="button" to={`/plan${toSearch(change)}`}>
              Game plan
            </Link>
          </div>
        )}
      </div>
      {children}
    </div>
  )
}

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
  const [view, setView] = useState<View>('defenders')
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
      change={matchChoices({ ...params, map: chosen.map })}
      lead={
        <p className="lead">
          <strong>{habits.name} on attack</strong>
        </p>
      }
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
  { value: 'defenders', label: 'What defenders knew' },
  { value: 'everyone', label: 'Everyone' },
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

function Player({ replay, info, shapes, casts, view, onView }: PlayerProps) {
  const { snapshots, map } = replay
  const start = snapshots[0]!.t
  const end = snapshots.at(-1)!.t
  const [t, setT] = useState(start)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>('2')
  const [autoPause, setAutoPause] = useState(false)
  const jumps = useMemo(() => findJumps(snapshots), [snapshots])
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
      seek(nearest(snapshots, time.current))
    } else {
      if (time.current >= end) seek(start)
      setPlaying(true)
    }
  }
  const jumpTo = (to: number) => {
    setPlaying(false)
    seek(to)
  }

  const index = indexAt(snapshots, t)
  const finished = t >= end
  const marks = useMemo(() => {
    const share = (jump: Jump) => (snapshots[jump.to]!.t - start) / Math.max(1, end - start)
    let low = false
    return jumps.map((jump, i) => {
      const before = jumps[i - 1]
      low = before !== undefined && !low && share(jump) - share(before) < CLOSE_MARKS
      return { jump, share: share(jump), low }
    })
  }, [jumps, snapshots, start, end])
  const frame = frameAt(snapshots, t)
  const known = view === 'defenders' ? knownAt(replay, t, casts) : null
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
    if (!finished || !replay.attack_site) return null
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
            description={`Map of ${readable(map)} with ${known ? 'the defenders and where attackers last fought' : 'all ten players'}. ${replay.attack.name} attack and ${replay.defense.name} defend.`}
          >
            {(projection) => <Players frame={frame} replay={replay} projection={projection} reached={reached} known={known} />}
          </HabitMap>
          {known && <AbilitiesUsed used={known.used} />}
          <div className="replay-controls">
            <button type="button" className="button replay-play" onClick={toggle}>
              {playing ? 'Pause' : finished ? 'Replay' : 'Play'}
            </button>
            <div className="scrub">
              <div className="scrub-marks" data-rows={marks.some((m) => m.low) ? 2 : 1}>
                {marks.map(({ jump, share, low }) => {
                  const up = snapshots[jump.to]!.odds[jump.site]! > snapshots[jump.from]!.odds[jump.site]!
                  return (
                    <button
                      key={jump.to}
                      type="button"
                      data-low={low || undefined}
                      style={{ '--at': share } as React.CSSProperties}
                      aria-label={`Big moment at ${clock(at(jump))}: ${jump.site} ${up ? 'up' : 'down'}`}
                      aria-pressed={!playing && latest === jump && latest.to === index}
                      onClick={() => jumpTo(at(jump))}
                    >
                      {jump.site}
                      {up ? '↑' : '↓'}
                    </button>
                  )
                })}
              </div>
              <input
                type="range"
                aria-label="Time in the round"
                aria-valuetext={clock(t)}
                min={start}
                max={end}
                step={playing ? 'any' : 2}
                value={t}
                onChange={(e) => jumpTo(nearest(snapshots, Number(e.target.value)))}
              />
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
          <SiteOdds replay={replay} t={t} info={info} />
          {finished && !playing && <Result replay={replay} />}
          <section className="card replay-why" aria-live="polite" hidden={playing && !shownJump}>
            {shownJump && jumpReasons && (
              <div>
                <p className="muted">Big moment at {clock(at(shownJump))}</p>
                <h2 className="why-title">{jumpTitle(jumpReasons)}</h2>
                <ReasonList reasons={jumpReasons} replay={replay} index={shownJump.to} casts={casts} info={info} />
              </div>
            )}
            {!playing && (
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
