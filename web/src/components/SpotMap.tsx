import { useCallback, useImperativeHandle, useMemo, useState, type ReactNode, type Ref } from 'react'
import type { MapInfo, MapShapesFile, OperatorHit, XY } from '../data/types.ts'
import type { Wall } from '../lib/abilityShapes.ts'
import { isRough, standsOf, type Group, type Stand } from '../lib/exact.ts'
import type { Circle } from '../lib/labels.ts'
import type { Mark } from '../lib/marks.ts'
import { BADGE_ROUNDS, COUNT, heatOf, pileUp, shownAreas, type Pile } from '../lib/piles.ts'
import { AgentPicture } from './Agent.tsx'
import { Badge, heatCss } from './Badge.tsx'
import { HitMark } from './mapParts.tsx'
import { at, MapStage, Tip, useZoomMap, type Point } from './ZoomMap.tsx'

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
  /** Where they usually put Viper's wall. */
  walls: Wall[]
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

const MAX_ZOOM = 40
/** From here on the exact spots show. Before that, the areas. */
const EXACT_FROM = 2.4
const SPOT_ZOOM = 18
/** Throws from this close together share one face, in centimeters and in pixels. */
const STAND = 300
const STAND_PIXELS = 60
/** Only the busiest places say "Stood here". The rest show a number. */
const NAMED = 1

