import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { HOME_HEAT, HOME_ROUND } from '../config.ts'
import type { MapInfo, MapShape, Replay, XY } from '../data/types.ts'
import { siteEntry } from '../lib/clip.ts'
import { contour } from '../lib/contour.ts'
import { createProjection, drawnArea } from '../lib/coords.ts'
import { heatColor, heatField } from '../lib/heat.ts'
import type { HomeView, PinType, Site } from '../lib/home.ts'
import { pathsOf, placeAt } from '../lib/motion.ts'
import { badgeShown, pickBadges } from '../lib/badges.ts'
import { percent } from '../lib/stats.ts'
import { createRouter } from '../lib/route.ts'
import { stopAt } from '../lib/scene.ts'
import { AbilityIcon } from './AbilityIcon.tsx'
import { agentUrl } from './Agent.tsx'
import { Badge } from './Badge.tsx'
import { heatRamp } from './mapParts.tsx'

interface Props {
  info: MapInfo | null
  shape: MapShape | null
  /** Null while it loads. The map then keeps what it showed. */
  view: HomeView | null
  replay: Replay | null
  description: string
  /** Says what the map shows. It stands right below the map at the top of the page. */
  caption: ReactNode
  /** What opens under each label on the map. */
  tip: (type: PinType) => { title: string; text: string; link: ReactNode }
  /** The hero and the panels. Each panel sits in an element with `data-stop`. */
  children: ReactNode
}

type Point = { x: number; y: number }

const COLORS = {
  grid: 'rgba(124,196,245,.10)',
  floor: '#1D3F60',
  wall: '#9ADBFF',
  box: '#5C9CC9',
  zone: '#2D6590',
  white: '#FFFFFF',
  ink: '#0B1520',
  sky: '#7CC4F5',
  quiet: '#60809E',
  coral: '#F56B6B',
}
const FONT = 'Inter, system-ui, sans-serif'
/** The drawings on the map are sized for a map this wide. */
const DRAWN_FOR = 920
/** Below this many pixels the map goes above the text instead of beside it. */
const NARROW = 820
/** Lines of equal heat, from quiet to busy. */
const BANDS = Array.from({ length: 26 }, (_, i) => 0.08 + i * 0.035)
/** A site without a recorded plant zone gets a square this far in each direction. */
const ZONE = 700
const TRAIL_STEP = 0.1
/** Farther than anyone moves in one step, in game units. */
const TRAIL_JUMP = 150
/** Above 1, so only the busy places stand out from this far away. Habits shows the quiet ones too. */
const HEAT_CURVE = 1.4
/** The height of the header that lies over the map. */
const HEADER = 56
/** The height of the line below the map. */
const CAPTION = 28
/** From the map to the line below it. */
const CAPTION_GAP = 8
/** From the form to that line, when they stand side by side. */
const CARD_GAP = 24
/** Free space around the map, next to the text and the edges. */
const ROOM = { wide: 32, narrow: 12 }
/** The closest view, when the heatmap has the whole screen. */
const CLOSE = 1.55
/** The maps with the percentages and the numbers start a pause this much smaller, and grow to their full size by its end. */
const SMALLER = 0.9
/** The stops, counted from the top of the page. */
const HABITS = 1
const ODDS = 2
const NUMBERS = 4
/** The badges from Habits: how many at most, how much larger than there, and how far they drop into place. */
const BADGES = { most: 8, size: 1.5, drop: 10 }
/** The way between two boxes, as shares of it: what leaves, how the map moves, and what comes. All is done before the next box stops. */
const WAY = { leave: [0, 0.4], move: [0.08, 0.92], come: [0.45, 0.92] } as const

/** How far from its pause a box is fully there, and how far it is gone, in screens. The next one is 1.5 screens away. */
const BOX = { full: 0.35, gone: 0.7 }

const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v))
const mix = (a: number, b: number, part: number) => a + (b - a) * part
const within = (part: number, [from, to]: readonly [number, number]) => clamp((part - from) / (to - from))

/** One camera position, and how visible each layer is. */
interface Scene {
  zoom: number
  /** The place on the map in the middle of the view. */
  x: number
  y: number
  /** Where on the screen that place is, as a share of its size. */
  left: number
  top: number
  heat: number
  pins: number
  odds: number
  play: number
  plan: number
  /** The percentages and the numbers come one after another. At 1 all of them are there. */
  come: number
  /** How much of the round's short part has played, from 0 to 1. */
  clip: number
}

