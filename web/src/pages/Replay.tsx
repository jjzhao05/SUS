import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Segments } from '../components/Choices.tsx'
import { ModelCheck } from '../components/ModelCheck.tsx'
import { ReplayDetails } from '../components/ReplayDetails.tsx'
import { ReplayMap, SceneKey } from '../components/ReplayMap.tsx'
import { ReplayStrip } from '../components/ReplayStrip.tsx'
import { ReportFrame, ReportPage, type ReportData } from '../components/Report.tsx'
import { ErrorMessage, Loading, Message } from '../components/ui.tsx'
import { SMOKES, SPEEDS } from '../config.ts'
import { loadHabits, loadReplay, loadReplayList } from '../data/source.ts'
import type { Replay, ReplayList } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { pathsOf } from '../lib/motion.ts'
import { count, readable } from '../lib/names.ts'
import { toSearch } from '../lib/params.ts'
import { frameAt, killsOf } from '../lib/replay.ts'
import { createRouter } from '../lib/route.ts'
import { bigMoments, sceneAt, stopAt, type ReplayView } from '../lib/scene.ts'
import { shapesAt } from '../lib/abilityShapes.ts'
import { scores, scoreText } from '../lib/score.ts'

export function ReplayPage() {
  return <ReportPage name="Replay">{(data) => <Rounds key={data.habits.team} {...data} />}</ReportPage>
}

const VIEWS: { value: ReplayView; label: string }[] = [
  { value: 'defenders', label: 'Defender view' },
  { value: 'everyone', label: 'Full view' },
]
const TITLE = 'Watch a real round'

function Rounds(data: ReportData) {
  const { habits, map, maps, params } = data
  const [, setSearch] = useSearchParams()
  const list = useResource('rounds', loadReplayList)
  const rounds = useMemo(
    () => (list.status === 'ready' ? (list.data[habits.team] ?? []).filter((r) => maps[r.map]) : []),
    [list, habits, maps],
  )
  const chosen = rounds.find((r) => r.round === params.round) ?? rounds.find((r) => r.map === map)
  const choose = (r: ReplayList[string][number]) => setSearch(toSearch({ ...params, map: r.map, round: r.round }), { preventScrollReset: true })
  if (chosen) return <Watch {...data} rounds={rounds} chosen={chosen} onChoose={choose} />
  if (rounds.length > 0) {
    return (
      <ReportFrame
        title={TITLE}
        basis="No replays on this map"
        filters={<RoundPicker habits={habits} rounds={rounds} map={map} chosen={null} onChange={choose} />}
        middle={<Message title={`No replays on ${readable(map)}`} role="status">Pick a round from another map in the list.</Message>}
        details={<Model habits={habits} map={map} matches={params.matches} />}
      />
    )
  }
  return (
    <ReportFrame
      title={TITLE}
      basis={list.status === 'ready' ? 'No replays' : ''}
      filters={null}
      middle={
        list.status === 'error' ? <ErrorMessage error={list.error} retry={list.retry} what="replay list" /> : list.status !== 'ready' ? <Loading what="replays" /> : null
      }
      details={
        list.status === 'ready' && (
          <div role="status">
            <h2>No replays</h2>
            <p className="muted">There are no replays of {habits.name} on attack yet.</p>
          </div>
        )
      }
    />
  )
}

const Model = memo(ModelCheck)

interface WatchProps extends ReportData {
  rounds: ReplayList[string]
  chosen: ReplayList[string][number]
  onChoose: (round: ReplayList[string][number]) => void
}

