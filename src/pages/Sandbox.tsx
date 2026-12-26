import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DRIVER_PRIORITY_LABELS,
  SEASON_PERK_LABELS,
  SLOT_LABELS,
  SLOT_ORDER,
  type DraftPick,
  type DriverPriority,
  type MultiTeamSeasonResult,
  type SandboxTeamEntry,
  type SeasonPack,
  type SeasonPerk,
  type SimulationEraChoice,
  type SimulationGrid,
  type SlotType,
  type SpinEntry,
} from '../types/game'
import {
  autoFillBest,
  loadSandboxCatalog,
  optionsForSlot,
  packCacheKey,
  pickRandomSlotSource,
  randomizeSquadSelection,
  randomizeSquadSources,
  selectionToPicks,
  SLOT_POOL_KEY,
  type SandboxCatalogEntry,
  type SlotSource,
} from '../engine/devDraft'
import { buildHistoricalSimulationGrid } from '../engine/historicalGrid'
import { simulateMultiTeamSeason, simulateSeason, TIER_LABELS } from '../engine/simulateSeason'
import { loadSeasonPack, loadSimulationGrid, loadSpinIndex } from '../engine/spinPool'
import { TeamRatingsPanel } from '../components/TeamRatingsPanel'
import { SeasonTicker, type SimulationSpeed } from '../components/SeasonTicker'
import { ResultsPanel } from '../components/ResultsPanel'
import { WikipediaSeasonTable } from '../components/WikipediaSeasonTable'

const SPEED_MS: Record<SimulationSpeed, number> = {
  '1x': 1100,
  '2x': 450,
}
const RESULTS_PAUSE_MS = 1200

const MAX_SQUADS = 4

const PRESETS: { label: string; source: SlotSource }[] = [
  { label: '1988 McLaren', source: { year: 1988, constructorId: 'mclaren' } },
  { label: '1992 Williams', source: { year: 1992, constructorId: 'williams' } },
  { label: '2004 Ferrari', source: { year: 2004, constructorId: 'ferrari' } },
  { label: '2020 Mercedes', source: { year: 2020, constructorId: 'mercedes' } },
  { label: '2023 Red Bull', source: { year: 2023, constructorId: 'red-bull' } },
  { label: '2026 McLaren', source: { year: 2026, constructorId: 'mclaren' } },
]

const PERK_OPTIONS: { id: '' | SeasonPerk; label: string }[] = [
  { id: '', label: 'None' },
  { id: 'flawless-engineering', label: SEASON_PERK_LABELS['flawless-engineering'] },
  { id: 'huge-sponsor', label: SEASON_PERK_LABELS['huge-sponsor'] },
  { id: 'creative-rules', label: SEASON_PERK_LABELS['creative-rules'] },
  { id: 'driver-wellbeing', label: SEASON_PERK_LABELS['driver-wellbeing'] },
]

type SandboxPhase = 'configure' | 'simulate' | 'results'

interface SquadConfig {
  id: string
  name: string
  sources: Record<SlotType, SlotSource>
  selection: Partial<Record<SlotType, string>>
  locked: SlotType[]
  priority: DriverPriority
  perk: SeasonPerk | null
}

function defaultSources(base: SlotSource): Record<SlotType, SlotSource> {
  return Object.fromEntries(SLOT_ORDER.map((slot) => [slot, { ...base }])) as Record<
    SlotType,
    SlotSource
  >
}

function makeSquad(id: string, name: string, base: SlotSource = { year: 1988, constructorId: 'mclaren' }): SquadConfig {
  return {
    id,
    name,
    sources: defaultSources(base),
    selection: {},
    locked: [],
    priority: 'equal',
    perk: null,
  }
}

