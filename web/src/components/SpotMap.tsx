import {
  useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref,
} from 'react'
import { HEAT_STEP, PLAYER_HEAT } from '../config.ts'
import type { MapInfo, MapShapesFile, OperatorHit, XY } from '../data/types.ts'
import { CALLOUTS } from '../lib/callouts.ts'
import { createProjection, drawnArea } from '../lib/coords.ts'
import type { Group } from '../lib/exact.ts'
import { heatField } from '../lib/heat.ts'
import { overlap, placeLetters, placeNames, rasterFloor, touches, type Rect } from '../lib/labels.ts'
import type { Mark } from '../lib/marks.ts'
import { siteLetters } from '../lib/spots.ts'
import { AgentPicture } from './Agent.tsx'
import { Badge, heatCss, heatOf } from './Badge.tsx'
import { HitMark, PlainGrid, heatImage, heatRamp, useTextWidth } from './HabitMap.tsx'

export interface SpotMapHandle {
  /** Moves to a spot so that it can be studied. */
  show: (group: Group) => void
  /** Shows the whole map. */
  home: () => void
}

interface Props {
  ref: Ref<SpotMapHandle>
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  marks: Mark[]
  /** Exact spots and, for the zoomed-out map, the areas around them. Null shows only the heatmap. */
  spots: { exact: Group[]; areas: Group[] } | null
  open: Group | null
  /** What the pointer is on in the list. */
  pointed: Group | null
  hits: OperatorHit[]
  facing: [from: XY, to: XY][]
  description: string
  names: boolean
  onNames: (shown: boolean) => void
  /** What is around a place on the heatmap. */
  groupAt: (xy: XY) => Group | null
  onHover: (group: Group | null) => void
  onOpen: (group: Group | null) => void
  /** The short list for the spots below the pointer. */
  tip: (groups: Group[], touch: boolean) => ReactNode
}

/** Where the map is looking, in map units. A zoom of 1 shows all of it. */
interface View {
  zoom: number
  x: number
  y: number
}

const MAX_ZOOM = 40
/** From here on the exact spots show. Before that, the areas. */
const EXACT_FROM = 2.4
const AREAS_SHOWN = 12
/** A spot used in this many rounds gets a badge. */
const BADGE_ROUNDS = 3
const SPOT_ZOOM = 18
const FLY = 420
const MARGIN = 8
/** In a narrow map the buttons at the bottom would cover spots, so the map ends above them. */
const FOOT = 40
const NARROW = 560
const SCALES = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50]
/** Matches .map-place in the Habits part of styles.css. */
const NAME_FONT = "600 9.5px 'Inter'"
const NAME_STYLE = { lineHeight: 11, padX: 3, padY: 1 }
const TIP_WIDTH = 272
/** The floor as small squares, this many across. */
const FLOOR_WIDTH = 900

