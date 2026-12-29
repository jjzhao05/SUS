import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join, sep } from 'node:path'
import type { Plugin } from 'vite'

const ALLOWED = /^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/

/** Relative file path for a request, or null when the request is not allowed. */
export function allowedPath(url: string): string | null {
  const [raw = ''] = url.split(/[?#]/)
  let path: string
  try {
    path = decodeURIComponent(raw)
  } catch {
    return null
  }
  return ALLOWED.test(path) ? path.slice(1) : null
}

/** Full path of the file, or null when it is missing or a link that leaves the folder. */
export async function findFile(root: string, relative: string): Promise<string | null> {
  try {
    const base = await realpath(root)
    const file = await realpath(join(base, relative))
    return file.startsWith(base + sep) && (await stat(file)).isFile() ? file : null
  } catch {
    return null
  }
}

/** Serves the exported match data at /data while the dev server runs. Never part of a build. */
export function matchData(root: string): Plugin {
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const fail = (status: number, message: string) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: message }))
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Read only')
    const relative = allowedPath(req.url ?? '')
    const file = relative && (await findFile(root, relative))
    if (!file) return fail(404, 'Not found')
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).on('error', () => res.destroy()).pipe(res)
  }
  return {
    name: 'match-data',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/data', (req, res) => void handle(req, res))
    },
  }
}
