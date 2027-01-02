import type { AbilityUse, ExtrasFile, Habits, OperatorEntry, OperatorHit, Round, XY } from '../data/types.ts'

/** The team file from habits.py, which covers each round from its start to the spike plant. */
export type TeamFile = Omit<Habits, 'abilities' | 'odin' | 'complete'> & { abilities: Omit<AbilityUse, 'phase'>[] }

const place = (x: number | null, y: number | null): XY | undefined => (x === null || y === null ? undefined : [x, y])

/** Adds what happened before the round and after the plant, the Odin, patches and agents. */
export function withExtras(team: TeamFile, extras: ExtrasFile | null): Habits {
  const abilities: AbilityUse[] = team.abilities.map((use) => ({ ...use, phase: 'during' }))
  if (!extras) return { ...team, abilities, odin: [], complete: false }

  const rounds = team.rounds.map((round): Round => {
    const more = extras.rounds[round.round]
    return more ? { ...round, patch: more[0], agents: more[1], usedAgainst: more[2] } : round
  })
  // The team file only has rounds that were recorded completely, so anything else is left out.
  const known = new Map(rounds.map((r) => [r.round, r]))
  const about = (id: string) => {
    const round = known.get(id)
    return round && { round: id, map: round.map, side: round.side }
  }

  for (const [id, phase, player, agent, ability, t, x, y, aimX, aimY, landX, landY, guessX, guessY] of extras.abilities) {
    const round = about(id)
    if (!round) continue
    const aim: XY | null = aimX || aimY ? [aimX, aimY] : null
    abilities.push({ ...round, player, agent, ability, t, phase: phase === 0 ? 'before' : 'after', cast_xy: [x, y], aim, landing_estimate_xy: place(landX ?? null, landY ?? null) ?? null, landing_guess_xy: place(guessX ?? null, guessY ?? null) ?? null })
  }

  const operators = new Map(team.operators.map((e) => [`${e.round}|${e.player}`, e]))
  for (const [player, agent, t, x, y, target, tx, ty, kill, id] of extras.shots) {
    const round = about(id)
    if (!round) continue
    const key = `${id}|${player}`
    const entry = operators.get(key) ?? { ...round, player, agent, had_at_start: false, positions: [], shots: [] }
    const to = place(tx, ty)
    const hit: OperatorHit = { t, xy: [x, y], target, kill: kill === 1, afterPlant: true, ...(to && { target_xy: to }) }
    operators.set(key, { ...entry, shots: [...entry.shots, hit] })
  }

  const odin = extras.odin.flatMap(([player, agent, had, positions, kills, id]): OperatorEntry[] => {
    const round = about(id)
    if (!round) return []
    const shots = kills.map(([t, x, y, target, tx, ty]): OperatorHit => {
      const to = place(tx, ty)
      return { t, xy: [x, y], target, kill: true, ...(to && { target_xy: to }) }
    })
    return [{ ...round, player, agent, had_at_start: had === 1, positions, shots }]
  })

  return { ...team, rounds, abilities, operators: [...operators.values()], odin, complete: true }
}