/** The map on the Habits page. It zooms, and shows each spot as a badge. */
export function SpotMap({
  ref, map, info, shapes, marks, spots, walls, open, pointed, hits, facing, description, names, onNames, groupAt, onHover, onOpen, tip,
}: Props) {
  const view = useZoomMap({ map, info, shapes, most: MAX_ZOOM })
  const { clip, shape, projection, size, zoom, scale, fit, left, top, place, pixels, visible, flyTo, latest } = view
  const { width, height, toScreen } = projection

  useImperativeHandle(ref, () => ({
    home: view.home,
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

  const near = zoom > EXACT_FROM
  const openSpot = open && open.kind !== 'circle' ? open : null
  /** The badges at a zoom, in pixels from the map's corner. */
  const pilesAt = useCallback(
    (zoom: number, without: Group | null = null) => {
      if (!spots || size.width === 0) return []
      return pileUp(zoom > EXACT_FROM ? spots.exact : shownAreas(spots.areas), (xy) => pixels(xy, zoom), 1, without)
    },
    [spots, size, projection],
  )
  const busiest = spots ? (near ? spots.exact : spots.areas)[0]?.rounds ?? 0 : 0
  // The open spot shows its uses instead.
  const piles = useMemo(
    () => pilesAt(zoom, openSpot).map((p) => ({ ...p, x: p.x + left, y: p.y + top })).filter((p) => visible(p)),
    [pilesAt, zoom, openSpot, size, left, top],
  )
  const badgesAt = useCallback(
    (zoom: number) => pilesAt(zoom).flatMap((p): Circle[] => (p.groups.length > 1 ? [p, { x: p.x + COUNT * p.radius, y: p.y - COUNT * p.radius, radius: 12 }] : [p])),
    [pilesAt],
  )
  const rare = near && spots && openSpot?.kind !== 'smoke' ? spots.exact.filter((g) => g.rounds < BADGE_ROUNDS && g !== openSpot) : []
  const faint = rare.map((group) => ({ ...place(group.xy), group })).filter((dot) => visible(dot, 4))

  const stands = useMemo(
    () => (openSpot?.kind === 'smoke' ? standsOf(openSpot.uses, Math.max(STAND, STAND_PIXELS / scale)) : []),
    [openSpot, scale],
  )

  const over = openSpot ? { ...place(openSpot.xy), radius: openSpot.kind === 'smoke' ? 19 : 48 } : undefined

  /** What the pointer is on. */
  const [under, setUnder] = useState<(Pile & { touch: boolean }) | null>(null)
  function point(next: (Pile & { touch: boolean }) | null) {
    setUnder(next)
    onHover(next?.groups[0] ?? null)
  }
  function pick({ x, y }: Point): Pile | null {
    if (!spots) {
      const group = groupAt(view.gameAt({ x, y }))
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

  function onPoint(at: Point | null) {
    const found = at && pick(at)
    if (found || under) point(found && { ...found, touch: false })
  }
  function onPick(at: Point, touch: boolean) {
    const found = pick(at)
    // A finger can't hover, so the first tap shows the list and the second one opens it.
    const again = found && under && Math.hypot(found.x - under.x, found.y - under.y) < 30
    if (touch && found && !again) point({ ...found, touch })
    else choose(found)
  }

  const chosen = new Set((under?.groups ?? (pointed ? [pointed] : openSpot ? [openSpot] : [])).flatMap((g) => g.uses))
  const isOff = (wall: Wall) => chosen.size > 0 && !wall.uses.some((u) => chosen.has(u))

  const ring = under ? { ...under, radius: spots ? under.radius + 5 : under.radius } : pointed && zoomRing(pointed)
  function zoomRing(group: Group) {
    return { ...place(group.xy), radius: group.kind === 'circle' ? group.radius * scale : Math.max(group.radius * scale, 24) }
  }

  return (
    <MapStage
      zoom={view}
      marks={marks}
      soft={spots ? (openSpot ? 'open' : 'below') : undefined}
      description={description}
      names={names}
      onNames={onNames}
      badgesAt={badgesAt}
      over={over}
      onPoint={onPoint}
      onPick={onPick}
      onEscape={() => open && onOpen(null)}
      lines={
        <>
          {facing.length > 0 && <Lines lines={facing.map((line) => line.map(toScreen))} />}
          {hits.length > 0 && <Lines lines={hits.flatMap((h) => (h.target_xy ? [[toScreen(h.xy), toScreen(h.target_xy)]] : []))} />}
        </>
      }
      drawn={
        <>
          <defs>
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
          <g clipPath={shape ? `url(#${clip})` : undefined}>
            {piles.map((pile, i) => (
              <circle key={i} cx={pile.x} cy={pile.y} r={pile.radius * 2.3} fill={`url(#${clip}-${i})`} />
            ))}
          </g>
          {walls.map((wall, i) => (
            <polygon key={i} className="usual-wall" data-through="" data-off={isOff(wall) ? '' : undefined} points={wall.corners.map(place).map(({ x, y }) => `${x},${y}`).join(' ')} />
          ))}
          <g clipPath={shape ? `url(#${clip})` : undefined}>
            {walls.map((wall, i) => (
              <polygon key={i} className="usual-wall" data-off={isOff(wall) ? '' : undefined} fillOpacity={0.3 + 0.6 * wall.share} points={wall.corners.map(place).map(({ x, y }) => `${x},${y}`).join(' ')} />
            ))}
          </g>
          {faint.map((dot, i) => (
            <circle key={i} className="spot-rare" cx={dot.x} cy={dot.y} r="3" />
          ))}
          {open?.kind === 'circle' && <circle className="spot-ring" cx={place(open.xy).x} cy={place(open.xy).y} r={open.radius * scale} />}
          {openSpot?.kind === 'smoke' && <circle className="smoke-land" data-rough={isRough(openSpot) || undefined} cx={place(openSpot.xy).x} cy={place(openSpot.xy).y} r={openSpot.radius * scale} />}
          {openSpot && openSpot.kind !== 'smoke' && openSpot.uses.map((u, i) => <circle key={i} className="spot-use" cx={place(u.xy).x} cy={place(u.xy).y} r="3.5" />)}
          {ring && <circle className="spot-ring" data-hover="" cx={ring.x} cy={ring.y} r={ring.radius} />}
        </>
      }
      tip={
        under && (
          <Tip at={under} size={size} gap={under.radius + (spots ? 20 : 12)}>
            {tip(under.groups, under.touch)}
          </Tip>
        )
      }
    >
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
            // The busiest is on top, and the first one the Tab key reaches. All stay below the faces of an open spot.
            style={{ ...at(pile), zIndex: openSpot ? 1 : 1 + piles.length - i }}
            aria-label={`${pile.groups.length > 1 ? `${pile.groups.length} spots at ` : ''}${first.place}, ${first.rounds} rounds`}
            onFocus={(e) => e.target.matches(':focus-visible') && point({ ...pile, touch: false })}
            onBlur={() => point(null)}
            onClick={(e) => {
              e.stopPropagation()
              choose(pile)
            }}
          >
            <Badge group={first} radius={pile.radius} heat={heatOf(first.rounds, busiest)} />
            {pile.groups.length > 1 && (
              <span className="spot-more" style={at({ x: (1 + COUNT) * pile.radius, y: (1 - COUNT) * pile.radius })}>
                +{pile.groups.length - 1}
              </span>
            )}
          </button>
        )
      })}
      {walls.map((wall, i) => {
        const [a, b] = [place(wall.corners[0]!), place(wall.corners[2]!)]
        return !isOff(wall) && (
          <span key={i} className="wall-share" style={at({ x: a.x + (b.x - a.x) * 0.4, y: a.y + (b.y - a.y) * 0.4 })}>
            {Math.round(100 * wall.share)}%
          </span>
        )
      })}
      {openSpot?.kind === 'smoke' && (
        <span className="spot-button" style={at(place(openSpot.xy))}>
          <Badge group={openSpot} radius={19} heat={heatOf(openSpot.rounds, spots?.exact[0]?.rounds ?? 0)} />
        </span>
      )}
      {stands.map((stand, i) => (
        <StoodHere key={i} stand={stand} at={place(stand.xy)} label={i < NAMED} />
      ))}
      {openSpot?.facing && <FacingMark group={openSpot} facing={openSpot.facing} at={place(openSpot.xy)} radius={openSpot.radius * scale} />}
    </MapStage>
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

/** One face for each place a smoke was thrown from. */
function StoodHere({ stand, at: middle, label }: { stand: Stand; at: { x: number; y: number }; label: boolean }) {
  return (
    <span className="stood-here" style={at(middle)}>
      <AgentPicture agent={stand.uses[0]!.agent} size={24} />
      <b>{label ? `Stood here, ${stand.rounds} ${stand.rounds === 1 ? 'round' : 'rounds'}` : stand.rounds}</b>
    </span>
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
