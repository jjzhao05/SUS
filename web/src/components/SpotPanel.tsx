import type { Habits, Round } from '../data/types.ts'
import { byWhat, closeness, hasDirection, isRough, roundCount, type Group, type Use } from '../lib/exact.ts'
import { count, readable, readableDate } from '../lib/names.ts'
import { byScore, scoreText, type Score } from '../lib/score.ts'
import { moment, roundsPerStep, usualArrival, usualTime, type TimeRange } from '../lib/times.ts'
import { AbilityIcon } from './AbilityIcon.tsx'
import { AgentPicture } from './Agent.tsx'
import { heatOf } from '../lib/piles.ts'
import { Badge } from './Badge.tsx'
import { MiniBars } from './TimeBar.tsx'
import { Meter } from './ui.tsx'

/** What the lists need to know besides the spots. */
export interface SpotFacts {
  /** Player names. */
  label: (player: string) => string
  /** The rounds a spot is counted against, and what they have in common: "rounds with Sova". */
  outOf: (group: Group) => { rounds: Round[]; text: string }
  /** Hits with the weapon from around a spot. Null for abilities. */
  hits: ((group: Group, player: string) => number) | null
  scores: Map<string, Score | null>
  habits: Habits
  steps: TimeRange[]
}

const usual = (uses: Use[]) => (uses[0]!.ability ? usualTime(uses.map((u) => u.t)) : usualArrival(uses))
const names = (values: string[], name: (value: string) => string) => [...new Set(values)].map(name).join(', ')

/** One ability, or one player with the Operator: who, usually when, and in how many rounds. */
function UseRow({ uses, group, facts }: { uses: Use[]; group: Group; facts: SpotFacts }) {
  const { ability, agent, player } = uses[0]!
  const hits = ability ? 0 : facts.hits?.(group, player) ?? 0
  return (
    <span className="use-row">
      {ability ? <AbilityIcon id={ability} /> : <AgentPicture agent={agent} size={26} />}
      <span>
        <b>{ability ? readable(ability) : facts.label(player)}</b>
        <small>{ability ? names(uses.map((u) => u.player), facts.label) : names(uses.map((u) => u.agent), readable)}</small>
      </span>
      <span>
        <b>{usual(uses)}</b>
        <small>
          {count(roundCount(uses), 'round')}
          {hits > 0 && `, ${count(hits, 'hit')}`}
        </small>
      </span>
    </span>
  )
}

const LISTED = 3

/** The short list beside the pointer. */
export function SpotTip({ groups, touch, facts }: { groups: Group[]; touch: boolean; facts: SpotFacts }) {
  const [first] = groups as [Group]
  const click = touch ? 'Tap again' : 'Click'
  if (groups.length > 1) {
    return (
      <>
        <h3>{groups.length} spots close together</h3>
        {groups.slice(0, LISTED).map((g, i) => (
          <UseRow key={i} uses={g.uses} group={g} facts={facts} />
        ))}
        <p className="muted">{click} to zoom in and see each one.</p>
      </>
    )
  }
  const found = byWhat(first.uses)
  const more = found.length - LISTED
  const hint = {
    circle: more > 0 ? `${more} more, ${click.toLowerCase()} to see all.` : null,
    area: `All close together. ${click} to see the exact spots.`,
    smoke: `${isRough(first) ? 'Rough guess of where it lands' : 'About the same place each time'}. ${click} to zoom in.`,
    spot: first.rounds > 2 ? `Same spot each time. ${click} to zoom in.` : `${click} to see ${first.uses.length === 1 ? 'this use' : 'these uses'}.`,
  }[first.kind]
  return (
    <>
      <h3>{first.place}</h3>
      {found.slice(0, LISTED).map(({ what, uses }) => (
        <UseRow key={what} uses={uses} group={first} facts={facts} />
      ))}
      {hint && <p className="muted">{hint}</p>}
    </>
  )
}

interface SpotListProps {
  groups: Group[]
  facts: SpotFacts
  /** Rounds at the busiest spot, for the badge colors. Null without badges. */
  most: number | null
  onOpen: (group: Group) => void
  onPoint: (group: Group | null) => void
}

/** The most used spots, with the time first. */
export function SpotList({ groups, facts, most, onOpen, onPoint }: SpotListProps) {
  return (
    <ol className="spot-list">
      {groups.map((group, i) => {
        const [main, ...others] = byWhat(group.uses)
        const { ability, player } = main!.uses[0]!
        const name = ability ? readable(ability) : facts.label(player)
        return (
          <li key={i}>
            <button
              type="button"
              onClick={() => onOpen(group)}
              onPointerEnter={() => onPoint(group)}
              onPointerLeave={() => onPoint(null)}
              onFocus={() => onPoint(group)}
              onBlur={() => onPoint(null)}
            >
              {most !== null && <Badge group={group} radius={20} heat={heatOf(group.rounds, most)} filled />}
              <span>
                <strong>{usual(main!.uses)}</strong>
                <b>{others.length > 0 ? `${group.place}, mostly ${name}` : `${name}, ${group.place}`}</b>
                <span className="muted">
                  {group.rounds} of {facts.outOf(group).text}
                </span>
              </span>
              <MiniBars rounds={roundsPerStep(main!.uses, facts.steps)} setup={facts.steps[0]!.from < 0} />
            </button>
          </li>
        )
      })}
    </ol>
  )
}

