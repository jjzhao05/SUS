import { FEW_ROUNDS } from '../config.ts'
import type { Habits } from '../data/types.ts'
import { loadOdds } from '../data/source.ts'
import { useResource } from '../data/useResource.ts'
import { inRounds, selectSample } from '../lib/filters.ts'
import { count } from '../lib/names.ts'
import { checkModel, mostCommonSite } from '../lib/next.ts'
import type { MatchWindow } from '../lib/params.ts'
import { outOf } from '../lib/stats.ts'
import { ErrorMessage, Loading, Notice, ShareBar } from './ui.tsx'

/** How often the model named the right site, next to always guessing their favorite one. */
export function ModelCheck({ habits, map, matches }: { habits: Habits; map: string; matches: MatchWindow }) {
  const odds = useResource(habits.team, loadOdds)
  if (odds.status === 'error') return <ErrorMessage error={odds.error} retry={odds.retry} what="site odds" />
  if (odds.status !== 'ready') return <Loading what="site odds" />
  const { rounds } = selectSample(habits, map, matches, 'attack')
  const common = mostCommonSite(rounds)
  const check = common && checkModel(inRounds(odds.data.rounds, rounds), common)
  return (
    <div className="model-check">
      <h3>Model accuracy</h3>
      {check ? (
        <>
          <p className="muted">Next site named correctly, mid-round</p>
          <ul className="bars">
            <ShareBar label="Our model" share={check.model} note={`${outOf(check.model.part, check.model.whole)} moments`} top />
            <ShareBar label={`Always ${common}`} share={check.guess} note={`${outOf(check.guess.part, check.guess.whole)} moments`} />
          </ul>
          <p className="muted">
            {count(check.rounds, 'round')}
            {check.unseen && ' not used in training'}, checked every 2 seconds
          </p>
          {!check.unseen && <Notice>Includes training matches: looks better than it is</Notice>}
          {check.rounds < FEW_ROUNDS && <Notice>Only {count(check.rounds, 'round')}</Notice>}
        </>
      ) : (
        <p className="muted">No mid-round odds</p>
      )}
    </div>
  )
}
