import { useEffect, useId, useRef, useState } from 'react'
import type { MapCount } from '../lib/filters.ts'
import { count, readable } from '../lib/names.ts'

interface Props {
  maps: MapCount[]
  value: string
  onChange: (map: string) => void
}

/** The map in the top bar: a button that opens a list. The focus is on the list while it is open. */
export function MapMenu({ maps, value, onChange }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    if (!open) return
    list.current?.focus({ preventScroll: true })
    // Maps on the page stop some clicks from moving the focus, so this listens for the click itself.
    const outside = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setOpen(false)
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])
  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  function show() {
    setActive(Math.max(0, maps.findIndex((m) => m.map === value)))
    setOpen(true)
  }
  function close() {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }
  function choose(map: string) {
    close()
    if (map !== value) onChange(map)
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const last = maps.length - 1
    const to = { ArrowDown: active === last ? 0 : active + 1, ArrowUp: active === 0 ? last : active - 1, Home: 0, End: last }[event.key]
    if (to !== undefined) setActive(to)
    else if (event.key === 'Enter' || event.key === ' ') choose(maps[active]!.map)
    else if (event.key === 'Escape') close()
    else if (/^[a-z]$/i.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // A letter goes to the next map that starts with it.
      const order = [...maps.keys()].map((i) => (active + 1 + i) % maps.length)
      const found = order.find((i) => readable(maps[i]!.map).toLowerCase().startsWith(event.key.toLowerCase()))
      if (found !== undefined) setActive(found)
    } else return
    event.preventDefault()
  }

  return (
    <div
      className="map-menu"
      ref={box}
      onBlur={(e) => {
        if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={`Map: ${readable(value)}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
          e.preventDefault()
          show()
        }}
      >
        {readable(value)}
        <svg viewBox="0 0 12 8" aria-hidden="true">
          <path d="M2 2l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <ul ref={list} id={id} role="listbox" tabIndex={-1} aria-label="Map" aria-activedescendant={`${id}-${active}`} onKeyDown={onKeyDown}>
          {maps.map(({ map, matches }, i) => (
            <li
              key={map}
              id={`${id}-${i}`}
              role="option"
              aria-selected={map === value}
              data-active={i === active || undefined}
              onPointerMove={() => i !== active && setActive(i)}
              onClick={() => choose(map)}
            >
              <b>{readable(map)}</b>
              <small>{count(matches, 'match', 'matches')}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
