/** Checks every team and map: did the top spots from earlier matches come back in the latest one? Prints totals only. */
import { readdir, readFile } from 'node:fs/promises'
import type { ExtrasFile, LeagueFile } from '../src/data/types.ts'
import { KIND_LABEL, KINDS } from '../src/lib/abilities.ts'
import { backtest } from '../src/lib/backtest.ts'
import { withExtras, type TeamFile } from '../src/lib/extras.ts'
import { mapsPlayed, selectSample } from '../src/lib/filters.ts'
import { openLeague } from '../src/lib/league.ts'
import { rate } from '../src/lib/outcomes.ts'

const folder = new URL('../../data/export/', import.meta.url)
const json = async <T>(path: string) => JSON.parse(await readFile(new URL(path, folder), 'utf8')) as T
const leagues = new Map<string, LeagueFile>()
const totals = new Map<string, { checks: number; rounds: number; there: number; expected: number; beat: number }>()

for (const name of await readdir(new URL('habits/', folder))) {
  const habits = withExtras(await json<TeamFile>(`habits/${name}`), await json<ExtrasFile>(`extras/${name}`))
  for (const { map } of mapsPlayed(habits)) {
    const found = backtest(habits, selectSample(habits, map, '5', 'both').rounds)
    if (!found) continue
    if (!leagues.has(map)) leagues.set(map, await json<LeagueFile>(`league/${map}.json`))
    const league = openLeague(leagues.get(map)!, habits.team)
    for (const { side, kind, spot, latest } of found.results) {
      const others = rate(league.abilityAt({ side, kinds: [kind], ability: null, when: 'all' }, spot))
      for (const key of [`${side} ${kind}`, 'all']) {
        const t = totals.get(key) ?? { checks: 0, rounds: 0, there: 0, expected: 0, beat: 0 }
        t.checks++
        t.rounds += latest.whole
        t.there += latest.part
        t.expected += others * latest.whole
        t.beat += rate(latest) > others ? 1 : 0
        totals.set(key, t)
      }
    }
  }
}
const show = (name: string, key: string) => {
  const t = totals.get(key)
  if (!t) return
  const p = (v: number) => `${Math.round((v / t.rounds) * 100)}%`
  console.log(`${name}: ${t.checks} checks, back in ${p(t.there)} of ${t.rounds} rounds, other teams ${p(t.expected)}, above other teams in ${Math.round((t.beat / t.checks) * 100)}% of checks`)
}
show('All', 'all')
for (const side of ['defense', 'attack']) for (const kind of KINDS) show(`${KIND_LABEL[kind]} on ${side}`, `${side} ${kind}`)
