import { APP_NAME } from '../config.ts'

/** The same S as the tab icon in index.html, without its background. */
export function Logo() {
  return (
    <svg className="logo" viewBox="3.9 3.4 24.2 25.2" role="img" aria-label={APP_NAME}>
      <path fill="#fff" d="M3.92 3.40L27.34 3.40L21.25 9.49L11.27 9.49L11.27 10.75L17.39 13.35L12.84 17.90L3.92 14.11z" />
      <path fill="#5BB4F0" d="M28.08 28.60L4.66 28.60L10.75 22.51L20.73 22.51L20.73 21.25L14.61 18.65L19.16 14.10L28.08 17.89z" />
    </svg>
  )
}