/** Badges that would touch, drawn as the first one with a count. Positions are in pixels. */
interface Pile {
  x: number
  y: number
  radius: number
  groups: Group[]
  /** The middle of the count, when there is one. */
  count?: { x: number; y: number }
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/** The map on the Habits page. It zooms, and shows each spot as a badge. */
export function SpotMap({
  ref, map, info, shapes, marks, spots, open, pointed, hits, facing, description, names, onNames, groupAt, onHover, onOpen, tip,
}: Props) {
  const clip = useId()
  const shape = shapes?.maps[map] ?? null
  const projection = useMemo(() => createProjection(drawnArea(info, shape, [])), [info, shape])
  const { width, height, toScreen, toGame, toPath } = projection
  const walls = useMemo(() => (shape ? toPath(shape.walls) : null), [shape, toPath])
  const boxes = useMemo(() => (shape ? toPath(shape.boxes) : null), [shape, toPath])
  const plants = useMemo(() => (shape ? toPath(shape.plants) : null), [shape, toPath])
  const field = useMemo(() => heatField(marks, projection, HEAT_STEP, PLAYER_HEAT.spread), [marks, projection])

  const stage = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [controls, setControls] = useState<Rect[]>([])
  useLayoutEffect(() => {
    const element = stage.current!
    const update = () => {
      const area = element.getBoundingClientRect()
      setSize({ width: element.clientWidth, height: element.clientHeight })
      setControls(
        [...element.querySelectorAll('.map-tool')].map((tool) => {
          const { left, top, width, height } = tool.getBoundingClientRect()
          // The scale gets longer and shorter with the zoom.
          return { x: left - area.left, y: top - area.top, width: tool.matches('.map-scale') ? 124 : width, height }
        }),
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // The newest view is also kept outside of React, because several wheel events can come between two renders.
  const [view, setView] = useState<View>({ zoom: 1, x: width / 2, y: height / 2 })
  const latest = useRef(view)
  const flight = useRef(0)
  const foot = size.width < NARROW ? FOOT : 0
  const fit = Math.min((size.width - 2 * MARGIN) / width, (size.height - foot - 2 * MARGIN) / height)
  const scaleAt = (zoom: number) => fit * zoom
  /** Keeps the map from being dragged out of sight. */
  function keep({ zoom: wanted, x, y }: View): View {
    const zoom = clamp(wanted, 1, MAX_ZOOM)
    const inside = (at: number, whole: number, room: number) => {
      const half = room / 2 / scaleAt(zoom)
      return whole <= 2 * half ? whole / 2 : clamp(at, half, whole - half)
    }
    return { zoom, x: inside(x, width, size.width), y: inside(y, height + foot / scaleAt(zoom), size.height) }
  }
  function look(next: View) {
    latest.current = next
    setView(next)
  }
  function flyTo(wanted: View) {
    cancelAnimationFrame(flight.current)
    const [from, to] = [latest.current, keep(wanted)]
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return look(to)
    const start = performance.now()
    const step = (now: number) => {
      const done = clamp((now - start) / FLY, 0, 1)
      const eased = 1 - (1 - done) ** 3
      const zoom = from.zoom * (to.zoom / from.zoom) ** eased
      // The place being zoomed into moves steadily on screen, instead of rushing off at first.
      const moved = Math.abs(to.zoom - from.zoom) < 0.01 ? eased : (1 / from.zoom - 1 / zoom) / (1 / from.zoom - 1 / to.zoom)
      look(keep({ zoom, x: from.x + (to.x - from.x) * moved, y: from.y + (to.y - from.y) * moved }))
      if (done < 1) flight.current = requestAnimationFrame(step)
    }
    flight.current = requestAnimationFrame(step)
  }
  useEffect(() => () => cancelAnimationFrame(flight.current), [])
  const { zoom, x: centerX, y: centerY } = size.width > 0 ? keep(view) : view
  const scale = scaleAt(zoom)

  const left = size.width / 2 - centerX * scale
  const top = size.height / 2 - centerY * scale
  /** From a game position to pixels in the stage. */
  const place = (xy: XY) => {
    const { x, y } = toScreen(xy)
    return { x: left + x * scale, y: top + y * scale }
  }
  const visible = ({ x, y }: { x: number; y: number }, room = 60) => x > -room && y > -room && x < size.width + room && y < size.height + room

  useImperativeHandle(ref, () => ({
    home: () => flyTo({ zoom: 1, x: width / 2, y: height / 2 }),
    show(group) {
      const middle = toScreen(group.xy)
      if (group.kind === 'circle') return
      if (group.kind !== 'smoke') return flyTo({ zoom: Math.max(latest.current.zoom, SPOT_ZOOM), ...middle })
      // Both ends of the smoke, without the few who stood unusually far away.
      const stood = group.uses.map((u) => toScreen(u.xy))
      const span = (values: number[], at: number) => {
        const sorted = values.toSorted((a, b) => a - b)
        const last = sorted.length - 1
        return [Math.min(sorted[Math.floor(last * 0.1)]!, at - 700), Math.max(sorted[Math.ceil(last * 0.9)]!, at + 700)] as const
      }
      const [x1, x2] = span(stood.map((p) => p.x), middle.x)
      const [y1, y2] = span(stood.map((p) => p.y), middle.y)
      const zoom = Math.min(4, (0.8 * size.width) / (x2 - x1) / fit, (0.75 * size.height) / (y2 - y1) / fit)
      flyTo({ zoom, x: (x1 + x2) / 2, y: (y1 + y2) / 2 })
    },
  }))

  // The heat is drawn again for each view, so its edges stay sharp.
  const canvas = useRef<HTMLCanvasElement>(null)
  const heat = useMemo(() => heatImage(field, heatRamp(document.documentElement)), [field])
  const clipPath = useMemo(() => (walls ? new Path2D(walls) : null), [walls])
  useLayoutEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context || size.width === 0) return
    const dense = window.devicePixelRatio || 1
    element.width = Math.round(size.width * dense)
    element.height = Math.round(size.height * dense)
    if (field.max === 0) return
    context.setTransform(scale * dense, 0, 0, scale * dense, left * dense, top * dense)
    if (clipPath) context.clip(clipPath, 'evenodd')
    context.imageSmoothingQuality = 'high'
    context.drawImage(heat, 0, 0, field.nx * HEAT_STEP, field.ny * HEAT_STEP)
  }, [heat, field, clipPath, size, scale, left, top])

  const near = zoom > EXACT_FROM
  const busiest = spots ? (near ? spots.exact : spots.areas)[0]?.rounds ?? 0 : 0
  const openSpot = open && open.kind !== 'circle' ? open : null
  const piles = useMemo(() => {
    const found: Pile[] = []
    if (!spots || size.width === 0) return found
    const shown = (near ? spots.exact : spots.areas.slice(0, AREAS_SHOWN)).filter((g) => g.rounds >= BADGE_ROUNDS)
    for (const group of shown) {
      // The open spot shows its uses instead.
      if (group === openSpot) continue
      const at = place(group.xy)
      const radius = 11 + 8 * Math.sqrt(group.rounds / busiest)
      const pile = found.find((p) => Math.hypot(p.x - at.x, p.y - at.y) < p.radius + radius + 2)
      if (pile) pile.groups.push(group)
      else found.push({ ...at, radius, groups: [group] })
    }
    const shownPiles = found.filter((p) => visible(p))
    for (const pile of shownPiles) if (pile.groups.length > 1) pile.count = freeCorner(pile, shownPiles, controls)
    return shownPiles
  }, [spots, near, openSpot, busiest, size, controls, scale, left, top, projection])
  const rare = near && spots && openSpot?.kind !== 'smoke' ? spots.exact.filter((g) => g.rounds < BADGE_ROUNDS && g !== openSpot) : []
  const faint = rare.map((group) => ({ ...place(group.xy), group })).filter((dot) => visible(dot, 4))

  const measure = useTextWidth(NAME_FONT)
  const floor = useMemo(() => {
    const k = FLOOR_WIDTH / width
    if (!shape) return null
    const rings = shape.walls.map((ring) => ring.map((xy): XY => [toScreen(xy).x * k, toScreen(xy).y * k]))
    return { k, ...rasterFloor(rings, FLOOR_WIDTH, height * k) }
  }, [shape, width, height, toScreen])
  const letters = useMemo(() => siteLetters(info, shape?.plants ?? [], map), [info, shape, map])
  const texts = useMemo(() => {
    if (size.width === 0) return { letters: [], names: [] }
    const onFloor = (rect: Rect) => {
      if (!floor) return 1
      const k = floor.k / scale
      const small = { x: (rect.x - left) * k, y: (rect.y - top) * k, width: rect.width * k, height: rect.height * k }
      // Zoomed in, a whole name can be smaller than the squares of the floor.
      return Math.min(small.width, small.height) < 12 ? Number(floor.has(small.x + small.width / 2, small.y + small.height / 2)) : floor.share(small)
    }
    const pills = piles.flatMap((p) => (p.count ? [countRect(p.count)] : []))
    const own = openSpot ? [{ ...place(openSpot.xy), radius: openSpot.kind === 'smoke' ? 19 : 48 }] : []
    const space = { badges: [...piles, ...own], area: size, floor: onFloor }
    const letterSize = width * scale < 430 ? 28 : 38
    const sites = placeLetters(
      letters.map(({ name, xy }) => ({ name, ...place(xy) })),
      letterSize,
      Math.max(44, width * scale * 0.075),
      { ...space, taken: [...controls, ...pills] },
    )
    const callouts = names ? (CALLOUTS[map] ?? []).map(({ name, xy }) => ({ name, ...place(xy) })) : []
    return { letters: sites.map((l) => ({ ...l, off: onFloor(l) < 0.8 })), names: placeNames(callouts, { ...NAME_STYLE, measure }, { ...space, taken: [...controls, ...pills, ...sites] }) }
  }, [piles, openSpot, size, controls, scale, left, top, floor, letters, names, map, measure, projection])

  /** What the pointer is on. */
  const [under, setUnder] = useState<(Pile & { touch: boolean }) | null>(null)
  function point(next: (Pile & { touch: boolean }) | null) {
    setUnder(next)
    onHover(next?.groups[0] ?? null)
  }
  const gameAt = (x: number, y: number) => toGame((x - left) / scale, (y - top) / scale)
  function pick(x: number, y: number): Pile | null {
    if (!spots) {
      const group = groupAt(gameAt(x, y))
      return group && { x, y, radius: group.radius * scale, groups: [group] }
    }
    const pile = piles.find((p) => Math.hypot(p.x - x, p.y - y) <= p.radius + 4)
    if (pile) return pile
    const closest = faint
      .map((dot) => ({ dot, away: Math.hypot(dot.x - x, dot.y - y) }))
      .filter(({ away }) => away < 8)
      .sort((a, b) => a.away - b.away)[0]?.dot
    return closest ? { x: closest.x, y: closest.y, radius: 5, groups: [closest.group] } : null
  }
  function choose(pile: Pile | null) {
    point(null)
    const first = pile?.groups[0]
    if (!pile || !first) {
      if (open) onOpen(null)
      return
    }
    const parts = pile.groups.flatMap((g) => (g.kind === 'area' ? g.parts : g))
    if (parts.length === 1 || zoom > MAX_ZOOM - 1) return onOpen(parts[0]!)
    // Zoom in until they come apart.
    onOpen(null)
    const at = parts.map((g) => toScreen(g.xy))
    const range = (values: number[]) => [Math.min(...values), Math.max(...values)] as const
    const [x1, x2] = range(at.map((p) => p.x))
    const [y1, y2] = range(at.map((p) => p.y))
    const closer = Math.min(width / (x2 - x1 + 60), height / (y2 - y1 + 60)) * 0.55
    flyTo({ zoom: Math.max(zoom * 1.8, 3, closer), x: (x1 + x2) / 2, y: (y1 + y2) / 2 })
  }

  const inStage = (event: { clientX: number; clientY: number }) => {
    const area = stage.current!.getBoundingClientRect()
    return { x: event.clientX - area.left, y: event.clientY - area.top }
  }
  /** Keeps what is at (x, y) in place while zooming. */
  function zoomAt(next: number, { x, y }: { x: number; y: number }) {
    cancelAnimationFrame(flight.current)
    const now = latest.current
    const to = clamp(next, 1, MAX_ZOOM)
    const k = 1 / scaleAt(now.zoom) - 1 / scaleAt(to)
    look(keep({ zoom: to, x: now.x + (x - size.width / 2) * k, y: now.y + (y - size.height / 2) * k }))
  }
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const moved = useRef(false)
  const [dragging, setDragging] = useState(false)

  const onWheel = useRef<(event: WheelEvent) => void>(null)
  onWheel.current = (event) => {
    // At the end of the zoom the page scrolls, where it can.
    if (event.deltaY > 0 && latest.current.zoom === 1) return
    event.preventDefault()
    point(null)
    zoomAt(latest.current.zoom * Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.03 : 0.002)), inStage(event))
  }
  useEffect(() => {
    const element = stage.current!
    const listener = (event: WheelEvent) => onWheel.current?.(event)
    // React's own wheel listener can't stop the page from scrolling.
    element.addEventListener('wheel', listener, { passive: false })
    return () => element.removeEventListener('wheel', listener)
  }, [])