function Watch({ habits, maps, shapes, params, rounds, chosen, onChoose }: WatchProps) {
  const [search, setSearch] = useSearchParams()
  const { map, round } = chosen
  const info = maps[map]!

  // The link always says which round this is.
  const link = toSearch({ ...params, map, round })
  const current = `?${search}`
  useEffect(() => {
    if (link !== current) setSearch(link, { replace: true, preventScrollReset: true })
  }, [link, current, setSearch])

  const loaded = useResource(round, loadReplay)
  const replay = loaded.status === 'ready' ? loaded.data : null
  // Only for the icons above the defenders, so the replay doesn't wait for it.
  const others = useResource(replay?.defense.team ?? null, loadHabits)
  const attackers = useMemo(() => habits.abilities.filter((u) => u.round === round && u.phase === 'during' && u.side === 'attack'), [habits, round])
  const casts = useMemo(() => {
    const theirs = others.status === 'ready' ? others.data.abilities.filter((u) => u.round === round && u.phase === 'during' && u.side === 'defense') : []
    return [...attackers, ...theirs].sort((a, b) => a.t - b.t)
  }, [attackers, others, round])
  // Viper usually puts her wall down before the round starts.
  const shaped = useMemo(() => {
    const early = [...habits.abilities, ...(others.status === 'ready' ? others.data.abilities : [])]
      .filter((u) => u.round === round && u.phase === 'before' && u.ability === 'toxic-screen')
    return [...new Set(early), ...casts]
  }, [habits, others, round, casts])

  const shape = shapes?.maps[map]
  const router = useMemo(() => (shape ? createRouter(shape) : null), [shape])
  const film = useMemo(() => {
    if (!replay) return null
    const end = stopAt(replay)
    return { replay, start: replay.snapshots[0]!.t, end, moments: bigMoments(replay), paths: pathsOf(replay, router), kills: killsOf(replay).filter((k) => k.t <= end) }
  }, [replay, router])
  const [speed, setSpeed] = useState<number>(2)
  const [pauses, setPauses] = useState(false)
  const { t, playing, toggle, seek } = usePlayback(film, speed, pauses)

  const [view, setView] = useState<ReplayView>('defenders')
  const [names, setNames] = useState(false)
  const drawn = useMemo(
    () => shapesAt(view === 'defenders' ? shaped.filter((c) => c.side === 'defense') : shaped, t, shape?.walls ?? null),
    [shaped, view, t, shape],
  )
  const frame = film && frameAt(film.replay, film.paths, t)
  const scene = film && frame && sceneAt({ replay: film.replay, frame, kills: film.kills, casts, t, view })

  return (
    <ReportFrame
      title={TITLE}
      basis={`${count(rounds.length, 'attack round')} to pick from`}
      filters={
        <>
          <Segments label="Show" value={view} choices={VIEWS} onChange={setView} />
          <RoundPicker habits={habits} rounds={rounds} map={map} chosen={chosen} onChange={onChoose} />
        </>
      }
      middle={
        film && scene ? (
          <>
            <ReplayMap key={map} {...{ map, info, shapes, scene, names }} drawn={drawn} replay={film.replay} onNames={setNames} />
            <ReplayStrip
              {...film}
              {...{ t, playing, speed, pauses }}
              legend={<SceneKey smokes={casts.some((c) => c.landing_estimate_xy && SMOKES[c.ability])} seen={view === 'defenders'} />}
              onPlay={toggle}
              onSpeed={() => setSpeed(SPEEDS[(SPEEDS.findIndex((s) => s === speed) + 1) % SPEEDS.length]!)}
              onPauses={setPauses}
              onSeek={seek}
            />
          </>
        ) : loaded.status === 'error' ? (
          <ErrorMessage error={loaded.error} retry={loaded.retry} what="replay" />
        ) : (
          <Loading what="replay" />
        )
      }
      details={
        <>
          {film && frame && <ReplayDetails replay={film.replay} info={info} frame={frame} kills={film.kills} casts={attackers} t={t} over={t >= film.end} />}
          <Model habits={habits} map={map} matches={params.matches} />
        </>
      }
    />
  )
}

interface Film {
  replay: Replay
  start: number
  end: number
  moments: { t: number }[]
}

