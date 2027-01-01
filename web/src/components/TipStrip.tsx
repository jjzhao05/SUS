import type { ReactNode } from 'react'
import type { Suggestion } from '../lib/plan.ts'
import { clock } from '../lib/replay.ts'
import { spanText } from '../lib/times.ts'

interface Props {
  tips: Suggestion[]
  open: number | null
  pointed: number | null
  onPoint: (tip: number | null) => void
  onOpen: (tip: number) => void
  legend: ReactNode
}

/** The part of the strip for the setup, in percent, and the last second it shows. */
const SETUP = 7
const LAST = 105
/** How long a bar without an end is. */
const OPEN_END = 22
const SHORTEST = 0.8
/** From here on the text goes before the bar. */
const TEXT_ROOM = 72
const TICKS = [0, 20, 40, 60, 80, 100]

const xOf = (t: number) => (t < 0 ? 0 : SETUP + (Math.min(t, LAST) / LAST) * (100 - SETUP))

/** A bar for each tip with a time. */
export function TipStrip({ tips, open, pointed, onPoint, onOpen, legend }: Props) {
  const timed = tips.flatMap(({ text, when }, i) => (when === undefined ? [] : [{ i, text, when }]))
  return (
    <section className="time-bar" aria-label="When to expect each tip">
      <div className="time-head">
        <h2>When to expect it</h2>
        <div className="map-key muted">{legend}</div>
      </div>
      {timed.length === 0 ? (
        <p className="muted">None of these tips has a time.</p>
      ) : (
        <>
          <div className="lanes">
            {timed.map(({ i, text, when }) => {
              const from = xOf(when?.from ?? 0)
              const endless = when?.to === Infinity
              const to = !when ? 100 : endless ? Math.min(100, from + OPEN_END) : when.to < 0 ? SETUP - 0.6 : Math.max(xOf(when.to), from + SHORTEST)
              const side = !when ? { left: `${from}%` } : to > TEXT_ROOM ? { right: `${100 - from}%` } : { left: `${to}%` }
              return (
                <button
                  key={i}
                  type="button"
                  aria-pressed={i === open}
                  data-pointed={i === pointed || undefined}
                  aria-label={`${text}: ${spanText(when)}`}
                  onPointerEnter={() => onPoint(i)}
                  onPointerLeave={() => onPoint(null)}
                  onClick={() => onOpen(i)}
                >
                  <i data-open={endless || undefined} data-any={!when || undefined} style={{ left: `${from}%`, width: `${to - from}%` }} />
                  <span style={side}>
                    <b>{i + 1}</b> {spanText(when)}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="lane-times" aria-hidden="true">
            <span style={{ left: 0 }}>Setup</span>
            {TICKS.map((t) => (
              <span key={t} style={{ left: `${xOf(t)}%` }}>
                {clock(t)}
              </span>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
