import { Link, useLocation } from 'react-router'
import { APP_NAME } from '../config.ts'
import { matchChoices, parseParams, toSearch } from '../lib/params.ts'
import { STEPS } from '../steps.ts'

/** Goes to the form on the home page and opens its list of opponents. */
export function chooseOpponent() {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' })
  const field = document.querySelector<HTMLInputElement>('.dock input')
  field?.focus({ preventScroll: true })
  // The list opens on a click, not on focus, so that the Tab key can pass it.
  field?.click()
}

export function Header() {
  const { pathname, search } = useLocation()
  const choices = matchChoices(parseParams(new URLSearchParams(search)))
  const keep = choices.team ? toSearch(choices) : ''
  if (pathname === '/') {
    return (
      <header className="header header-home">
        <Link className="brand" to="/" onClick={() => window.scrollTo(0, 0)}>
          {APP_NAME}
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
        {APP_NAME}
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
      <Link className="text-button change-opponent" to={{ pathname: '/', search: keep }} state={{ choose: true }}>
        Change opponent
      </Link>
    </header>
  )
}
