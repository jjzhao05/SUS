/**
 * Downloads one picture per agent into src/assets/agents, so the app never loads them from another site.
 * Run it again when a new agent comes out. It makes them smaller with sips, which only macOS has.
 * The pictures belong to Riot Games.
 */
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { agentFile } from '../src/lib/names.ts'

const LIST = 'https://valorant-api.com/v1/agents?isPlayableCharacter=true'
/** Twice the largest size on screen, so they stay sharp. */
const SIZE = '128'
const to = new URL('../src/assets/agents/', import.meta.url)

const response = await fetch(LIST)
if (!response.ok) throw new Error(`The agent list answered with status ${response.status}.`)
const { data } = (await response.json()) as { data: { displayName: string; displayIcon: string }[] }

await mkdir(to, { recursive: true })
for (const { displayName, displayIcon } of data) {
  const picture = await fetch(displayIcon)
  if (!picture.ok || !picture.headers.get('content-type')?.startsWith('image/')) throw new Error(`No picture for ${displayName}.`)
  const file = new URL(`${agentFile(displayName)}.png`, to)
  await writeFile(file, new Uint8Array(await picture.arrayBuffer()))
  execFileSync('sips', ['-Z', SIZE, file.pathname], { stdio: 'ignore' })
}
console.log(`Saved ${data.length} agent pictures.`)
