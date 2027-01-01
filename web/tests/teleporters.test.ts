import { describe, expect, it } from 'vitest'
import { CALLOUTS } from '../src/lib/callouts.ts'
import { distance } from '../src/lib/spots.ts'
import { arrowHead, teleportersOn } from '../src/lib/teleporters.ts'

describe('teleporters', () => {
  const nearest = (xy: [number, number]) => CALLOUTS.bind!.toSorted((a, b) => distance(a.xy, xy) - distance(b.xy, xy))[0]!.name
  it('go from A to B Exit and from B to A Exit', () => {
    expect(teleportersOn('bind').map(({ arrows }) => arrows.map(({ xy }) => nearest(xy)))).toEqual([['A Teleporter', 'B Exit'], ['B Teleporter', 'A Exit']])
  })
  it('are only on Bind', () => expect(teleportersOn('lotus')).toEqual([]))
  it('point the way the players go', () => expect(arrowHead({ xy: [0, 0], to: [0, -1] })[0]![1]).toBeLessThan(0))
})
