import { useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { applyDevGateFromUrl } from './config/devGate'
import { loadDraftBadges } from './engine/badges'
import { initAnalytics } from './lib/analytics'
import { AppLayout } from './components/layout/AppLayout'
import { Home } from './pages/Home'
import { Play } from './pages/Play'
import { HowToPlay } from './pages/HowToPlay'
import { Admin } from './pages/Admin'
import { Sandbox } from './pages/Sandbox'
import { TrophyCabinet } from './pages/TrophyCabinet'
import { Feedback } from './pages/Feedback'

export default function App() {
  useEffect(() => {
    initAnalytics()
    applyDevGateFromUrl()
    loadDraftBadges().catch(console.error)
  }, [])

  const routerBase = import.meta.env.BASE_URL.replace(/\/$/, '')

  return (
    <BrowserRouter basename={routerBase || undefined}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Home />} />
          <Route path="/play" element={<Play />} />
          <Route path="/sandbox" element={<Sandbox />} />
          <Route path="/how-to-play" element={<HowToPlay />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/dev" element={<Navigate to="/sandbox" replace />} />
          <Route path="/trophy-cabinet" element={<TrophyCabinet />} />
          <Route path="/feedback" element={<Feedback />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