/** A part of the screen in pixels. */
interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** Everything that stays the same from frame to frame, in map units with the y axis pointing down. */
function prepare(info: MapInfo, shape: MapShape | null, view: HomeView, ramp: [number, number, number][]) {
  const projection = createProjection(drawnArea(info, shape, []))
  const { toScreen, toPath } = projection
  const floor = shape?.walls.flat().map(toScreen) ?? [{ x: 0, y: 0 }, { x: projection.width, y: projection.height }]
  const [xs, ys] = [floor.map((p) => p.x), floor.map((p) => p.y)]
  const [left, top, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]

  const path = (rings: Point[][]) => new Path2D(rings.map((ring) => `M${ring.map(({ x, y }) => `${x} ${y}`).join('L')}Z`).join(''))
  const field = heatField(view.heat, projection, HOME_HEAT.step, HOME_HEAT.spread)
  const shares = Array.from(field.values, (v, i) => {
    const [x, y] = [i % field.nx, Math.floor(i / field.nx)]
    const edge = x === 0 || y === 0 || x === field.nx - 1 || y === field.ny - 1
    return edge || field.max === 0 ? 0 : (v / field.max) ** HEAT_CURVE
  })
  const busiest = field.values.indexOf(field.max)
  return {
    toScreen,
    left, top, right, bottom,
    width: right - left,
    height: bottom - top,
    walls: shape && new Path2D(toPath(shape.walls)),
    boxes: shape && new Path2D(toPath(shape.boxes)),
    zones: shape && new Path2D(toPath(shape.plants)),
    bands: BANDS.map((at) => {
      // heatColor lifts quiet places. Here the lines are already spread evenly.
      const [r, g, b] = heatColor(at ** (1 / 0.6), ramp)
      const rings = contour(shares, field.nx, field.ny, at).map((ring) => ring.map(([x, y]) => ({ x: (x + 0.5) * HOME_HEAT.step, y: (y + 0.5) * HOME_HEAT.step })))
      return { at, color: `rgb(${r},${g},${b})`, path: path(rings) }
    }),
    hottest: field.max > 0
      ? { x: (busiest % field.nx) * HOME_HEAT.step, y: Math.floor(busiest / field.nx) * HOME_HEAT.step }
      : { x: (left + right) / 2, y: (top + bottom) / 2 },
    pins: view.pins.map(({ xy }) => toScreen(xy)),
    sites: view.sites.map(({ xy }) => toScreen(xy)),
  }
}
type Ground = ReturnType<typeof prepare>

/** The round as lines through time, and the agents' pictures. */
function prepareRound(replay: Replay, shape: MapShape | null, sites: Site[], redraw: () => void) {
  const paths = pathsOf(replay, shape && createRouter(shape))
  const site = sites.find((s) => s.name === replay.attack_site)?.xy ?? null
  return {
    start: siteEntry(replay.players.map(({ side }, i) => ({ side, path: paths[i]! })), site, stopAt(replay), HOME_ROUND.seconds),
    players: replay.players.map(({ agent, side }, i) => {
      const url = agentUrl(agent)
      const picture = url ? new Image() : null
      if (picture && url) {
        picture.onload = redraw
        picture.src = url
      }
      return { side, picture, path: paths[i]! }
    }),
  }
}
type Round = ReturnType<typeof prepareRound>

/** The screen that the text leaves free at each stop: beside it, or above it on a phone. */
function freeSpace(track: HTMLElement, stops: HTMLElement[], stop: number, ground: Ground, width: number, height: number): Box {
  const small = width <= NARROW
  const room = small ? ROOM.narrow : ROOM.wide
  const start = track.getBoundingClientRect().top
  const free: Box = { left: room, top: HEADER + room, right: width - room, bottom: height - room }
  if (stop === 0) {
    const dock = track.querySelector('.dock')
    const title = track.querySelector('h1')
    const lead = track.querySelector('.home-lead')
    if (small && dock) free.bottom = dock.getBoundingClientRect().top - start - room / 2 - CAPTION
    if (small && lead) free.top = lead.getBoundingClientRect().bottom - start + room
    if (!small && title) {
      // The words of the title, which are narrower than its box.
      const words = document.createRange()
      words.selectNodeContents(title)
      free.left = Math.max(words.getBoundingClientRect().right, lead?.getBoundingClientRect().right ?? 0) + room
      free.top = HEADER + 14
      free.bottom = height - CAPTION - CAPTION_GAP
      const card = cardOf(track)
      if (card) return besideCard(free, card, track.querySelector<HTMLElement>('.home-shown')?.offsetWidth ?? 0, ground, width, height)
    }
  } else {
    const panel = stops[stop - 1]!.querySelector<HTMLElement>('.home-panel')!
    if (small) free.bottom = height - panel.offsetHeight - 16 - room
    else free.left = panel.getBoundingClientRect().right + room
  }
  free.right = Math.max(free.right, free.left + 80)
  free.bottom = Math.max(free.bottom, free.top + 80)
  return free
}

/** The form at the top of the page, before any scrolling. */
function cardOf(track: HTMLElement): Box | null {
  const card = track.querySelector('.dock')?.getBoundingClientRect()
  const start = track.getBoundingClientRect().top
  return card ? { left: card.left, right: card.right, top: card.top - start, bottom: card.bottom - start } : null
}