  const isTool = (event: React.SyntheticEvent) => (event.target as Element).closest('.map-tool') !== null
  function onPointerDown(event: React.PointerEvent) {
    moved.current = false
    if (isTool(event) || event.button !== 0) return
    cancelAnimationFrame(flight.current)
    fingers.current.set(event.pointerId, inStage(event))
  }
  function onPointerMove(event: React.PointerEvent) {
    const at = inStage(event)
    const before = fingers.current.get(event.pointerId)
    if (!before) {
      if (event.pointerType !== 'mouse') return
      const found = isTool(event) ? null : pick(at.x, at.y)
      if (found || under) point(found && { ...found, touch: false })
      return
    }
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1]
    if (!other && (latest.current.zoom === 1 || (!moved.current && Math.hypot(at.x - before.x, at.y - before.y) < 5))) return
    if (!moved.current) {
      moved.current = true
      stage.current!.setPointerCapture(event.pointerId)
      setDragging(true)
      point(null)
    }
    fingers.current.set(event.pointerId, at)
    if (other) {
      const spread = Math.hypot(at.x - other.x, at.y - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y))
      zoomAt(latest.current.zoom * spread, { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 })
    } else {
      const now = latest.current
      look(keep({ ...now, x: now.x - (at.x - before.x) / scaleAt(now.zoom), y: now.y - (at.y - before.y) / scaleAt(now.zoom) }))
    }
  }
  function onPointerEnd(event: React.PointerEvent) {
    fingers.current.delete(event.pointerId)
    if (fingers.current.size === 0) setDragging(false)
  }
  function onClick(event: React.MouseEvent) {
    if (moved.current || isTool(event)) return
    const { x, y } = inStage(event)
    const found = pick(x, y)
    const touch = (event.nativeEvent as PointerEvent).pointerType === 'touch'
    // A finger can't hover, so the first tap shows the list and the second one opens it.
    const again = found && under && Math.hypot(found.x - under.x, found.y - under.y) < 30
    if (touch && found && !again) point({ ...found, touch })
    else choose(found)
  }
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.target !== event.currentTarget) return
    const step = 80 / scale
    const { x, y } = latest.current
    const act: Record<string, () => void> = {
      ArrowLeft: () => look(keep({ zoom, x: x - step, y })),
      ArrowRight: () => look(keep({ zoom, x: x + step, y })),
      ArrowUp: () => look(keep({ zoom, x, y: y - step })),
      ArrowDown: () => look(keep({ zoom, x, y: y + step })),
      '+': () => flyTo({ zoom: zoom * 1.7, x, y }),
      '=': () => flyTo({ zoom: zoom * 1.7, x, y }),
      '-': () => flyTo({ zoom: zoom / 1.7, x, y }),
      Escape: () => open && onOpen(null),
    }
    const run = act[event.key]
    if (!run || (zoom === 1 && event.key.startsWith('Arrow'))) return
    event.preventDefault()
    cancelAnimationFrame(flight.current)
    run()
  }

  const meters = SCALES.find((m) => m * 100 * scale >= 44) ?? SCALES.at(-1)!
  const moveMap = `translate(${left} ${top}) scale(${scale})`
  const ring = under ? { ...under, radius: spots ? under.radius + 5 : under.radius } : pointed && zoomRing(pointed)
  function zoomRing(group: Group) {
    return { ...place(group.xy), radius: group.kind === 'circle' ? group.radius * scale : Math.max(group.radius * scale, 24) }
  }

  return (
    <div
      ref={stage}
      className="stage"
      data-zoomed={zoom > 1 || undefined}
      data-dragging={dragging || undefined}
      role="group"
      tabIndex={0}
      aria-label={description}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse' && under) point(null)
      }}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <svg aria-hidden="true">
        <g transform={moveMap}>
          {!walls && <PlainGrid width={width} height={height} />}
          {walls && <path className="map-floor" d={walls} fillRule="evenodd" />}
          {plants && <path className="map-plants" d={plants} fillRule="evenodd" />}
        </g>
      </svg>
      <canvas ref={canvas} aria-hidden="true" data-soft={spots ? (openSpot ? 'open' : 'below') : undefined} />
      <svg aria-hidden="true">
        <defs>
          {walls && (
            <clipPath id={clip}>
              <path d={walls} clipRule="evenodd" transform={moveMap} />
            </clipPath>
          )}
          {piles.map((pile, i) => {
            const heat = heatOf(pile.groups[0]!.rounds, busiest)
            const edge = heatCss(Math.min(0.58, heat))
            return (
              <radialGradient key={i} id={`${clip}-${i}`}>
                <stop offset="0" stopColor={heatCss(heat)} stopOpacity={openSpot ? 0.25 : 0.95} />
                <stop offset="0.45" stopColor={edge} stopOpacity={openSpot ? 0.15 : 0.8} />
                <stop offset="1" stopColor={edge} stopOpacity="0" />
              </radialGradient>
            )
          })}
        </defs>
        <g transform={moveMap}>
          {boxes && <path className="map-boxes" d={boxes} />}
          {walls && <path className="map-walls" d={walls} />}
          {facing.length > 0 && <Lines lines={facing.map((line) => line.map(toScreen))} />}
          {hits.length > 0 && <Lines lines={hits.flatMap((h) => (h.target_xy ? [[toScreen(h.xy), toScreen(h.target_xy)]] : []))} />}
        </g>
        <g clipPath={walls ? `url(#${clip})` : undefined}>
          {piles.map((pile, i) => (
            <circle key={i} cx={pile.x} cy={pile.y} r={pile.radius * 2.3} fill={`url(#${clip}-${i})`} />
          ))}
        </g>
        {faint.map((dot, i) => (
          <circle key={i} className="spot-rare" cx={dot.x} cy={dot.y} r="3" />
        ))}
        {open?.kind === 'circle' && <circle className="spot-ring" cx={place(open.xy).x} cy={place(open.xy).y} r={open.radius * scale} />}
        {openSpot?.kind === 'smoke' && <Smoke group={openSpot} at={place(openSpot.xy)} radius={openSpot.radius * scale} stood={openSpot.uses.map((u) => place(u.xy))} />}
        {openSpot && openSpot.kind !== 'smoke' && openSpot.uses.map((u, i) => <circle key={i} className="spot-use" cx={place(u.xy).x} cy={place(u.xy).y} r="3.5" />)}
        {ring && <circle className="spot-ring" data-hover="" cx={ring.x} cy={ring.y} r={ring.radius} />}
      </svg>
      <div className="stage-marks">
        {hits.map((hit, i) => (
          <HitMark key={i} kind="shooter" style={at(place(hit.xy))} />
        ))}
        {hits.map((hit, i) => hit.target_xy && <HitMark key={i} kind={hit.kill ? 'death' : 'hit'} style={at(place(hit.target_xy))} />)}
        {piles.map((pile, i) => {
          const [first] = pile.groups as [Group]
          return (
            <button
              key={`${first.kind}${first.what}${first.xy}${first.uses[0]!.round}`}
              type="button"
              className="spot-button"
              data-dim={openSpot ? '' : undefined}
              // The busiest is on top, and the first one the Tab key reaches.
              style={{ ...at(pile), zIndex: 1 + piles.length - i }}
              aria-label={`${pile.groups.length > 1 ? `${pile.groups.length} spots at ` : ''}${first.place}, ${first.rounds} rounds`}
              onFocus={(e) => e.target.matches(':focus-visible') && point({ ...pile, touch: false })}
              onBlur={() => point(null)}
              onClick={(e) => {
                e.stopPropagation()
                choose(pile)
              }}
            >
              <Badge group={first} radius={pile.radius} heat={heatOf(first.rounds, busiest)} />
              {pile.count && (
                <span className="spot-more" style={at({ x: pile.count.x - pile.x + pile.radius, y: pile.count.y - pile.y + pile.radius })}>
                  +{pile.groups.length - 1}
                </span>
              )}
            </button>
          )
        })}
        {openSpot?.kind === 'smoke' && (
          <span className="spot-button" style={at(place(openSpot.xy))}>
            <Badge group={openSpot} radius={19} heat={heatOf(openSpot.rounds, spots?.exact[0]?.rounds ?? 0)} />
          </span>
        )}
        {openSpot?.facing && <FacingMark group={openSpot} facing={openSpot.facing} at={place(openSpot.xy)} radius={openSpot.radius * scale} />}
        {texts.letters.map((l) => (
          <span key={l.lines[0]} className="map-site" data-off={l.off || undefined} style={{ left: l.x + l.width / 2, top: l.y + l.height / 2, fontSize: l.height }} aria-hidden="true">
            {l.lines[0]}
          </span>
        ))}
        {texts.names.map((l) => (
          <span key={l.lines.join(' ')} className="map-place" style={{ left: l.x + l.width / 2, top: l.y + l.height / 2, width: l.width, height: l.height }}>
            {l.lines.join('\n')}
          </span>
        ))}
      </div>

      <div className="map-tool map-zoom">
        <button type="button" aria-label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => flyTo({ ...latest.current, zoom: zoom * 1.7 })}>
          +
        </button>
        <button type="button" aria-label="Zoom out" disabled={zoom === 1} onClick={() => flyTo({ ...latest.current, zoom: zoom / 1.7 })}>
          −
        </button>
        <button type="button" aria-label="Show the whole map" title="Show the whole map" disabled={zoom === 1} onClick={() => flyTo({ zoom: 1, x: 0, y: 0 })}>
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M8.5 1.5h4v4M12.5 1.5l-4.5 4.5M5.5 12.5h-4v-4M1.5 12.5 6 8" />
          </svg>
        </button>
      </div>
      <div className="map-tool map-scale">
        <i style={{ width: meters * 100 * scale }} />
        {meters < 1 ? `${meters * 100} cm` : `${meters} m`}
      </div>
      <label className="map-tool map-names check">
        <input type="checkbox" checked={names} onChange={(e) => onNames(e.target.checked)} />
        Show location names
      </label>
      {under && (
        <Tip at={under} size={size} gap={under.radius + (spots ? 20 : 12)}>
          {tip(under.groups, under.touch)}
        </Tip>
      )}
    </div>
  )
}

