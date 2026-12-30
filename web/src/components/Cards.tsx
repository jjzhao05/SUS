import type { ReactNode } from 'react'
import type { AbilityUse, Habits, OperatorEntry, Round, SiteName } from '../data/types.ts'
import { LEAGUE_ROUNDS, UNUSUAL } from '../config.ts'
import type { Sample } from '../lib/filters.ts'
import { standsOut } from '../lib/league.ts'
import { count, readable, readableDate, SIDE_LABEL } from '../lib/names.ts'
import {
  BAR_SECONDS, carriers, carriersByMatch, holdTimes, rate, roundsWon, siteResults, timeline, WINDOWS, type Share,
} from '../lib/outcomes.ts'
import type { SideFilter } from '../lib/params.ts'
import type { Spot } from '../lib/spots.ts'
import { outOf, percent } from '../lib/stats.ts'

type NamedSpot = Spot & { label: string }

/** Ten squares. The count and percentage beside it carry the exact value. */
function Blocks({ share }: { share: number }) {
  const filled = Math.round(share * 10)
  return (
    <span className="blocks" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} data-on={i < filled || undefined} />
      ))}
    </span>
  )
}

interface TopSpotsProps {
  spots: NamedSpot[]
  total: number
  /** The same spots for every other team. Null when that isn't known. */
  others: Share[] | null
  chosen: number | null
  onChoose: (spot: number | null) => void
}

export function TopSpots({ spots, total, others, chosen, onChoose }: TopSpotsProps) {
  return (
    <ol className="spots">
      {spots.map((spot, i) => (
        <li key={i}>
          <button type="button" aria-pressed={chosen === i + 1} onClick={() => onChoose(chosen === i + 1 ? null : i + 1)}>
            <span className="spot-number">{i + 1}</span>
            <b>{spot.label}</b>
            <span className="muted">{outOf(spot.count, total)}</span>
            <Blocks share={spot.count / total} />
            <strong className="spot-percent">{percent(spot.count, total)}</strong>
            {others?.[i] && others[i].whole >= LEAGUE_ROUNDS && (
              <span className="spot-others" data-unusual={standsOut({ part: spot.count, whole: total }, others[i], UNUSUAL) || undefined}>
                Other teams {percent(others[i].part, others[i].whole)}
              </span>
            )}
          </button>
        </li>
      ))}
    </ol>
  )
}

/** How often a defender takes the weapon onto ground that attackers usually hold. */
export function Forward({ mine, others }: { mine: Share; others: Share }) {
  if (mine.whole === 0) return null
  return (
    <section className="card" aria-labelledby="forward-title">
      <h2 id="forward-title" className="card-title">
        Plays forward
      </h2>
      <p className="forward">
        <Percent {...mine} />
        <span>Other teams {percent(others.part, others.whole)}</span>
      </p>
      <p className="muted">Rounds on ground attackers usually hold</p>
    </section>
  )
}

function Percent({ part, whole }: Share) {
  return (
    <>
      <strong>{percent(part, whole)}</strong> <span className="muted">{outOf(part, whole)}</span>
    </>
  )
}

