import { iconFile } from '../lib/names.ts'

const icons = import.meta.glob<string>('../assets/abilities/*.png', { eager: true, query: '?url', import: 'default' })

/** The game's own white icon for a smoke, a trap or the Operator. A plain cloud for a smoke that is no longer in the game. */
export function AbilityIcon({ id }: { id: string }) {
  const icon = icons[`../assets/abilities/${iconFile(id)}.png`]
  return icon ? (
    <img className="ability-icon" src={icon} alt="" />
  ) : (
    <svg className="ability-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.2 4.5 4.5 0 0 0 7 18z" />
    </svg>
  )
}
