import { describe, expect, it } from 'vitest'
import type { AbilityUse, XY } from '../src/data/types.ts'
import {
  abilityUses, agentsPlayed, aimHeight, areas, belongs, circle, closeness, exactSpots, isRough, landsAway, roundsWith, standsOf, toFloor, weaponUses,
} from '../src/lib/exact.ts'
import { onFloor } from '../src/lib/spots.ts'
import { placeLetters } from '../src/lib/labels.ts'
import { byScore, scores, scoreText } from '../src/lib/score.ts'
import { parseRange, rangeLabel, rangeText, roundsPerStep, timeSteps, usualArrival, usualTime } from '../src/lib/times.ts'
import { hold, round, use } from './fixtures.ts'

const rounds = Array.from({ length: 12 }, (_, i) => round('1', 'beta', i + 1, 'attack'))
/** One use in each round, with the given positions and aims. */
const uses = (ability: string, each: Partial<AbilityUse>[], from = 0) => abilityUses(each.map((extra, i) => use(rounds[from + i]!, 'p1', 'x', ability, extra)))
const degrees = (turn: number, height = 0): XY => {
  const length = Math.cos((height * Math.PI) / 180)
  return [length * Math.cos((turn * Math.PI) / 180), length * Math.sin((turn * Math.PI) / 180)]
}
const sizes = (groups: { rounds: number }[]) => groups.map((g) => g.rounds)

describe('exact spots', () => {
  it('joins uses within 30 cm that face and aim the same way', () => {
    const near = uses('recon-bolt', [{ cast_xy: [0, 0], aim: degrees(10) }, { cast_xy: [30, 0], aim: degrees(12) }, { cast_xy: [0, 20], aim: degrees(9, 3) }])
    expect(sizes(exactSpots(near, 'beta'))).toEqual([3])
    expect(closeness(exactSpots(near, 'beta')[0]!)).toMatchObject({ standing: 30 })
  })
  it('splits them when one of these is further apart', () => {
    for (const other of [{ cast_xy: [31, 0], aim: degrees(0) }, { cast_xy: [0, 0], aim: degrees(2.5) }, { cast_xy: [0, 0], aim: degrees(0, 4) }] as Partial<AbilityUse>[]) {
      expect(sizes(exactSpots(uses('recon-bolt', [{ cast_xy: [0, 0], aim: degrees(0) }, other]), 'beta'))).toEqual([1, 1])
    }
  })
  it('ignores the direction of traps, except the Turret, and a missing one', () => {
    const turned: Partial<AbilityUse>[] = [{ cast_xy: [0, 0], aim: degrees(0) }, { cast_xy: [0, 0], aim: degrees(90) }]
    expect(sizes(exactSpots(uses('trapwire', turned), 'beta'))).toEqual([2])
    expect(exactSpots(uses('trapwire', turned), 'beta')[0]!.facing).toBeNull()
    expect(sizes(exactSpots(uses('turret', turned), 'beta'))).toEqual([1, 1])
    expect(sizes(exactSpots(uses('recon-bolt', [turned[0]!, { cast_xy: [0, 0], aim: null }]), 'beta'))).toEqual([2])
  })
  it('counts rounds, not uses, and keeps different abilities apart', () => {
    const twice = [...uses('trapwire', [{}]), ...uses('trapwire', [{}]), ...uses('spycam', [{}])]
    expect(sizes(exactSpots(twice, 'beta'))).toEqual([1, 1])
  })
  it('gives a weapon 1 meter, and never mixes players', () => {
    const held = weaponUses([
      hold(rounds[0]!, 'p1', { positions: [[0, 0, 0], [2, 100, 0]] }),
      hold(rounds[1]!, 'p2', { positions: [[0, 0, 0]] }),
      hold(rounds[2]!, 'p1', { positions: [[0, 0, 0]], had_at_start: false }),
    ])
    expect(exactSpots(held, 'beta').map((g) => g.uses.length)).toEqual([2, 1])
  })
  it('reads the angle from level, also when rounding made the aim too long', () => {
    expect(aimHeight(degrees(40, 29))).toBeCloseTo(29)
    expect(aimHeight([1, 0.03])).toBe(0)
  })
})

