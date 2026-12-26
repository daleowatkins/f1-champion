import { useEffect } from 'react'
import { Link } from 'react-router-dom'

export const UPDATE_VERSION = '2.0'
export const UPDATE_STORAGE_KEY = 'f1-champion-update-seen-v2.0'

interface UpdateItem {
  tag: string
  title: string
  detail: string
}

const UPDATES: UpdateItem[] = [
  {
    tag: '2026 Grid',
    title: 'Full 11-Team Grid Overhaul',
    detail:
      'Added Cadillac (Sergio Pérez & Valtteri Bottas), promoted Isack Hadjar to Red Bull, paired Liam Lawson with rookie Arvid Lindblad at Racing Bulls, and updated Alpine with Franco Colapinto.',
  },
  {
    tag: 'New Mode',
    title: 'Sandbox & Multi-Team Free Mode',
    detail:
      'Search and pick any historical driver or component (1950–2026), lock & randomize slots, or race up to 4 custom squads head-to-head in one 24-race season.',
  },
  {
    tag: 'Theme',
    title: 'Dark Mode (“Night Edition”)',
    detail:
      'Toggle between classic newsprint and dark mode anytime from the top header — including dark-adapted championship results tables.',
  },
  {
    tag: 'Draft UX',
    title: 'Bottom “Spin Again” Button',
    detail:
      'The re-spin button now sits right below the options list so you can re-roll immediately without scrolling back to the top.',
  },
  {
    tag: 'Simulation',
    title: 'Speed Controls & Front-Page Headlines',
    detail:
      'Everyone can now switch between 1×, 2×, or Skip to results mid-season, plus read generated newspaper dispatches summarizing every campaign.',
  },
  {
    tag: 'Challenges',
    title: 'Era Draft Filters & Expanded Trophy Cabinet',
    detail:
      'Filter Classic/Expert pools by Turbo, V10, Hybrid, or Underdogs Only — and track Personal Bests, past squads, and replay links in your Trophy Cabinet.',
  },
]

interface Props {
  open: boolean
  onClose: () => void
}

export function UpdateModal({ open, onClose }: Props) {
  useEffect(() => {
    if (!open) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto border-2 border-ink bg-paper text-foreground shadow-[6px_6px_0_0_var(--color-ink)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b-4 border-ink p-5 sm:p-6 flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-widest text-accent font-semibold mb-1.5">
              Special Edition · Update v{UPDATE_VERSION}
            </p>
            <h2
              id="update-modal-title"
              className="font-serif text-2xl sm:text-3xl font-black tracking-tight text-foreground"
            >
              What&apos;s New in F1 Champion
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close update notice"
            className="np-btn-secondary min-h-0 h-9 w-9 p-0 text-base shrink-0 np-focus"
          >
            ×
          </button>
        </div>

        <div className="p-5 sm:p-6 divide-y divide-muted-border">
          {UPDATES.map((item) => (
            <div key={item.title} className="py-3.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="np-meta-chip text-[10px] text-accent border-accent">
                  {item.tag}
                </span>
                <h3 className="font-serif font-bold text-base text-foreground">{item.title}</h3>
              </div>
              <p className="text-sm text-muted leading-relaxed">{item.detail}</p>
            </div>
          ))}
        </div>

        <div className="border-t-2 border-ink bg-neutral-100 p-4 sm:p-5 flex flex-col sm:flex-row gap-3 justify-end">
          <Link
            to="/sandbox"
            onClick={onClose}
            className="np-btn-secondary text-xs w-full sm:w-auto np-focus"
          >
            Try Sandbox
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="np-btn-primary text-xs w-full sm:w-auto np-focus"
          >
            Start playing
          </button>
        </div>
      </div>
    </div>
  )
}
