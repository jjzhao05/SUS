import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AbilityIcon } from '../components/AbilityIcon.tsx'
import { MatchFilter, matchesText, ReportFrame, ReportPage, type ReportData } from '../components/Report.tsx'
import { SiteMap, type SiteMapHandle } from '../components/SiteMap.tsx'
import { ByScore, RoundTimes } from '../components/SpotPanel.tsx'
import { TimeBar } from '../components/TimeBar.tsx'
import { ErrorMessage, LineKey, Loading, Notice, ShareBar } from '../components/ui.tsx'
import { FEW_ROUNDS } from '../config.ts'
import { loadOdds } from '../data/source.ts'
import type { Habits, SiteName } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { abilityUses, areas, exactSpots } from '../lib/exact.ts'
import { inRounds, selectSample } from '../lib/filters.ts'
import { count, readable } from '../lib/names.ts'
import { earlySigns, switches, type Sign, type Switches } from '../lib/next.ts'
import { rate, type Share } from '../lib/outcomes.ts'
import { matchChoices, toSearch, type ReportParams } from '../lib/params.ts'
import { scores } from '../lib/score.ts'
import { arrivals, elsewhereFirst, fitting, likeliest, signKey, SIGNS_SHOWN, siteShares, type SiteShare } from '../lib/sites.ts'
import { outOf } from '../lib/stats.ts'
import { middleHalf, moment, rangeLabel, roundsPerStep, spanText, timeSteps, usualTime, type TimeRange } from '../lib/times.ts'

export function SitesPage() {
  return <ReportPage name="Sites they attack">{(data) => <Sites key={data.habits.team + data.map} {...data} />}</ReportPage>
}

const STEPS = timeSteps(false)
const NOTHING: never[] = []

function timeAfter(times: number[]): string {
  const span = middleHalf(times)
  // Keeps the two times on one line.
  return span ? `, ${spanText(span).replace('–', '\u2060–\u2060')}` : ''
}
const signName = (sign: Sign) => `${readable(sign.ability)} near ${sign.near}`