/** The whole height for the map, with its line beside the form. Above the form when that would hide the line, a label's spot or a site's letter. */
function besideCard(free: Box, card: Box, caption: number, ground: Ground, width: number, height: number): Box {
  const map = Math.min(free.right - free.left, ((free.bottom - free.top) * ground.width) / ground.height)
  // Far enough to the right for the line to be in the middle of the map, if there is room.
  const middle = Math.min(Math.max((free.left + free.right) / 2, card.right + CARD_GAP + caption / 2), free.right - map / 2)
  const beside = { ...free, left: 2 * middle - free.right }
  const scene = sceneAt(0, 1, ground, beside, width, height)
  const hidden = [...ground.pins, ...ground.sites].some((p) => touch(around(onScreen(p, scene, width, height), 14), card, 0))
  if (!hidden && free.right - card.right - CARD_GAP >= caption) return beside
  return { ...free, bottom: Math.max(free.top + 80, card.top - CAPTION - CAPTION_GAP) }
}

const LAYERS = ['pins', 'heat', 'odds', 'play', 'plan'] as const

/** What the map shows while a box stands still, from the start of its pause (0) to the end (1). */
function sceneAt(stop: number, pause: number, ground: Ground, free: Box, width: number, height: number): Scene {
  const middle = { x: (ground.left + ground.right) / 2, y: (ground.top + ground.bottom) / 2 }
  const scene: Scene = {
    ...middle,
    zoom: Math.min((free.right - free.left) / ground.width, (free.bottom - free.top) / ground.height),
    left: (free.left + free.right) / 2 / width,
    top: (free.top + free.bottom) / 2 / height,
    heat: 0, pins: 0, odds: 0, play: 0, plan: 0,
    come: 1,
    clip: 0,
  }
  if (stop === 0) return { ...scene, heat: 1, pins: 1 }
  if (stop === ODDS || stop === NUMBERS) scene.zoom *= mix(SMALLER, 1, pause)
  if (stop !== HABITS) return { ...scene, [LAYERS[stop]!]: 1 }
  // As close as it can be with the three spots from the top of the page still in view.
  const edge = width > NARROW ? 40 : 28
  const [halfX, halfY] = [(free.right - free.left) / 2 - edge, (free.bottom - free.top) / 2 - edge]
  const ends = (values: number[]): [number, number] => (values.length > 0 ? [Math.min(...values), Math.max(...values)] : [0, 0])
  const [[x0, x1], [y0, y1]] = [ends(ground.pins.map((p) => p.x)), ends(ground.pins.map((p) => p.y))]
  const zoom = Math.max(scene.zoom, Math.min(scene.zoom * CLOSE, (2 * halfX) / Math.max(1, x1 - x0), (2 * halfY) / Math.max(1, y1 - y0)))
  const inView = (wanted: number, low: number, high: number, half: number) =>
    ground.pins.length === 0 ? wanted : low + half / zoom < high - half / zoom ? (low + high) / 2 : clamp(wanted, high - half / zoom, low + half / zoom)
  return { ...scene, zoom, x: inView(mix(middle.x, ground.hottest.x, 0.8), x0, x1, halfX), y: inView(mix(middle.y, ground.hottest.y, 0.8), y0, y1, halfY), heat: 1 }
}

/** The map on the way from one box to the next: first the old things leave, then the new ones come. */
function between(from: Scene, to: Scene, part: number): Scene {
  const moved = within(part, WAY.move)
  const eased = moved * moved * (3 - 2 * moved)
  const [left, come] = [1 - within(part, WAY.leave), within(part, WAY.come)]
  const scene = { ...from, come: left > 0 ? 1 : come }
  for (const k of ['zoom', 'x', 'y', 'left', 'top'] as const) scene[k] = mix(from[k], to[k], eased)
  // What both show stays.
  for (const k of LAYERS) scene[k] = from[k] && to[k] ? 1 : from[k] ? left : to[k] ? (k === 'odds' || k === 'plan' ? Number(come > 0) : come) : 0
  return scene
}

/** The pause in which the players move, counted from 0. */
const PLAYS = 2

/** How visible one of several things is when they appear one after another. */
const inTurn = (run: number, i: number, n: number) => clamp((run * n - i) / 0.5)

const SAY: Record<PinType, string> = { smoke: 'Smoked in', trap: 'Trapped in', operator: 'Held in' }
const LABEL = { stem: 38, height: 44, gap: 6, dot: 9 }