const at = ({ x, y }: { x: number; y: number }) => ({ left: x, top: y })

const countRect = ({ x, y }: { x: number; y: number }): Rect => ({ x: x - 12, y: y - 9, width: 24, height: 18 })

/** The corner of a badge where its count covers no other badge, count or button, or else the top right. */
function freeCorner({ x, y, radius }: Pile, piles: Pile[], controls: Rect[]) {
  const corners = [[0.8, -0.8], [-0.8, -0.8], [0.8, 0.8], [-0.8, 0.8], [0, -1], [0, 1], [-1, 0], [1, 0]].map(([dx, dy]) => ({ x: x + dx! * radius, y: y + dy! * radius }))
  const clear = corners.filter((corner) => !controls.some((tool) => overlap(tool, countRect(corner)) > 0))
  const free = clear.find(
    (corner) =>
      !piles.some((p) => (p.x !== x || p.y !== y) && (touches(countRect(corner), p) || (p.count && overlap(countRect(p.count), countRect(corner)) > 0))),
  )
  return free ?? clear[0] ?? corners[0]!
}

interface TipProps {
  at: { x: number; y: number }
  size: { width: number; height: number }
  /** From the middle of the spot, so the note never covers it. */
  gap: number
  children: ReactNode
}

/** A note beside the pointer, on the side with room. */
function Tip({ at: { x, y }, size, gap, children }: TipProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [tall, setTall] = useState(0)
  useLayoutEffect(() => setTall(ref.current!.offsetHeight), [children])
  const left = x + gap + TIP_WIDTH <= size.width - 8 ? x + gap : Math.max(8, x - gap - TIP_WIDTH)
  // Without room on either side it goes above or below the spot.
  const beside = left >= x + gap || left + TIP_WIDTH <= x - gap
  const top = beside ? y - tall / 2 : y > size.height / 2 ? y - gap - tall : y + gap
  return (
    <div ref={ref} className="stage-tip" role="status" style={{ left, top: Math.max(8, Math.min(top, size.height - tall - 8)) }}>
      {children}
    </div>
  )
}

