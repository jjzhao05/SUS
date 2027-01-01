import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Replay, SiteName } from '../data/types.ts'
import { inRow } from '../lib/apart.ts'
import { clock, favorite, outcomesOf, type Kill } from '../lib/replay.ts'
import { momentText, oddsLine, snapshotAt, type BigMoment } from '../lib/scene.ts'
import { DeathMark } from './Face.tsx'

interface Props {
  replay: Replay
  t: number
  end: number
  playing: boolean
  speed: number
  pauses: boolean
  moments: BigMoment[]
  kills: Kill[]
  legend: ReactNode
  onPlay: () => void
  onSpeed: () => void
  onPauses: (on: boolean) => void
  /** Stops the replay at a time. */
  onSeek: (t: number) => void
}

/** Pixels: the labels with their lines, then the odds, then the deaths. */
const LABELS = 20
const LINE = 12
const CHART = 54
const DEATHS = 15
const TOP = LABELS + LINE
const HEIGHT = TOP + CHART + DEATHS
/** For the site letters after the lines. */
const RIGHT = 20
const LABEL_WIDTH = 38
/** Dragging lands on a big moment this close, in pixels. */
const SNAP = 5
const TICK = 20

const ICONS = {
  play: <path d="M5 3.2v9.6l8-4.8z" />,
  pause: <path d="M4 3h3v10H4zM9 3h3v10H9z" />,
  again: <path className="icon-line" d="M12.8 6.2A5.2 5.2 0 1 0 13.2 9M13 2.6V6.4H9.2" />,
  back: <path d="M3 3h2v10H3zM13 3v10L6 8z" />,
  next: <path d="M11 3h2v10h-2zM3 3v10l7-5z" />,
}
const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    {ICONS[name]}
  </svg>
)

