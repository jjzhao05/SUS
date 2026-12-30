import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { matchData } from './server/matchData.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const dataDir = fileURLToPath(new URL('../data/export', import.meta.url))

export default defineConfig({
  plugins: [react(), matchData(dataDir)],
  // There is no public folder, so nothing can be copied into the build by accident.
  publicDir: false,
  server: {
    // Local only: the match data is licensed and must not be reachable from the network.
    host: '127.0.0.1',
    fs: { strict: true, allow: [here] },
  },
  test: { include: ['tests/**/*.test.ts'] },
})
