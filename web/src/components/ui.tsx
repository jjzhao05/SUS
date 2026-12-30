import { useEffect, type ReactNode } from 'react'
import { APP_NAME } from '../config.ts'
import { DataError } from '../data/source.ts'

export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | ${APP_NAME}`
  }, [title])
}

export function Cloud({ className = '' }: { className?: string }) {
  return (
    <svg className={`cloud ${className}`} viewBox="0 0 20 7" shapeRendering="crispEdges" aria-hidden="true">
      <path fill="currentColor" d="M5 0h6v2h1V1h5v3h3v3H0V4h2V2h3z" />
    </svg>
  )
}

interface MessageProps {
  title: string
  children: ReactNode
  action?: ReactNode
  as?: 'h1' | 'h2'
  role?: 'alert' | 'status'
}

export function Message({ title, children, action, as: Heading = 'h2', role }: MessageProps) {
  return (
    <div className="card message" role={role}>
      <Heading className="card-title">{title}</Heading>
      <p>{children}</p>
      {action}
    </div>
  )
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="loading" role="status">
      <span className="loading-blocks" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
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
