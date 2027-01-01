import { useCallback, useMemo, useState, type Ref, useImperativeHandle } from 'react'
import type { MapInfo, MapShapesFile, SiteName } from '../data/types.ts'
import { onFloor, type Group } from '../lib/exact.ts'
import { placeLetters, rasterFloor, type Rect } from '../lib/labels.ts'
import type { Mark } from '../lib/marks.ts'
import { rate } from '../lib/outcomes.ts'
import type { SiteShare } from '../lib/sites.ts'
import { distance, siteLetters } from '../lib/spots.ts'
import { outOf, percent } from '../lib/stats.ts'
import { usualTime } from '../lib/times.ts'
import { Badge } from './Badge.tsx'
import { at, MapStage, Tip, useZoomMap, type Point } from './ZoomMap.tsx'

export interface SiteMapHandle {
  home: () => void
}

interface Props {
  ref: Ref<SiteMapHandle>
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  sites: SiteShare[]
  /** Where the chosen sign was used, most rounds first. */
  sign: Group[]
  open: SiteName | null
  /** The site the pointer is on, here or in the list. */
  pointed: SiteName | null
  names: boolean
  onNames: (shown: boolean) => void
  onPoint: (site: SiteName | null) => void
  onOpen: (site: SiteName | null) => void
  description: string
}

const MAX_ZOOM = 10
/** How far the glow reaches, and how close to a site's middle still counts as the site. In map units. */
const GLOW = 1000
const REACH = 1100
const SIGN_BADGE = 15
const SIGNS_ON_MAP = 4
const LABEL = { width: 76, height: 50 }

