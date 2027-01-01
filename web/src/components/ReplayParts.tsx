import type { AbilityUse, MapInfo, Outcome, Replay, Snapshot, XY } from '../data/types.ts'
import type { Projection } from '../lib/coords.ts'
import { readable } from '../lib/names.ts'
import { KILL_SECONDS } from '../config.ts'
import { clock, earlyCall, evidence, favorite, outcomesOf, signLabel, verdict, type Frame, type Kill, type Known, type Reasons } from '../lib/replay.ts'
import { AgentPicture } from './Agent.tsx'
import { HitMark } from './HabitMap.tsx'
import { Meter } from './ui.tsx'

const points = (share: number) => Math.round(share * 100)
const signed = (change: number) => `${change > 0 ? '+' : '−'}${Math.abs(points(change))}`
export const outcomeName = (outcome: Outcome) => (outcome === 'nowhere' ? 'No site' : outcome)

/** The agent's head, or two letters for an agent without a picture. */
const Head = ({ agent }: { agent: string }) => <AgentPicture agent={agent} size={28} fallback={readable(agent).slice(0, 2)} />

const SMOKE_SIZE = 1000

interface PlayersProps {
  frame: Frame
  replay: Replay
  projection: Projection
  reached: XY | null
  known: Known | null
  /** The ones to show right now. */
  kills: Kill[]
}

export function Players({ frame, replay, projection, reached, known, kills }: PlayersProps) {
  const at = (xy: XY) => {
    const { x, y } = projection.toScreen(xy)
    return { left: `${(x / projection.width) * 100}%`, top: `${(y / projection.height) * 100}%` }
  }
  return (
    <>
      {reached && <span className="replay-reached" style={at(reached)} />}
      {known?.smokes.map(({ ability, xy }, i) => (
        <span key={i} className="replay-smoke" style={{ ...at(xy), width: `${(SMOKE_SIZE / projection.width) * 100}%` }}>
          <b>{readable(ability)}</b>
        </span>
      ))}
      {frame.players.map(({ xy, alive }, i) => !alive && <HitMark key={i} kind="death" style={{ ...at(xy), opacity: 0.6 }} />)}
      {kills.map(({ victim }) => {
        const { xy, alive } = frame.players[victim]!
        return (
          !alive && (
            <span key={victim} className="replay-player replay-fallen" data-side={replay.players[victim]!.side} style={at(xy)}>
              <Head agent={replay.players[victim]!.agent} />
              <HitMark kind="death" />
            </span>
          )
        )
      })}
      {!known && frame.spike && frame.carrier === null && <span className="replay-spike" style={at(frame.spike)} />}
      {frame.players.map(({ xy, alive, opacity }, i) => {
        const player = replay.players[i]!
        return (
          alive &&
          !(known && player.side === 'attack') && (
            <span key={i} className="replay-player" data-side={player.side} data-spike={frame.carrier === i || undefined} data-kill={kills.some((k) => k.killer === i) || undefined} style={{ ...at(xy), opacity }}>
              <Head agent={player.agent} />
            </span>
          )
        )
      })}
      {known?.seen.map(({ player, xy, ago }) => (
        // A new key for every sighting, so an old one never seems to walk or jump to the next.
        <span key={`${player} ${xy}`} className="replay-player replay-ghost" data-side="attack" style={at(xy)}>
          <Head agent={replay.players[player]!.agent} />
          <small>
            <span>seen </span>
            {Math.round(ago)}s<span> ago</span>
          </small>
        </span>
      ))}
    </>
  )
}

/** What the marks on the map mean. Defenders don't know who has the spike, so their view leaves it out. */
export function MapKey({ replay, known }: { replay: Replay; known: boolean }) {
  return (
    <ul className="replay-key">
      <li>
        <i data-key="attack" /> {replay.attack.name}
      </li>
      <li>
        <i data-key="defense" /> {replay.defense.name}
      </li>
      {known ? (
        <li>
          <i data-key="seen" /> Last seen here
        </li>
      ) : (
        <>
          <li>
            <i data-key="carrier" /> Has the spike
          </li>
          <li>
            <i data-key="spike" /> Spike on the ground
          </li>
        </>
      )}
      {replay.tracks && (
        <li>
          <i data-key="kill" /> Just got a kill
        </li>
      )}
    </ul>
  )
}

const KILLS_SHOWN = 3

