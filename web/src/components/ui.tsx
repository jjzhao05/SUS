import { useEffect, type ReactNode } from 'react'
import { APP_FULL_NAME, APP_NAME } from '../config.ts'
import { DataError } from '../data/source.ts'
import { rate, type Share } from '../lib/outcomes.ts'
import { percent } from '../lib/stats.ts'

export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | ${APP_NAME}`
  }, [title])
}

/** A thin bar. The numbers beside it say the same, so screen readers skip it. */
export function Meter({ share, compare }: { share: number; compare?: number | null }) {
  return (
    <span className="meter" aria-hidden="true">
      <i style={{ width: `${share * 100}%` }} />
      {compare !== undefined && compare !== null && <b style={{ left: `${compare * 100}%` }} />}
    </span>
  )
}

interface ShareBarProps {
  label: string
  share: Share
  /** The numbers behind it. */
  note: ReactNode
  /** A white line on the bar. */
  compare?: number | null
  top?: boolean
}

/** A percentage with its bar, and the count below it. */
export function ShareBar({ label, share, note, compare, top }: ShareBarProps) {
  return (
    <li data-top={top || undefined}>
      <span>
        <b>{label}</b>
        <strong>{percent(share.part, share.whole)}</strong>
      </span>
      <Meter share={rate(share)} compare={compare} />
      <small>{note}</small>
    </li>
  )
}

interface MessageProps {
  title: string
  children?: ReactNode
  action?: ReactNode
  as?: 'h1' | 'h2'
  role?: 'alert' | 'status'
}

export function Message({ title, children, action, as: Heading = 'h2', role }: MessageProps) {
  return (
    <div className="card message" role={role}>
      <Heading className="card-title">{title}</Heading>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      Loading {what}
    </div>
  )
}

export function ErrorMessage({ error, retry, what }: { error: unknown; retry: () => void; what: string }) {
  const kind = error instanceof DataError ? error.kind : 'network'
  const text = {
    missing: `The ${what} file is missing. Create the data files with the steps in web/README.md, then try again.`,
    network: `We couldn't load the ${what}. Check that the app's local server is still running, then try again.`,
    invalid: `The ${what} file is damaged or in an old format. Export the data again, then try again.`,
  }[kind]
  return (
    <Message
      title={kind === 'missing' ? 'Data not found' : 'Loading failed'}
      role="alert"
      action={
        <button type="button" className="button" onClick={retry}>
          Try again
        </button>
      }
    >
      {text}
    </Message>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="notice">
      <span className="notice-mark" aria-hidden="true">
        !
      </span>
      <span>{children}</span>
    </p>
  )
}

export const LineKey = ({ children }: { children: ReactNode }) => (
  <p className="line-key muted">
    <i aria-hidden="true" /> {children}
  </p>
)

export function Credits() {
  return (
    <footer className="footer">
      {APP_NAME}: {APP_FULL_NAME}. Match data: GRID and Cloud9. Art: Riot Games, via valorant-api.com. Not endorsed by Riot Games.
    </footer>
  )
}
