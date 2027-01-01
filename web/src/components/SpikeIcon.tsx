import type { CSSProperties } from 'react'

const BODY = 'M12 16.5H60L63 20V25L41 63.5L39 65.5H33L31 63.5L9 25V20Z'
const CORNERS = 'M17 20L21 27H13.5ZM53.5 20L57.5 27H50ZM36 54L40 58.5H32Z'

/** The spike, drawn after the icon the game shows on its own minimap. */
export function SpikeIcon({ style }: { style?: CSSProperties }) {
  return (
    <svg className="spike" viewBox="4 10 64 61" style={style} aria-hidden="true">
      <path className="spike-edge" d={BODY} />
      <path className="spike-body" d={BODY} />
      <circle cx="36" cy="34.5" r="13.5" />
      <path d={CORNERS} />
      <path d="M36 16V22M24 41L20.5 43.5M48 41L51.5 43.5" className="spike-gap" />
      <path className="spike-core" d="M36 26.5L43.5 30.5V39L36 43L28.5 39V30.5Z" />
    </svg>
  )
}