/** The latest kills, newest first. */
export function KillFeed({ kills, replay, t }: { kills: Kill[]; replay: Replay; t: number }) {
  const done = kills.filter((k) => k.t <= t).reverse()
  const name = (i: number) => (
    <span className="with-picture">
      <AgentPicture agent={replay.players[i]!.agent} size={20} />
      <b data-side={replay.players[i]!.side}>{replay.players[i]!.name}</b>
    </span>
  )
  return (
    <div className="kill-feed">
      <b>Kills</b>
      {done.length === 0 && <span className="muted">None yet</span>}
      <ul>
        {done.slice(0, KILLS_SHOWN).map((k) => (
          <li key={`${k.t}-${k.victim}`} data-new={t - k.t < KILL_SECONDS || undefined}>
            <span className="muted">{clock(k.t)}</span> {name(k.killer)} killed {name(k.victim)}
            {k.weapon && <span className="muted"> with {readable(k.weapon)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

const USES_SHOWN = 4

export function AbilitiesUsed({ used }: { used: AbilityUse[] }) {
  return (
    <p className="replay-used">
      <b>Attacker abilities</b>{' '}
      {used.length === 0 ? 'None yet' : used.slice(0, USES_SHOWN).map((u) => `${readable(u.ability)} ${clock(u.t)}`).join(', ')}
    </p>
  )
}

export function Roster({ replay, frame, hideSpike }: { replay: Replay; frame: Frame; hideSpike: boolean }) {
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
                    <span className="replay-player" data-side={side} data-spike={(!hideSpike && frame.carrier === i) || undefined} aria-hidden="true">
                      <Head agent={player.agent} />
                    </span>
                    <span>
                      <b>{player.name}</b> {readable(player.agent)}
                      <span className="visually-hidden">
                        {!hideSpike && frame.carrier === i && ', has the spike'}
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

interface SiteOddsProps {
  replay: Replay
  odds: Frame['odds']
  /** The latest update of the odds. */
  now: Snapshot
  info: MapInfo
  /** The odds have ended, so these are the last ones. */
  over: boolean
}

export function SiteOdds({ replay, odds, now, info, over }: SiteOddsProps) {
  const outcomes = outcomesOf(replay.snapshots[0]!)
  const top = outcomes.reduce((a, b) => (odds[b]! > odds[a]! ? b : a))
  const early = earlyCall(now, replay, info)
  return (
    <section className="card" aria-labelledby="odds-title">
      <div className="odds-head">
        <h2 id="odds-title" className="card-title">
          Where will they attack?
        </h2>
        {early && !over && <span className="early-call">Early call: {early}</span>}
      </div>
      <p className="muted">{over ? `The model's last guess, at ${clock(now.t)}` : "The model's guess at this moment"}</p>
      <ul className="odds">
        {outcomes.map((outcome) => (
          <li key={outcome} data-top={outcome === top || undefined}>
            <b>{outcomeName(outcome)}</b>
            <Meter share={odds[outcome]!} />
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
  const about = exact ? '' : '~'
  if (helped.length === 0) return <p className="muted">No big reasons</p>
  return (
    <>
      <ul className="reasons">
        {helped.map(({ sign, change }) => {
          const detail = evidence(sign, replay, index, casts, info)
          return (
            <li key={sign}>
              <strong>{about}{signed(change)}</strong>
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
          Against: {signLabel(against.sign)} {about}{signed(against.change)}
        </p>
      )}
    </>
  )
}

export function jumpTitle({ site, before, after }: Reasons) {
  return `${outcomeName(site)} went from ${points(before)}% to ${points(after)}%`
}

export function nowTitle({ site, before, after }: Reasons) {
  const usual = `Usually ${points(before)}%`
  return { title: `Why ${site === 'nowhere' ? 'no site' : site} is on top at ${points(after)}%`, usual }
}

export function Result({ replay }: { replay: Replay }) {
  const { attack_site: site, plant_time: planted, snapshots } = replay
  const { right, total, since } = verdict(snapshots)
  const last = snapshots.at(-1)!
  const pick = outcomeName(favorite(last))
  return (
    <section className="card replay-result" aria-labelledby="result-title">
      <h2 id="result-title" className="card-title">
        {site ? `They went ${site}` : 'They never reached a site'}
      </h2>
      <p>
        {planted !== null ? `Planted at ${clock(planted)}` : 'No plant'}, {replay[replay.attack_won ? 'attack' : 'defense'].name} won the round
      </p>
      <p>{since === null ? `Model's last pick: ${pick}, wrong` : since === 0 ? 'Model right all round' : `Model right from ${clock(since)}`}</p>
      <p className="muted">
        Top pick right in {right} of {total} updates
      </p>
    </section>
  )
}