/** How often someone holds each top spot, by time in the round. */
export function HoldTimes({ entries, spots }: { entries: OperatorEntry[]; spots: NamedSpot[] }) {
  return (
    <section className="card" aria-labelledby="times-title">
      <h2 id="times-title" className="card-title">
        When they're there
      </h2>
      <table className="grid-table">
        <thead>
          <tr>
            <th scope="col">Spot</th>
            {WINDOWS.map((w) => (
              <th key={w.value} scope="col">
                {w.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spots.map((spot, i) => (
            <tr key={i}>
              <th scope="row">
                {i + 1}. {spot.label}
              </th>
              {holdTimes(entries, spot).map((share, w) => (
                <td key={w} style={{ '--share': `${Math.round(rate(share) * 100)}%` } as React.CSSProperties}>
                  <strong>{percent(share.part, share.whole)}</strong>
                  <small>
                    {share.part}/{share.whole}
                  </small>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

interface OutcomeProps {
  title: string
  rounds: Round[]
  /** Every round in the sample, to compare with. */
  usual: Round[]
  side: SideFilter
  sites: SiteName[]
}

/** What happened in the rounds behind the map, next to what usually happens. */
export function Outcome({ title, rounds, usual, side, sites }: OutcomeProps) {
  const [won, usuallyWon] = [roundsWon(rounds), roundsWon(usual)]
  const [here, always] = [siteResults(rounds, sites), siteResults(usual, sites)]
  return (
    <section className="card" aria-labelledby="outcome-title">
      <h2 id="outcome-title" className="card-title">
        {title}
      </h2>
      <table className="plain-table">
        <thead>
          <tr>
            <td />
            <th scope="col">Here</th>
            <th scope="col">Usual</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Won</th>
            <td>
              <Percent {...won} />
            </td>
            <td>{percent(usuallyWon.part, usuallyWon.whole)}</td>
          </tr>
          {side !== 'both' &&
            here.map(({ site, attacked }, i) => (
              <tr key={site}>
                <th scope="row">{site} attacked</th>
                <td>
                  <Percent {...attacked} />
                </td>
                <td>{percent(always[i]!.attacked.part, always[i]!.attacked.whole)}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </section>
  )
}

/** When in the round abilities get used, up to the spike plant. */
export function Timeline({ uses }: { uses: AbilityUse[] }) {
  const bars = timeline(uses.filter((u) => u.phase === 'during').map((u) => u.t))
  const most = Math.max(...bars)
  if (most === 0) return null
  const name = (i: number) => `${i * BAR_SECONDS}${i === bars.length - 1 ? 's or later' : ` to ${(i + 1) * BAR_SECONDS}s`}`
  return (
    <section className="card" aria-labelledby="timeline-title">
      <h2 id="timeline-title" className="card-title">
        When they use it
      </h2>
      <ol className="timeline">
        {bars.map((n, i) => (
          <li key={i} title={`${name(i)}: ${count(n, 'use')}`}>
            <span className="visually-hidden">
              {name(i)}: {count(n, 'use')}
            </span>
            <span aria-hidden="true">{n > 0 && n}</span>
            <i style={{ height: `${(n / most) * 100}%` }} />
            <small aria-hidden="true">
              {i * BAR_SECONDS}
              {i === bars.length - 1 ? 's+' : 's'}
            </small>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function Together({ ability, found }: { ability: string; found: (Share & { ability: string })[] }) {
  return (
    <section className="card" aria-labelledby="together-title">
      <h2 id="together-title" className="card-title">
        Within 5s of {readable(ability)}
      </h2>
      <table className="plain-table">
        <tbody>
          {found.map(({ ability: other, ...share }) => (
            <tr key={other}>
              <th scope="row">{readable(other)}</th>
              <td>
                <Percent {...share} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

interface CarriersProps {
  /** Shown below the first table. */
  children: ReactNode
  entries: OperatorEntry[]
  sample: Sample
  habits: Habits
  weapon: string
  label: (player: string) => string
}

/** Who has the weapon, and whether it moves between players. */
export function Carriers({ entries, sample, habits, weapon, label, children }: CarriersProps) {
  const who = carriers(entries, sample.rounds)
  const matches = carriersByMatch(entries, sample.rounds, habits)
  return (
    <>
      <div className="side">
        <section className="card" aria-labelledby="who-title">
          <h2 id="who-title" className="card-title">
            Who has the {weapon}
          </h2>
          <div className="scroll">
            <table className="plain-table">
              <thead>
                <tr>
                  <th scope="col">Player</th>
                  <th scope="col">Rounds</th>
                  <th scope="col">Kills</th>
                  <th scope="col">Won</th>
                </tr>
              </thead>
              <tbody>
                {who.map((c) => (
                  <tr key={c.player + c.agent}>
                    <th scope="row">
                      {label(c.player)} <span className="muted">{readable(c.agent)}</span>
                    </th>
                    <td>{c.rounds}</td>
                    <td>{c.kills}</td>
                    <td>{c.rounds > 0 && <Percent {...c.won} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        {children}
      </div>
      <section className="card" aria-labelledby="match-title">
        <h2 id="match-title" className="card-title">
          {weapon} by match
        </h2>
        <div className="scroll">
          <table className="plain-table">
            <tbody>
              {matches.map((m) => (
                <tr key={m.series}>
                  <th scope="row">
                    {m.opponent} <span className="muted">{readableDate(m.date)}</span>
                  </th>
                  <td>
                    {m.players.length === 0
                      ? `None in ${count(m.rounds, 'round')}`
                      : `${m.players.map((p) => `${label(p.player)} ${p.rounds}`).join(', ')} of ${count(m.rounds, 'round')}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

/** The rounds behind the numbers, newest first, so a coach can look them up in the recording. */
export function RoundList({ rounds, habits, title }: { rounds: Round[]; habits: Habits; title: string }) {
  const series = new Map(habits.series.map((s) => [s.id, s]))
  const bySeries = Map.groupBy(rounds, (r) => r.series)
  const newest = habits.series.filter((s) => bySeries.has(s.id)).reverse()
  return (
    <details className="card round-list">
      <summary className="card-title">
        {title} ({rounds.length})
      </summary>
      <div className="scroll">
        <table className="plain-table">
          <thead>
            <tr>
              <th scope="col">Match</th>
              <th scope="col">Round</th>
              <th scope="col">Side</th>
              <th scope="col">Site</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {newest.flatMap(({ id }) =>
              bySeries.get(id)!.map((r) => (
                <tr key={r.round}>
                  <th scope="row">
                    {series.get(id)!.opponent_name} <span className="muted">{readableDate(series.get(id)!.date)}</span>
                  </th>
                  <td>{r.number}</td>
                  <td>{SIDE_LABEL[r.side]}</td>
                  <td>{r.attack_site ?? '–'}</td>
                  <td>{r.won ? 'Won' : 'Lost'}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
    </details>
  )
}
