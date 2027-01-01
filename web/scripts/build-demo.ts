/**
 * Builds data/demo: the app and its data in one folder that any static host can serve.
 * It only holds files made by our own scripts, never GRID's match files. The folder is in data/, which git ignores.
 * Data is compressed, because a team file can reach 6 MB. The app unpacks it (see src/data/source.ts).
 */
import { execFileSync } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

const root = new URL('../', import.meta.url)
const from = new URL('../../data/export/', import.meta.url)
const to = new URL('../../data/demo/', import.meta.url)

/** Everything the app loads. Anything else in data/export stays here. */
const SINGLE = ['teams.json', 'maps.json', 'map-shapes.json', 'operator-targets.json', 'rounds.json']
const FOLDERS = ['habits', 'extras', 'league', 'rounds', 'tracks', 'odds']

const files = [...SINGLE]
for (const folder of FOLDERS) {
  const names = await readdir(new URL(`${folder}/`, from)).catch(() => [])
  files.push(...names.filter((n) => n.endsWith('.json')).map((n) => `${folder}/${n}`))
}

execFileSync('npx', ['vite', 'build', '--mode', 'demo', '--outDir', to.pathname, '--emptyOutDir', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' })
for (const folder of ['', ...FOLDERS]) await mkdir(new URL(`data/${folder}`, to), { recursive: true })

let size = 0
for (const file of files) {
  const content = JSON.parse(await readFile(new URL(file, from), 'utf8').catch(() => {
    throw new Error(`${file} is missing. See web/README.md.`)
  }))
  // Replays and What's next only use the landing estimates of attackers.
  if (file.startsWith('habits/')) for (const use of content.abilities) if (use.side !== 'attack' || !use.landing_estimate_xy) delete use.landing_estimate_xy
  const packed = gzipSync(JSON.stringify(content), { level: 9 })
  size += packed.length
  await writeFile(new URL(`data/${file}.bin`, to), packed)
}
// Links such as /habits open the app. Missing data files must stay missing.
await writeFile(new URL('vercel.json', to), JSON.stringify({ rewrites: [{ source: '/((?!data/|assets/).*)', destination: '/index.html' }] }))
console.log(`Wrote ${files.length} data files (${Math.round(size / 1e6)} MB) and the app to data/demo. Nothing was uploaded.`)
