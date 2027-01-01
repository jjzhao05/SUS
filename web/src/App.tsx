import { useEffect, useRef } from 'react'
import { Link, Route, Routes, useLocation } from 'react-router'
import { Header } from './components/Header.tsx'
import { Message, usePageTitle } from './components/ui.tsx'
import { APP_FULL_NAME, APP_NAME } from './config.ts'
import { HabitsPage } from './pages/Habits.tsx'
import { NextPage } from './pages/Next.tsx'
import { OpponentPage } from './pages/Opponent.tsx'
import { PlanPage } from './pages/Plan.tsx'
import { ReplayPage } from './pages/Replay.tsx'

export function App() {
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const shown = useRef(pathname)

  // After moving to another page, start at its top and tell screen readers about it.
  useEffect(() => {
    if (shown.current === pathname) return
    shown.current = pathname
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [pathname])

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" ref={main} tabIndex={-1}>
        <Routes>
          <Route path="/" element={<OpponentPage />} />
          <Route path="/habits" element={<HabitsPage />} />
          <Route path="/next" element={<NextPage />} />
          <Route path="/replay" element={<ReplayPage />} />
          <Route path="/plan" element={<PlanPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <footer className="footer">{APP_NAME} stands for {APP_FULL_NAME}. Match data: GRID and Cloud9. Location names, agent pictures and icons: valorant-api.com. The pictures and icons belong to Riot Games, which doesn't endorse this app.</footer>
    </>
  )
}

function NotFound() {
  usePageTitle('Page not found')
  return (
    <div className="page">
      <Message title="Page not found" as="h1" action={<Link className="button" to="/">Pick an opponent</Link>}>
        This link doesn't lead to a page.
      </Message>
    </div>
  )
}
