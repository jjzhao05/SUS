/**
 * Downloads the icon of every smoke and trap, and of the Operator, into src/assets/abilities,
 * so the app never loads them from another site. Run it again when a new agent comes out.
 * It makes them smaller with sips, which only macOS has. The icons belong to Riot Games.
 */
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { kindOf } from '../src/lib/abilities.ts'
import { iconFile } from '../src/lib/names.ts'

const API = 'https://valorant-api.com/v1'
/** More than twice the largest size on screen, so they stay sharp. */
const SIZE = '96'
/** The match data has other names for these. */
const RENAMED: Record<string, string> = { nebula: 'nebula-dissipate' }
const to = new URL('../src/assets/abilities/', import.meta.url)

async function list<T>(path: string): Promise<T[]> {
  const response = await fetch(`${API}/${path}`)
  if (!response.ok) throw new Error(`${path} answered with status ${response.status}.`)
  return ((await response.json()) as { data: T[] }).data
}

const agents = await list<{ abilities: { displayName: string; displayIcon: string | null }[] }>('agents?isPlayableCharacter=true')
const weapons = await list<{ displayName: string; killStreamIcon: string }>('weapons')

const icons = agents
  .flatMap((a) => a.abilities)
  .flatMap(({ displayName, displayIcon }): [string, string][] => {
    const name = displayName.trim().toLowerCase().replace(/[^a-z0-9']+/g, '-')
    const id = RENAMED[name] ?? name
    return displayIcon && ['smokes', 'traps'].includes(kindOf(id)) ? [[id, displayIcon]] : []
  })
const operator = weapons.find((w) => w.displayName === 'Operator')
if (!operator) throw new Error('The weapon list has no Operator.')
icons.push(['operator', operator.killStreamIcon])

await mkdir(to, { recursive: true })
for (const [id, url] of icons) {
  const icon = await fetch(url)
  if (!icon.ok || !icon.headers.get('content-type')?.startsWith('image/')) throw new Error(`No icon for ${id}.`)
  const file = new URL(`${iconFile(id)}.png`, to)
  await writeFile(file, new Uint8Array(await icon.arrayBuffer()))
  execFileSync('sips', ['-Z', SIZE, file.pathname], { stdio: 'ignore' })
}
console.log(`Saved ${icons.length} icons.`)