/** The moment that is shown, and a clock that moves it. Another replay starts from its beginning. */
function usePlayback(film: Film | null, speed: number, pauses: boolean) {
  const [state, setState] = useState<{ film: Film | null; t: number; playing: boolean }>({ film, t: film?.start ?? 0, playing: false })
  const own = state.film === film
  const t = own ? state.t : (film?.start ?? 0)
  const playing = own && state.playing
  const time = useRef(t)
  time.current = t

  const seek = useCallback((to: number) => setState({ film, t: to, playing: false }), [film])
  useEffect(() => {
    if (!playing || !film) return
    let frame = 0
    let before: number | null = null
    const tick = (now: number) => {
      const from = time.current
      const next = from + (before === null ? 0 : ((now - before) / 1000) * speed)
      before = now
      const stop = pauses ? film.moments.find((m) => m.t > from && m.t <= next)?.t : undefined
      const to = Math.min(stop ?? next, film.end)
      const goesOn = stop === undefined && to < film.end
      setState({ film, t: to, playing: goesOn })
      if (goesOn) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, film, speed, pauses])

  const toggle = () => film && setState({ film, t: !playing && t >= film.end ? film.start : t, playing: !playing })
  return { t, playing, toggle, seek }
}

interface RoundPickerProps {
  habits: ReportData['habits']
  rounds: ReplayList[string]
  map: string
  /** Null when this map has no replays. */
  chosen: ReplayList[string][number] | null
  onChange: (round: ReplayList[string][number]) => void
}

/** Every round with a replay, this map's first and the newest on top. */
const RoundPicker = memo(function RoundPicker({ habits, rounds, map, chosen, onChange }: RoundPickerProps) {
  const { here, elsewhere } = useMemo(() => {
    const order = new Map(habits.rounds.map((r, i) => [r.round, { ...r, order: i }]))
    const match = new Map(habits.series.map((s) => [s.id, s]))
    const score = scores(habits.rounds)
    const rows = rounds
      .map((item) => {
        const played = order.get(item.round)
        return { item, played, opponent: played && match.get(played.series)?.opponent_name, score: score.get(item.round) }
      })
      .sort((a, b) => (b.played?.order ?? -1) - (a.played?.order ?? -1))
    return { here: rows.filter((r) => r.item.map === map), elsewhere: rows.filter((r) => r.item.map !== map) }
  }, [habits, rounds, map])
  // A round from another map moves to the top of the list, and the focus goes with it.
  const list = useRef<HTMLDivElement>(null)
  const picked = useRef(false)
  useEffect(() => {
    if (picked.current) list.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
    picked.current = false
  }, [chosen?.round])
  const row = ({ item, played, opponent, score }: (typeof here)[number]) => (
    <button key={item.round} type="button" aria-pressed={item.round === chosen?.round} onClick={() => {
      picked.current = item.round !== chosen?.round
      onChange(item)
    }}>
      <b className="round-site">{played?.attack_site ?? '–'}</b>
      <span>
        <b>{opponent ? `vs ${opponent}` : readable(item.map)}</b>
        <small>
          {item.map !== map && `${readable(item.map)}, `}
          {item.map === map ? 'Round' : 'round'} {played?.number ?? item.round.split('_').at(-1)}
          {score && `, ${scoreText(score).toLowerCase()}`}
        </small>
      </span>
      {played && <small className="round-end">{played.won ? 'Won' : 'Lost'}</small>}
    </button>
  )
  return (
    <>
      {here.length > 0 && (
        <div role="group" aria-labelledby="rounds-title">
          <h2 id="rounds-title">Round</h2>
          <div className="choice-list" ref={list}>{here.map(row)}</div>
        </div>
      )}
      {elsewhere.length > 0 && (
        <div role="group" aria-labelledby="others-title">
          <h2 id="others-title">Other maps</h2>
          <div className="choice-list">{elsewhere.map(row)}</div>
        </div>
      )}
      <p className="muted small-note">The letter is the last site they reached, even if they didn't plant.</p>
    </>
  )
}, (a, b) => a.habits === b.habits && a.rounds === b.rounds && a.map === b.map && a.chosen === b.chosen)
