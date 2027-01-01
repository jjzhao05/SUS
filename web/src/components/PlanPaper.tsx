import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MapInfo, MapShapesFile } from '../data/types.ts'
import { numbersAt } from '../lib/apart.ts'
import { createProjection, drawnArea } from '../lib/coords.ts'
import { readable } from '../lib/names.ts'
import type { PlayerRow, SidePlan, Suggestion } from '../lib/plan.ts'
import { siteLetters } from '../lib/spots.ts'
import { teleporterPoints } from '../lib/teleporters.ts'
import { spanText } from '../lib/times.ts'
import { Lineup } from './Lineup.tsx'
import { Teleporters } from './mapParts.tsx'

export const SIDE_TITLE = { attack: 'When they attack', defense: 'When they defend' }

/** Fits on US Letter and on A4, with the margins in styles.css. In pixels, 96 to the inch. */
const PAGE = { width: 710, height: 965 }
/** Smaller than this is hard to read. */
const SMALLEST = 0.62

interface Props {
  team: string
  map: string
  info: MapInfo
  shapes: MapShapesFile | null
  basis: string
  plans: SidePlan[]
  players: PlayerRow[]
  label: (player: string) => string
  notes: string
  /** Called with false when the notes are too long for one page. */
  onFit: (fits: boolean) => void
}

/** The page that prints: both sides, the players and our notes. Hidden on the screen. */
export function PlanPaper({ team, map, info, shapes, basis, plans, players, label, notes, onFit }: Props) {
  const content = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(1)
  // Everything gets smaller together until it fits. A smaller page also has longer lines, so this takes a few steps.
  useLayoutEffect(() => {
    const element = content.current!
    const fit = () => {
      let next = 1
      const heightAt = (k: number) => {
        element.style.width = `${PAGE.width / k}px`
        return element.scrollHeight * k
      }
      while (next > SMALLEST && heightAt(next) > PAGE.height) next = Math.max(SMALLEST, next - 0.02)
      onFit(heightAt(next) <= PAGE.height)
      setSize(next)
    }
    fit()
    let current = true
    document.fonts.ready.then(() => current && fit())
    return () => {
      current = false
    }
  }, [plans, players, notes, basis, label])

  return (
    <div className="paper" aria-hidden="true">
      <div ref={content} className="paper-page" style={{ width: PAGE.width / size, height: PAGE.height / size, zoom: size }}>
        <div>
          <div className="paper-head">
            <h1>
              {team} on {readable(map)}
            </h1>
            <span>{basis}</span>
          </div>
          <div className="paper-sides">
            {plans.map(({ side, suggestions, rounds }) => (
              <section key={side}>
                <h2>{SIDE_TITLE[side]}</h2>
                <PaperMap map={map} info={info} shapes={shapes} tips={suggestions} />
                {suggestions.length === 0 && <p>{rounds.length === 0 ? 'No rounds on this side.' : 'Not enough rounds for a clear tip.'}</p>}
                <ol>
                  {suggestions.map(({ text, when, evidence }, i) => (
                    <li key={text}>
                      <span className="tip-number">{i + 1}</span>
                      <div>
                        <b>{text}</b>
                        {when !== undefined && <b>{spanText(when)}</b>}
                        <small>{evidence}</small>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
          {plans.some((p) => p.suggestions.some((s) => s.estimated)) && <small>Smoke and wall spots are estimated.</small>}
          <div className="paper-foot">
            <section>
              <h3>Players and agents</h3>
              <Lineup players={players} label={label} />
            </section>
            <section>
              <h3>Our notes</h3>
              {notes.trim() ? <p className="paper-notes">{notes}</p> : Array.from({ length: 5 }, (_, i) => <hr key={i} />)}
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}

/** The printed map, in pixels. */
const MAP = { width: 335, height: 270 }
const NUMBER = 9.5
const LETTER = 17

function PaperMap({ map, info, shapes, tips }: { map: string; info: MapInfo; shapes: MapShapesFile | null; tips: Suggestion[] }) {
  const shape = shapes?.maps[map] ?? null
  const drawn = useMemo(() => {
    const projection = createProjection(drawnArea(info, shape, teleporterPoints(map)))
    const { width, height, toScreen, toPath } = projection
    const k = Math.min(MAP.width / width, MAP.height / height)
    const place = (xy: Parameters<typeof toScreen>[0]) => ({ x: toScreen(xy).x * k, y: toScreen(xy).y * k })
    const size = { width: width * k, height: height * k }
    const letters = siteLetters(info, shape?.plants ?? [], map).map(({ name, xy }) => ({ name, ...place(xy) }))
    return { projection, k, size, letters, numbers: numbersAt(tips, letters, place, 2 * NUMBER + 3, size), walls: shape && toPath(shape.walls), plants: shape && toPath(shape.plants) }
  }, [map, info, shape, tips])
  const { projection, k, size, letters, numbers, walls, plants } = drawn
  return (
    <svg className="paper-map" viewBox={`0 0 ${size.width} ${size.height}`} width={size.width} height={size.height}>
      <g transform={`scale(${k})`}>
        <Teleporters map={map} projection={projection} />
        {walls && <path className="paper-floor" d={walls} fillRule="evenodd" />}
        {plants && <path className="paper-plants" d={plants} fillRule="evenodd" />}
        {walls && <path className="paper-walls" d={walls} />}
      </g>
      {letters.map(({ name, x, y }) => (
        <text key={name} className="paper-letter" x={x} y={y + LETTER * 0.36} fontSize={LETTER}>
          {name}
        </text>
      ))}
      {numbers.map(
        (spot, i) =>
          spot && (
            <g key={i}>
              <circle cx={spot.x} cy={spot.y} r={NUMBER} />
              <text className="paper-number" x={spot.x} y={spot.y + 4}>
                {i + 1}
              </text>
            </g>
          ),
      )}
    </svg>
  )
}
