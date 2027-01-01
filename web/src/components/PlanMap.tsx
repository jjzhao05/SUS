import { useCallback, useImperativeHandle, useMemo, useState, type Ref } from 'react'
import type { MapInfo, MapShapesFile, XY } from '../data/types.ts'
import { numbersAt } from '../lib/apart.ts'
import type { Suggestion } from '../lib/plan.ts'
import { siteLetters } from '../lib/spots.ts'
import { spanText } from '../lib/times.ts'
import { at, MapStage, Tip, useZoomMap, type Point } from './ZoomMap.tsx'

export interface PlanMapHandle {
  home: () => void
  /** Goes to a tip's place. */
  show: (tip: Suggestion) => void
}

interface Props {
  ref: Ref<PlanMapHandle>
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  tips: Suggestion[]
  /** The chosen tip, and the one the pointer is on. Counted from 0. */
  open: number | null
  pointed: number | null
  names: boolean
  onNames: (shown: boolean) => void
  onPoint: (tip: number | null) => void
  onOpen: (tip: number | null) => void
  description: string
}

const MAX_ZOOM = 10
const CLOSER = { spot: 2.3, site: 1.7 }
const NUMBER = 15
/** From the middle of one number to the next, or to a site's letter. */
const GAP = 36
/** Zoomed in this far, every use gets its own dot. */
const DOTS_FROM = 1.5
const NOTHING: never[] = []

/** The numbered tips, on a heatmap of what they are based on. */
export function PlanMap({ ref, map, info, shapes, tips, open, pointed, names, onNames, onPoint, onOpen, description }: Props) {
  const view = useZoomMap({ map, info, shapes, most: MAX_ZOOM })
  const { shape, size, controls, projection, place, pixels, atRest, gameAtRest, visible, zoom } = view
  const sites = useMemo(() => siteLetters(info, shape?.plants ?? [], map), [info, shape, map])
  useImperativeHandle(ref, () => ({
    home: view.home,
    show: ({ at: where }) => {
      const site = sites.find((s) => s.name === where)
      if (site) view.show(site.xy, CLOSER.site)
      else if (where && typeof where !== 'string') view.show(where, CLOSER.spot)
      else view.home()
    },
  }))

  const marks = useMemo(
    () => (open === null ? tips : [tips[open]!]).flatMap(({ marks = [] }, i) => marks.map(({ xy, unit }) => ({ xy, unit: `${i}|${unit}` }))),
    [tips, open],
  )
  // Placed while the whole map shows, then they stay on that spot.
  const numberSpots = useMemo(() => {
    if (size.width === 0) return []
    const letters = sites.map(({ name, xy }) => ({ name, ...atRest(xy) }))
    return numbersAt(tips, letters, atRest, GAP, size, controls).flatMap((spot, i) => (spot ? [{ xy: gameAtRest(spot), i }] : []))
  }, [tips, sites, size, controls, projection])
  const badgesAt = useCallback((zoom: number) => numberSpots.map(({ xy }) => ({ ...pixels(xy, zoom), radius: NUMBER })), [numberSpots, size, projection])
  const numbers = numberSpots.map(({ xy, i }) => ({ ...place(xy), i, radius: NUMBER })).filter((n) => visible(n, NUMBER))

  const [under, setUnder] = useState<number | null>(null)
  function point(tip: number | null) {
    if (tip === under) return
    setUnder(tip)
    onPoint(tip)
  }
  const numberAt = ({ x, y }: Point) => numbers.find((n) => Math.hypot(n.x - x, n.y - y) < NUMBER + 4)?.i ?? null
  const marked = pointed ?? open
  // Without a place on the map there is nothing to point out.
  const strong = marked !== null && tips[marked]?.at ? marked : null
  const outlined = new Set((strong === null ? tips : [tips[strong]!]).map((t) => t.at))
  const dots: XY[] = open !== null && zoom > DOTS_FROM && tips[open]!.when?.to !== Infinity ? (tips[open]!.marks ?? NOTHING).map((m) => m.xy) : NOTHING
  const tip = under === null ? null : numbers.find((n) => n.i === under)

  return (
    <MapStage
      zoom={view}
      marks={marks}
      description={description}
      names={names}
      onNames={onNames}
      badgesAt={badgesAt}
      onPoint={(at) => point(at && numberAt(at))}
      onPick={(at) => {
        const i = numberAt(at)
        point(null)
        if (i !== null || open !== null) onOpen(i === open ? null : i)
      }}
      onEscape={() => open !== null && onOpen(null)}
      drawn={
        <>
          {sites.map(({ name, zone }) => zone && outlined.has(name) && <polygon key={name} className="site-zone" points={zone.map((xy) => Object.values(place(xy)).join()).join(' ')} />)}
          {dots.map((xy, i) => {
            const { x, y } = place(xy)
            return <circle key={i} className="spot-use" cx={x} cy={y} r="3" />
          })}
        </>
      }
      tip={
        tip && tip.i !== open && (
          <Tip at={tip} size={size} gap={24}>
            <TipNote {...tips[tip.i]!} />
          </Tip>
        )
      }
    >
      {numbers.map(({ i, ...spot }) => (
        <button
          key={i}
          type="button"
          className="tip-number"
          data-dim={(strong !== null && strong !== i) || undefined}
          data-strong={strong === i || undefined}
          aria-pressed={i === open}
          aria-label={`${i + 1}: ${tips[i]!.text}`}
          style={at(spot)}
          onFocus={(e) => e.target.matches(':focus-visible') && point(i)}
          onBlur={() => point(null)}
          onClick={(e) => {
            e.stopPropagation()
            point(null)
            onOpen(i === open ? null : i)
          }}
        >
          {i + 1}
        </button>
      ))}
    </MapStage>
  )
}

function TipNote({ text, when, evidence }: Suggestion) {
  return (
    <>
      <h3>{text}</h3>
      {when !== undefined && (
        <p>
          <b>{spanText(when)}</b>
        </p>
      )}
      <p className="muted">{evidence}</p>
    </>
  )
}

