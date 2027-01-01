import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { Segments } from '../components/Choices.tsx'
import { Lineup } from '../components/Lineup.tsx'
import { PlanMap, type PlanMapHandle } from '../components/PlanMap.tsx'
import { PlanPaper, SIDE_TITLE } from '../components/PlanPaper.tsx'
import { MatchFilter, matchesText, ReportFrame, ReportPage, type ReportData } from '../components/Report.tsx'
import { TipStrip } from '../components/TipStrip.tsx'
import { Notice, ShareBar } from '../components/ui.tsx'
import { FEW_ROUNDS } from '../config.ts'
import { loadLeague, loadOdds } from '../data/source.ts'
import type { Side } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { KIND_LABEL } from '../lib/abilities.ts'
import { backtest } from '../lib/backtest.ts'
import { inRounds, playerLabels, selectSample } from '../lib/filters.ts'
import { openLeague } from '../lib/league.ts'
import { count, readable, readableDate } from '../lib/names.ts'
import { useNotes } from '../lib/notes.ts'
import { rate, roundsWon } from '../lib/outcomes.ts'
import { toSearch, type ReportParams } from '../lib/params.ts'
import { lineup, sidePlan, type Suggestion } from '../lib/plan.ts'
import { arrivals } from '../lib/sites.ts'
import { describeSpot } from '../lib/spots.ts'
import { outOf, percent } from '../lib/stats.ts'
import { spanText } from '../lib/times.ts'

export function PlanPage() {
  return <ReportPage name="Game plan">{(data) => <Plan key={data.habits.team + data.map} {...data} />}</ReportPage>
}

const SIDES: { value: Side; label: string }[] = [
  { value: 'attack', label: 'Attack' },
  { value: 'defense', label: 'Defend' },
]