/** The map that stays behind the home page. Scrolling moves the camera from one stop to the next. */
export function HomeMap({ info, shape, view, replay, description, caption, tip, children }: Props) {
  const track = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const badges = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState<PinType | null>(null)
  const [ramp, setRamp] = useState<[number, number, number][] | null>(null)
  useEffect(() => setRamp(heatRamp(canvas.current!)), [])

  const ground = useMemo(() => (info && view && ramp ? prepare(info, shape, view, ramp) : null), [info, shape, view, ramp])
  useEffect(() => setOpen(null), [view])

  /** What the animation reads. It outlives renders, so the map stays while the next team loads. */
  const live = useRef<{ ground: Ground | null; view: HomeView | null; round: Round | null; grow: number; wake: () => void }>({
    ground: null, view: null, round: null, grow: 0, wake: () => {},
  })

  useEffect(() => {
    const calm = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    const wake = () => {
      frame ||= requestAnimationFrame(tick)
    }
    function tick() {
      frame = 0
      const { ground, view } = live.current
      const [area, box, surface] = [track.current, stage.current, canvas.current]
      if (!area || !box || !surface) return
      const [width, height] = [box.clientWidth, box.clientHeight]
      const start = area.getBoundingClientRect().top
      const stops = [...area.querySelectorAll<HTMLElement>('[data-stop]')]
      // The holds, in pixels scrolled. A box is fixed on the screen between `from` and `to`.
      const holds = stops.map((stop) => {
        const from = stop.getBoundingClientRect().top - start
        return { from, to: from + stop.offsetHeight - height }
      })
      holds.forEach(({ from, to }, i) => {
        const away = Math.max(from + start, -start - to) / height
        // Fades with the scroll position and not over time, so a box that stands still is never half there.
        const shown = clamp((BOX.gone - away) / (BOX.gone - BOX.full))
        stops[i]!.style.setProperty('--shown', String(calm.matches ? Math.ceil(shown) : shown))
      })
      if (-start > area.offsetHeight) return
      const size = Math.min(2, window.devicePixelRatio || 1)
      if (surface.width !== Math.round(width * size) || surface.height !== Math.round(height * size)) {
        surface.width = Math.round(width * size)
        surface.height = Math.round(height * size)
      }
      const g = surface.getContext('2d')
      if (!g) return
      g.setTransform(size, 0, 0, size, 0, 0)
      g.clearRect(0, 0, width, height)
      if (!ground || !view) return drawGrid(g, width, height, { x: 0, y: 0 }, 54)

      const scrolled = -start
      const spots = [{ from: 0, to: 0 }, ...holds]
      const at = Math.max(0, spots.findLastIndex(({ from }) => scrolled >= from))
      const [here, next] = [spots[at]!, spots[at + 1]]
      // Everything follows the scroll position directly, so the map can never be behind its box.
      const part = next ? clamp((scrolled - here.to) / (next.from - here.to)) : 0
      const pause = at > 0 ? clamp((scrolled - here.from) / (here.to - here.from)) : 0
      const scene = (stop: number, pause = 1) => sceneAt(stop, pause, ground, freeSpace(area, stops, stop, ground, width, height), width, height)
      const camera = calm.matches ? scene(at + Math.round(part)) : part > 0 ? between(scene(at), scene(at + 1, 0), part) : scene(at, pause)
      // The round runs from the moment the players start to show until they are gone again.
      const [before, play, after] = [holds[PLAYS - 1], holds[PLAYS], holds[PLAYS + 1]]
      const begin = before && play ? mix(before.to, play.from, WAY.come[0]) : 0
      const finish = play && after ? mix(play.to, after.from, WAY.leave[1]) : (play?.to ?? 0)
      camera.clip = play && !calm.matches ? clamp((scrolled - begin) / (finish - begin)) : 1
      const moving = !calm.matches && at === 0 && part === 0 && live.current.grow < 1
      live.current.grow = moving ? Math.min(1, live.current.grow + 0.02) : 1
      if (at > 0 || part > WAY.leave[1] / 2) setOpen(null)

      draw(g, { width, height, ground, view, round: live.current.round, camera, full: scene(NUMBERS).zoom, grow: live.current.grow })
      if (labels.current) placePins(labels.current, view, ground, camera, scene(0), freeSpace(area, stops, 0, ground, width, height), width > NARROW ? cardOf(area) : null, width, height)
      if (line.current) {
        const top = scene(0)
        const { x, y } = onScreen({ x: (ground.left + ground.right) / 2, y: ground.bottom }, top, width, height)
        const half = line.current.offsetWidth / 2
        const card = width > NARROW ? cardOf(area) : null
        // Off the middle of the map if the form would cover it there.
        const middle = card && y + CAPTION > card.top ? clamp(x, card.right + CARD_GAP + half, width - ROOM.wide - half) : x
        line.current.style.transform = `translate(${middle.toFixed(1)}px, ${(y + CAPTION_GAP).toFixed(1)}px) translateX(-50%)`
        line.current.style.opacity = String(camera.pins)
      }
      if (badges.current) {
        const leaving = at === HABITS ? within(part, WAY.leave) : 0
        const shown = (i: number, n: number) => (calm.matches ? Number(camera.heat === 1 && camera.pins === 0) : at === HABITS ? badgeShown(i, n, pause, leaving) : 0)
        placeBadges(badges.current, view, ground, camera, scene(HABITS), stops[HABITS - 1]!, shown, width, height)
      }
      if (moving) wake()
    }
    live.current.wake = wake
    wake()
    window.addEventListener('scroll', wake, { passive: true })
    const sizes = new ResizeObserver(wake)
    sizes.observe(track.current!)
    sizes.observe(stage.current!)
    calm.addEventListener('change', wake)
    void document.fonts.ready.then(wake)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', wake)
      sizes.disconnect()
      calm.removeEventListener('change', wake)
    }
  }, [])

  useEffect(() => {
    if (!ground || !view) return
    Object.assign(live.current, { ground, view, grow: 0.05 })
    live.current.wake()
  }, [ground, view])
  useEffect(() => {
    live.current.round = ground && replay ? prepareRound(replay, shape, view?.sites ?? [], () => live.current.wake()) : null
    live.current.wake()
  }, [ground, replay, shape, view])
  // A label that opens or changes its width needs its place again.
  useEffect(() => live.current.wake(), [open, view])

  return (
    <div ref={track} className="home-track">
      <div ref={stage} className="home-stage">
        <canvas ref={canvas} role="img" aria-label={description} />
        <p ref={line} className="home-shown" role="status">
          {caption}
        </p>
        <div ref={badges} className="home-pins" aria-hidden="true">
          {view?.spots.map(({ group, icon, share }, i) => (
            <span key={i} className="home-badge" data-spot={i}>
              <Badge group={group} icon={icon} radius={radiusOf(share)} heat={Math.sqrt(share)} filled />
            </span>
          ))}
        </div>
        <div ref={labels} className="home-pins">
          {view?.pins.map(({ type, rounds, icon }) => {
            const { title, text, link } = tip(type)
            const shown = open === type
            return (
              <div key={type} className="home-pin" data-pin={type} data-open={shown || undefined}>
                <i />
                <button type="button" aria-label={`${title}: ${text}`} aria-expanded={shown} onClick={() => setOpen(shown ? null : type)}>
                  <AbilityIcon id={icon} />
                  <span className="home-pin-long">
                    {SAY[type]} {rounds} rounds
                  </span>
                  <span className="home-pin-short">{rounds}×</span>
                </button>
                {shown && (
                  <div className="home-tip">
                    <b>{title}</b>
                    <span>{text}</span>
                    {link}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="home-content">{children}</div>
    </div>
  )
}

interface Spot extends Point {
  /** Half the width of the label. */
  half: number
}
interface Place {
  /** From the spot to the top of the label. */
  top: number
  /** How far the label sits to the side of its spot. */
  shift: number
}

const around = ({ x, y }: Point, half: number): Box => ({ left: x - half, right: x + half, top: y - half, bottom: y + half })
const touch = (a: Box, b: Box, gap: number) => a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap

/** Labels never cover each other or a spot if there is any other way. Then they keep off the lines and the sites' letters. */
const COST = { label: 10000, line: 1000, letter: 150 }
const TOPS = [18, 26, ...Array.from({ length: 30 }, (_, i) => LABEL.stem + i * 8)].flatMap((stem) => [-stem - LABEL.height, stem])
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]

/** The best place for each label: close to its spot, above it when there is room. */
function arrange(spots: Spot[], letters: Box[], free: Box, card: Box | null): Place[] {
  const { gap, dot, height } = LABEL
  const dots = spots.map((spot) => around(spot, dot))
  let best: { total: number; places: Place[] } = { total: Infinity, places: [] }
  for (const order of ORDERS) {
    const places: Place[] = []
    const boxes: Box[] = []
    const lines: Box[] = []
    let total = 0
    for (const i of order) {
      const spot = spots[i]
      if (!spot) continue
      const { x, y, half } = spot
      let pick: { cost: number; place: Place; box: Box; line: Box } | null = null
      for (const top of TOPS) {
        for (const side of [0, -0.5, 0.5, -1, 1]) {
          const shift = clamp(x + side * (half - 14), free.left + half, free.right - half) - x
          const box = { left: x + shift - half, right: x + shift + half, top: y + top, bottom: y + top + height }
          const line = { left: x - 1, right: x + 1, top: Math.min(y, box.bottom), bottom: Math.max(y, box.top) }
          const hits = (others: Box[], of = box, room = gap) => others.filter((other) => touch(of, other, room)).length
          const cost =
            (top < 0 ? Math.abs(-top - height - LABEL.stem) : 60 + top) + Math.abs(shift) * 0.4 +
            (box.top < free.top || box.bottom > free.bottom ? COST.label : 0) +
            COST.label * (hits(boxes) + hits(dots) + (card && touch(box, card, gap) ? 1 : 0)) +
            COST.line * (hits(lines) + hits(boxes, line, 0)) +
            COST.letter * hits(letters)
          if (!pick || cost < pick.cost) pick = { cost, place: { top, shift }, box, line }
        }
      }
      places[i] = pick!.place
      boxes.push(pick!.box)
      lines.push(pick!.line)
      total += pick!.cost
    }
    if (total < best.total) best = { total, places }
  }
  return best.places
}
/** The last arrangement, so it is only worked out again when something moved. */
const arranged = new WeakMap<HTMLElement, { key: string; places: Place[] }>()

/** Puts the labels on the map. Their places are chosen for the top of the page, so they don't jump around while the map moves. */
function placePins(labels: HTMLElement, view: HomeView, ground: Ground, camera: Scene, rest: Scene, free: Box, card: Box | null, width: number, height: number) {
  const atRest = (xy: XY) => onScreen(ground.toScreen(xy), rest, width, height)
  const found = [...labels.querySelectorAll<HTMLElement>('[data-pin]')].flatMap((element) => {
    const pin = view.pins.find((p) => p.type === element.dataset.pin)
    const button = element.querySelector('button')
    return pin && button ? [{ element, pin, spot: { ...atRest(pin.xy), half: button.offsetWidth / 2 } }] : []
  })
  const key = JSON.stringify([found.map(({ spot }) => [spot.x, spot.y, spot.half]), free, card].flat(), (_, v: unknown) => (typeof v === 'number' ? Math.round(v) : v))
  let saved = arranged.get(labels)
  if (saved?.key !== key) {
    const letters = view.sites.map(({ xy }) => around(atRest(xy), 12))
    saved = { key, places: arrange(found.map(({ spot }) => spot), letters, free, card) }
    arranged.set(labels, saved)
  }
  found.forEach(({ element, pin, spot: { x, y } }, i) => {
    const { top, shift } = saved.places[i]!
    const now = onScreen(ground.toScreen(pin.xy), camera, width, height)
    const { style } = element
    style.transform = `translate(${now.x.toFixed(1)}px, ${now.y.toFixed(1)}px)`
    style.opacity = String(camera.pins)
    style.visibility = camera.pins < 0.3 ? 'hidden' : 'visible'
    // A line that has to cross a label goes behind it. An open note stays in front of everything.
    style.zIndex = element.dataset.open ? '9999' : String(Math.max(1, Math.round(y + top)))
    style.setProperty('--label', `${top}px`)
    style.setProperty('--shift', `${shift}px`)
    style.setProperty('--line-top', `${Math.min(0, top + LABEL.height)}px`)
    style.setProperty('--line', `${top < 0 ? -top - LABEL.height : top}px`)
    const tip = element.querySelector<HTMLElement>('.home-tip')
    if (!tip) return
    // The note goes below its label, or above it where the form would cover it.
    const below = top + LABEL.height + 8
    const left = clamp(x - tip.offsetWidth / 2, 12, width - tip.offsetWidth - 12)
    const note = { left, right: left + tip.offsetWidth, top: y + below, bottom: y + below + tip.offsetHeight }
    style.setProperty('--tip-top', `${note.bottom > free.bottom || (card && touch(note, card, 8)) ? top - 8 - tip.offsetHeight : below}px`)
    style.setProperty('--tip', `${left - x}px`)
  })
}

/** The same sizes as on Habits. */
const radiusOf = (share: number) => 11 + 8 * Math.sqrt(share)

/** Puts the badges from Habits on the map. Which ones is decided for the pause, so they don't change while the map moves. */
function placeBadges(
  layer: HTMLElement, view: HomeView, ground: Ground, camera: Scene, still: Scene, stop: HTMLElement,
  shownOf: (i: number, n: number) => number, width: number, height: number,
) {
  const big = width > NARROW ? 1 : 0.7
  const size = BADGES.size * big
  const at = (xy: XY, scene: Scene) => onScreen(ground.toScreen(xy), scene, width, height)
  // The box as it stands in the pause.
  const hold = stop.querySelector('.home-hold')!.getBoundingClientRect()
  const panel = stop.querySelector('.home-panel')!.getBoundingClientRect()
  const card = { x: panel.left - layer.getBoundingClientRect().left, y: panel.top - hold.top, width: panel.width, height: panel.height }
  const letters = view.sites.map(({ xy }) => {
    const { x, y } = at(xy, still)
    return { x: x - 13 * big, y: y - 15 * big, width: 26 * big, height: 30 * big }
  })
  const spots = view.spots.map(({ group, icon, share }) => ({ ...at(group.xy, still), radius: radiusOf(share) * size, agent: icon === 'operator' ? icon : group.uses[0]!.agent }))
  const picked = pickBadges(spots, BADGES.most, { x: 0, y: HEADER, width, height: height - HEADER }, [card, ...letters])
  layer.querySelectorAll<HTMLElement>('[data-spot]').forEach(({ style }, i) => {
    const order = picked.indexOf(i)
    const shown = order < 0 ? 0 : shownOf(order, picked.length)
    style.visibility = shown > 0 ? 'visible' : 'hidden'
    if (shown === 0) return
    const { x, y } = at(view.spots[i]!.group.xy, camera)
    // Only on the way in. On the way out it just fades.
    const drop = camera.heat === 1 ? (1 - shown) ** 2 * BADGES.drop : 0
    style.opacity = String(shown)
    style.transform = `translate(${x.toFixed(1)}px, ${(y - drop).toFixed(1)}px) translate(-50%, -50%) scale(${size})`
  })
}

const onScreen = ({ x, y }: Point, camera: Scene, width: number, height: number): Point => ({
  x: width * camera.left + (x - camera.x) * camera.zoom,
  y: height * camera.top + (y - camera.y) * camera.zoom,
})

function drawGrid(g: CanvasRenderingContext2D, width: number, height: number, origin: Point, step: number) {
  g.beginPath()
  for (let x = ((origin.x % step) + step) % step; x < width; x += step) {
    g.moveTo(x, 0)
    g.lineTo(x, height)
  }
  for (let y = ((origin.y % step) + step) % step; y < height; y += step) {
    g.moveTo(0, y)
    g.lineTo(width, y)
  }
  g.strokeStyle = COLORS.grid
  g.lineWidth = 1
  g.stroke()
}

interface Picture {
  width: number
  height: number
  ground: Ground
  view: HomeView
  round: Round | null
  camera: Scene
  /** The zoom at which the numbers' map is at its full size. */
  full: number
  /** From 0 to 1 while the heat of a new team comes in. */
  grow: number
}

function draw(g: CanvasRenderingContext2D, picture: Picture) {
  const { width, height, ground, view, round, camera, full, grow } = picture
  const at = (p: Point) => onScreen(p, camera, width, height)
  const place = (xy: XY) => at(ground.toScreen(xy))
  const big = width > NARROW ? 1 : 0.7
  const unit = (Math.max(ground.width, ground.height) / DRAWN_FOR) * camera.zoom
  g.lineJoin = 'round'

  drawGrid(g, width, height, at({ x: 0, y: 0 }), 64 * unit)

  const origin = at({ x: 0, y: 0 })
  const inMap = (paint: (px: number) => void) => {
    g.save()
    g.transform(camera.zoom, 0, 0, camera.zoom, origin.x, origin.y)
    paint(1 / camera.zoom)
    g.restore()
  }
  inMap((px) => {
    if (!ground.walls || !ground.boxes || !ground.zones) return
    g.fillStyle = COLORS.floor
    g.fill(ground.walls, 'evenodd')
    g.fillStyle = COLORS.zone
    g.fill(ground.zones)
    g.strokeStyle = COLORS.box
    g.lineWidth = px
    g.stroke(ground.boxes)
    g.strokeStyle = COLORS.wall
    g.lineWidth = (width > NARROW ? 2 : 1.4) * px
    g.stroke(ground.walls)
  })
  if (camera.heat > 0.01) {
    inMap(() => {
      if (ground.walls) g.clip(ground.walls, 'evenodd')
      const rise = 1 - (1 - grow) ** 3
      for (const band of ground.bands) {
        if (band.at > rise) break
        g.globalAlpha = clamp(camera.heat) * (0.16 + band.at * 0.5)
        g.fillStyle = band.color
        g.fill(band.path, 'evenodd')
      }
    })
  }

  const write = (text: string, { x, y }: Point, px: number, color: string, alpha: number) => {
    g.globalAlpha = clamp(alpha)
    g.font = `700 ${px}px ${FONT}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillStyle = color
    g.fillText(text, x, y)
    g.globalAlpha = 1
  }
  // The most likely site comes last.
  const ranked = view.odds.toSorted((a, b) => Number(a.site === view.common) - Number(b.site === view.common) || a.attacked.part - b.attacked.part)
  const oddsOf = (name: string) => camera.odds * inTurn(camera.come, ranked.findIndex((o) => o.site === name), ranked.length)
  const planOf = (i: number) => camera.plan * inTurn(camera.come, i, view.plan.length)
  for (const site of view.sites) {
    const at = place(site.xy)
    // A percentage or a number in the same place takes over from the letter.
    // Measured at full size, so a letter can't come back while the map grows.
    const from = ground.toScreen(site.xy)
    const number = view.plan.findIndex(({ xy }) => xy && Math.hypot(ground.toScreen(xy).x - from.x, ground.toScreen(xy).y - from.y) * full < 30 * big)
    const over = Math.max(oddsOf(site.name), number < 0 ? 0 : planOf(number))
    write(site.name, at, 34 * big, COLORS.white, 0.9 * (1 - clamp(over * 3)))
  }
  if (camera.odds > 0.01) drawOdds()
  if (camera.play > 0.01 && round) drawRound(round)
  if (camera.plan > 0.01) {
    view.plan.forEach(({ xy }, i) => {
      const plan = clamp(planOf(i) * 1.5 - 0.5)
      if (!xy || plan < 0.01) return
      const { x, y } = place(xy)
      const half = 20 * big
      g.globalAlpha = plan
      g.fillStyle = COLORS.white
      g.fillRect(x - half, y - half, half * 2, half * 2)
      g.globalAlpha = 1
      write(String(i + 1), { x, y: y + 1 }, 24 * big, COLORS.ink, plan)
    })
  }

  function corners({ xy, zone }: Site): [Point, Point] {
    const [low, high] = zone ?? [[xy[0] - ZONE, xy[1] - ZONE], [xy[0] + ZONE, xy[1] + ZONE]]
    const [a, b] = [place(low as XY), place(high as XY)]
    return [{ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) }]
  }

  function drawOdds() {
    for (const { site, attacked } of ranked) {
      const where = view.sites.find((s) => s.name === site)
      const visible = oddsOf(site)
      if (!where || visible < 0.01) continue
      const top = site === view.common
      const [a, b] = corners(where)
      g.globalAlpha = visible * 0.94
      g.fillStyle = top ? COLORS.sky : COLORS.quiet
      g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
      const px = (top ? 34 : 24) * big
      const text = attacked.whole > 0 ? `${site} ${percent(attacked.part, attacked.whole)}` : site
      g.font = `700 ${px}px ${FONT}`
      const wide = g.measureText(text).width + px * 0.7
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      // The number comes in once the letter below it is gone.
      const shown = clamp(visible * 1.5 - 0.5)
      g.globalAlpha = shown
      g.fillStyle = top ? COLORS.sky : COLORS.ink
      g.fillRect(middle.x - wide / 2, middle.y - px * 0.75, wide, px * 1.5)
      write(text, { x: middle.x, y: middle.y + 1 }, px, top ? COLORS.ink : COLORS.white, shown)
    }
    g.globalAlpha = 1
  }

  function drawRound({ start, players }: Round) {
    const t = start + camera.clip * HOME_ROUND.seconds
    const side = 36 * big
    const heads: { at: Point; color: string; picture: HTMLImageElement | null }[] = []
    for (const { side: team, path, picture } of players) {
      const color = team === 'attack' ? COLORS.coral : COLORS.sky
      const now = placeAt(path, t)
      if (team === 'attack' && now.alive) {
        const steps = Math.round(HOME_ROUND.trail / TRAIL_STEP)
        const trail = Array.from({ length: steps + 1 }, (_, k) => ground.toScreen(placeAt(path, Math.max(0, t - (steps - k) * TRAIL_STEP)).xy))
        g.beginPath()
        trail.forEach((p, k) => {
          const { x, y } = at(p)
          const before = trail[k - 1]
          // A teleport leaves a gap in the line.
          if (!before || Math.hypot(p.x - before.x, p.y - before.y) > TRAIL_JUMP) g.moveTo(x, y)
          else g.lineTo(x, y)
        })
        g.strokeStyle = color
        g.lineWidth = 4 * big
        g.lineCap = 'round'
        g.globalAlpha = camera.play * 0.6
        g.stroke()
      }
      if (now.alive) heads.push({ at: place(now.xy), color, picture })
      else {
        // A cross where they died.
        const { x, y } = place(now.xy)
        const arm = 6 * big
        g.beginPath()
        g.moveTo(x - arm, y - arm)
        g.lineTo(x + arm, y + arm)
        g.moveTo(x + arm, y - arm)
        g.lineTo(x - arm, y + arm)
        g.strokeStyle = color
        g.lineWidth = 4 * big
        g.globalAlpha = camera.play * 0.8
        g.stroke()
      }
    }
    // Nudges players apart, so no head hides another.
    for (let pass = 0; pass < 30; pass++) {
      for (const [i, { at: a }] of heads.entries()) {
        for (const { at: b } of heads.slice(i + 1)) {
          const gap = Math.hypot(b.x - a.x, b.y - a.y) || 1
          const push = (side * 1.16 - gap) / 2
          if (push <= 0) continue
          const [dx, dy] = [((b.x - a.x || 1) / gap) * push, ((b.y - a.y) / gap) * push]
          a.x -= dx
          a.y -= dy
          b.x += dx
          b.y += dy
        }
      }
    }
    g.globalAlpha = camera.play
    for (const { at: { x, y }, color, picture } of heads) {
      const [left, top] = [x - side / 2, y - side / 2]
      g.fillStyle = COLORS.ink
      g.fillRect(left - 2, top - 2, side + 4, side + 4)
      g.fillStyle = color
      g.fillRect(left, top, side, side)
      if (picture?.complete && picture.naturalWidth) g.drawImage(picture, left, top, side, side)
    }
    g.globalAlpha = 1
  }
}
