import { useState } from 'react'

export type Theme = 'light' | 'dark'

/** index.html reads the same key before the page is drawn, so it never flashes in the wrong colors. */
const KEY = 'scouting.theme'

const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')

export function useTheme() {
  const [theme, setTheme] = useState(currentTheme)
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    setTheme(next)
    try {
      window.localStorage.setItem(KEY, next)
    } catch {
      // Storage can be blocked. The choice then lasts until the page is reloaded.
    }
  }
  return { theme, toggle }
}