const distanceText = (cm: number) => (cm < 99.5 ? `within ${Math.max(1, Math.ceil(cm))} cm` : `within ${(cm / 100).toFixed(1)} m`)

/** How closely the uses of a spot match. */
function Closeness({ group }: { group: Group }) {
  const { standing, facing, height } = closeness(group)
  const once = group.uses.length === 1
  return (
    <dl className="facts">
      {group.kind === 'smoke' ? (
        <div>
          <dt>Landing spot</dt>
          <dd>{isRough(group) ? 'rough guess' : 'estimated'}</dd>
        </div>
      ) : (
        <div>
          <dt>Standing</dt>
          <dd>{once ? 'used once' : distanceText(standing)}</dd>
        </div>
      )}
      {facing !== null && (
        <div>
          <dt>Facing</dt>
          <dd>{once ? 'see the map' : `within ${Math.max(1, Math.ceil(facing))}°`}</dd>
        </div>
      )}
      {height !== null && (
        <div>
          <dt>Aim height</dt>
          <dd>about {Math.round(height)}° from level</dd>
        </div>
      )}
    </dl>
  )
}

/** How often they do it when ahead, tied and behind. */
export function ByScore({ used, rounds, scores }: { used: Set<string>; rounds: Round[]; scores: Map<string, Score | null> }) {
  return (
    <ul className="by-score">
      {byScore(used, rounds, scores).map(({ standing, share }) => (
        <li key={standing}>
          <span>{standing ?? 'Unknown'}</span>
          <Meter share={share.whole ? share.part / share.whole : 0} />
          <span className="muted">
            {share.part} of {count(share.whole, 'round')}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Everything about the open spot. */
export function OpenSpot({ group, facts, onClose }: { group: Group; facts: SpotFacts; onClose: () => void }) {
  const { rounds, text } = facts.outOf(group)
  const found = byWhat(group.uses)
  const isWeapon = !group.uses[0]!.ability
  return (
    <>
      <div>
        <button type="button" className="text-button" onClick={onClose}>
          ← All spots
        </button>
        <h2 className="spot-name">{group.place}</h2>
        <p className="muted">
          {group.rounds} of {text}
        </p>
        {group.kind !== 'circle' && group.kind !== 'area' && <Closeness group={group} />}
      </div>
      <div>
        <h3>By score</h3>
        <ByScore used={new Set(group.uses.map((u) => u.round))} rounds={rounds} scores={facts.scores} />
      </div>
      <div className="use-lists">
        {found.map(({ what, uses }) => (
          <details key={what} open={found.length === 1}>
            <summary>
              <UseRow uses={uses} group={group} facts={facts} />
            </summary>
            <UseList uses={uses} facts={facts} />
          </details>
        ))}
      </div>
      {found.length > 1 && <p className="muted">Open one to see every {isWeapon ? 'round' : 'use'}.</p>}
      {group.kind === 'spot' && hasDirection(group.uses[0]!.ability) && !group.facing && <p className="muted">Which way they faced wasn't recorded.</p>}
    </>
  )
}

/** Every use, newest first. A weapon has one line per round, because it stays. */
function UseList({ uses, facts: { habits, scores } }: { uses: Use[]; facts: SpotFacts }) {
  const order = new Map(habits.rounds.map((r, i) => [r.round, i]))
  const lines = [...Map.groupBy(uses, (u) => u.round)]
    .sort(([a], [b]) => order.get(b)! - order.get(a)!)
    .flatMap(([id, mine]) => {
      const times = mine.map((u) => u.t).sort((a, b) => a - b)
      const shown = mine[0]!.ability ? times.map(moment) : [[...new Set([times[0]!, times.at(-1)!].map(moment))].join('–')]
      return shown.map((time) => ({ time, round: habits.rounds[order.get(id)!]! }))
    })
  return <RoundTimes lines={lines} habits={habits} scores={scores} />
}

interface RoundTimesProps {
  lines: { time: string; round: Round }[]
  habits: Habits
  scores: Map<string, Score | null>
}

/** When something happened in each round, with the score, the match and who won. */
export function RoundTimes({ lines, habits, scores }: RoundTimesProps) {
  const series = new Map(habits.series.map((s) => [s.id, s]))
  return (
    <ul className="use-list">
      {lines.map(({ time, round }, i) => {
        const match = series.get(round.series)
        return (
          <li key={i}>
            <b>{time}</b>
            <span>
              {scoreText(scores.get(round.round))}
              <small>
                {match && `${match.opponent_name}, ${readableDate(match.date)}, `}round {round.number}
              </small>
            </span>
            <span className="muted">{round.won ? 'Won' : 'Lost'}</span>
          </li>
        )
      })}
    </ul>
  )
}
