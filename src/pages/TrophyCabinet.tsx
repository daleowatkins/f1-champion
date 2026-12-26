import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { computePersonalBests, getTrophyCabinet, type ArchivedRun } from '../lib/trophyCabinet'
import { DRAFT_FILTER_OPTIONS, SLOT_LABELS } from '../types/game'

function replayUrlForRun(run: ArchivedRun): string {
  const params = new URLSearchParams({
    mode: run.mode ?? 'classic',
    seed: String(run.runSeed),
  })
  if (run.eraPolicy === 'historical-first-spin') {
    params.set('era', 'historical')
  }
  if (run.draftFilter && run.draftFilter !== 'all') {
    params.set('filter', run.draftFilter)
  }
  return `/play?${params.toString()}`
}

function filterLabel(id?: string): string | null {
  if (!id || id === 'all') return null
  return DRAFT_FILTER_OPTIONS.find((f) => f.id === id)?.label ?? id
}

export function TrophyCabinet() {
  const cabinet = useMemo(() => getTrophyCabinet(), [])
  const bests = useMemo(() => computePersonalBests(cabinet.runs), [cabinet.runs])
  const [expandedId, setExpandedId] = useState<string | null>(null)

  return (
    <div className="py-10">
      <p className="np-label mb-2">Sports desk</p>
      <h1 className="font-serif text-4xl sm:text-5xl font-black tracking-tight mb-2 text-ink border-b-4 border-ink pb-4">
        Trophy Cabinet
      </h1>
      <p className="text-muted text-sm mb-8 max-w-xl">
        Achievements, personal bests, and season tiers from your Classic &amp; Expert runs —
        duplicates stack on the shelf.
      </p>

      <div className="mb-8">
        <p className="np-label mb-3">Personal bests</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border border-ink bg-paper">
          {[
            { label: 'Total Runs', value: String(bests.totalRuns) },
            { label: 'WCC Titles', value: String(bests.championships) },
            {
              label: 'Highest Points',
              value: bests.highestPoints !== null ? String(bests.highestPoints) : '—',
            },
            {
              label: 'Most Wins',
              value: bests.mostWins !== null ? String(bests.mostWins) : '—',
            },
            {
              label: 'Lowest-OVR Champ',
              value: bests.lowestOvrChampion ? `${bests.lowestOvrChampion.teamStrength} OVR` : '—',
              hint: bests.lowestOvrChampion ? `${bests.lowestOvrChampion.year} season` : undefined,
            },
          ].map((stat, i) => (
            <div
              key={stat.label}
              className={`p-4 text-center border-ink ${i > 0 ? 'border-l' : ''} ${
                i >= 2 ? 'border-t sm:border-t-0' : ''
              } ${i === 4 ? 'col-span-2 sm:col-span-1' : ''}`}
            >
              <p className="font-mono text-[10px] uppercase tracking-widest text-muted mb-1">
                {stat.label}
              </p>
              <p className="font-serif text-2xl font-black text-foreground tabular-nums">
                {stat.value}
              </p>
              {stat.hint && <p className="text-[10px] text-muted mt-0.5 font-mono">{stat.hint}</p>}
            </div>
          ))}
        </div>
      </div>

      <div className="trophy-cabinet-frame mb-8 newsprint-texture">
        <p className="font-mono text-[10px] uppercase tracking-widest text-muted mb-4">
          Fig. 2.1 — Season honours
        </p>
        <div className="trophy-cabinet-shelf">
          {cabinet.trophies.length === 0 ? (
            <p className="text-muted text-center py-16 text-sm font-mono uppercase tracking-widest">
              No trophies yet — complete a season to fill the shelf.
            </p>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-0 border border-ink">
              {cabinet.trophies.map((trophy, i) => (
                <div
                  key={trophy.id}
                  className={`trophy-slot border-0 border-r border-b border-ink ${
                    (i + 1) % 5 === 0 ? 'md:border-r-0' : ''
                  }`}
                  title={`${trophy.label} ×${trophy.count}`}
                >
                  <span className="text-4xl sm:text-5xl grayscale hover:sepia-[50%] transition-all">
                    {trophy.emoji}
                  </span>
                  <p className="text-[10px] sm:text-xs text-center text-muted mt-2 leading-tight px-1 font-mono uppercase tracking-wide">
                    {trophy.label}
                  </p>
                  {trophy.count > 1 && (
                    <span className="trophy-count-badge">{trophy.count}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {cabinet.runs.length > 0 && (
        <div>
          <h2 className="np-label mb-3">Recent runs ({cabinet.runs.length})</h2>
          <div className="border border-ink divide-y divide-ink bg-paper">
            {cabinet.runs.map((run) => {
              const isOpen = expandedId === run.id
              const fLabel = filterLabel(run.draftFilter)
              return (
                <div key={run.id}>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : run.id)}
                    className="w-full text-left flex flex-wrap items-center justify-between gap-2 text-sm py-3 px-4 hover:bg-neutral-100 transition-colors np-focus"
                    aria-expanded={isOpen}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-serif font-bold text-foreground">{run.tier}</span>
                      {fLabel && (
                        <span className="np-meta-chip text-[10px] text-accent border-accent">
                          {fLabel}
                        </span>
                      )}
                    </div>
                    <span className="text-muted font-mono text-xs uppercase tracking-wide">
                      {run.year} · P{run.wccPosition} WCC
                      {typeof run.totalPoints === 'number' ? ` · ${run.totalPoints} pts` : ''}
                      {typeof run.wins === 'number' ? ` · ${run.wins}W` : ''}
                      {typeof run.teamStrength === 'number' ? ` · ${run.teamStrength} OVR` : ''}
                    </span>
                    <span className="text-muted text-xs font-mono">
                      Seed {run.runSeed} {isOpen ? '▲' : '▼'}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="border-t border-muted-border bg-neutral-100 px-4 py-4 space-y-3">
                      {run.picksSummary && run.picksSummary.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                          {run.picksSummary.map((p) => (
                            <div key={`${run.id}-${p.slot}`} className="np-well p-2.5">
                              <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                                {SLOT_LABELS[p.slot]}
                              </p>
                              <p className="font-serif font-bold text-sm text-foreground truncate">
                                {p.name}
                              </p>
                              <p className="font-mono text-[10px] text-muted">
                                {p.constructorName} {p.year} · {p.rating} OVR
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted font-mono">
                          Squad details were not recorded for this earlier run.
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="font-mono text-[10px] uppercase tracking-widest text-muted">
                          Saved {new Date(run.savedAt).toLocaleDateString('en-GB')}
                          {run.bestWdcPosition ? ` · Best WDC P${run.bestWdcPosition}` : ''}
                        </span>
                        <Link
                          to={replayUrlForRun(run)}
                          className="np-btn-secondary min-h-0 py-1.5 px-3 text-xs np-focus"
                        >
                          Replay seed
                        </Link>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