/** Each site's share of their attacks, as a number on a glow. */
export function SiteMap({ ref, map, info, shapes, sites, sign, open, pointed, names, onNames, onPoint, onOpen, description }: Props) {
  const view = useZoomMap({ map, info, shapes, most: MAX_ZOOM })
  const { shape, size, controls, projection, place, pixels, rest, atRest, lock, unlock, visible, gameAt, zoom, fit } = view
  useImperativeHandle(ref, () => ({ home: view.home }))

  const spots = useMemo(() => siteLetters(info, shape?.plants ?? [], map), [info, shape, map])
  // One mark for each round, so a site glows as much as it is attacked.
  const marks = useMemo(
    () => spots.flatMap(({ name, xy }) => (sites.find((s) => s.site === name)?.rounds ?? []).map((r): Mark => ({ xy, unit: r.round }))),
    [spots, sites],
  )

  // Chosen without looking at the view, so dragging the map never turns a dot into a badge.
  const signsAt = useCallback(
    (zoom: number) => {
      const badges: { x: number; y: number; radius: number; group: Group }[] = []
      for (const group of sign) {
        const spot = { ...pixels(group.xy, zoom), radius: SIGN_BADGE, group }
        if (badges.length < SIGNS_ON_MAP && badges.every((b) => Math.hypot(b.x - spot.x, b.y - spot.y) > 2 * SIGN_BADGE + 2)) badges.push(spot)
      }
      return badges
    },
    [sign, size, projection],
  )
  const badged = signsAt(zoom).map((b) => b.group)
  const badges = badged.map((group) => ({ ...place(group.xy), group })).filter((b) => visible(b))
  const dots = sign.filter((g) => !badged.includes(g)).map((g) => place(g.xy)).filter((d) => visible(d))

  const floor = useMemo(() => {
    if (!shape) return null
    const k = 900 / projection.width
    const rings = shape.walls.map((ring) => ring.map((xy): [number, number] => [projection.toScreen(xy).x * k, projection.toScreen(xy).y * k]))
    return { k, ...rasterFloor(rings, 900, projection.height * k) }
  }, [shape, projection])
  const lockedLabels = useMemo(() => {
    if (size.width === 0) return []
    const share = (rect: Rect) => {
      if (!floor) return 1
      const k = floor.k / fit
      return floor.share({ x: (rect.x - rest.x) * k, y: (rect.y - rest.y) * k, width: rect.width * k, height: rect.height * k })
    }
    const badges = signsAt(1).map((b) => ({ ...b, x: b.x + rest.x, y: b.y + rest.y }))
    return placeLetters(
      spots.map(({ name, xy }) => ({ name, ...atRest(xy), width: LABEL.width })),
      LABEL.height,
      90,
      { taken: controls, badges, area: size, floor: share },
    ).map(lock)
  }, [spots, signsAt, controls, size, floor, projection])
  const labels = unlock(lockedLabels)

  const [under, setUnder] = useState<{ site: SiteName; at: Point } | null>(null)
  function point(next: typeof under) {
    if (next?.site === under?.site) return
    setUnder(next)
    onPoint(next?.site ?? null)
  }
  /** Lets go of the site below the pointer, also after it was opened. */
  function release() {
    setUnder(null)
    onPoint(null)
  }
  function siteAt(at: Point): SiteName | null {
    const label = labels.find((l) => at.x >= l.x && at.x <= l.x + l.width && at.y >= l.y && at.y <= l.y + l.height)
    if (label) return label.lines[0] as SiteName
    const xy = gameAt(at)
    return spots.find((s) => (s.zone && onFloor([s.zone], xy)) || distance(s.xy, xy) < REACH)?.name ?? null
  }
  const middle = (site: SiteName) => place(spots.find((s) => s.name === site)!.xy)
  const shown = (site: SiteName) => sites.find((s) => s.site === site)!
  const marked = under?.site ?? pointed

  return (
    <MapStage
      zoom={view}
      marks={marks}
      spread={GLOW}
      contrast={1.7}
      description={description}
      names={names}
      onNames={onNames}
      badgesAt={signsAt}
      labels={lockedLabels}
      onPoint={(at) => {
        const site = at && siteAt(at)
        point(site ? { site, at: middle(site) } : null)
      }}
      onPick={(at) => {
        const site = siteAt(at)
        release()
        if (site !== open) onOpen(site)
      }}
      onEscape={() => open && onOpen(null)}
      drawn={
        <>
          {spots.map(
            ({ name, zone }) =>
              zone && (name === open || name === marked) && (
                <polygon key={name} className="site-zone" data-hover={name !== open || undefined} points={zone.map((xy) => Object.values(place(xy)).join()).join(' ')} />
              ),
          )}
          {dots.map(({ x, y }, i) => (
            <circle key={i} className="spot-use" cx={x} cy={y} r="3.5" />
          ))}
        </>
      }
      tip={
        under && !open && (
          <Tip at={under.at} size={size} gap={56}>
            <SiteTip {...shown(under.site)} />
          </Tip>
        )
      }
    >
      {badges.map(({ group, ...spot }, i) => (
        <span key={i} className="sign-badge" style={at(spot)}>
          <Badge group={group} radius={SIGN_BADGE} heat={1} filled />
        </span>
      ))}
      {labels.map((label) => {
        const site = label.lines[0] as SiteName
        const { attacked } = shown(site)
        return (
          <button
            key={site}
            type="button"
            className="site-share"
            data-quiet={rate(attacked) === 0 || undefined}
            aria-pressed={site === open}
            aria-label={`${site}: ${percent(attacked.part, attacked.whole)}, ${outOf(attacked.part, attacked.whole)} rounds`}
            style={{ left: label.x + label.width / 2, top: label.y + label.height / 2, width: label.width, height: label.height }}
            onFocus={(e) => e.target.matches(':focus-visible') && point({ site, at: middle(site) })}
            onBlur={() => point(null)}
            onClick={(e) => {
              e.stopPropagation()
              release()
              onOpen(site === open ? null : site)
            }}
          >
            {site}
            <b>{percent(attacked.part, attacked.whole)}</b>
          </button>
        )
      })}
    </MapStage>
  )
}

function SiteTip({ site, attacked, times }: SiteShare) {
  return (
    <>
      <h3>
        {site}, {percent(attacked.part, attacked.whole)}
      </h3>
      <p>{outOf(attacked.part, attacked.whole)} rounds</p>
      {times.length > 0 && <p>Usually get there: {usualTime(times).replace('No', 'no')}</p>}
      <p className="muted">Click to see every round.</p>
    </>
  )
}
