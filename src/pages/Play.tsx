import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { allSlotsFilled, useGameStore } from '../store/gameStore'
import { SpinReel } from '../components/SpinReel'
import { DraftBoard } from '../components/DraftBoard'
import { OptionPool } from '../components/OptionPool'
import { SeasonTicker, type SimulationSpeed } from '../components/SeasonTicker'
import { ResultsPanel } from '../components/ResultsPanel'
import { PrioritySelect } from '../components/PrioritySelect'
import { TeamRatingsPanel } from '../components/TeamRatingsPanel'
import { SeasonBandit } from '../components/SeasonBandit'
import { filterSpinEntries, getAllAvailableOptionGroups } from '../engine/spinPool'
import { parseRunSeed } from '../lib/runSeed'
import {
  DRAFT_FILTER_OPTIONS,
  DRIVER_PRIORITY_LABELS,
  parseDraftFilter,
  parseEraPolicy,
} from '../types/game'
import type { SimulationEraChoice } from '../types/game'
import { RESPINS_PER_RUN } from '../config/gameConfig'
import { useDevGate } from '../hooks/useDevGate'

const SPEED_MS: Record<SimulationSpeed, number> = {
  '1x': 1100,
  '2x': 450,
}
const RESULTS_PAUSE_MS = 1200

