import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { toSearch, type ReportParams } from '../lib/params.ts'

interface Props {
  title: string
  lead?: ReactNode
  /** The match choices the buttons pass on. Without them there are no buttons. */
  change?: ReportParams
  /** Where the main button goes. */
  next: { path: string; label: string }
  children: ReactNode
}

/** The title, buttons and spacing of every report page. */
export function Shell({ title, lead, change, next, children }: Props) {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          {lead && <p className="lead">{lead}</p>}
        </div>
        {change && (
          <div className="page-links">
            <Link className="button button-light" to={`/${toSearch(change)}`}>
              Change opponent
            </Link>
            <Link className="button" to={next.path + toSearch(change)}>
              {next.label}
            </Link>
          </div>
        )}
      </div>
      {children}
    </div>
  )
}
