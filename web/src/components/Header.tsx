import { useMemo } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { loadHabits } from '../data/source.ts'
import { useResource } from '../data/useResource.ts'
import { mapShown, mapsPlayed, toMap } from '../lib/filters.ts'
import { matchChoices, parseParams, toSearch } from '../lib/params.ts'
import { STEPS } from '../steps.ts'
import { Logo } from './Logo.tsx'
import { MapMenu } from './MapMenu.tsx'

/** Goes to the top of the home page, with the cursor in the team field. The list stays closed, as it would cover the title. */
export function chooseOpponent() {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  document.querySelector<HTMLInputElement>('.dock input')?.focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' })
}

/** "Cloud9 on Haven". Empty until the team is loaded. */
function Viewing() {
  const [search, setSearch] = useSearchParams()
  const params = parseParams(search)
  const team = useResource(params.team, loadHabits)
  const habits = team.status === 'ready' ? team.data : null
  const maps = useMemo(() => (habits ? mapsPlayed(habits) : []), [habits])
  const map = mapShown(maps, params.map)
  if (!habits || !map) return null
  return (
    <div className="viewing">
      <b title={habits.name}>{habits.name}</b>
      <span className="muted">on</span>
      <MapMenu maps={maps} value={map} onChange={(m) => setSearch(toSearch(toMap(habits, params, m)), { preventScrollReset: true })} />
    </div>
  )
}

export function Header() {
  const { pathname, search } = useLocation()
  const choices = matchChoices(parseParams(new URLSearchParams(search)))
  const keep = choices.team ? toSearch(choices) : ''
  if (pathname === '/') {
    return (
      <header className="header header-home">
        <Link className="brand" to="/" onClick={() => window.scrollTo(0, 0)}>
          <Logo />
        </Link>
        <button type="button" className="text-button" onClick={chooseOpponent}>
          Choose an opponent
        </button>
      </header>
    )
  }
  return (
    <header className="header">
      <Link className="brand" to="/">
        <Logo />
      </Link>
      <nav aria-label="Report steps">
        <ol className="steps">
          {STEPS.filter(({ path }) => path !== '/').map(({ name, path }) => (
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
      {STEPS.some(({ path }) => path === pathname) && <Viewing />}
      <Link className="text-button change-opponent" to={{ pathname: '/', search: keep }} state={{ choose: true }}>
        Change opponent
      </Link>
    </header>
  )
}
