import { useState } from 'react'

/** What can be pinned. Each has its own list, shared by every page and team. */
export type PinKind = 'team' | 'map' | 'player' | 'agent' | 'ability'

const KEY = 'scouting.pins'

type Store = Pick<Storage, 'getItem' | 'setItem'>

const browserStore = (): Store | null => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function readAll(store: Store | null): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(store?.getItem(KEY) ?? '{}')
    return typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? { ...saved } : {}
  } catch {
    return {}
  }
}

export function readPins(kind: PinKind, store = browserStore()): string[] {
  const pins = readAll(store)[kind]
  return Array.isArray(pins) ? pins.filter((p) => typeof p === 'string') : []
}

export function savePins(kind: PinKind, pins: string[], store = browserStore()): void {
  try {
    store?.setItem(KEY, JSON.stringify({ ...readAll(store), [kind]: pins }))
  } catch {
    // Storage can be full or blocked. Pins then last until the page is closed.
  }
}

/** Pinned items first. Otherwise the order stays the same. */
export function pinnedFirst<T extends { value: string }>(items: T[], pins: string[]): T[] {
  const pinned = new Set(pins)
  return [...items.filter((i) => pinned.has(i.value)), ...items.filter((i) => !pinned.has(i.value))]
}

export function usePins(kind: PinKind | undefined) {
  const [pins, setPins] = useState(() => (kind ? readPins(kind) : []))
  const toggle = (value: string) => {
    if (!kind) return
    const next = pins.includes(value) ? pins.filter((p) => p !== value) : [...pins, value]
    setPins(next)
    savePins(kind, next)
  }
  return { pins, toggle }
}