export function Play() {
  const [searchParams] = useSearchParams()
  const mode = (searchParams.get('mode') as 'classic' | 'expert') ?? 'classic'
  const eraParam = searchParams.get('era')
  const filterParam = searchParams.get('filter')
  const eraPolicy = parseEraPolicy(mode, eraParam)
  const seedParam = searchParams.get('seed')
  const devUnlocked = useDevGate()

  const {
    phase,
    driverPriority,
    spinEntry,
    seasonPack,
    simulationGrid,
    simulationEra,
    simulationEraPolicy,
    draftFilter,
    picks,
    result,
    respinsUsed,
    spinIndex,
    spinError,
    pendingNextSpin,
    runSeed,
    setMode,
    setDraftFilter,
    setRunSeed,
    setDriverPriority,
    initSpinIndex,
    startSpin,
    respinCurrent,
    retryNextSpin,
    selectPick,
    finishBandit,
    beginSimulation,
    finishSimulation,
    reset,
    simulationError,
  } = useGameStore()

  const maxRespins = devUnlocked ? null : RESPINS_PER_RUN
  const respinsRemaining =
    maxRespins === null ? null : Math.max(0, maxRespins - respinsUsed)

  const isSpinning = phase === 'spinning'
  const [tickerRound, setTickerRound] = useState(0)
  const [tickerPoints, setTickerPoints] = useState(0)
  const [simSpeed, setSimSpeed] = useState<SimulationSpeed>('1x')
  const simulationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const simRoundRef = useRef(0)
  const simPointsRef = useRef(0)
  const spinReelRef = useRef<HTMLDivElement>(null)

  const filteredSpinPool = useMemo(
    () => filterSpinEntries(spinIndex, draftFilter),
    [spinIndex, draftFilter],
  )

  const activeFilterLabel = useMemo(() => {
    if (draftFilter === 'all') return null
    return DRAFT_FILTER_OPTIONS.find((f) => f.id === draftFilter)?.label ?? null
  }, [draftFilter])

  useEffect(() => {
    setMode(mode, eraPolicy)
    initSpinIndex().catch(console.error)
  }, [mode, eraPolicy, setMode, initSpinIndex])

  useEffect(() => {
    if (filterParam) {
      setDraftFilter(parseDraftFilter(filterParam))
    }
  }, [filterParam, setDraftFilter])

  useEffect(() => {
    if (!seedParam) return
    const parsed = parseRunSeed(seedParam)
    if (parsed) setRunSeed(parsed)
  }, [seedParam, setRunSeed])

  const draftComplete = allSlotsFilled(picks)

  const skipSimulation = useCallback(() => {
    if (!result) return
    if (simulationTimerRef.current) {
      clearInterval(simulationTimerRef.current)
      simulationTimerRef.current = null
    }
    simRoundRef.current = result.raceResults.length
    simPointsRef.current = result.totalPoints
    setTickerRound(result.raceResults.length)
    setTickerPoints(result.totalPoints)
    finishSimulation()
  }, [result, finishSimulation])

  useEffect(() => {
    if (phase !== 'simulate') {
      simRoundRef.current = 0
      simPointsRef.current = 0
    }
  }, [phase])

  useEffect(() => {
    if (phase !== 'simulate' || !result) return
    const results = result.raceResults
    const interval = setInterval(() => {
      const nextRound = simRoundRef.current + 1
      if (nextRound > results.length) {
        clearInterval(interval)
        simulationTimerRef.current = null
        setTimeout(() => finishSimulation(), RESULTS_PAUSE_MS)
        return
      }
      simRoundRef.current = nextRound
      simPointsRef.current += results[nextRound - 1].teamPoints
      setTickerRound(nextRound)
      setTickerPoints(simPointsRef.current)
    }, SPEED_MS[simSpeed])
    simulationTimerRef.current = interval
    return () => {
      clearInterval(interval)
      simulationTimerRef.current = null
    }
  }, [phase, result, simSpeed, finishSimulation])

  const handleSpin = () => {
    startSpin().catch(console.error)
  }

  const canRespin =
    (devUnlocked || respinsRemaining === null || respinsRemaining > 0) &&
    !isSpinning &&
    !pendingNextSpin &&
    !!seasonPack

  const handleRespin = () => {
    if (!canRespin) return
    spinReelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    respinCurrent().catch(console.error)
  }

  const handleRetryNextSpin = () => {
    spinReelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    retryNextSpin().catch(console.error)
  }

  const optionGroups = seasonPack ? getAllAvailableOptionGroups(seasonPack.draftPool, picks) : []

  const handleSelect = (
    slot: Parameters<typeof selectPick>[0],
    option: Parameters<typeof selectPick>[1],
  ) => {
    selectPick(slot, option).catch(console.error)
  }

  const driver1Name = picks.find((p) => p.slot === 'driver1')?.option.name ?? 'Driver 1'
  const driver2Name = picks.find((p) => p.slot === 'driver2')?.option.name ?? 'Driver 2'

  const showDraftLayout =
    phase !== 'bandit' &&
    (phase === 'draft' ||
      (phase === 'spinning' && (seasonPack !== null || picks.length > 0)))

  const eraBadge = (era: SimulationEraChoice): string => {
    if (era.type === '2026') return '2026 Championship'
    return `${era.constructorName} ${era.year}`
  }

  const showFirstSpin =
    phase === 'spin' || (phase === 'spinning' && picks.length === 0 && !seasonPack)

  const showFullWidthResults = phase === 'simulate' || phase === 'results'

  return (
    <div className="py-8">
      <div className={`px-4 ${showFullWidthResults ? '' : 'max-w-5xl mx-auto'}`}>
        {phase === 'priority' && (
          <>
            <p className="text-center text-xs text-accent mb-4 font-semibold">
              Season:{' '}
              {eraPolicy === 'historical-first-spin'
                ? 'Historical (set by first roll)'
                : '2026 Championship'}
            </p>
            <PrioritySelect
              onSelect={setDriverPriority}
              draftFilter={draftFilter}
              onDraftFilterChange={setDraftFilter}
            />
          </>
        )}

        {showFirstSpin && (
          <div className="flex flex-col items-center">
            <h1 className="font-serif text-2xl sm:text-3xl font-extrabold tracking-tight mb-2 text-center text-foreground">
              Spin your first team
            </h1>
            <p className="text-muted text-sm mb-8 text-center">
              Watch the reels scroll, land on a team and year, then pick any component you like.
            </p>
            {(driverPriority || activeFilterLabel) && (
              <div className="flex flex-wrap justify-center items-center gap-2 mb-4">
                {driverPriority && (
                  <p className="text-xs text-accent font-medium">
                    {DRIVER_PRIORITY_LABELS[driverPriority]}
                  </p>
                )}
                {activeFilterLabel && (
                  <span className="np-meta-chip text-accent border-accent">
                    {activeFilterLabel}
                  </span>
                )}
                {simulationEraPolicy === 'historical-first-spin' &&
                  simulationEra.type === 'historical' && (
                    <span className="text-xs text-muted">
                      Racing in {eraBadge(simulationEra)}
                    </span>
                  )}
              </div>
            )}
            <SpinReel
              entry={spinEntry}
              spinPool={filteredSpinPool}
              isSpinning={isSpinning}
              onSpin={handleSpin}
              spinReady={filteredSpinPool.length > 0}
            />
            {spinError && !isSpinning && (
              <div className="mt-4 np-inset p-4 text-center space-y-2 max-w-md w-full">
                <p className="text-sm text-destructive">{spinError}</p>
                <button
                  type="button"
                  onClick={() =>
                    (spinIndex.length === 0 ? initSpinIndex() : startSpin()).catch(console.error)
                  }
                  className="np-btn-secondary text-xs min-h-0 py-1.5 px-3 np-focus"
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}

        {showDraftLayout && (
          <div className="lg:grid lg:grid-cols-[1fr_220px] lg:gap-8 lg:items-start">
            <div className="space-y-6">
              {activeFilterLabel && (
                <div className="flex justify-center lg:justify-start">
                  <span className="np-meta-chip text-accent border-accent">
                    Filter: {activeFilterLabel}
                  </span>
                </div>
              )}
              {(seasonPack && spinEntry) || isSpinning ? (
                <div ref={spinReelRef} className="scroll-mt-24">
                  <SpinReel
                    entry={spinEntry}
                    spinPool={filteredSpinPool}
                    isSpinning={isSpinning}
                    onSpin={() => {}}
                    hideSpinButton
                  />
                </div>
              ) : null}
              <DraftBoard
                picks={picks}
                currentConstructorName={seasonPack?.constructorName}
                currentYear={seasonPack?.year}
              />
              {!isSpinning && pendingNextSpin ? (
                <div className="np-panel text-center space-y-3">
                  <p className="text-sm text-destructive">
                    {spinError ?? 'Could not load the next team.'}
                  </p>
                  <button
                    type="button"
                    onClick={handleRetryNextSpin}
                    className="np-btn-primary text-sm np-focus"
                  >
                    Spin next team
                  </button>
                </div>
              ) : !isSpinning && seasonPack && !draftComplete ? (
                <div>
                  {spinError && (
                    <div className="mb-4 np-inset px-4 py-3 text-sm text-destructive">
                      {spinError}
                    </div>
                  )}
                  <h2 className="font-serif text-lg font-bold mb-1 text-foreground">
                    Choose a component
                  </h2>
                  <p className="text-sm text-muted mb-4">
                    All options from {seasonPack.constructorName} {seasonPack.year} — pick one, or
                    scroll to the bottom to spin again
                    {maxRespins !== null && ` (${respinsRemaining ?? maxRespins} left this run)`}.
                  </p>
                  <OptionPool
                    groups={optionGroups}
                    mode={mode}
                    packYear={seasonPack.year}
                    onSelect={handleSelect}
                    disabled={isSpinning}
                  />
                  <div className="np-inset p-4 mt-6 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="text-center sm:text-left">
                      <p className="font-serif font-bold text-foreground">
                        Not happy with these options?
                      </p>
                      <p className="text-xs text-muted font-mono uppercase tracking-wide mt-0.5">
                        {devUnlocked
                          ? 'Unlimited re-spins (dev mode)'
                          : respinsRemaining && respinsRemaining > 0
                            ? `${respinsRemaining} re-spin${respinsRemaining === 1 ? '' : 's'} remaining this run`
                            : 'No re-spins remaining'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleRespin}
                      disabled={!canRespin}
                      className="np-btn-secondary w-full sm:w-auto np-focus"
                    >
                      Spin again
                      {respinsRemaining != null ? ` (${respinsRemaining} left)` : ''}
                    </button>
                  </div>
                </div>
              ) : (
                isSpinning && (
                  <p className="text-center text-muted text-sm py-4">
                    {picks.length > 0 ? 'Spinning next team...' : 'Loading team...'}
                  </p>
                )
              )}
            </div>
            <div className="hidden lg:block mt-6 lg:mt-0">
              <TeamRatingsPanel picks={picks} />
            </div>
          </div>
        )}

        {picks.length > 0 && showDraftLayout && (
          <div className="lg:hidden mt-6">
            <TeamRatingsPanel picks={picks} />
          </div>
        )}
      </div>

      {phase === 'bandit' && (
        <div className="max-w-5xl mx-auto px-4 py-8">
          <SeasonBandit
            runSeed={runSeed}
            onComplete={(perk) => finishBandit(perk).catch(console.error)}
          />
          {simulationError && (
            <div className="text-center mt-4 space-y-3">
              <p className="text-destructive text-sm">{simulationError}</p>
              <button
                type="button"
                onClick={() => beginSimulation().catch(console.error)}
                className="np-btn-primary text-sm"
              >
                Retry simulation
              </button>
            </div>
          )}
        </div>
      )}

      {phase === 'simulate' && result && simulationGrid && (
        <div className="w-full px-3 sm:px-4 lg:px-6">
          <SeasonTicker
            result={result}
            currentRound={tickerRound || 1}
            totalRounds={simulationGrid.raceCount}
            totalPoints={tickerPoints}
            constructorName="Your Dream Team"
            driver1Name={driver1Name}
            driver2Name={driver2Name}
            speed={simSpeed}
            onSpeedChange={setSimSpeed}
            onSkip={skipSimulation}
          />
        </div>
      )}

      {phase === 'results' && result && (
        <div className="w-full px-3 sm:px-4 lg:px-6">
          <ResultsPanel
            result={result}
            picks={picks}
            shareMode={mode}
            shareEraPolicy={simulationEraPolicy}
            shareFilter={draftFilter}
            onPlayAgain={() => {
              reset()
              setMode(mode, eraPolicy)
              setTickerRound(0)
              setTickerPoints(0)
              simRoundRef.current = 0
              simPointsRef.current = 0
            }}
          />
        </div>
      )}
    </div>
  )
}
