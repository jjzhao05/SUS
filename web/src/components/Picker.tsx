import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { pinnedFirst, usePins, type PinKind } from '../lib/pins.ts'
import { AgentPicture } from './Agent.tsx'
import { searchByName } from '../lib/search.ts'

export interface PickerItem {
  value: string
  name: string
  /** A second line in the list. */
  detail?: string
  /** Agents whose pictures go before the name. */
  agents?: string[]
}

interface Props {
  label: string
  items: PickerItem[]
  value: string | null
  onChange: (value: string | null) => void
  /** Adds a first choice with this name that means null. */
  all?: string
  placeholder?: string
  disabled?: boolean
  /** Lets people search and pin. Leave it out for short, fixed lists. */
  pins?: PinKind
}

/** How long a finger has to stay on a choice to pin it, in milliseconds. */
const HOLD = 500

/** Every dropdown in the app: a text field with a list below it (the ARIA combobox pattern). */
export function Picker({ label, items, value, onChange, all, placeholder, disabled, pins: kind }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  /** Null while the field shows the chosen item instead of a search. */
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const { pins, toggle } = usePins(kind)
  const [news, setNews] = useState('')
  const list = useRef<HTMLUListElement>(null)
  /** After pinning with the keyboard, the highlight moves along with the choice. A mouse stays where it is. */
  const follow = useRef<string | null>(null)
  const press = useRef<{ timer?: ReturnType<typeof setTimeout>; pinned: boolean }>({ pinned: false })

  const first = useMemo((): PickerItem[] => (all === undefined ? [] : [{ value: '', name: all }]), [all])
  const found = useMemo(
    () => [...searchByName(first, query ?? ''), ...pinnedFirst(searchByName(items, query ?? ''), pins)],
    [first, items, query, pins],
  )
  const chosen = [...first, ...items].find((i) => i.value === (value ?? ''))
  const current = open ? found[active] : undefined
  const lastPinned = found.findLastIndex((i) => pins.includes(i.value))

  useEffect(() => {
    const box = list.current
    const item = box?.querySelector('[data-active]')
    if (!open || !box || !item) return
    // Only the list scrolls. scrollIntoView would move the whole page too.
    const [outer, inner] = [box.getBoundingClientRect(), item.getBoundingClientRect()]
    if (inner.top < outer.top) box.scrollTop -= outer.top - inner.top
    else if (inner.bottom > outer.bottom) box.scrollTop += inner.bottom - outer.bottom
  }, [open, active])
  useEffect(() => {
    if (follow.current === null) return
    setActive(Math.max(0, found.findIndex((i) => i.value === follow.current)))
    follow.current = null
  }, [found])
  useEffect(() => () => clearTimeout(press.current.timer), [])

  function show(search: string | null = null) {
    setQuery(search)
    setOpen(true)
    const order = [...first, ...pinnedFirst(items, pins)]
    setActive(search === null ? Math.max(0, order.findIndex((i) => i.value === (value ?? ''))) : 0)
  }
  function close() {
    clearTimeout(press.current.timer)
    setOpen(false)
    setQuery(null)
  }
  function choose(item: PickerItem) {
    onChange(item.value || null)
    close()
  }
  function pin(item: PickerItem) {
    if (!kind || !item.value) return
    setNews(`${item.name} ${pins.includes(item.value) ? 'unpinned' : 'pinned'}`)
    toggle(item.value)
  }
  /** Phones can report one long press both as a hold and as a right-click. It should pin once. */
  function pinOnce(item: PickerItem) {
    clearTimeout(press.current.timer)
    if (press.current.pinned) return
    press.current.pinned = true
    pin(item)
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    const last = found.length - 1
    const move = (to: number) => {
      event.preventDefault()
      if (open) setActive(Math.min(Math.max(to, 0), Math.max(last, 0)))
      else show()
    }
    switch (event.key) {
      case 'ArrowDown':
        return move(active === last ? 0 : active + 1)
      case 'ArrowUp':
        return move(active === 0 ? last : active - 1)
      case 'PageDown':
        return move(active + 8)
      case 'PageUp':
        return move(active - 8)
      case ' ':
      case 'Enter':
        // In a list with search, a space is part of the search.
        if (event.key === ' ' && kind) return
        event.preventDefault()
        if (!open) return show()
        if (!current) return
        if (!event.shiftKey) return choose(current)
        pin(current)
        follow.current = current.value
        return
      case 'Escape':
        if (open || query !== null) {
          event.preventDefault()
          close()
          const field = event.currentTarget
          if (kind) requestAnimationFrame(() => field.select())
        }
    }
  }

  return (
    <div className="field picker">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        readOnly={!kind}
        disabled={disabled}
        placeholder={placeholder}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete={kind ? 'list' : 'none'}
        aria-activedescendant={current ? `${id}-${active}` : undefined}
        aria-describedby={kind ? `${id}-help` : undefined}
        value={query ?? chosen?.name ?? ''}
        onChange={(e) => show(e.target.value)}
        onClick={(e) => {
          if (open) return kind ? undefined : close()
          show()
          // Typing should replace the chosen name. The browser moves the cursor after a click, so wait for that.
          const field = e.currentTarget
          if (kind) requestAnimationFrame(() => field.select())
        }}
        onFocus={(e) => kind && e.target.select()}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      {/* Keeps focus in the field, so a click is not lost to the blur handler. */}
      <div className="picker-menu" hidden={!open} onMouseDown={(e) => e.preventDefault()}>
        <ul id={`${id}-list`} ref={list} role="listbox" aria-label={label}>
          {open &&
            found.map((item, i) => {
              const pinned = pins.includes(item.value)
              return (
                <li
                  key={item.value}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={item === chosen}
                  data-active={i === active || undefined}
                  data-last-pinned={i === lastPinned || undefined}
                  onMouseMove={() => i !== active && setActive(i)}
                  onPointerDown={(e) => {
                    clearTimeout(press.current.timer)
                    press.current = { pinned: false }
                    if (e.pointerType !== 'mouse') press.current.timer = setTimeout(() => pinOnce(item), HOLD)
                  }}
                  onPointerUp={() => clearTimeout(press.current.timer)}
                  onPointerLeave={() => clearTimeout(press.current.timer)}
                  onPointerCancel={() => clearTimeout(press.current.timer)}
                  onContextMenu={(e) => {
                    if (!kind) return
                    e.preventDefault()
                    pinOnce(item)
                  }}
                  onClick={(e) => {
                    // The end of a long press is not a choice.
                    if (press.current.pinned) return
                    if ((e.target as Element).closest('.pin')) pin(item)
                    else choose(item)
                  }}
                >
                  {item.agents && (
                    <span className="picker-agents">
                      {item.agents.map((agent) => (
                        <AgentPicture key={agent} agent={agent} />
                      ))}
                    </span>
                  )}
                  <span className="picker-text">
                    <b>{item.name}</b>
                    {pinned && <span className="visually-hidden">, pinned</span>}
                    {item.detail && <small>{item.detail}</small>}
                  </span>
                  {kind && item.value && (
                    <span className="pin" data-on={pinned || undefined} title={pinned ? 'Unpin' : 'Pin to the top'}>
                      <svg viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M10 1.8l2.5 5.3 5.8.7-4.3 4 1.2 5.8-5.2-2.9-5.2 2.9L6 11.8l-4.3-4 5.8-.7z" />
                      </svg>
                    </span>
                  )}
                </li>
              )
            })}
          {open && found.length === 0 && (
            <li role="option" aria-disabled="true" aria-selected="false" className="picker-none">
              Nothing matches "{query}"
            </li>
          )}
        </ul>
      </div>
      {kind && (
        <>
          <span id={`${id}-help`} className="visually-hidden">
            Type to search. Press Shift and Enter to pin a choice.
          </span>
          <span className="visually-hidden" role="status">
            {news}
          </span>
        </>
      )}
    </div>
  )
}
