import { useRef } from 'react'
import { count } from '../lib/names.ts'
import { clock } from '../lib/replay.ts'
import { rangeLabel, type TimeRange } from '../lib/times.ts'

interface Props {
  title: string
  steps: TimeRange[]
  /** Rounds in each step. */
  rounds: number[]
  /** Out of this many rounds. */
  total: number
  /** The same for the spot the pointer is on, or the open one. It is drawn instead. */
  spot: number[] | null
  /** Keeps every round behind the spot's own, on the same scale. */
  compare?: boolean
  time: TimeRange | null
  /** Rounds in the chosen time. */
  chosen: number
  onTime: (time: TimeRange | null) => void
  legend: React.ReactNode
}

/** In how many rounds they do it, by time. Clicking or dragging shows only that time on the map. */
export function TimeBar({ title, steps, rounds, total, spot, compare = false, time, chosen, onTime, legend }: Props) {
  const start = useRef<number | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const isIn = ({ from, to }: TimeRange) => time !== null && from >= time.from && to <= time.to
  const first = steps.findIndex(isIn)
  const values = spot ?? rounds
  const most = Math.max(1, ...(compare ? rounds : values))

  const pick = (a: number, b: number) => onTime({ from: steps[Math.min(a, b)]!.from, to: steps[Math.max(a, b)]!.to })
  const isOnly = (i: number) => time !== null && steps[i]!.from === time.from && steps[i]!.to === time.to
  function stepAt(event: React.PointerEvent): number {
    const buttons = [...bar.current!.children]
    const next = buttons.findIndex((b) => event.clientX < b.getBoundingClientRect().right)
    return next < 0 ? buttons.length - 1 : next
  }
  function onKeyDown(event: React.KeyboardEvent, i: number) {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (move) {
      const next = Math.max(0, Math.min(steps.length - 1, i + move))
      if (event.shiftKey) {
        const last = steps.findLastIndex(isIn)
        pick(Math.min(first < 0 ? i : first, next), Math.max(last < 0 ? i : last, next))
      }
      ;(bar.current!.children[next] as HTMLElement).focus()
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (isOnly(i)) onTime(null)
      else pick(i, i)
    } else if (event.key === 'Escape') onTime(null)
    else return
    event.preventDefault()
  }

  return (
    <section className="time-bar" aria-label="Time in the round">
      <div className="time-head">
        <h2>{title}</h2>
        <span className="muted">{time ? `${rangeLabel(time)}, ${chosen} of ${count(total, 'round')}` : 'Drag to pick a time'}</span>
        {time && (
          <button type="button" className="text-button" onClick={() => onTime(null)}>
            Show all times
          </button>
        )}
        <div className="map-key muted">{legend}</div>
      </div>
      <div
        ref={bar}
        className="time-steps"
        role="group"
        aria-label="Pick a time in the round"
        data-spot={spot ? '' : undefined}
        data-compare={(spot && compare) || undefined}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          const i = stepAt(e)
          if (isOnly(i)) return onTime(null)
          start.current = i
          e.currentTarget.setPointerCapture(e.pointerId)
          pick(i, i)
        }}
        onPointerMove={(e) => {
          if (start.current === null) return
          const i = stepAt(e)
          const [from, to] = [Math.min(i, start.current), Math.max(i, start.current)]
          if (steps[from]!.from !== time?.from || steps[to]!.to !== time.to) pick(from, to)
        }}
        onPointerUp={() => (start.current = null)}
        onPointerCancel={() => (start.current = null)}
      >
        {steps.map((step, i) => {
          const label = `${rangeLabel(step)}: ${values[i]} of ${count(total, 'round')}`
          return (
            <button
              key={step.from}
              type="button"
              data-setup={step.from < 0 || undefined}
              data-in={isIn(step) || undefined}
              aria-pressed={isIn(step)}
              aria-label={label}
              title={label}
              tabIndex={i === Math.max(0, first) ? 0 : -1}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              {spot && compare && <i className="time-all" style={{ height: `${(rounds[i]! / most) * 100}%` }} />}
              <i style={{ height: `${(values[i]! / most) * 100}%` }} />
            </button>
          )
        })}
      </div>
      <div className="time-labels" aria-hidden="true">
        {steps.map((step) => (
          <span key={step.from} data-setup={step.from < 0 || undefined}>
            {step.from < 0 ? 'Setup' : step.from % 20 === 0 && clock(step.from)}
          </span>
        ))}
      </div>
    </section>
  )
}

/** The same bars, small and without labels. */
export function MiniBars({ rounds, setup }: { rounds: number[]; setup: boolean }) {
  const most = Math.max(1, ...rounds)
  return (
    <span className="mini-bars" aria-hidden="true">
      {rounds.map((n, i) => (
        <i key={i} data-setup={(setup && i === 0) || undefined} style={{ height: `${(n / most) * 100}%` }} />
      ))}
    </span>
  )
}
