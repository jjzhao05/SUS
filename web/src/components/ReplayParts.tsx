import type { AbilityUse, MapInfo, Outcome, Replay, XY } from '../data/types.ts'
import type { Projection } from '../lib/coords.ts'
import { readable } from '../lib/names.ts'
import { clock, evidence, favorite, frameAt, outcomesOf, signLabel, verdict, type Frame, type Reasons } from '../lib/replay.ts'
import { HitMark } from './HabitMap.tsx'

const points = (share: number) => Math.round(share * 100)
const signed = (change: number) => `${change > 0 ? '+' : '−'}${Math.abs(points(change))}`
export const outcomeName = (outcome: Outcome) => (outcome === 'nowhere' ? 'No site' : outcome)

const shortAgent = (agent: string) => readable(agent).slice(0, 2)

export function Players({ frame, replay, projection, reached }: { frame: Frame; replay: Replay; projection: Projection; reached: XY | null }) {
  const at = (xy: XY) => {
    const { x, y } = projection.toScreen(xy)
    return { left: `${(x / projection.width) * 100}%`, top: `${(y / projection.height) * 100}%` }
  }
  return (
    <>
      {reached && <span className="replay-reached" style={at(reached)} />}
      {frame.players.map(({ xy, alive }, i) => !alive && <HitMark key={i} kind="death" style={{ ...at(xy), opacity: 0.6 }} />)}
      {frame.spike && frame.carrier === null && <span className="replay-spike" style={at(frame.spike)} />}
      {frame.players.map(({ xy, alive }, i) => {
        const player = replay.players[i]!
        return (
          alive && (
            <span key={i} className="replay-player" data-side={player.side} data-spike={frame.carrier === i || undefined} style={at(xy)}>
              {shortAgent(player.agent)}
            </span>
          )
        )
      })}
    </>
  )
}

export function Roster({ replay, frame }: { replay: Replay; frame: Frame }) {
  return (
    <section className="card replay-roster" aria-label="Players">
      {(['attack', 'defense'] as const).map((side) => (
        <div key={side}>
          <h3>
            {replay[side].name} <span className="muted">{side === 'attack' ? 'attacking' : 'defending'}</span>
          </h3>
          <ul>
            {replay.players.map(
              (player, i) =>
                player.side === side && (
                  <li key={player.id} data-dead={!frame.players[i]?.alive || undefined}>
                    <span className="replay-player" data-side={side} data-spike={frame.carrier === i || undefined} aria-hidden="true">
                      {shortAgent(player.agent)}
                    </span>
                    <span>
                      <b>{player.name}</b> {readable(player.agent)}
                      <span className="visually-hidden">
                        {frame.carrier === i && ', has the spike'}
                        {!frame.players[i]?.alive && ', dead'}
                      </span>
                    </span>
                  </li>
                ),
            )}
          </ul>
        </div>
      ))}
    </section>
  )
}

export function SiteOdds({ replay, t }: { replay: Replay; t: number }) {
  const { odds } = frameAt(replay.snapshots, t)
  const outcomes = outcomesOf(replay.snapshots[0]!)
  const top = outcomes.reduce((a, b) => (odds[b]! > odds[a]! ? b : a))
  return (
    <section className="card card-dark" aria-labelledby="odds-title">
      <h2 id="odds-title" className="card-title">
        Where next?
      </h2>
      <ul className="odds">
        {outcomes.map((outcome) => (
          <li key={outcome} data-top={outcome === top || undefined}>
            <b>{outcomeName(outcome)}</b>
            <span className="odds-bar" aria-hidden="true">
              <i style={{ width: `${odds[outcome]! * 100}%` }} />
            </span>
            <strong>{points(odds[outcome]!)}%</strong>
          </li>
        ))}
      </ul>
    </section>
  )
}

interface ReasonListProps {
  reasons: Reasons
  replay: Replay
  index: number
  casts: AbilityUse[]
  info: MapInfo
}

export function ReasonList({ reasons, replay, index, casts, info }: ReasonListProps) {
  const { helped, against, exact } = reasons
  if (helped.length === 0) return <p className="muted">No single reason stands out.</p>
  return (
    <>
      <ul className="reasons">
        {helped.map(({ sign, change }) => {
          const detail = evidence(sign, replay, index, casts, info)
          return (
            <li key={sign}>
              <strong>{signed(change)}</strong>
              <span>
                <b>{signLabel(sign)}</b>
                {detail && <small>{detail}</small>}
              </span>
            </li>
          )
        })}
      </ul>
      {against && (
        <p className="muted">
          Pulling the other way: {signLabel(against.sign)} {signed(against.change)}
        </p>
      )}
      {!exact && <p className="muted">Numbers are close, not exact. Smaller reasons weren't saved.</p>}
    </>
  )
}

export function jumpTitle({ site, before, after }: Reasons) {
  return `${outcomeName(site)} went from ${points(before)}% to ${points(after)}%`
}

export function nowTitle({ site, before, after }: Reasons) {
  const usual = `Usually ${points(before)}% at this time.`
  return { title: `Why ${site === 'nowhere' ? 'no site' : site} is on top at ${points(after)}%`, usual }
}

export function Result({ replay }: { replay: Replay }) {
  const { attack, attack_site: site, plant_time: planted, snapshots } = replay
  const { right, total, since } = verdict(snapshots)
  const last = snapshots.at(-1)!
  const pick = outcomeName(favorite(last))
  return (
    <section className="card replay-result" aria-labelledby="result-title">
      <h2 id="result-title" className="card-title">
        {site ? `They went ${site}` : 'They never reached a site'}
      </h2>
      <p>
        {planted !== null
          ? `${attack.name} planted at ${clock(planted)}.`
          : site
            ? `${attack.name} showed up at ${site}, but didn't plant.`
            : `The round ended before ${attack.name} showed up at one.`}
      </p>
      <p>
        {since === null
          ? `The model's last pick was ${pick}, which was wrong.`
          : since === 0
            ? 'The model had it right the whole round.'
            : `The model had it right from ${clock(since)} on.`}
      </p>
      <p className="muted">
        Its top pick for what came next was right in {right} of {total} updates.
      </p>
    </section>
  )
}