/** Plays the round like a video, over a line for each site's odds. */
export function ReplayStrip({ replay, t, end, playing, speed, pauses, moments, kills, legend, onPlay, onSpeed, onPauses, onSeek }: Props) {
  const { snapshots, plant_time: planted } = replay
  const start = snapshots[0]!.t
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => setWidth(box.current!.clientWidth))
    observer.observe(box.current!)
    setWidth(box.current!.clientWidth)
    return () => observer.disconnect()
  }, [])

  const wide = Math.max(1, width - RIGHT)
  const xOf = (at: number) => ((at - start) / Math.max(1, end - start)) * wide
  const yOf = (share: number) => TOP + (1 - share) * CHART
  const sites = useMemo(() => outcomesOf(snapshots[0]!).filter((o): o is SiteName => o !== 'nowhere').sort(), [snapshots])
  const lines = useMemo(
    () => sites.map((site) => {
      const points = oddsLine(snapshots, site, end)
      return { site, last: points.at(-1)![1], path: points.map(([at, share], i) => `${i ? 'L' : 'M'}${xOf(at).toFixed(1)} ${yOf(share).toFixed(1)}`).join('') }
    }),
    [sites, snapshots, end, wide],
  )
  const letters = useMemo(() => {
    const order = lines.toSorted((a, b) => b.last - a.last)
    const ys = inRow(order.map((l) => yOf(l.last)), order.map(() => 13), TOP - 6, TOP + CHART + 8, 0)
    return order.map(({ site }, i) => ({ site, y: ys[i]! }))
  }, [lines])
  const stops = useMemo(
    () => [
      ...moments.map((m) => ({ t: m.t, label: clock(m.t), text: momentText(m), share: m.after as number | null })),
      ...(planted !== null ? [{ t: end, label: 'Plant', text: `${clock(end)}: the spike was planted`, share: null }] : []),
    ],
    [moments, planted, end],
  )
  const labelsAt = useMemo(() => inRow(stops.map((s) => xOf(s.t)), stops.map(() => LABEL_WIDTH), 0, wide + RIGHT, 3), [stops, wide])

  const [pointed, setPointed] = useState<number | null>(null)
  const top = favorite(snapshotAt(snapshots, t))
  const current = playing ? -1 : stops.findIndex((s) => s.t === t)
  const explained = stops[pointed ?? current]
  const previous = stops.findLast((s) => s.t < t)
  const next = stops.find((s) => s.t > t)

  const dragging = useRef(false)
  function drag(event: React.PointerEvent) {
    const x = event.clientX - box.current!.getBoundingClientRect().left
    const wanted = Math.max(start, Math.min(end, start + (x / wide) * (end - start)))
    const near = moments.find((m) => Math.abs(xOf(m.t) - x) < SNAP)
    onSeek(wanted === start || wanted === end ? wanted : (near?.t ?? wanted))
  }
  /** To the next even second, where the odds are updated. */
  function onKeyDown(event: React.KeyboardEvent) {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5, Home: -Infinity, End: Infinity }[event.key]
    if (by === undefined) return
    event.preventDefault()
    const from = by < 0 ? Math.ceil(t / 2) : Math.floor(t / 2)
    onSeek(Math.max(start, Math.min(end, (from + by) * 2)))
  }

  const ticks = Array.from({ length: Math.ceil((end - start) / TICK) }, (_, i) => start + i * TICK).filter((at) => xOf(end) - xOf(at) > 56)
  const now = xOf(t)
  return (
    <section className="time-bar replay-strip" aria-label="Replay controls">
      <div className="time-head">
        <div className="player-buttons">
          <button type="button" aria-label="Previous big moment" title="Previous big moment" disabled={!previous} onClick={() => previous && onSeek(previous.t)}>
            <Icon name="back" />
          </button>
          <button type="button" className="play-button" aria-label={playing ? 'Pause' : t >= end ? 'Play again' : 'Play'} onClick={onPlay}>
            <Icon name={playing ? 'pause' : t >= end ? 'again' : 'play'} />
          </button>
          <button type="button" aria-label="Next big moment" title="Next big moment" disabled={!next} onClick={() => next && onSeek(next.t)}>
            <Icon name="next" />
          </button>
        </div>
        <p className="player-clock">
          {clock(t)} <span className="muted">/ {clock(end)}</span>
        </p>
        <button type="button" className="player-speed" aria-label={`Speed ${speed} times. Click to change.`} onClick={onSpeed}>
          Speed <b>{speed}×</b>
        </button>
        <label className="check">
          <input type="checkbox" checked={pauses} onChange={(e) => onPauses(e.target.checked)} />
          Pause at big moments
        </label>
      </div>
      <div className="odds-head">
        <p aria-live="polite">{explained ? explained.text : 'Odds for each site'}</p>
        <div className="map-key muted">
          {legend}
          <span>
            <DeathMark side="attack" /> Attacker died
          </span>
          <span>
            <DeathMark side="defense" /> Defender died
          </span>
        </div>
      </div>
      <div
        ref={box}
        className="odds-chart"
        style={{ height: HEIGHT }}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as Element).closest('button')) return
          dragging.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          drag(e)
        }}
        onPointerMove={(e) => dragging.current && drag(e)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        <svg aria-hidden="true" width={width} height={HEIGHT}>
          {/* What is still to come is fainter. */}
          {(['later', 'played'] as const).map((part) => (
            <g key={part} className={`odds-${part}`} style={part === 'played' ? { clipPath: `inset(0 ${width - now}px 0 0)` } : undefined}>
              <path className="odds-floor" d={`M0 ${TOP + CHART}H${wide}`} />
              {lines.map(({ site, path }) => (
                <path key={site} className="odds-line" data-top={site === top || undefined} d={path} />
              ))}
            </g>
          ))}
          {stops.map(({ t: at, share }, i) => {
            const x = xOf(at)
            const y = share === null ? TOP + CHART : yOf(share)
            return (
              <g key={at} className="odds-stop" data-plant={share === null || undefined}>
                <path d={`M${labelsAt[i]} ${LABELS}L${x} ${TOP - 2}V${y}`} />
                {share !== null && <circle cx={x} cy={y} r="3.5" />}
              </g>
            )
          })}
          <path className="odds-now" d={`M${now} ${TOP - 4}V${TOP + CHART + DEATHS}`} />
        </svg>
        {kills.map(({ t: at, victim }) => (
          <DeathMark key={`${at} ${victim}`} side={replay.players[victim]!.side} style={{ left: xOf(at), top: TOP + CHART + DEATHS / 2 + 1 }} />
        ))}
        {letters.map(({ site, y }) => (
          <b key={site} className="odds-letter" data-top={site === top || undefined} style={{ top: y }}>
            {site}
          </b>
        ))}
        <div
          className="odds-slider"
          role="slider"
          tabIndex={0}
          aria-label="Time in the round"
          aria-valuemin={start}
          aria-valuemax={end}
          aria-valuenow={Math.round(t)}
          aria-valuetext={clock(t)}
          onKeyDown={onKeyDown}
        />
        {stops.map(({ t: at, label, text }, i) => (
          <button
            key={at}
            type="button"
            className="odds-jump"
            style={{ left: labelsAt[i], width: LABEL_WIDTH, height: LABELS }}
            aria-label={text}
            aria-pressed={i === current}
            onPointerEnter={() => setPointed(i)}
            onPointerLeave={() => setPointed(null)}
            onFocus={() => setPointed(i)}
            onBlur={() => setPointed(null)}
            onClick={() => onSeek(at)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="odds-times" aria-hidden="true">
        {ticks.map((at) => (
          <span key={at} style={{ left: xOf(at) }}>
            {clock(at)}
          </span>
        ))}
        <span data-end="" style={{ left: xOf(end) }}>{clock(end)}</span>
      </div>
    </section>
  )
}
