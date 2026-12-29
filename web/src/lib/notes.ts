import { useState } from 'react'

const KEY = 'scouting.notes'

function readAll(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '{}')
    return typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** A coach's own notes for one opponent and map. They stay in this browser. */
export function useNotes(about: string): [notes: string, change: (text: string) => void] {
  const [notes, setNotes] = useState(() => {
    const saved = readAll()[about]
    return typeof saved === 'string' ? saved : ''
  })
  const change = (text: string) => {
    setNotes(text)
    try {
      const { [about]: _, ...others } = readAll()
      window.localStorage.setItem(KEY, JSON.stringify(text ? { ...others, [about]: text } : others))
    } catch {
      // Storage can be full or blocked. The notes still show and print.
    }
  }
  return [notes, change]
}
