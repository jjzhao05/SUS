import type { MapInfo, MapShapesFile, Replay } from '../data/types.ts'
import { apart } from '../lib/apart.ts'
import { readable } from '../lib/names.ts'
import type { Scene } from '../lib/scene.ts'
import { AbilityIcon } from './AbilityIcon.tsx'
import { DeathMark, Face } from './Face.tsx'
import { at, MapStage, useZoomMap } from './ZoomMap.tsx'

interface Props {
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  replay: Replay
  scene: Scene
  names: boolean
  onNames: (shown: boolean) => void
}

const MAX_ZOOM = 10
const HEAD = 28
const SMALL_HEAD = 22
/** From the middle of one head to the next, with room for its outline. */
const ROOM = 3
const NARROW = 560
const NOTHING: never[] = []
const ignore = () => {}
const noBadges = () => NOTHING

/** The players on the map at one moment. */
export function ReplayMap({ map, info, shapes, replay, scene, names, onNames }: Props) {
  const view = useZoomMap({ map, info, shapes, most: MAX_ZOOM })
  const { place, scale, size } = view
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
      {spike && <span className="spike" style={at(place(spike))} />}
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
            {hasSpike && <i className="spike" />}
            {ability && (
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
      {seen ? (
        <span>Dashed: last seen here</span>
      ) : (
        <span>
          <i className="spike" /> Spike
        </span>
      )}
    </>
  )
}
