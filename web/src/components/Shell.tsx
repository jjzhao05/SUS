import type { ReactNode } from 'react'

/** The title and spacing of a page with a message, or one that scrolls. */
export function Shell({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          {lead && <p className="lead">{lead}</p>}
        </div>
      </div>
      {children}
    </div>
  )
}
