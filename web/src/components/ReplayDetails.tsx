import { useMemo } from 'react'
import { KILL_SECONDS } from '../config.ts'
import type { AbilityUse, MapInfo, Outcome, Replay, Side, Split } from '../data/types.ts'
import { readable } from '../lib/names.ts'
import { clock, endingOf, evidence, favorite, indexAt, outcomesOf, reasonsNow, signLabel, type Ending, type Frame, type Kill } from '../lib/replay.ts'
import { Face } from './Face.tsx'
import { Meter, Notice } from './ui.tsx'

const points = (share: number) => Math.round(share * 100)
const nameOf = (outcome: Outcome) => (outcome === 'nowhere' ? 'No site' : outcome)

const SPLIT_NOTE: Record<Split, string> = {
  train: 'The model learned from this match, so its odds look better than they really are.',
  val: 'The model was tuned on this match, so its odds can look better than they really are.',
  test: 'The model never saw this match before, so this is a fair test.',
}

interface Props {
  replay: Replay
  info: MapInfo
  frame: Frame
  kills: Kill[]
  /** The attackers' abilities. */
  casts: AbilityUse[]
  t: number
  over: boolean
}

/** The odds, the reasons, the kills and who is alive. */
export function ReplayDetails({ replay, info, frame, kills, casts, t, over }: Props) {
  const { snapshots } = replay
  const index = indexAt(snapshots, t)
  const ending = useMemo(() => endingOf(replay), [replay])
  // At the end, the odds are from when they were at the site, so they match the result.
  const now = over ? ending.last : snapshots[index]!
  const top = favorite(now)
  return (
    <>
      <div>
        {over ? <Result replay={replay} ending={ending} /> : (
          <>
            <p className="muted">Where will they attack next?</p>
            <h2 className="panel-answer">{`Most likely ${top === 'nowhere' ? 'no site' : top}`}</h2>
          </>
        )}
        <ul className="odds">
          {outcomesOf(snapshots[0]!).map((outcome) => (
            <li key={outcome} data-top={outcome === top || undefined}>
              <b>{nameOf(outcome)}</b>
              <Meter share={now.odds[outcome]!} />
              <strong>{points(now.odds[outcome]!)}%</strong>
            </li>
          ))}
        </ul>
        {over && <p className="muted">{oddsNote(replay, ending)}</p>}
      </div>
      {!over && <Reasons replay={replay} index={index} casts={casts} info={info} />}
      {replay.tracks && <Kills replay={replay} kills={kills} t={t} all={over} />}
      <div className="rosters">
        {(['attack', 'defense'] as const).map((side) => (
          <Team key={side} replay={replay} frame={frame} side={side} />
        ))}
      </div>
      {replay.split === 'test' ? <p className="muted">{SPLIT_NOTE.test}</p> : <Notice>{SPLIT_NOTE[replay.split]}</Notice>}
    </>
  )
}

function Result({ replay, ending: { site, pick, since } }: { replay: Replay; ending: Ending }) {
  const { plant_time: planted, snapshots } = replay
  const expected = (outcome: Outcome) => (outcome === 'nowhere' ? 'no attack' : outcome)
  return (
    <div role="status">
      {planted !== null && <p className="muted">Planted at {clock(planted)}</p>}
      <h2 className="panel-answer">
        {site === 'nowhere' ? 'They never reached a site' : planted !== null ? `They planted on ${site}` : `They reached ${site} but didn't plant`}
      </h2>
      <p>
        {replay[replay.attack_won ? 'attack' : 'defense'].name} {planted !== null ? 'went on to win' : 'won'} the round.
      </p>
      <p>
        {since === null
          ? `The model got it wrong. It expected ${expected(pick)}.`
          : `The model got it right. It expected ${expected(site)} ${since === snapshots[0]!.t ? 'all along' : `from ${clock(since)}`}.`}
      </p>
    </div>
  )
}

function oddsNote({ plant_time }: Replay, { site, last }: Ending) {
  const at = `The model's odds at ${clock(last.t)}`
  if (plant_time !== null) return `${at}, just before the plant`
  return site === 'nowhere' ? `${at}, the last ones` : `${at}, when they were last at ${site}`
}

function Reasons({ replay, index, casts, info }: { replay: Replay; index: number; casts: AbilityUse[]; info: MapInfo }) {
  const { site, before, helped, exact } = useMemo(() => reasonsNow(replay.snapshots[index]!), [replay, index])
  return (
    <div className="why">
      <h3>Why {site === 'nowhere' ? 'no site' : site}?</h3>
      <p className="muted">
        Usually {points(before)}% at this time.{helped.length > 0 ? ' What changed it:' : ' Nothing changed it much.'}
      </p>
      <ul className="facts reasons">
        {helped.map(({ sign, change }) => {
          const detail = evidence(sign, replay, index, casts, info)
          return (
            <li key={sign}>
              <strong>
                {exact ? '' : '~'}
                {change > 0 ? '+' : '−'}
                {Math.abs(points(change))}
              </strong>
              <span>
                <b>{signLabel(sign)}</b>
                {detail && <small>{detail}</small>}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const KILLS_SHOWN = 3

/** The latest kills, newest first. */
function Kills({ replay, kills, t, all }: { replay: Replay; kills: Kill[]; t: number; all: boolean }) {
  const done = kills.filter((k) => k.t <= t).reverse()
  const who = (player: number) => {
    const { agent, side, name } = replay.players[player]!
    return (
      <span className="who">
        <Face agent={agent} side={side} size={20} />
        <b>{name}</b>
      </span>
    )
  }
  return (
    <div className="kills" data-all={all || undefined}>
      <h3>Kills</h3>
      {done.length === 0 && <p className="muted">None yet</p>}
      <ul>
        {(all ? done : done.slice(0, KILLS_SHOWN)).map((k) => (
          <li key={`${k.t} ${k.victim}`} data-new={(!all && t - k.t < KILL_SECONDS) || undefined} title={k.weapon ? readable(k.weapon) : undefined}>
            <span className="muted">{clock(k.t)}</span> {who(k.killer)} <span className="muted">killed</span> {who(k.victim)}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Team({ replay, frame, side }: { replay: Replay; frame: Frame; side: Side }) {
  return (
    <div>
      <h3>{replay[side].name}</h3>
      <ul>
        {replay.players.map(
          ({ id, side: theirs, agent, name }, i) =>
            theirs === side && (
              <li key={id} className="who" data-dead={!frame.players[i]?.alive || undefined} title={readable(agent)}>
                <Face agent={agent} side={side} size={22} />
                <span>{name}</span>
                {!frame.players[i]?.alive && <span className="visually-hidden">, dead</span>}
              </li>
            ),
        )}
      </ul>
    </div>
  )
}