describe('landing spots', () => {
  const smoke = (x: number, y: number, ability = 'dark-cover') => uses(ability, [{ landing_estimate_xy: [x, y], cast_xy: [9000, 9000] }])
  it('joins close ones on the most used spot, whoever stood where', () => {
    const more = uses('dark-cover', [{ landing_estimate_xy: [800, 500] }, { landing_estimate_xy: [800, 500], cast_xy: [0, 0] }], 1)
    const groups = exactSpots([...smoke(500, 500), ...more], 'haven')
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ kind: 'smoke', xy: [800, 500], rounds: 3 })
  })
  it('keeps two doorways 7 m apart', () => {
    expect(exactSpots([...smoke(500, 500), ...smoke(1200, 500)], 'haven')).toHaveLength(2)
  })
  it('puts anything with a landing spot there, and the rest where the player was', () => {
    expect(exactSpots(uses('trapwire', [{}]), 'beta')[0]!.kind).toBe('spot')
    for (const ability of ['barrier-orb', 'snake-bite', 'recon-bolt']) {
      expect(exactSpots(uses(ability, [{ landing_estimate_xy: [500, 500] }]), 'beta')[0]).toMatchObject({ kind: 'smoke', xy: [500, 500] })
    }
  })
})

describe('areas', () => {
  it('adds up spots for one ability within 8 meters', () => {
    const at = (x: number, ability = 'nanoswarm') => uses(ability, [{ cast_xy: [x, 0] }, { cast_xy: [x, 0] }])
    const spots = exactSpots([...at(0), ...at(700), ...at(3000), ...at(0, 'trapwire')], 'beta')
    const found = areas(spots, 'beta')
    expect(found.map((g) => [g.kind, g.what, g.uses.length])).toEqual([['area', 'nanoswarm', 4], ['spot', 'nanoswarm', 2], ['spot', 'trapwire', 2]])
    expect(belongs(found[0]!, spots[0]!.uses[0]!, 'exact')).toBe(true)
  })
  it('finds everything in a circle', () => {
    const list = uses('trapwire', [{ cast_xy: [0, 0] }, { cast_xy: [400, 0] }, { cast_xy: [600, 0] }])
    expect(circle(list, [0, 0], 500, 'stood', 'beta')).toMatchObject({ rounds: 2 })
    expect(circle(list, [9000, 0], 500, 'stood', 'beta')).toBeNull()
  })
  it('moves a place in a wall onto the floor', () => {
    const walls: XY[][] = [[[0, 0], [1000, 0], [1000, 1000], [0, 1000]]]
    expect(onFloor(walls, [500, 500])).toBe(true)
    expect(toFloor(walls, [500, 500])).toEqual([500, 500])
    expect(onFloor(walls, toFloor(walls, [1100, 500]))).toBe(true)
  })
})

describe('times', () => {
  it('reads and writes links', () => {
    for (const text of ['0-20', '40+', 'setup', 'setup-15', '100+']) expect(rangeText(parseRange(text)!)).toBe(text)
    for (const text of ['', '3-20', '20-10', 'setup+', '10', '0-999', null]) expect(parseRange(text)).toBeNull()
    expect(rangeLabel({ from: 10, to: 35 })).toBe('0:10–0:35')
  })
  it('counts each round once per step, with setup first and everything late in the last one', () => {
    const at = (r: string, t: number) => ({ round: r, t })
    const steps = timeSteps(true)
    const found = roundsPerStep([at('a', -30), at('a', 1), at('a', 4.9), at('b', 2), at('b', 5), at('c', 130)], steps)
    expect([found[0], found[1], found[2], found.at(-1)]).toEqual([1, 2, 1, 1])
    expect(found).toHaveLength(steps.length)
  })
  it('gives the middle half, or says there is none', () => {
    expect(usualTime([5, 7, 9, 16, 80])).toBe('0:07–0:16')
    expect(usualTime([7.1, 7.8])).toBe('0:07')
    expect(usualTime([-20, -3, -50])).toBe('Setup')
    expect(usualTime([1, 2, 40, 50])).toBe('No set time')
    expect(usualArrival([{ round: 'a', t: 28 }, { round: 'a', t: 40 }, { round: 'b', t: 6 }, { round: 'c', t: 60 }])).toBe('From 0:28')
  })
})

