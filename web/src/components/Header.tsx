import { Link, useLocation } from 'react-router'
import { APP_NAME } from '../config.ts'
import { matchChoices, parseParams, toSearch } from '../lib/params.ts'
import { STEPS } from '../steps.ts'

export function Header() {
  const { pathname, search } = useLocation()
  const choices = matchChoices(parseParams(new URLSearchParams(search)))
  const keep = choices.team ? toSearch(choices) : ''
  return (
    <header className="header">
      <Link className="brand" to="/">
        {APP_NAME}
      </Link>
      <nav aria-label="Report steps">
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
    </header>
  )
}