function Sites({ habits, map, info, shapes, params }: ReportData) {
  const [, setSearch] = useSearchParams()
  const odds = useResource(habits.team, loadOdds)
  const { matches, time } = params
  const names = useMemo(() => (Object.keys(info.sites) as SiteName[]).sort(), [info])
  const { sample, signs } = useMemo(() => {
    const sample = selectSample(habits, map, matches, 'attack')
    return { sample, signs: earlySigns(sample.rounds, inRounds(habits.abilities, sample.rounds), info, map).slice(0, SIGNS_SHOWN) }
  }, [habits, map, matches, info])
  const played = useMemo(() => (odds.status === 'ready' ? inRounds(odds.data.rounds, sample.rounds) : NOTHING), [odds, sample])
  const arrived = useMemo(() => arrivals(played), [played])

  const sign = signs.find((s) => signKey(s) === params.sign) ?? null
  const open = names.find((n) => n === params.site) ?? null
  // Without the odds file there are no times to choose from.
  const [from, to] = odds.status === 'ready' ? [time?.from, time?.to] : []
  const range = useMemo((): TimeRange | null => (from === undefined || to === undefined ? null : { from, to }), [from, to])

  const attacked = useMemo(() => fitting(sample.rounds, null, null, arrived), [sample, arrived])
  const usual = useMemo(() => siteShares(attacked, names, arrived), [attacked, names, arrived])
  const { any, sites } = useMemo(() => {
    const rounds = fitting(attacked, sign, range, arrived)
    return { any: fitting(attacked, sign, null, arrived), sites: siteShares(rounds, names, arrived) }
  }, [attacked, sign, range, arrived, names])
  const moves = useMemo(() => switches(played), [played])
  const signSpots = useMemo(() => (sign ? areas(exactSpots(abilityUses(sign.uses), map), map) : NOTHING), [sign, map])

  const [pointed, setPointed] = useState<SiteName | null>(null)
  const [showNames, setShowNames] = useState(false)
  const mapHandle = useRef<SiteMapHandle>(null)
  const rightPanel = useRef<HTMLElement>(null)

  const change = (next: Partial<ReportParams>, replace = false) =>
    setSearch(toSearch({ ...params, map, sign: sign && signKey(sign), site: open, ...next }), { preventScrollReset: true, replace })
  function choose(site: SiteName | null) {
    change({ site })
    rightPanel.current?.scrollTo(0, 0)
  }

  const timesOf = (rounds: { round: string }[]) => rounds.flatMap(({ round }) => (arrived.has(round) ? [{ round, t: arrived.get(round)! }] : []))
  const focus = pointed ?? open
  const perStep = useMemo(() => roundsPerStep(timesOf(any), STEPS), [any, arrived])
  const ofSite = useMemo(() => focus && roundsPerStep(timesOf(any.filter((r) => r.attack_site === focus)), STEPS), [any, arrived, focus])
  const whole = sites[0]?.attacked.whole ?? 0
  const filtered = sign !== null || range !== null
  const nowhere = sample.rounds.length - attacked.length

  const when = [sign && `After ${signName(sign)}${timeAfter(sign.uses.map((u) => u.t))}`, range && `${sign ? 'arriving' : 'Arriving'} ${rangeLabel(range)}`]
  const heading = when.filter(Boolean).join(', ')

  return (
    <ReportFrame
      title="Sites they attack"
      team={habits.name}
      map={map}
      basis={`${matchesText(matches, sample.matches)}, ${count(sample.rounds.length, 'attack round')}`}
      detailsRef={rightPanel}
      filters={
        <>
          <MatchFilter
            value={matches}
            onChange={(m) => {
              mapHandle.current?.home()
              change({ matches: m })
            }}
          />
          <SignList signs={signs} chosen={sign} onChange={(s) => change({ sign: s && signKey(s) })} />
        </>
      }
      middle={
        <>
          <SiteMap
            key={map}
            ref={mapHandle}
            {...{ map, info, shapes, sites, open, pointed }}
            sign={signSpots}
            names={showNames}
            onNames={setShowNames}
            onPoint={setPointed}
            onOpen={choose}
            description={`Map of ${readable(map)}. How often ${habits.name} attack each site. Use the arrow keys, plus and minus to move and zoom.`}
          />
          <TimeBar
            title={focus ? `Arrival at ${focus}` : 'Site arrival'}
            steps={STEPS}
            rounds={perStep}
            total={any.length}
            spot={ofSite}
            compare
            time={range}
            chosen={whole}
            onTime={(t) => change({ time: t }, true)}
            legend={
              whole > 0 && (
                <>
                  {sign && (
                    <span>
                      <AbilityIcon id={sign.ability} /> {signName(sign)}
                      {signSpots.some((s) => s.kind === 'smoke') && ' (estimated)'}
                    </span>
                  )}
                  <span className="key-heat">
                    Less likely <i className="key-ramp" /> Most likely
                  </span>
                </>
              )
            }
          />
        </>
      }
      details={
        attacked.length === 0 ? (
          <div role="status">
            <h2>{sample.rounds.length === 0 ? 'No attack rounds' : 'No site reached'}</h2>
          </div>
        ) : open ? (
          <OpenSite
            site={sites.find((s) => s.site === open)!}
            first={elsewhereFirst(inRounds(played, sites.find((s) => s.site === open)!.rounds), open)}
            rounds={fitting(attacked, sign, range, arrived)}
            heading={filtered ? heading : null}
            habits={habits}
            arrived={arrived}
            onClose={() => choose(null)}
          />
        ) : (
          <>
            <div>
              {filtered && (
                <button type="button" className="text-button" onClick={() => change({ sign: null, time: null })}>
                  ← Clear
                </button>
              )}
              {filtered && <p className="muted">{heading}</p>}
              <h2 className="panel-answer">{whole === 0 ? 'No attacks' : `Expect ${likeliest(sites).join(' or ')}`}</h2>
              {whole > 0 && whole < FEW_ROUNDS && <Notice>Only {count(whole, 'round')}</Notice>}
              {whole > 0 && (
                <ul className="bars">
                  {sites.map(({ site, attacked, times }, i) => (
                    <ShareBar
                      key={site}
                      label={site}
                      share={attacked}
                      top={likeliest(sites).includes(site)}
                      compare={filtered ? rate(usual[i]!.attacked) : null}
                      note={`${outOf(attacked.part, attacked.whole)} rounds${timeAfter(times)}`}
                    />
                  ))}
                </ul>
              )}
              {filtered && whole > 0 && <LineKey>Usual share</LineKey>}
            </div>
            {odds.status === 'error' ? (
              <ErrorMessage error={odds.error} retry={odds.retry} what="site odds" />
            ) : odds.status !== 'ready' ? (
              <Loading what="times" />
            ) : (
              !filtered && <SwitchList moves={moves} />
            )}
            {!filtered && (
              <div>
                <Link className="text-button" to={`/replay${toSearch(matchChoices({ ...params, map }))}`}>
                  Watch replays
                </Link>
                {nowhere > 0 && <p className="muted">No site reached in {count(nowhere, 'round')}</p>}
              </div>
            )}
          </>
        )
      }
    />
  )
}