function Plan({ habits, map, info, shapes, params }: ReportData) {
  const [, setSearch] = useSearchParams()
  const { matches } = params
  const side: Side = params.side === 'defense' ? 'defense' : 'attack'
  const odds = useResource(habits.team, loadOdds)
  const leagueFile = useResource(map, loadLeague)
  const league = useMemo(
    () => (leagueFile.status === 'ready' && leagueFile.data ? openLeague(leagueFile.data, habits.team) : null),
    [leagueFile, habits],
  )
  const { sample, players, check } = useMemo(() => {
    const sample = selectSample(habits, map, matches, 'both')
    return { sample, players: lineup(habits, sample.rounds), check: backtest(habits, sample.rounds) }
  }, [habits, map, matches])
  const plans = useMemo(() => {
    const arrived = odds.status === 'ready' ? arrivals(inRounds(odds.data.rounds, sample.rounds)) : undefined
    return SIDES.map((s) => sidePlan({ habits, rounds: sample.rounds, map, info, league, arrived }, s.value))
  }, [habits, sample, map, info, league, odds])
  const plan = plans.find((p) => p.side === side)!
  const { rounds, sites, suggestions: tips, unusual } = plan
  const label = useMemo(() => playerLabels(habits), [habits])
  const [notes, setNotes] = useNotes(`${habits.team}|${map}`)
  const [fits, setFits] = useState(true)

  const [open, setOpen] = useState<number | null>(null)
  const [pointed, setPointed] = useState<number | null>(null)
  const [showNames, setShowNames] = useState(false)
  const mapHandle = useRef<PlanMapHandle>(null)
  function choose(tip: number | null) {
    setOpen(tip)
    setPointed(null)
    if (tip === null) mapHandle.current?.home()
    else mapHandle.current?.show(tips[tip]!)
  }
  function change(next: Partial<ReportParams>) {
    choose(null)
    setSearch(toSearch({ ...params, map, ...next }), { preventScrollReset: true })
  }
  // The tips can change while the files load or the link changes.
  const chosen = open !== null && open < tips.length ? open : null

  const won = roundsWon(rounds)
  const held = check?.results.filter((r) => r.side === side) ?? []
  const basis = `${matchesText(matches, sample.matches)}, ${count(sample.rounds.length, 'round')}`
  const heat = (chosen === null ? tips : [tips[chosen]!]).filter((t) => t.marks)

  return (
    <>
      <ReportFrame
        title="What should we do?"
        team={habits.name}
        map={map}
        basis={basis}
        filters={
          <>
            <Segments label="When they" value={side} choices={SIDES} onChange={(s) => change({ side: s })} />
            <MatchFilter value={matches} onChange={(m) => change({ matches: m })} />
            <div>
              <h2>
                <label htmlFor="notes">Our notes</label>
              </h2>
              <textarea id="notes" rows={7} placeholder="Anything the team should remember" value={notes} onChange={(e) => setNotes(e.target.value)} />
              {!fits && <Notice>These notes are too long for one page, so the end won't print.</Notice>}
            </div>
          </>
        }
        middle={
          <>
            <PlanMap
              ref={mapHandle}
              {...{ map, info, shapes, tips, pointed }}
              open={chosen}
              names={showNames}
              onNames={setShowNames}
              onPoint={setPointed}
              onOpen={choose}
              description={`Map of ${readable(map)} with our numbered tips. Use the arrow keys, plus and minus to move and zoom.`}
            />
            <TipStrip
              tips={tips}
              open={chosen}
              pointed={pointed}
              onPoint={setPointed}
              onOpen={(i) => choose(i === chosen ? null : i)}
              legend={
                heat.length > 0 && (
                  <>
                    {heat.some((t) => t.estimated) && <span>Smoke spots are estimated</span>}
                    <span className="key-heat">
                      Rarely <i className="key-ramp" /> Most often
                    </span>
                  </>
                )
              }
            />
          </>
        }
        details={
          <>
            <div>
              <div className="plan-head">
                <div>
                  <p className="muted">{SIDE_TITLE[side]}</p>
                  <h2 className="panel-answer">Our plan</h2>
                </div>
                <button type="button" className="button print-button" onClick={() => window.print()}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M7 8V3h10v5M7 17H4V8h16v9h-3M7 14h10v7H7z" />
                  </svg>
                  Print
                </button>
              </div>
              {rounds.length > 0 && rounds.length < FEW_ROUNDS && <Notice>Only {count(rounds.length, 'round')}, so this can easily change.</Notice>}
              {tips.length === 0 ? (
                <p className="plan-none muted">{rounds.length === 0 ? 'They have no rounds on this side in these matches.' : 'Not enough rounds for a clear tip.'}</p>
              ) : (
                <ol className="tips">
                  {tips.map((tip, i) => (
                    <li key={tip.text}>
                      <TipRow tip={tip} number={i + 1} pressed={i === chosen} pointed={i === pointed} onPoint={(on) => setPointed(on ? i : null)} onClick={() => choose(i === chosen ? null : i)} />
                    </li>
                  ))}
                </ol>
              )}
              {chosen !== null && (
                <button type="button" className="text-button" onClick={() => choose(null)}>
                  Show all tips on the map
                </button>
              )}
              {odds.status === 'error' && (
                <p className="muted">
                  We couldn't load when they reach a site.{' '}
                  <button type="button" className="text-button" onClick={odds.retry}>
                    Try again
                  </button>
                </p>
              )}
            </div>
            <div className="sections">
              <Section title="Win rate by site">
                <p className="muted">
                  They won {outOf(won.part, won.whole)} rounds on this side.{league && ' The white line is how often other teams win there.'}
                </p>
                <ul className="bars">
                  {sites.filter((s) => s.won.whole > 0).map(({ site, won }) => {
                    const others = league?.sites(side, site).won
                    return (
                      <ShareBar
                        key={site}
                        label={site}
                        share={won}
                        top
                        compare={others && others.whole > 0 ? rate(others) : null}
                        note={`Won ${outOf(won.part, won.whole)} rounds${others && others.whole > 0 ? `, other teams ${percent(others.part, others.whole)}` : ''}`}
                      />
                    )
                  })}
                </ul>
              </Section>
              <Section title="Players and agents">
                <Lineup players={players} label={label} />
              </Section>
              <Section title="Did it hold in their last match?">
                {check && held.length > 0 ? (
                  <>
                    <p className="muted">
                      Top spots from earlier matches, checked against {check.match.opponent_name} on {readableDate(check.match.date)}. The white line is how often before.
                    </p>
                    <ul className="bars">
                      {held.map(({ kind, spot, before, latest }) => {
                        const others = league?.abilityAt({ side, kinds: [kind], ability: null, when: 'all' }, spot)
                        return (
                          <ShareBar
                            key={kind}
                            label={`${KIND_LABEL[kind]}, ${describeSpot(spot.xy, map)}`}
                            share={latest}
                            top
                            compare={rate(before)}
                            note={`${outOf(latest.part, latest.whole)} rounds, ${percent(before.part, before.whole)} before${others && others.whole > 0 ? `, other teams ${percent(others.part, others.whole)}` : ''}`}
                          />
                        )
                      })}
                    </ul>
                  </>
                ) : (
                  <p className="muted">Not enough rounds on this side to check.</p>
                )}
              </Section>
              <Section title="What sets them apart">
                {unusual.length > 0 ? (
                  <>
                    <p className="muted">How often they use an ability from this spot. The white line is how often other teams do.</p>
                    <ul className="bars">
                      {unusual.map(({ ability, place, mine, others }) => (
                        <ShareBar
                          key={ability}
                          label={`${readable(ability)}, ${place}`}
                          share={mine}
                          top
                          compare={rate(others)}
                          note={`${outOf(mine.part, mine.whole)} rounds, other teams ${percent(others.part, others.whole)}`}
                        />
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="muted">{league ? 'Nothing here is clearly different from other teams.' : 'There is no data from other teams on this map.'}</p>
                )}
              </Section>
            </div>
          </>
        }
      />
      <PlanPaper {...{ map, info, shapes, basis, plans, players, label, notes }} team={habits.name} onFit={setFits} />
    </>
  )
}

interface TipRowProps {
  tip: Suggestion
  number: number
  pressed: boolean
  pointed: boolean
  onPoint: (on: boolean) => void
  onClick: () => void
}

function TipRow({ tip: { text, when, evidence, at }, number, pressed, pointed, onPoint, onClick }: TipRowProps) {
  const content = (
    <>
      <span className="tip-number">{number}</span>
      <span>
        <b>{text}</b>
        {when !== undefined && <strong>{spanText(when)}</strong>}
        <small>{evidence}</small>
      </span>
    </>
  )
  // Without a place on the map there is nothing to open.
  if (!at) return <div>{content}</div>
  return (
    <button type="button" aria-pressed={pressed} data-pointed={pointed || undefined} onPointerEnter={() => onPoint(true)} onPointerLeave={() => onPoint(false)} onClick={onClick}>
      {content}
    </button>
  )
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <details>
    <summary>{title}</summary>
    <div>{children}</div>
  </details>
)
