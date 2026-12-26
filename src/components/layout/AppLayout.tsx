import { useState } from 'react'
import { Link, Outlet } from 'react-router-dom'
import { AppNav } from './AppNav'
import { UPDATE_STORAGE_KEY, UpdateModal } from '../UpdateModal'

function shouldOpenUpdateModal(): boolean {
  try {
    return window.localStorage.getItem(UPDATE_STORAGE_KEY) !== '1'
  } catch {
    return false
  }
}

export function AppLayout() {
  const [showUpdate, setShowUpdate] = useState<boolean>(shouldOpenUpdateModal)

  const handleCloseUpdate = () => {
    try {
      window.localStorage.setItem(UPDATE_STORAGE_KEY, '1')
    } catch {
      /* ignore */
    }
    setShowUpdate(false)
  }

  return (
    <div className="min-h-screen flex flex-col sharp-corners">
      <AppNav />
      <main className="flex-1 max-w-screen-xl mx-auto w-full px-4">
        <Outlet />
      </main>
      <footer className="border-t-4 border-ink mt-16 py-6 text-center font-mono text-[10px] uppercase tracking-widest text-muted">
        <p>Edition Vol. 2.0 · Printed for the web · All the pace that&apos;s fit to sim</p>
        <div className="mt-3 flex items-center justify-center gap-6">
          <button
            type="button"
            onClick={() => setShowUpdate(true)}
            className="text-ink underline-offset-4 hover:underline hover:decoration-editorial-red hover:decoration-2 np-focus"
          >
            What&apos;s new
          </button>
          <Link
            to="/feedback"
            className="text-ink underline-offset-4 hover:underline hover:decoration-editorial-red hover:decoration-2 np-focus"
          >
            Send feedback
          </Link>
        </div>
      </footer>
      <UpdateModal open={showUpdate} onClose={handleCloseUpdate} />
    </div>
  )
}