/** Early abilities that point to a site. Choosing one shows only the rounds with it. */
function SignList({ signs, chosen, onChange }: { signs: Sign[]; chosen: Sign | null; onChange: (sign: Sign | null) => void }) {
  return (
    <div role="group" aria-labelledby="signs-title">
      <h2 id="signs-title">Seen so far</h2>
      {signs.length === 0 ? (
        <p className="muted">No clear early sign</p>
      ) : (
        <div className="choice-list">
          <button type="button" aria-pressed={chosen === null} onClick={() => onChange(null)}>
            <b>Nothing yet</b>
          </button>
          {signs.map((sign) => (
            <button key={signKey(sign)} type="button" aria-pressed={sign === chosen} onClick={() => onChange(sign === chosen ? null : sign)}>
              <AbilityIcon id={sign.ability} />
              <span>
                <b>{signName(sign)}</b>
                <small>{usualTime(sign.uses.map((u) => u.t))}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

interface OpenSiteProps {
  site: SiteShare
  first: Share | null
  /** Every round that fits, whichever site they attacked. */
  rounds: SiteShare['rounds']
  /** What the rounds have in common. */
  heading: string | null
  habits: Habits
  arrived: Map<string, number>
  onClose: () => void
}

/** Everything about one site. */
function OpenSite({ site: { site, attacked, won, rounds: here, times }, first, rounds, heading, habits, arrived, onClose }: OpenSiteProps) {
  const score = useMemo(() => scores(habits.rounds), [habits])
  const fact = (name: string, value: ReactNode) => (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  )
  return (
    <>
      <div>
        <button type="button" className="text-button" onClick={onClose}>
          ← All sites
        </button>
        {heading && <p className="muted">{heading}</p>}
        <h2 className="panel-answer">Attacks on {site}</h2>
        <p className="muted">{outOf(attacked.part, attacked.whole)} rounds</p>
        {here.length > 0 && here.length < FEW_ROUNDS && <Notice>Only {count(here.length, 'round')}</Notice>}
        {here.length > 0 && (
          <dl className="facts">
            {fact('Usual arrival', times.length ? usualTime(times) : 'Unknown')}
            {fact('Rounds won', outOf(won.part, won.whole))}
            {first && fact('Showed another site first', outOf(first.part, first.whole))}
          </dl>
        )}
      </div>
      {here.length > 0 && (
        <>
          <div>
            <h3>By score</h3>
            <ByScore used={new Set(here.map((r) => r.round))} rounds={rounds} scores={score} />
          </div>
          <div>
            <h3>Every round</h3>
            <RoundTimes
              habits={habits}
              scores={score}
              // Newest first.
              lines={here.toReversed().map((round) => ({ round, time: arrived.has(round.round) ? moment(arrived.get(round.round)!) : '–' }))}
            />
          </div>
        </>
      )}
    </>
  )
}

/** How often they show up at one site and then attack another. */
function SwitchList({ moves: { any, pairs } }: { moves: Switches }) {
  if (any.whole === 0) return null
  return (
    <div>
      <h3>Switches</h3>
      <p className="muted">{outOf(any.part, any.whole)} rounds</p>
      {pairs.length > 0 && (
        <dl className="facts">
          {pairs.map(({ from, to, part, whole }) => (
            <div key={from + to} title={`They showed up at ${from} in ${count(whole, 'round')}`}>
              <dt>
                Showed {from}, attacked {to}
              </dt>
              <dd>{outOf(part, whole)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
