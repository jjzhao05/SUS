import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { allowedPath, findFile } from '../server/matchData.ts'
import { readable } from '../src/lib/names.ts'
import { DEFAULTS, parseParams, toSearch } from '../src/lib/params.ts'
import { clearRecent, readRecent, saveRecent } from '../src/lib/recent.ts'
import { pinnedFirst, readPins, savePins } from '../src/lib/pins.ts'
import { searchByName } from '../src/lib/search.ts'

describe('data server', () => {
  let root = ''
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'match-data-'))
    await mkdir(join(root, 'data'))
    await writeFile(join(root, 'data', 'ok.json'), '{}')
    await writeFile(join(root, 'secret.json'), '{}')
    await symlink(join(root, 'secret.json'), join(root, 'data', 'link.json'))
  })
  afterAll(() => rm(root, { recursive: true }))

  it.each([
    '/../secret.json',
    '/%2e%2e/secret.json',
    '/%2e%2e%2fsecret.json',
    '/..%5csecret.json',
    '//etc/passwd.json',
    '/ok.txt',
    '/ok.json%00.txt',
    '/%zz.json',
    '/.env.json',
    '/',
  ])('blocks %s', (url) => expect(allowedPath(url)).toBeNull())

  it('finds real files only, and no links out of the folder', async () => {
    const data = join(root, 'data')
    expect(allowedPath('/habits/79.json?x=1')).toBe('habits/79.json')
    expect(await findFile(data, 'ok.json')).toMatch(/ok\.json$/)
    expect(await findFile(data, 'missing.json')).toBeNull()
    expect(await findFile(data, 'link.json')).toBeNull()
  })
})

describe('report links', () => {
  it('survives a round trip', () => {
    const params = { ...DEFAULTS, team: '12', map: 'beta', side: 'attack' as const, agent: 'kay/o', ability: "hunter's-fury" }
    expect(parseParams(new URLSearchParams(toSearch(params)))).toEqual(params)
  })
  it('replaces invalid values with safe ones', () => {
    const bad = new URLSearchParams('team=../x&map=<b>&matches=99&side=up&view=zzz&spots=1&player=%00&hits=yes')
    expect(parseParams(bad)).toEqual(DEFAULTS)
  })
})

describe('recent reports', () => {
  const memory = () => {
    const items = new Map<string, string>()
    return {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    }
  }
  const report = (team: string) => ({ ...DEFAULTS, team, map: 'beta' })

  it('keeps the newest first, without repeats', () => {
    const store = memory()
    for (const team of ['1', '2', '3', '4', '5', '3']) saveRecent(report(team), `Team ${team}`, new Date(0), store)
    expect(readRecent(store).map((r) => r.teamName)).toEqual(['Team 3', 'Team 5', 'Team 4', 'Team 2'])
    clearRecent(store)
    expect(readRecent(store)).toEqual([])
  })
  it('lists a team and map once, with the filters used last', () => {
    const store = memory()
    saveRecent(report('1'), 'Team 1', new Date(0), store)
    saveRecent({ ...report('1'), map: 'alpha' }, 'Team 1', new Date(0), store)
    saveRecent({ ...report('1'), matches: 'all' }, 'Team 1', new Date(0), store)
    expect(readRecent(store).map((r) => parseParams(new URLSearchParams(r.search)))).toMatchObject([
      { map: 'beta', matches: 'all' },
      { map: 'alpha' },
    ])
  })
  it('ignores damaged storage', () => {
    const store = memory()
    for (const bad of ['{', '{}', '[1,{"teamName":"x"}]']) {
      store.setItem('scouting.recent-reports', bad)
      expect(readRecent(store)).toEqual([])
    }
  })
})

describe('names', () => {
  it.each([
    ['dark-cover', 'Dark Cover'],
    ['from-the-shadows', 'From the Shadows'],
    ["hunter's-fury", "Hunter's Fury"],
    ['kay/o', 'KAY/O'],
  ])('%s is %s', (id, name) => expect(readable(id)).toBe(name))

  it('finds teams without accents, best matches first', () => {
    const team = (name: string) => ({ team: name, name, series: 1, rounds: 1, maps: [], last_played: '2020-01-01' })
    const teams = [team('The Áces'), team('Áces')]
    expect(searchByName(teams, 'aces').map((t) => t.name)).toEqual(['Áces', 'The Áces'])
  })
})

describe('pins', () => {
  const store = () => {
    const saved = new Map<string, string>()
    return { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) }
  }
  it('puts pinned choices first and keeps the rest in order', () => {
    const items = ['a', 'b', 'c', 'd'].map((value) => ({ value }))
    expect(pinnedFirst(items, ['d', 'b', 'gone']).map((i) => i.value)).toEqual(['b', 'd', 'a', 'c'])
  })
  it('keeps each kind apart and survives damaged storage', () => {
    const s = store()
    savePins('player', ['p1', 'p2'], s)
    savePins('team', ['t1'], s)
    expect([readPins('player', s), readPins('team', s), readPins('map', s)]).toEqual([['p1', 'p2'], ['t1'], []])
    s.setItem('scouting.pins', '{"team": "x", "map": [1, "ok"]')
    expect(readPins('team', s)).toEqual([])
    s.setItem('scouting.pins', '{"team": "x", "map": [1, "ok"]}')
    expect([readPins('team', s), readPins('map', s)]).toEqual([[], ['ok']])
  })
})
