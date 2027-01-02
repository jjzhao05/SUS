import { useId } from 'react'
import type { MapInfo, MapShapesFile, Replay, XY } from '../data/types.ts'
import type { AbilityShape } from '../lib/abilityShapes.ts'
import { apart } from '../lib/apart.ts'
import { readable } from '../lib/names.ts'
import type { Scene } from '../lib/scene.ts'
import { AbilityIcon } from './AbilityIcon.tsx'
import { DeathMark, Face } from './Face.tsx'
import { SpikeIcon } from './SpikeIcon.tsx'
import { at, MapStage, useZoomMap } from './ZoomMap.tsx'

interface Props {
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  replay: Replay
  scene: Scene
  drawn: AbilityShape[]
  names: boolean
  onNames: (shown: boolean) => void
}

const MAX_ZOOM = 10
const HEAD = 30
const SMALL_HEAD = 24
/** From the middle of one head to the next, with room for its outline. */
const ROOM = 4
const NARROW = 560
const NOTHING: never[] = []
const ignore = () => {}
const noBadges = () => NOTHING

/** The players on the map at one moment. */
export function ReplayMap({ map, info, shapes, replay, scene, drawn, names, onNames }: Props) {
  const view = useZoomMap({ map, info, shapes, most: MAX_ZOOM })
  const { place, scale, size, left, top, projection, shape } = view
  const { heads, fallen, spike, smokes } = scene
  const head = size.width < NARROW ? SMALL_HEAD : HEAD
  // Squares need more room than circles, so two corners never touch.
  const spots = apart([...heads.map((h) => place(h.xy)), ...(spike ? [{ ...place(spike), fixed: true }] : [])], head * Math.SQRT2 + ROOM)
  return (
    <MapStage
      zoom={view}
      marks={NOTHING}
      badgesAt={noBadges}
      names={names}
      onNames={onNames}
      onPoint={ignore}
      onPick={ignore}
      onEscape={ignore}
      description={`Map of ${readable(map)}. ${replay.attack.name} attack in red, ${replay.defense.name} defend in blue. Use the arrow keys, plus and minus to move and zoom.`}
    >
      <svg className="ability-shapes" width={size.width} height={size.height} aria-hidden="true">
        <clipPath id="ability-floor">{shape && <path d={projection.toPath(shape.walls)} clipRule="evenodd" />}</clipPath>
        <g transform={`translate(${left} ${top}) scale(${scale})`}>
          {drawn.filter((d) => d.ability === 'toxic-screen').map((d) => <path key={d.key} className="in-walls" data-side={d.side} d={projection.toPath(d.areas)} />)}
          <g clipPath={shape ? 'url(#ability-floor)' : undefined}>
            {drawn.filter((d) => !d.onward).flatMap((d) => d.areas.map((ring, i) => <path key={`${d.key} ${i}`} data-side={d.side} data-ability={d.ability} d={projection.toPath([ring])} />))}
          </g>
          {drawn.map((d) => d.onward && <Onward key={d.key} shape={d} toPath={projection.toPath} toScreen={projection.toScreen} />)}
        </g>
      </svg>
      {drawn.map((d) => (
        <span key={d.key} className="shape-icon" data-side={d.side} style={at(place(d.ability === 'guiding-light' ? inFlight(d) : d.start))}>
          <AbilityIcon id={d.ability} />
        </span>
      ))}
      {smokes.map(({ ability, xy, size: wide }, i) => (
        <span key={i} className="smoke-cloud" style={{ ...at(place(xy)), width: wide * scale, height: wide * scale }}>
          <AbilityIcon id={ability} />
        </span>
      ))}
      {fallen.map(({ player, xy, fresh }) => {
        const { agent, side } = replay.players[player]!
        return (
          <span key={player} className="fallen" data-fresh={fresh || undefined} style={at(place(xy))}>
            {fresh && <Face agent={agent} side={side} size={head} />}
            <DeathMark side={side} />
          </span>
        )
      })}
      {spike && <SpikeIcon style={at(place(spike))} />}
      {heads.map(({ player, xy, opacity, ago, hasSpike, killed, ability }, i) => {
        const { agent, side } = replay.players[player]!
        return (
          // A new key for every sighting, so an old one never seems to walk to the next.
          <span
            key={ago === null ? player : `${player} ${xy}`}
            className="head"
            data-seen={ago !== null || undefined}
            data-killed={killed || undefined}
            style={{ ...at(spots[i]!), opacity }}
          >
            <Face agent={agent} side={side} size={head} />
            {hasSpike && <SpikeIcon />}
            {ability && !(ability === 'guiding-light' && drawn.some((d) => d.ability === ability && d.side === side)) && (
              <span className="head-cast">
                <AbilityIcon id={ability} />
              </span>
            )}
            {ago !== null && <small>{Math.round(ago)}s ago</small>}
          </span>
        )
      })}
    </MapStage>
  )
}

/** What the marks on the map mean. It stays the same through a round, so the map keeps its size. */
export function SceneKey({ smokes, seen }: { smokes: boolean; seen: boolean }) {
  return (
    <>
      {smokes && <span>Smoke spots are estimated</span>}
      {seen && <span>Dashed: last seen here</span>}
    </>
  )
}

/** Partway along the line, so the bird's icon is on its way and not on the player. */
function inFlight({ start, onward }: AbilityShape): XY {
  const to = onward![1]
  return [start[0] + (to[0] - start[0]) * 0.45, start[1] + (to[1] - start[1]) * 0.45]
}

/** A shape that fades out, because the data doesn't say where it ends. */
function Onward({ shape, toPath, toScreen }: { shape: AbilityShape; toPath: (rings: XY[][]) => string; toScreen: (xy: XY) => { x: number; y: number } }) {
  const id = useId()
  const [start, from, to] = [shape.start, ...shape.onward!].map(toScreen) as [Spot, Spot, Spot]
  const [dx, dy] = [(to.x - from.x) / 24, (to.y - from.y) / 24]
  const tip = (ahead: number) => `M${from.x + dx * ahead - dy * 2.2} ${from.y + dy * ahead + dx * 2.2}l${dx * 2.2 + dy * 2.2} ${dy * 2.2 - dx * 2.2}l${-dx * 2.2 + dy * 2.2} ${-dy * 2.2 - dx * 2.2}`
  return (
    <g className="onward" data-side={shape.side}>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={from.x} y1={from.y} x2={to.x} y2={to.y}>
        <stop offset="0" stopOpacity="0.65" />
        <stop offset="1" stopOpacity="0" />
      </linearGradient>
      <path d={`M${start.x} ${start.y}L${from.x} ${from.y}`} />
      <path data-ability={shape.ability} d={toPath(shape.areas)} style={{ fill: `url(#${id})` }} />
      {shape.ability !== 'guiding-light' && <path d={tip(6) + tip(11)} />}
    </g>
  )
}

interface Spot {
  x: number
  y: number
}
