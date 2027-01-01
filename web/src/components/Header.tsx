import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { APP_FULL_NAME, APP_NAME } from '../config.ts'
import { loadHabits } from '../data/source.ts'
import type { MapInfo, MapShape } from '../data/types.ts'
import { useResource } from '../data/useResource.ts'
import { createProjection, drawnArea } from '../lib/coords.ts'
import { mapsPlayed } from '../lib/filters.ts'
import { readable } from '../lib/names.ts'
import { matchChoices, parseParams, toSearch } from '../lib/params.ts'
import { teleporterPoints } from '../lib/teleporters.ts'
import { STEPS } from '../steps.ts'
import { loadMapFiles } from './Report.tsx'

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Goes to the form on the home page and opens its list of opponents. */
export function chooseOpponent() {
  window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' })
  const field = document.querySelector<HTMLInputElement>('.dock input')
  field?.focus({ preventScroll: true })
  // The list opens on a click, not on focus, so that the Tab key can pass it.
  field?.click()
}

export function Header() {
  const { pathname, search } = useLocation()
  const choices = matchChoices(parseParams(new URLSearchParams(search)))
  const keep = choices.team ? toSearch(choices) : ''
  const home = pathname === '/'
  return (
    <header className="header">
      <Link className="brand" to="/" onClick={() => home && window.scrollTo(0, 0)}>
        <b>{APP_NAME}</b>
        <span>{APP_FULL_NAME}</span>
      </Link>
      {home ? (
        <HomeSteps />
      ) : (
        <nav aria-label="Report">
          <ol className="steps">
            {STEPS.map(({ name, path }) => (
              <li key={name}>
                <Link
                  className="step"
                  // The current step keeps its full link, so clicking it doesn't clear any filters.
                  to={pathname === path ? path + search : path + keep}
                  aria-current={pathname === path ? 'page' : undefined}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
      )}
      {home ? (
        <button type="button" className="header-pick" onClick={chooseOpponent}>
          Pick opponent
        </button>
      ) : (
        <Matchup team={choices.team} map={choices.map} keep={keep} />
      )}
    </header>
  )
}

function HomeSteps() {
  const [current, setCurrent] = useState<string | null>(null)
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const shown = entries.find((e) => e.isIntersecting)
        if (shown) setCurrent(shown.target.id)
        else setCurrent((id) => (entries.some((e) => e.target.id === id) ? null : id))
      },
      { rootMargin: '-50% 0px -50% 0px' },
    )
    document.querySelectorAll('[data-stop]').forEach((stop) => observer.observe(stop))
    return () => observer.disconnect()
  }, [])
  return (
    <nav aria-label="On this page">
      <ol className="steps">
        {STEPS.map(({ name, path }) => {
          const id = path.slice(1)
          return (
            <li key={name}>
              <button
                type="button"
                className="step"
                aria-current={current === id || undefined}
                onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' })}
              >
                {name}
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

function Matchup({ team, map, keep }: { team: string | null; map: string | null; keep: string }) {
  const habits = useResource(team, loadHabits)
  const files = useResource('maps', loadMapFiles)
  const data = habits.status === 'ready' ? habits.data : null
  const shown = useMemo(() => {
    const played = data ? mapsPlayed(data) : []
    return (played.find((m) => m.map === map) ?? played[0])?.map ?? null
  }, [data, map])
  const info = files.status === 'ready' && shown ? files.data[0][shown] : undefined
  const shape = files.status === 'ready' && shown ? files.data[1]?.maps[shown] : undefined
  return (
    <Link className="matchup" to={{ pathname: '/', search: keep }} state={{ choose: true }}>
      {shown && info && shape && <MapOutline map={shown} info={info} shape={shape} />}
      {data && (
        <span className="matchup-text">
          <b>{data.name}</b>
          {shown && <small>{readable(shown)}</small>}
        </span>
      )}
      <span className="matchup-change">{data ? 'Change' : 'Pick opponent'}</span>
    </Link>
  )
}

function MapOutline({ map, info, shape }: { map: string; info: MapInfo; shape: MapShape }) {
  const { width, height, path } = useMemo(() => {
    const { width, height, toPath } = createProjection(drawnArea(info, shape, teleporterPoints(map)))
    return { width, height, path: toPath(shape.walls) }
  }, [map, info, shape])
  return (
    <svg className="matchup-map" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={path} fillRule="evenodd" />
    </svg>
  )
}
