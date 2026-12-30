import { useCallback, useEffect, useState } from 'react'

export type Resource<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; error: unknown; retry: () => void }

type Settled<T> = { request: string } & ({ data: T } | { error: unknown })

/** Loads whenever `key` changes; a null key means there is nothing to load. Pass a stable `loader`. */
export function useResource<T>(key: string | null, loader: (key: string) => Promise<T>): Resource<T> {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const request = `${attempt}:${key}`

  useEffect(() => {
    if (key === null) return
    let current = true
    loader(key).then(
      (data) => current && setSettled({ request, data }),
      (error: unknown) => current && setSettled({ request, error }),
    )
    return () => {
      current = false
    }
  }, [key, loader, request])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  if (key === null) return { status: 'idle' }
  if (settled?.request !== request) return { status: 'loading' }
  return 'data' in settled ? { status: 'ready', data: settled.data } : { status: 'error', error: settled.error, retry }
}
