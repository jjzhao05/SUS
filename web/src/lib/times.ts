import { clock } from './replay.ts'

/** The timeline has steps of this many seconds, and everything from LAST on is in the last one. */
export const STEP = 5
const LAST = 100

/** Seconds since the round started. Setup starts at -Infinity, and the end of the round is Infinity. */
export interface TimeRange {
  from: number
  /** Not included. */
  to: number
}

export const SETUP: TimeRange = { from: -Infinity, to: 0 }

export const inRange = (t: number, range: TimeRange | null) => !range || (t >= range.from && t < range.to)

/** Every step of the timeline. */
export const timeSteps = (setup: boolean): TimeRange[] => [
  ...(setup ? [SETUP] : []),
  ...Array.from({ length: LAST / STEP }, (_, i) => ({ from: i * STEP, to: (i + 1) * STEP })),
  { from: LAST, to: Infinity },
]

/** Like "10-35", "40+", "setup" or "setup-15". */
export const rangeText = ({ from, to }: TimeRange) =>
  from < 0 ? (to === 0 ? 'setup' : `setup${to === Infinity ? '+' : `-${to}`}`) : `${from}${to === Infinity ? '+' : `-${to}`}`

export function parseRange(text: string | null): TimeRange | null {
  // A plus that was typed into a link arrives as a space.
  const found = text?.match(/^(setup|\d{1,3})(?:-(\d{1,3})|([+ ]))?$/)
  if (!found) return null
  const [, start, end, open] = found
  const from = start === 'setup' ? -Infinity : Number(start)
  const to = open ? Infinity : end ? Number(end) : start === 'setup' ? 0 : NaN
  const fits = (t: number) => !Number.isFinite(t) || (t % STEP === 0 && t <= LAST)
  // Everything is the same as no range.
  return from < to && fits(from) && fits(to) && !(from < 0 && to === Infinity) ? { from, to } : null
}

/** "0:10–0:35", "Setup" or "1:40 or later". */
export function rangeLabel({ from, to }: TimeRange): string {
  if (to === Infinity) return from < 0 ? 'Any time' : `${clock(from)} or later`
  return from < 0 ? (to === 0 ? 'Setup' : `Setup to ${clock(to)}`) : `${clock(from)}–${clock(to)}`
}

/** In how many rounds something happened in each step. */
export function roundsPerStep(uses: { round: string; t: number }[], steps: TimeRange[]): number[] {
  const rounds = steps.map(() => new Set<string>())
  const setup = steps[0]!.from < 0 ? 1 : 0
  for (const { round, t } of uses) {
    const step = t < 0 ? 0 : Math.min(steps.length - 1, Math.floor(t / STEP) + setup)
    rounds[step]!.add(round)
  }
  return rounds.map((r) => r.size)
}

export const moment = (t: number) => (t < 0 ? 'Setup' : clock(t))

/** Times further apart than this don't say when something usually happens. */
const WIDE = 30

/** The middle half of the times. Null when they are too far apart. */
export function middleHalf(times: number[]): TimeRange | null {
  if (times.length === 0) return null
  const sorted = times.toSorted((a, b) => a - b)
  const from = sorted[Math.floor((sorted.length - 1) * 0.25)]!
  const to = sorted[Math.ceil((sorted.length - 1) * 0.75)]!
  return to - Math.max(from, 0) > WIDE ? null : { from, to }
}

/** "0:07–0:16", "From 0:28" when it has no end, or "No set time". */
export function spanText(span: TimeRange | null): string {
  if (!span) return 'No set time'
  const [from, to] = [moment(span.from), moment(span.to)]
  return span.to === Infinity ? `From ${from.toLowerCase()}` : from === to ? from : `${from}–${to}`
}
export const usualTime = (times: number[]) => spanText(middleHalf(times))

/** When they usually get to a spot they then stay at: the middle of each round's first time. */
export function fromArrival(uses: { round: string; t: number }[]): TimeRange | null {
  const first = new Map<string, number>()
  for (const { round, t } of uses) first.set(round, Math.min(first.get(round) ?? Infinity, t))
  const sorted = [...first.values()].sort((a, b) => a - b)
  return sorted.length ? { from: sorted[sorted.length >> 1]!, to: Infinity } : null
}
export const usualArrival = (uses: { round: string; t: number }[]) => spanText(fromArrival(uses))