export function Sandbox() {
  const [spinIndex, setSpinIndex] = useState<SpinEntry[]>([])
  const [catalog, setCatalog] = useState<SandboxCatalogEntry[]>([])
  const [defaultGrid2026, setDefaultGrid2026] = useState<SimulationGrid | null>(null)
  const [packs, setPacks] = useState<Record<string, SeasonPack>>({})
  const packsRef = useRef<Record<string, SeasonPack>>({})
  const [loadingPack, setLoadingPack] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [squads, setSquads] = useState<SquadConfig[]>(() => [
    makeSquad('squad-1', 'Dream Team 1', { year: 1988, constructorId: 'mclaren' }),
  ])
  const [activeSquadIdx, setActiveSquadIdx] = useState(0)

  const [gridMode, setGridMode] = useState<'2026' | 'historical'>('2026')
  const [gridYear, setGridYear] = useState(2004)
  const [gridConstructorId, setGridConstructorId] = useState('ferrari')
  const [includeGridOpponents, setIncludeGridOpponents] = useState(true)
  const [seed, setSeed] = useState('')
  const [animateSim, setAnimateSim] = useState(true)
  const [simSpeed, setSimSpeed] = useState<SimulationSpeed>('1x')

  const [searchSlot, setSearchSlot] = useState<SlotType>('driver1')
  const [searchQuery, setSearchQuery] = useState('')

  const [phase, setPhase] = useState<SandboxPhase>('configure')
  const [multiResult, setMultiResult] = useState<MultiTeamSeasonResult | null>(null)
  const [singlePicks, setSinglePicks] = useState<DraftPick[]>([])
  const [activeGrid, setActiveGrid] = useState<SimulationGrid | null>(null)
  const [tickerRound, setTickerRound] = useState(0)
  const [tickerPoints, setTickerPoints] = useState(0)
  const simulationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const simRoundRef = useRef(0)
  const simPointsRef = useRef(0)
  const squadCounterRef = useRef(1)

  const activeSquad = squads[Math.min(activeSquadIdx, squads.length - 1)]

  const updateActiveSquad = useCallback(
    (updater: (sq: SquadConfig) => SquadConfig) => {
      setSquads((prev) =>
        prev.map((sq, i) => (i === activeSquadIdx ? updater(sq) : sq)),
      )
    },
    [activeSquadIdx],
  )

  const ensurePack = useCallback(async (source: SlotSource): Promise<SeasonPack> => {
    const key = packCacheKey(source)
    if (packsRef.current[key]) return packsRef.current[key]
    setLoadingPack(key)
    try {
      const pack = await loadSeasonPack(source.year, source.constructorId)
      packsRef.current = { ...packsRef.current, [key]: pack }
      setPacks((prev) => ({ ...prev, [key]: pack }))
      return pack
    } finally {
      setLoadingPack((current) => (current === key ? null : current))
    }
  }, [])

  useEffect(() => {
    Promise.all([
      loadSpinIndex(),
      loadSimulationGrid(),
      loadSandboxCatalog().catch(() => [] as SandboxCatalogEntry[]),
    ])
      .then(([entries, simulationGrid, cat]) => {
        setSpinIndex(entries)
        setDefaultGrid2026(simulationGrid)
        setCatalog(cat)
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load data'))
  }, [])

  // Preload packs needed for the active squad
  useEffect(() => {
    if (!activeSquad) return
    const unique = new Set(SLOT_ORDER.map((slot) => packCacheKey(activeSquad.sources[slot])))
    for (const key of unique) {
      if (packsRef.current[key]) continue
      const [year, constructorId] = key.split('/')
      ensurePack({ year: Number(year), constructorId }).catch(() => {
        /* surface errors on explicit actions */
      })
    }
  }, [activeSquad, ensurePack])

  const allSpinEntries = useMemo(() => {
    const entries: SpinEntry[] = [...spinIndex]
    const seen = new Set(entries.map((e) => packCacheKey({ year: e.year, constructorId: e.constructorId })))
    if (defaultGrid2026) {
      for (const team of defaultGrid2026.teams) {
        const packId = team.id === 'audi' ? 'kick-sauber' : team.id
        const key = packCacheKey({ year: 2026, constructorId: packId })
        if (!seen.has(key)) {
          seen.add(key)
          entries.push({
            id: `${packId}-2026`,
            constructorId: packId,
            constructorName: team.name,
            year: 2026,
            weight: 10,
          })
        }
      }
    }
    return entries.sort((a, b) => b.year - a.year || a.constructorName.localeCompare(b.constructorName))
  }, [spinIndex, defaultGrid2026])

  const years = useMemo(
    () => [...new Set(allSpinEntries.map((e) => e.year))].sort((a, b) => b - a),
    [allSpinEntries],
  )

  const teamsForYear = useCallback(
    (year: number) =>
      allSpinEntries
        .filter((e) => e.year === year)
        .sort((a, b) => a.constructorName.localeCompare(b.constructorName)),
    [allSpinEntries],
  )

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (q.length < 2) return []
    const poolKey = SLOT_POOL_KEY[searchSlot]
    return catalog
      .filter((entry) => {
        if (entry.s !== poolKey) {
          if (searchSlot === 'reserveDriver' && entry.s === 'drivers') {
            // allow searching race drivers for reserve too
          } else {
            return false
          }
        }
        return (
          entry.n.toLowerCase().includes(q) ||
          entry.cn.toLowerCase().includes(q) ||
          String(entry.y).includes(q)
        )
      })
      .sort((a, b) => b.r - a.r || b.y - a.y)
      .slice(0, 20)
  }, [catalog, searchQuery, searchSlot])

  const applySearchPick = async (entry: SandboxCatalogEntry) => {
    const source: SlotSource = { year: entry.y, constructorId: entry.c }
    setBusyAction(true)
    setError(null)
    try {
      await ensurePack(source)
      updateActiveSquad((sq) => ({
        ...sq,
        sources: { ...sq.sources, [searchSlot]: source },
        selection: { ...sq.selection, [searchSlot]: entry.id },
      }))
      setSearchQuery('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load component pack')
    } finally {
      setBusyAction(false)
    }
  }

  const applyPreset = async (source: SlotSource) => {
    setBusyAction(true)
    setError(null)
    try {
      const pack = await ensurePack(source)
      const nextSources = defaultSources(source)
      const nextSelection = autoFillBest(nextSources, { ...packsRef.current, [packCacheKey(source)]: pack })
      updateActiveSquad((sq) => ({
        ...sq,
        name: `${source.year} ${pack.constructorName}`,
        sources: nextSources,
        selection: nextSelection,
        locked: [],
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply preset')
    } finally {
      setBusyAction(false)
    }
  }

  const handleAutoFill = async () => {
    setBusyAction(true)
    setError(null)
    try {
      const loaded = { ...packsRef.current }
      for (const slot of SLOT_ORDER) {
        const key = packCacheKey(activeSquad.sources[slot])
        if (!loaded[key]) loaded[key] = await ensurePack(activeSquad.sources[slot])
      }
      const nextSelection = autoFillBest(activeSquad.sources, loaded)
      updateActiveSquad((sq) => ({ ...sq, selection: nextSelection }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-fill failed')
    } finally {
      setBusyAction(false)
    }
  }

  const buildRandomizedSquad = useCallback(
    async (sq: SquadConfig, pool: SpinEntry[]): Promise<SquadConfig> => {
      const lockedSet = new Set(sq.locked)
      const nextSources = randomizeSquadSources(pool, lockedSet, sq.sources)
      const loaded = { ...packsRef.current }
      for (const slot of SLOT_ORDER) {
        const key = packCacheKey(nextSources[slot])
        if (!loaded[key]) {
          loaded[key] = await ensurePack(nextSources[slot])
        }
      }
      const nextSelection = randomizeSquadSelection(
        nextSources,
        loaded,
        lockedSet,
        sq.selection,
      )
      return {
        ...sq,
        sources: nextSources,
        selection: nextSelection,
      }
    },
    [ensurePack],
  )

  const handleRandomizeSquad = async () => {
    if (spinIndex.length === 0) return
    setBusyAction(true)
    setError(null)
    try {
      const updated = await buildRandomizedSquad(activeSquad, spinIndex)
      updateActiveSquad(() => updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Randomize failed')
    } finally {
      setBusyAction(false)
    }
  }

  const handleRandomizeSlot = async (slot: SlotType) => {
    if (spinIndex.length === 0) return
    setBusyAction(true)
    setError(null)
    try {
      const source = pickRandomSlotSource(spinIndex)
      const pack = await ensurePack(source)
      const usedDrivers = new Set(
        SLOT_ORDER.filter(
          (s) => s !== slot && (s === 'driver1' || s === 'driver2' || s === 'reserveDriver'),
        )
          .map((s) => activeSquad.selection[s])
          .filter((v): v is string => Boolean(v)),
      )
      const candidates = optionsForSlot(pack, slot, usedDrivers).filter(
        (o) =>
          !(
            (slot === 'driver1' || slot === 'driver2' || slot === 'reserveDriver') &&
            usedDrivers.has(o.id)
          ),
      )
      if (candidates.length === 0) return
      const picked = candidates[Math.floor(Math.random() * candidates.length)]
      updateActiveSquad((sq) => ({
        ...sq,
        sources: { ...sq.sources, [slot]: source },
        selection: { ...sq.selection, [slot]: picked.id },
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Slot randomize failed')
    } finally {
      setBusyAction(false)
    }
  }

  const handleRandomizeAllSquads = async () => {
    if (spinIndex.length === 0) return
    setBusyAction(true)
    setError(null)
    try {
      const updatedList: SquadConfig[] = []
      for (const sq of squads) {
        updatedList.push(await buildRandomizedSquad(sq, spinIndex))
      }
      setSquads(updatedList)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to randomize teams')
    } finally {
      setBusyAction(false)
    }
  }

  const handleAddSquad = () => {
    if (squads.length >= MAX_SQUADS) return
    squadCounterRef.current += 1
    const nextIdx = squads.length
    const basePresets: SlotSource[] = [
      { year: 1988, constructorId: 'mclaren' },
      { year: 2004, constructorId: 'ferrari' },
      { year: 2023, constructorId: 'red-bull' },
      { year: 2020, constructorId: 'mercedes' },
    ]
    const nextSquad = makeSquad(
      `squad-${squadCounterRef.current}`,
      `Dream Team ${squadCounterRef.current}`,
      basePresets[nextIdx % basePresets.length],
    )
    setSquads((prev) => [...prev, nextSquad])
    setActiveSquadIdx(nextIdx)
  }

  const handleRemoveSquad = (idx: number) => {
    if (squads.length <= 1) return
    setSquads((prev) => prev.filter((_, i) => i !== idx))
    setActiveSquadIdx((prev) => Math.max(0, prev >= idx ? prev - 1 : prev))
  }

  const toggleLock = (slot: SlotType) => {
    updateActiveSquad((sq) => ({
      ...sq,
      locked: sq.locked.includes(slot)
        ? sq.locked.filter((s) => s !== slot)
        : [...sq.locked, slot],
    }))
  }

  const resolvedSquadPicks = useMemo(
    () =>
      squads.map((sq) => selectionToPicks(sq.selection, sq.sources, packs)),
    [squads, packs],
  )
  const activeResolvedPicks = resolvedSquadPicks[activeSquadIdx] ?? null
  const allSquadsReady = resolvedSquadPicks.every((p) => p !== null)

  const skipSimulation = useCallback(() => {
    if (!multiResult) return
    if (simulationTimerRef.current) {
      clearInterval(simulationTimerRef.current)
      simulationTimerRef.current = null
    }
    const primary = multiResult.primaryResult
    simRoundRef.current = primary.raceResults.length
    simPointsRef.current = primary.totalPoints
    setTickerRound(primary.raceResults.length)
    setTickerPoints(primary.totalPoints)
    setPhase('results')
  }, [multiResult])

  useEffect(() => {
    if (phase !== 'simulate' || !multiResult || !animateSim) return
    const races = multiResult.primaryResult.raceResults
    const interval = setInterval(() => {
      const nextRound = simRoundRef.current + 1
      if (nextRound > races.length) {
        clearInterval(interval)
        simulationTimerRef.current = null
        setTimeout(() => setPhase('results'), RESULTS_PAUSE_MS)
        return
      }
      simRoundRef.current = nextRound
      simPointsRef.current += races[nextRound - 1].teamPoints
      setTickerRound(nextRound)
      setTickerPoints(simPointsRef.current)
    }, SPEED_MS[simSpeed])
    simulationTimerRef.current = interval
    return () => {
      clearInterval(interval)
      simulationTimerRef.current = null
    }
  }, [phase, multiResult, animateSim, simSpeed])

  const runSimulation = async () => {
    if (!allSquadsReady || !defaultGrid2026) return
    setError(null)
    setBusyAction(true)
    try {
      let targetGrid = defaultGrid2026
      let eraChoice: SimulationEraChoice = { type: '2026' }
      if (gridMode === 'historical') {
        const pack = await ensurePack({ year: gridYear, constructorId: gridConstructorId })
        targetGrid = await buildHistoricalSimulationGrid(pack)
        eraChoice = {
          type: 'historical',
          year: pack.year,
          constructorId: pack.constructorId,
          constructorName: pack.constructorName,
        }
      }

      const parsedSeed = seed.trim() ? Number(seed) : undefined
      const simSeed =
        parsedSeed !== undefined && Number.isFinite(parsedSeed)
          ? Math.floor(parsedSeed)
          : Math.floor(Math.random() * 2_147_483_646) + 1

      const customEntries: SandboxTeamEntry[] = squads.map((sq, i) => ({
        id: sq.id,
        name: sq.name.trim() || `Dream Team ${i + 1}`,
        picks: resolvedSquadPicks[i]!,
        driverPriority: sq.priority,
        seasonPerk: sq.perk,
      }))

      let nextResult: MultiTeamSeasonResult
      if (customEntries.length === 1) {
        const single = simulateSeason(
          targetGrid,
          customEntries[0].picks,
          simSeed,
          customEntries[0].driverPriority,
          customEntries[0].seasonPerk,
          { runSeed: simSeed, simulationEra: eraChoice },
        )
        single.constructorName = customEntries[0].name
        nextResult = {
          year: single.year,
          calendar: single.calendar,
          runSeed: simSeed,
          constructorStandings: [],
          teamSummaries: [
            {
              id: customEntries[0].id,
              name: customEntries[0].name,
              wccPosition: single.wccPosition,
              wdcPosition: single.wdcPosition,
              driver2WdcPosition: single.driver2WdcPosition,
              totalPoints: single.totalPoints,
              wins: single.wins,
              podiums: single.podiums,
              poles: single.poles,
              tier: single.tier,
              teamStrength: single.teamStrength,
              teamRatings: single.teamRatings,
              driver1Name:
                customEntries[0].picks.find((p) => p.slot === 'driver1')?.option.name ?? 'Driver 1',
              driver2Name:
                customEntries[0].picks.find((p) => p.slot === 'driver2')?.option.name ?? 'Driver 2',
              seasonPerk: customEntries[0].seasonPerk,
            },
          ],
          standings: single.standings,
          primaryResult: single,
        }
        setSinglePicks(customEntries[0].picks)
      } else {
        nextResult = simulateMultiTeamSeason(targetGrid, customEntries, simSeed, {
          includeGridOpponents,
          simulationEra: eraChoice,
        })
        setSinglePicks(customEntries[0].picks)
      }

      setActiveGrid(targetGrid)
      setMultiResult(nextResult)
      simRoundRef.current = animateSim ? 1 : nextResult.primaryResult.raceResults.length
      simPointsRef.current = animateSim
        ? (nextResult.primaryResult.raceResults[0]?.teamPoints ?? 0)
        : nextResult.primaryResult.totalPoints
      setTickerRound(simRoundRef.current)
      setTickerPoints(simPointsRef.current)
      setPhase(animateSim ? 'simulate' : 'results')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed')
    } finally {
      setBusyAction(false)
    }
  }

  const resetToBuilder = () => {
    if (simulationTimerRef.current) clearInterval(simulationTimerRef.current)
    simRoundRef.current = 0
    simPointsRef.current = 0
    setPhase('configure')
    setMultiResult(null)
    setTickerRound(0)
    setTickerPoints(0)
  }

  const isMultiTeamResult = (multiResult?.teamSummaries.length ?? 0) > 1
  const primarySummary = multiResult?.teamSummaries[0]

  return (
    <div className="py-8 max-w-6xl mx-auto">
      <div className="mb-6 border-b-4 border-ink pb-4">
        <p className="np-label mb-2">Mode III · Free Play &amp; Experimentation</p>
        <h1 className="font-serif text-3xl sm:text-4xl font-black tracking-tight text-foreground">
          Sandbox &amp; Multi-Team Mode
        </h1>
        <p className="text-muted text-sm mt-2 max-w-2xl">
          Search and mix any historical driver or component from 1950–2026, lock your favourites
          while randomizing the rest, or race up to 4 custom squads head-to-head across a full
          24-race 2026 season. Sandbox runs do not affect your Trophy Cabinet.
        </p>
      </div>

      {error && (
        <p className="mb-4 np-inset px-4 py-3 text-sm text-destructive">{error}</p>
      )}

      {phase === 'configure' && activeSquad && (
        <div className="space-y-6">
          {/* Squad tabs & Multi-team bar */}
          <div className="np-panel space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="np-label">Custom Squads ({squads.length}/{MAX_SQUADS})</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyAction || spinIndex.length === 0}
                  onClick={() => handleRandomizeAllSquads().catch(console.error)}
                  className="np-btn-secondary min-h-0 py-1.5 px-3 text-xs np-focus"
                >
                  🎲 Randomize All Teams
                </button>
                <button
                  type="button"
                  disabled={squads.length >= MAX_SQUADS}
                  onClick={handleAddSquad}
                  className="np-btn-primary min-h-0 py-1.5 px-3 text-xs np-focus"
                >
                  + Add Team
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {squads.map((sq, idx) => {
                const ready = resolvedSquadPicks[idx] !== null
                const active = idx === activeSquadIdx
                return (
                  <div
                    key={sq.id}
                    className={`flex items-center border border-ink ${
                      active ? 'bg-ink text-paper' : 'bg-paper text-foreground'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveSquadIdx(idx)}
                      className="px-3 py-2 text-xs font-mono uppercase tracking-wide flex items-center gap-2 np-focus"
                    >
                      <span>{sq.name || `Team ${idx + 1}`}</span>
                      <span
                        className={`text-[10px] ${
                          ready ? 'text-green-500' : active ? 'opacity-70' : 'text-muted'
                        }`}
                      >
                        {ready ? '✓' : '…'}
                      </span>
                    </button>
                    {squads.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSquad(idx)}
                        aria-label={`Remove ${sq.name}`}
                        className={`px-2 py-2 border-l border-current/25 text-xs hover:text-accent np-focus`}
                      >
                        ×
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-muted-border">
              <div>
                <label className="np-label block mb-1">Active team name</label>
                <input
                  type="text"
                  value={activeSquad.name}
                  maxLength={32}
                  onChange={(e) =>
                    updateActiveSquad((sq) => ({ ...sq, name: e.target.value }))
                  }
                  className="np-input py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="np-label block mb-1">Driver priority</label>
                <select
                  value={activeSquad.priority}
                  onChange={(e) =>
                    updateActiveSquad((sq) => ({
                      ...sq,
                      priority: e.target.value as DriverPriority,
                    }))
                  }
                  className="np-input py-1.5 text-sm"
                >
                  {(Object.keys(DRIVER_PRIORITY_LABELS) as DriverPriority[]).map((key) => (
                    <option key={key} value={key}>
                      {DRIVER_PRIORITY_LABELS[key]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="np-label block mb-1">Season perk (optional)</label>
                <select
                  value={activeSquad.perk ?? ''}
                  onChange={(e) =>
                    updateActiveSquad((sq) => ({
                      ...sq,
                      perk: (e.target.value || null) as SeasonPerk | null,
                    }))
                  }
                  className="np-input py-1.5 text-sm"
                >
                  {PERK_OPTIONS.map((p) => (
                    <option key={p.label} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="lg:grid lg:grid-cols-[1fr_240px] lg:gap-8 lg:items-start">
            <div className="space-y-6">
              {/* Quick presets + squad actions */}
              <div className="np-panel space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="np-label">Load historical team preset</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyAction || spinIndex.length === 0}
                      onClick={() => handleRandomizeSquad().catch(console.error)}
                      className="np-btn-secondary min-h-0 py-1.5 px-3 text-xs np-focus"
                    >
                      🎲 Randomize Unlocked
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleAutoFill().catch(console.error)}
                      className="np-btn-ghost min-h-0 py-1.5 px-3 text-xs np-focus"
                    >
                      Auto-fill best
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={busyAction}
                      onClick={() => applyPreset(preset.source).catch(console.error)}
                      className="np-btn-ghost text-xs min-h-0 px-3 py-1.5 border border-muted-border np-focus"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Search by name across 1950-2026 */}
              <div className="np-panel space-y-3">
                <p className="np-label">Quick search (1950–2026)</p>
                <div className="flex flex-col sm:flex-row gap-3">
                  <select
                    value={searchSlot}
                    onChange={(e) => setSearchSlot(e.target.value as SlotType)}
                    className="np-input sm:w-48 py-2 text-sm"
                  >
                    {SLOT_ORDER.map((slot) => (
                      <option key={slot} value={slot}>
                        {SLOT_LABELS[slot]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search driver, chassis, engine, or team (e.g. Senna, FW14B, Honda)..."
                    className="np-input flex-1 py-2 text-sm"
                  />
                </div>
                {searchQuery.trim().length >= 2 && (
                  <div className="border border-ink divide-y divide-muted-border max-h-60 overflow-y-auto bg-paper">
                    {searchResults.length === 0 ? (
                      <p className="p-3 text-xs text-muted font-mono">
                        No matches found for &ldquo;{searchQuery}&rdquo; in {SLOT_LABELS[searchSlot]}.
                      </p>
                    ) : (
                      searchResults.map((entry) => (
                        <button
                          key={`${entry.y}-${entry.c}-${entry.s}-${entry.id}`}
                          type="button"
                          disabled={busyAction}
                          onClick={() => applySearchPick(entry).catch(console.error)}
                          className="w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-sm hover:bg-neutral-100 transition-colors np-focus"
                        >
                          <span className="truncate">
                            <span className="font-semibold text-foreground">{entry.n}</span>{' '}
                            <span className="text-xs text-muted font-mono">
                              · {entry.cn} {entry.y}
                            </span>
                          </span>
                          <span className="font-mono font-bold text-accent text-xs shrink-0">
                            {entry.r} OVR
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Mix-and-match slot table */}
              <div className="np-inset overflow-x-auto">
                <table className="w-full text-sm min-w-[680px]">
                  <thead className="text-muted text-[10px] font-mono uppercase tracking-widest border-b border-ink">
                    <tr>
                      <th className="text-left px-3 py-2">Slot</th>
                      <th className="text-left px-2 py-2 w-24">Year</th>
                      <th className="text-left px-2 py-2 w-40">Team</th>
                      <th className="text-left px-2 py-2">Component</th>
                      <th className="text-right px-2 py-2 w-14">OVR</th>
                      <th className="text-center px-2 py-2 w-24">Tools</th>
                    </tr>
                  </thead>
                  <tbody>
                    {SLOT_ORDER.map((slot) => {
                      const source = activeSquad.sources[slot]
                      const pack = packs[packCacheKey(source)]
                      const options = pack ? optionsForSlot(pack, slot) : []
                      const selected = options.find((o) => o.id === activeSquad.selection[slot])
                      const isLocked = activeSquad.locked.includes(slot)
                      const usedDriverIds = new Set(
                        SLOT_ORDER.filter(
                          (s) =>
                            s !== slot &&
                            (s === 'driver1' || s === 'driver2' || s === 'reserveDriver'),
                        )
                          .map((s) => activeSquad.selection[s])
                          .filter(Boolean),
                      )

                      return (
                        <tr key={slot} className="border-t border-muted-border">
                          <td className="px-3 py-2 font-medium text-foreground whitespace-nowrap">
                            {SLOT_LABELS[slot]}
                          </td>
                          <td className="px-2 py-2">
                            <select
                              value={source.year}
                              disabled={isLocked}
                              onChange={(e) => {
                                const year = Number(e.target.value)
                                const teams = teamsForYear(year)
                                updateActiveSquad((sq) => ({
                                  ...sq,
                                  sources: {
                                    ...sq.sources,
                                    [slot]: {
                                      year,
                                      constructorId:
                                        teams[0]?.constructorId ?? sq.sources[slot].constructorId,
                                    },
                                  },
                                  selection: { ...sq.selection, [slot]: undefined },
                                }))
                              }}
                              className="np-input py-1 text-xs disabled:opacity-50"
                            >
                              {years.map((y) => (
                                <option key={y} value={y}>
                                  {y}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2">
                            <select
                              value={source.constructorId}
                              disabled={isLocked}
                              onChange={(e) => {
                                updateActiveSquad((sq) => ({
                                  ...sq,
                                  sources: {
                                    ...sq.sources,
                                    [slot]: { ...sq.sources[slot], constructorId: e.target.value },
                                  },
                                  selection: { ...sq.selection, [slot]: undefined },
                                }))
                              }}
                              className="np-input py-1 text-xs disabled:opacity-50"
                            >
                              {teamsForYear(source.year).map((entry) => (
                                <option key={entry.id} value={entry.constructorId}>
                                  {entry.constructorName}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2">
                            <select
                              value={activeSquad.selection[slot] ?? ''}
                              disabled={
                                isLocked || !pack || loadingPack === packCacheKey(source)
                              }
                              onChange={(e) =>
                                updateActiveSquad((sq) => ({
                                  ...sq,
                                  selection: { ...sq.selection, [slot]: e.target.value },
                                }))
                              }
                              className="np-input py-1 text-xs disabled:opacity-50"
                            >
                              <option value="">Select…</option>
                              {options
                                .filter(
                                  (o) =>
                                    !(
                                      (slot === 'driver1' ||
                                        slot === 'driver2' ||
                                        slot === 'reserveDriver') &&
                                      usedDriverIds.has(o.id)
                                    ),
                                )
                                .sort((a, b) => b.rating - a.rating)
                                .map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {o.name} ({o.rating})
                                  </option>
                                ))}
                            </select>
                          </td>
                          <td className="px-2 py-2 text-right font-bold tabular-nums text-accent">
                            {selected?.rating ?? '—'}
                          </td>
                          <td className="px-2 py-2 text-center whitespace-nowrap">
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                disabled={busyAction || isLocked}
                                onClick={() => handleRandomizeSlot(slot).catch(console.error)}
                                title={`Randomize ${SLOT_LABELS[slot]}`}
                                className="px-2 py-1 border border-ink bg-paper text-xs hover:bg-neutral-200 disabled:opacity-40 np-focus"
                              >
                                🎲
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleLock(slot)}
                                title={isLocked ? 'Unlock slot' : 'Lock slot'}
                                className={`px-2 py-1 border border-ink text-xs np-focus ${
                                  isLocked
                                    ? 'bg-ink text-paper'
                                    : 'bg-paper text-foreground hover:bg-neutral-200'
                                }`}
                              >
                                {isLocked ? '🔒' : '🔓'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                {loadingPack && (
                  <p className="px-3 py-2 text-xs text-muted border-t border-muted-border font-mono">
                    Loading {loadingPack}…
                  </p>
                )}
              </div>

              {/* Championship settings */}
              <div className="np-panel space-y-4">
                <p className="np-label">Championship Settings</p>
                <div className="flex flex-wrap gap-4 items-center">
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="radio"
                      name="gridMode"
                      checked={gridMode === '2026'}
                      onChange={() => setGridMode('2026')}
                    />
                    2026 Championship (24 races)
                  </label>
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="radio"
                      name="gridMode"
                      checked={gridMode === 'historical'}
                      onChange={() => setGridMode('historical')}
                    />
                    Historical season grid
                  </label>
                </div>

                {gridMode === 'historical' && (
                  <div className="flex flex-wrap gap-3">
                    <select
                      value={gridYear}
                      onChange={(e) => {
                        const y = Number(e.target.value)
                        setGridYear(y)
                        const teams = teamsForYear(y).filter((t) => t.year !== 2026)
                        if (teams[0]) setGridConstructorId(teams[0].constructorId)
                      }}
                      className="np-input w-28 py-1.5 text-sm"
                    >
                      {years
                        .filter((y) => y < 2026)
                        .map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                    </select>
                    <select
                      value={gridConstructorId}
                      onChange={(e) => setGridConstructorId(e.target.value)}
                      className="np-input flex-1 min-w-[180px] py-1.5 text-sm"
                    >
                      {teamsForYear(gridYear).map((entry) => (
                        <option key={entry.id} value={entry.constructorId}>
                          {entry.constructorName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex flex-wrap gap-4 items-center">
                  <input
                    type="number"
                    value={seed}
                    onChange={(e) => setSeed(e.target.value)}
                    placeholder="Seed (optional)"
                    className="w-40 np-input py-1.5 text-sm"
                  />
                  <label className="flex items-center gap-2 text-sm text-muted">
                    <input
                      type="checkbox"
                      checked={animateSim}
                      onChange={(e) => setAnimateSim(e.target.checked)}
                    />
                    Animate season
                  </label>
                  {squads.length > 1 && (
                    <label className="flex items-center gap-2 text-sm text-muted">
                      <input
                        type="checkbox"
                        checked={includeGridOpponents}
                        onChange={(e) => setIncludeGridOpponents(e.target.checked)}
                      />
                      Include {gridMode === '2026' ? '2026' : gridYear} AI grid
                    </label>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={!allSquadsReady || !defaultGrid2026 || busyAction}
                onClick={() => runSimulation().catch(console.error)}
                className="np-btn-primary w-full disabled:opacity-40 np-focus"
              >
                {squads.length > 1
                  ? `Simulate ${squads.length}-Team ${gridMode === '2026' ? '2026' : gridYear} Championship`
                  : `Simulate ${gridMode === '2026' ? '2026' : gridYear} Season`}
              </button>
              {!allSquadsReady && (
                <p className="text-xs text-muted font-mono text-center">
                  Fill all 8 slots on every squad (or click Auto-fill best / Randomize Unlocked) to
                  start.
                </p>
              )}
            </div>

            <div className="mt-6 lg:mt-0">
              <TeamRatingsPanel picks={activeResolvedPicks ?? []} />
            </div>
          </div>
        </div>
      )}

      {phase === 'simulate' && multiResult && activeGrid && (
        <div>
          <div className="flex justify-center mb-4">
            <button
              type="button"
              onClick={resetToBuilder}
              className="np-btn-ghost text-xs min-h-0"
            >
              ← Back to builder
            </button>
          </div>
          <SeasonTicker
            result={multiResult.primaryResult}
            currentRound={tickerRound || 1}
            totalRounds={activeGrid.raceCount}
            totalPoints={tickerPoints}
            constructorName={
              isMultiTeamResult
                ? `${multiResult.teamSummaries.length} Custom Teams (${primarySummary?.name ?? ''} ticker)`
                : (primarySummary?.name ?? 'Dream Team')
            }
            driver1Name={primarySummary?.driver1Name ?? 'Driver 1'}
            driver2Name={primarySummary?.driver2Name ?? 'Driver 2'}
            speed={simSpeed}
            onSpeedChange={setSimSpeed}
            onSkip={skipSimulation}
          />
        </div>
      )}

      {phase === 'results' && multiResult && !isMultiTeamResult && (
        <ResultsPanel
          result={multiResult.primaryResult}
          picks={singlePicks}
          isSandbox
          onPlayAgain={resetToBuilder}
        />
      )}

      {phase === 'results' && multiResult && isMultiTeamResult && (
        <div className="space-y-8">
          <div className="text-center max-w-3xl mx-auto">
            <p className="np-label mb-2">Sandbox Multi-Team Results · Not saved to Trophy Cabinet</p>
            <h2 className="font-serif text-3xl sm:text-4xl font-black text-foreground">
              {multiResult.year} Constructors’ Showdown
            </h2>
            <p className="text-sm text-muted mt-1 font-mono">
              Seed {multiResult.runSeed} · {multiResult.calendar.length} races
            </p>
          </div>

          {/* Custom team summary cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {multiResult.teamSummaries
              .slice()
              .sort((a, b) => a.wccPosition - b.wccPosition)
              .map((team) => (
                <div key={team.id} className="np-panel p-4 space-y-2 border-2 border-ink">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-serif font-bold text-lg text-foreground leading-tight">
                      {team.name}
                    </p>
                    <span className="np-meta-chip bg-ink text-paper shrink-0">
                      P{team.wccPosition}
                    </span>
                  </div>
                  <p className="font-mono text-[10px] uppercase tracking-widest text-accent">
                    {TIER_LABELS[team.tier]}
                  </p>
                  <div className="grid grid-cols-2 gap-1 text-xs font-mono pt-2 border-t border-muted-border">
                    <span className="text-muted">Points</span>
                    <span className="text-right font-bold">{team.totalPoints}</span>
                    <span className="text-muted">Wins / Pod</span>
                    <span className="text-right">
                      {team.wins} / {team.podiums}
                    </span>
                    <span className="text-muted">Team OVR</span>
                    <span className="text-right">{team.teamStrength}</span>
                    <span className="text-muted">Best WDC</span>
                    <span className="text-right">
                      P{Math.min(team.wdcPosition, team.driver2WdcPosition)}
                    </span>
                  </div>
                  <p className="text-[10px] text-muted pt-1 truncate">
                    {team.driver1Name} · {team.driver2Name}
                  </p>
                </div>
              ))}
          </div>

          {/* Full Constructors' Championship Table */}
          <div>
            <p className="np-label mb-3">Constructors’ Championship Standings</p>
            <div className="border border-ink overflow-x-auto bg-paper">
              <table className="w-full text-sm">
                <thead className="border-b border-ink bg-neutral-100 font-mono text-[10px] uppercase tracking-widest text-muted">
                  <tr>
                    <th className="text-left px-3 py-2 w-14">Pos</th>
                    <th className="text-left px-3 py-2">Constructor</th>
                    <th className="text-right px-3 py-2">OVR</th>
                    <th className="text-right px-3 py-2">Wins</th>
                    <th className="text-right px-3 py-2">Podiums</th>
                    <th className="text-right px-3 py-2">Points</th>
                  </tr>
                </thead>
                <tbody>
                  {multiResult.constructorStandings.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={`border-t border-muted-border ${
                        row.isCustom ? 'bg-neutral-100 font-semibold' : ''
                      }`}
                    >
                      <td className="px-3 py-2 font-mono">{idx + 1}</td>
                      <td className="px-3 py-2">
                        {row.name}{' '}
                        {row.isCustom && (
                          <span className="ml-2 np-meta-chip text-[9px] text-accent border-accent">
                            Custom
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-muted">
                        {row.teamStrength ?? '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{row.wins}</td>
                      <td className="px-3 py-2 text-right font-mono">{row.podiums}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold">{row.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Full Driver Standings Wikipedia Table */}
          <div>
            <p className="np-label mb-3">
              Full {multiResult.year} Driver Standings ({multiResult.standings.length} drivers)
            </p>
            <div className="np-well p-2 sm:p-4 overflow-hidden">
              <WikipediaSeasonTable result={multiResult.primaryResult} showAllDrivers />
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => runSimulation().catch(console.error)}
              className="np-btn-secondary np-focus"
            >
              Re-sim new seed
            </button>
            <button
              type="button"
              onClick={resetToBuilder}
              className="np-btn-primary np-focus"
            >
              Back to builder
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