function Lines({ lines }: { lines: { x: number; y: number }[][] }) {
  const path = lines.map(([from, to]) => `M${from!.x} ${from!.y}L${to!.x} ${to!.y}`).join('')
  return (
    <g className="map-shot">
      <path d={path} />
      <path d={path} />
    </g>
  )
}

interface SmokeProps {
  group: Group
  at: { x: number; y: number }
  radius: number
  stood: { x: number; y: number }[]
}

/** Where a smoke lands, and a line from every place it was thrown from. */
function Smoke({ group, at, radius, stood }: SmokeProps) {
  return (
    <>
      <circle className="smoke-land" cx={at.x} cy={at.y} r={radius} />
      {stood.map(({ x, y }, i) => {
        const [dx, dy] = [at.x - x, at.y - y]
        return (
          <path
            key={i}
            className="smoke-line"
            // Many lines on top of each other would hide the map.
            strokeOpacity={Math.min(0.5, 0.12 + 6 / group.uses.length)}
            d={`M${x} ${y}Q${x + dx / 2 - dy * 0.15} ${y + dy / 2 + dx * 0.15} ${at.x} ${at.y}`}
          />
        )
      })}
      {stood.map(({ x, y }, i) => (
        <circle key={i} className="spot-use" cx={x} cy={y} r="3.5" />
      ))}
    </>
  )
}

/** Like a player on the game's minimap: a pointer on the side they face. The head goes behind, so it never covers the dots. */
function FacingMark({ group, facing: [x, y], at: middle, radius }: { group: Group; facing: XY; at: { x: number; y: number }; radius: number }) {
  // Screen right is game y and screen up is game x.
  const angle = Math.atan2(-x, y)
  const behind = radius + 17
  const reach = radius + 24
  return (
    <>
      <svg className="facing-mark" style={{ ...at(middle), width: 2 * reach, height: 2 * reach }} viewBox={`${-reach} ${-reach} ${2 * reach} ${2 * reach}`} aria-hidden="true">
        <circle className="spot-ring" r={radius} />
        <path transform={`rotate(${(angle * 180) / Math.PI})`} d={`M${radius + 4}-10 ${radius + 19} 0 ${radius + 4} 10Z`} />
      </svg>
      <span className="facing-head" style={at({ x: middle.x - Math.cos(angle) * behind, y: middle.y - Math.sin(angle) * behind })}>
        <AgentPicture agent={group.uses[0]!.agent} size={24} />
      </span>
    </>
  )
}