describe('score', () => {
  const played = [true, false, false].map((won, i) => ({ ...rounds[i]!, won }))
  it('adds up the earlier rounds of the match', () => {
    const found = scores([...played, rounds[3]!])
    expect(rounds.slice(0, 4).map((r) => scoreText(found.get(r.round)))).toEqual(['Tied 0–0', 'Ahead 1–0', 'Tied 1–1', 'Behind 1–2'])
  })
  it('is unknown after a missing round', () => {
    const found = scores([played[0]!, played[2]!])
    expect(scoreText(found.get(rounds[2]!.round))).toBe('Score unknown')
  })
  it('counts use by score', () => {
    const found = byScore(new Set([rounds[1]!.round]), played, scores(played))
    expect(found.map((f) => [f.standing, f.share.part, f.share.whole])).toEqual([['Ahead', 1, 1], ['Tied', 0, 2], ['Behind', 0, 0]])
  })
})

describe('rounds with an agent', () => {
  it('uses the line-up, or who used something when players are chosen', () => {
    const list = [{ ...rounds[0]!, agents: ['sova', 'omen'] }, { ...rounds[1]!, agents: ['omen'] }]
    const played = agentsPlayed([use(list[0]!, 'p1', 'sova', 'recon-bolt')], list)
    expect(roundsWith('sova', null, list, played)).toHaveLength(1)
    expect(roundsWith('sova', ['p1'], list, played)).toHaveLength(2)
    expect(roundsWith('sova', ['p2'], list, played)).toHaveLength(0)
  })
})

describe('text on a map that zooms', () => {
  const area = { width: 400, height: 400 }
  const space = { taken: [], badges: [], area, floor: () => 1 }
  it('moves a letter off a badge', () => {
    const [letter] = placeLetters([{ name: 'A', x: 200, y: 200 }], 38, 60, { ...space, badges: [{ x: 200, y: 200, radius: 15 }] })
    expect(Math.hypot(letter!.x + letter!.width / 2 - 200, letter!.y + letter!.height / 2 - 200)).toBeGreaterThan(15)
  })
})

describe('rough guesses', () => {
  const thrown = (from: XY, extra: Partial<AbilityUse>, in_: (typeof rounds)[number]) => use(in_, 'p1', 'fade', 'haunt', { cast_xy: from, landing_estimate_xy: null, ...extra })

  it('are only used when asked for, and never replace an estimate', () => {
    const both = thrown([0, 0], { landing_estimate_xy: [900, 0], landing_guess_xy: [500, 0] }, rounds[0]!)
    const guess = thrown([0, 0], { landing_guess_xy: [500, 0] }, rounds[0]!)
    expect(abilityUses([guess])[0]).toMatchObject({ landing: null, rough: false })
    expect(abilityUses([guess, both], true)).toMatchObject([{ landing: [500, 0], rough: true }, { landing: [900, 0], rough: false }])
    expect(landsAway(abilityUses([guess], true)[0]!)).toBe(true)
  })

  it('mark a spot when most of its landings are guesses', () => {
    const spot = (guesses: number) =>
      exactSpots(abilityUses(rounds.slice(0, 3).map((r, i) => thrown([0, 0], i < guesses ? { landing_guess_xy: [500, 0] } : { landing_estimate_xy: [500, 0] }, r)), true), 'beta')[0]!
    expect([spot(3), spot(2), spot(1)].map(isRough)).toEqual([true, true, false])
  })

  it('gather throws from one place, and leave out single ones from elsewhere', () => {
    const from = (places: XY[]) => standsOf(abilityUses(places.map((p, i) => thrown(p, {}, rounds[i]!))), 300).map((s) => s.rounds)
    expect(from([[0, 0], [100, 0], [5000, 0]])).toEqual([2])
    expect(from([[0, 0], [5000, 0]])).toEqual([1, 1])
  })
})
