import { Link, useLocation } from 'react-router'
import { APP_NAME } from '../config.ts'
import { matchChoices, parseParams, toSearch } from '../lib/params.ts'
import { useTheme } from '../lib/theme.ts'
import { STEPS } from '../steps.ts'
import { Cloud } from './ui.tsx'

export function Header() {
  const { pathname, search } = useLocation()
  const choices = matchChoices(parseParams(new URLSearchParams(search)))
  const keep = choices.team ? toSearch(choices) : ''
  return (
    <header className="header">
      <Link className="brand" to="/">
        <Cloud />
        {APP_NAME}
      </Link>
      <nav aria-label="Report steps">
        <ol className="steps">
          {STEPS.map(({ name, path }, i) => (
            <li key={name}>
              {path ? (
                <Link
                  className="step"
                  // The current step keeps its full link, so clicking it doesn't clear any filters.
                  to={pathname === path ? path + search : path + keep}
                  aria-current={pathname === path ? 'page' : undefined}
                >
                  {i + 1} {name}
                </Link>
              ) : (
                <span className="step" role="link" aria-disabled="true">
                  {i + 1} {name}
                  <small>Coming soon</small>
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <ThemeButton />
    </header>
  )
}

/** Says which mode a click switches to. */
function ThemeButton() {
  const { theme, toggle } = useTheme()
  const next = theme === 'dark' ? 'Light' : 'Dark'
  return (
    <button type="button" className="theme-button" onClick={toggle}>
      <svg viewBox="0 0 9 9" shapeRendering="crispEdges" aria-hidden="true">
        <path
          fill="currentColor"
          d={
            next === 'Light'
              ? 'M3 2h3v1h1v3H6v1H3V6H2V3h1zM4 0h1v1H4zM4 8h1v1H4zM0 4h1v1H0zM8 4h1v1H8zM1 1h1v1H1zM7 1h1v1H7zM1 7h1v1H1zM7 7h1v1H7z'
              : 'M3 0h2v1H4v1H3v3h1v1h3V5h2v1H8v1H7v1H6v1H3V8H2V7H1V6H0V3h1V2h1V1h1z'
          }
        />
      </svg>
      {next} mode
    </button>
  )
}
