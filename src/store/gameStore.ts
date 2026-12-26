import { create } from 'zustand'
import type {
  DraftFilterId,
  DraftPick,
  DriverPriority,
  GameMode,
  GamePhase,
  SeasonPack,
  SeasonPerk,
  SeasonResult,
  SimulationEraChoice,
  SimulationEraPolicy,
  SimulationGrid,
  SlotType,
  SpinEntry,
} from '../types/game'
import { SLOT_ORDER } from '../types/game'
import { simulateSeason } from '../engine/simulateSeason'
import { buildHistoricalSimulationGrid } from '../engine/historicalGrid'
import {
  DEFAULT_SIMULATION_GRID,
  filterSpinEntries,
  loadSeasonPack,
  loadSimulationGrid,
  loadSpinIndex,
  pickRandomSpin,
  spinEntryKey,
} from '../engine/spinPool'
import { RESPINS_PER_RUN } from '../config/gameConfig'
import { isDevUnlocked } from '../config/devGate'
import { archiveRun } from '../lib/trophyCabinet'
import { trackEvent } from '../lib/analytics'
import { createRunSeed, deriveSeed, pickSpinWithRand, seededRandom } from '../lib/runSeed'

interface GameState {
  phase: GamePhase
  mode: GameMode
  driverPriority: DriverPriority | null
  spinEntry: SpinEntry | null
  seasonPack: SeasonPack | null
  simulationGrid: SimulationGrid | null
  picks: DraftPick[]
  result: SeasonResult | null
  respinsUsed: number
  spinIndex: SpinEntry[]
  spinError: string | null
  pendingNextSpin: boolean
  simulationError: string | null
  seasonPerk: SeasonPerk | null
  runSeed: number | null
  simulationEra: SimulationEraChoice
  simulationEraPolicy: SimulationEraPolicy
  draftFilter: DraftFilterId
  respinsAtCurrentSlot: number
  rolledSpinKeys: string[]
  slotRolledConstructorIds: string[]

  setMode: (mode: GameMode, eraPolicy?: SimulationEraPolicy) => void
  setDraftFilter: (filter: DraftFilterId) => void
  setRunSeed: (seed: number | null) => void
  setDriverPriority: (priority: DriverPriority) => void
  initSpinIndex: () => Promise<void>
  startSpin: () => Promise<void>
  respinCurrent: () => Promise<void>
  retryNextSpin: () => Promise<void>
  selectPick: (slot: SlotType, option: DraftPick['option']) => Promise<void>
  setSimulationEra: (era: SimulationEraChoice) => void
  finishBandit: (perk: SeasonPerk | null) => Promise<void>
  beginSimulation: () => Promise<void>
  runSimulation: () => void
  finishSimulation: () => void
  reset: () => void
  goToPhase: (phase: GamePhase) => void
}

export function allSlotsFilled(picks: DraftPick[]): boolean {
  return SLOT_ORDER.every((slot) => picks.some((p) => p.slot === slot))
}

const SPIN_DURATION_MS = 2800
const MAX_FALLBACK_PACK_ATTEMPTS = 2
let simulationPromise: Promise<void> | null = null
let spinRequestId = 0

function spinSeedFor(
  runSeed: number | null,
  pickCount: number,
  respinsAtSlot: number,
): number | null {
  if (runSeed === null) return null
  return deriveSeed(runSeed, `spin-${pickCount}-r${respinsAtSlot}`)
}

function rolledKeysSet(keys: string[]): Set<string> {
  return new Set(keys)
}

function recordRoll(
  rolledSpinKeys: string[],
  slotRolledConstructorIds: string[],
  entry: SpinEntry,
): { rolledSpinKeys: string[]; slotRolledConstructorIds: string[] } {
  const key = spinEntryKey(entry)
  return {
    rolledSpinKeys: rolledSpinKeys.includes(key) ? rolledSpinKeys : [...rolledSpinKeys, key],
    slotRolledConstructorIds: slotRolledConstructorIds.includes(entry.constructorId)
      ? slotRolledConstructorIds
      : [...slotRolledConstructorIds, entry.constructorId],
  }
}

async function spinForSlot(
  spinIndex: SpinEntry[],
  runSeed: number | null,
  pickCount: number,
  respinsAtSlot: number,
  excludedKeys: string[],
  excludedConstructorIds: string[],
  randomRespin = false,
  draftFilter: DraftFilterId = 'all',
): Promise<{
  spinEntry: SpinEntry
  seasonPack: SeasonPack
}> {
  const allEntries = spinIndex.length > 0 ? spinIndex : await loadSpinIndex()
  const entries = filterSpinEntries(allEntries, draftFilter)
  const excludedSet = new Set(rolledKeysSet(excludedKeys))
  const excludedConstructors = rolledKeysSet(excludedConstructorIds)
  const spinDelay = new Promise<void>((r) => setTimeout(r, SPIN_DURATION_MS))

  let lastError: unknown = null
  for (let attempt = 0; attempt <= MAX_FALLBACK_PACK_ATTEMPTS; attempt++) {
    const pickOptions = {
      excludedKeys: excludedSet,
      excludedConstructorIds: excludedConstructors,
    }
    const subSeed =
      attempt === 0 && !randomRespin && runSeed !== null
        ? spinSeedFor(runSeed, pickCount, respinsAtSlot)
        : null
    const spinEntry =
      subSeed !== null
        ? pickSpinWithRand(entries, seededRandom(subSeed), pickOptions)
        : pickRandomSpin(entries, Math.random, pickOptions)

    try {
      const seasonPack = await loadSeasonPack(spinEntry.year, spinEntry.constructorId)
      await spinDelay
      return { spinEntry, seasonPack }
    } catch (err) {
      lastError = err
      excludedSet.add(spinEntryKey(spinEntry))
      console.warn(`Failed to load pack ${spinEntry.year}/${spinEntry.constructorId}; retrying fallback`, err)
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Could not load a team pack. Please check your connection and try again.')
}

function eraFromSpin(entry: SpinEntry): SimulationEraChoice {
  return {
    type: 'historical',
    constructorId: entry.constructorId,
    constructorName: entry.constructorName,
    year: entry.year,
  }
}

async function resolveSimulationGrid(
  cached: SimulationGrid | null,
  era: SimulationEraChoice,
): Promise<SimulationGrid> {
  if (era.type === 'historical') {
    const pack = await loadSeasonPack(era.year, era.constructorId)
    return buildHistoricalSimulationGrid(pack)
  }
  if (cached?.teams?.length) return cached
  try {
    return await loadSimulationGrid()
  } catch {
    return DEFAULT_SIMULATION_GRID
  }
}

export const useGameStore = create<GameState>((set, get) => ({
  phase: 'mode',
  mode: 'classic',
  driverPriority: null,
  spinEntry: null,
  seasonPack: null,
  simulationGrid: DEFAULT_SIMULATION_GRID,
  picks: [],
  result: null,
  respinsUsed: 0,
  spinIndex: [],
  spinError: null,
  pendingNextSpin: false,
  simulationError: null,
  seasonPerk: null,
  runSeed: null,
  simulationEra: { type: '2026' },
  simulationEraPolicy: '2026',
  draftFilter: 'all',
  respinsAtCurrentSlot: 0,
  rolledSpinKeys: [],
  slotRolledConstructorIds: [],

  setMode: (mode, eraPolicy = '2026') => {
    spinRequestId++
    const policy = mode === 'classic' ? '2026' : eraPolicy
    set({
      mode,
      phase: 'priority',
      driverPriority: null,
      spinError: null,
      pendingNextSpin: false,
      simulationEraPolicy: policy,
      simulationEra: { type: '2026' },
    })
  },

  setDraftFilter: (filter) => set({ draftFilter: filter }),

  setRunSeed: (seed) => set({ runSeed: seed }),

  setDriverPriority: (priority) => {
    const { runSeed, mode, simulationEraPolicy } = get()
    trackEvent('game_start', {
      mode,
      era: simulationEraPolicy,
      priority,
    })
    set({
      driverPriority: priority,
      phase: 'spin',
      runSeed: runSeed ?? createRunSeed(),
    })
  },

  initSpinIndex: async () => {
    set({ spinError: null })
    try {
      const [spinIndex, simulationGrid] = await Promise.all([
        loadSpinIndex(),
        loadSimulationGrid().catch((err) => {
          console.error('Failed to preload simulation grid', err)
          return null
        }),
      ])
      set({ spinIndex, simulationGrid: simulationGrid ?? DEFAULT_SIMULATION_GRID, spinError: null })
    } catch (err) {
      console.error('Failed to load spin index', err)
      set({ spinError: 'Could not load team data. Check your connection and try again.' })
    }
  },

  startSpin: async () => {
    if (get().phase === 'spinning') return
    const reqId = ++spinRequestId
    const { spinIndex, simulationGrid, runSeed, simulationEraPolicy, draftFilter } = get()
    set({ phase: 'spinning', respinsAtCurrentSlot: 0, spinError: null, pendingNextSpin: false })
    try {
      const { spinEntry, seasonPack } = await spinForSlot(
        spinIndex,
        runSeed,
        0,
        0,
        [],
        [],
        false,
        draftFilter,
      )
      if (reqId !== spinRequestId) return
      const entries = spinIndex.length > 0 ? spinIndex : await loadSpinIndex()
      if (reqId !== spinRequestId) return
      const simulationEra: SimulationEraChoice =
        simulationEraPolicy === 'historical-first-spin'
          ? eraFromSpin(spinEntry)
          : { type: '2026' }
      const rollRecord = recordRoll([], [], spinEntry)
      set({
        spinEntry,
        seasonPack,
        phase: 'draft',
        picks: [],
        result: null,
        spinError: null,
        pendingNextSpin: false,
        simulationError: null,
        spinIndex: entries,
        simulationGrid: simulationGrid ?? get().simulationGrid,
        respinsUsed: 0,
        seasonPerk: null,
        simulationEra,
        respinsAtCurrentSlot: 0,
        rolledSpinKeys: rollRecord.rolledSpinKeys,
        slotRolledConstructorIds: rollRecord.slotRolledConstructorIds,
      })
    } catch (err) {
      if (reqId !== spinRequestId) return
      console.error('Failed to start spin', err)
      set({
        phase: 'spin',
        spinError: 'Spin timed out or failed to load a team. Please try again.',
      })
    }
  },

  respinCurrent: async () => {
    if (get().phase === 'spinning') return
    const {
      respinsUsed,
      spinIndex,
      picks,
      runSeed,
      respinsAtCurrentSlot,
      rolledSpinKeys,
      slotRolledConstructorIds,
      draftFilter,
    } = get()
    const maxRespins = isDevUnlocked() ? Number.POSITIVE_INFINITY : RESPINS_PER_RUN
    if (respinsUsed >= maxRespins) return
    const reqId = ++spinRequestId
    const nextRespin = respinsAtCurrentSlot + 1
    set({ phase: 'spinning', spinError: null })
    try {
      const { spinEntry, seasonPack } = await spinForSlot(
        spinIndex,
        runSeed,
        picks.length,
        nextRespin,
        rolledSpinKeys,
        slotRolledConstructorIds,
        true,
        draftFilter,
      )
      if (reqId !== spinRequestId) return
      const rollRecord = recordRoll(rolledSpinKeys, slotRolledConstructorIds, spinEntry)
      set({
        spinEntry,
        seasonPack,
        phase: 'draft',
        picks,
        spinError: null,
        pendingNextSpin: false,
        respinsUsed: respinsUsed + 1,
        respinsAtCurrentSlot: nextRespin,
        rolledSpinKeys: rollRecord.rolledSpinKeys,
        slotRolledConstructorIds: rollRecord.slotRolledConstructorIds,
      })
    } catch (err) {
      if (reqId !== spinRequestId) return
      console.error('Failed to respin', err)
      set({
        phase: 'draft',
        spinError: 'Re-spin timed out or failed to load a team. Your re-spin was not used — try again.',
      })
    }
  },

  retryNextSpin: async () => {
    if (get().phase === 'spinning') return
    const { spinIndex, runSeed, picks, rolledSpinKeys, draftFilter } = get()
    const reqId = ++spinRequestId
    set({ phase: 'spinning', spinError: null, respinsAtCurrentSlot: 0, slotRolledConstructorIds: [] })
    try {
      const spun = await spinForSlot(
        spinIndex,
        runSeed,
        picks.length,
        0,
        rolledSpinKeys,
        [],
        false,
        draftFilter,
      )
      if (reqId !== spinRequestId) return
      const rollRecord = recordRoll(rolledSpinKeys, [], spun.spinEntry)
      set({
        spinEntry: spun.spinEntry,
        seasonPack: spun.seasonPack,
        phase: 'draft',
        spinError: null,
        pendingNextSpin: false,
        rolledSpinKeys: rollRecord.rolledSpinKeys,
        slotRolledConstructorIds: rollRecord.slotRolledConstructorIds,
      })
    } catch (err) {
      if (reqId !== spinRequestId) return
      console.error('Failed to load next spin', err)
      set({
        phase: 'draft',
        pendingNextSpin: true,
        spinError: 'Could not load the next team. Tap below to retry.',
      })
    }
  },

  setSimulationEra: (era) => set({ simulationEra: era }),

  finishBandit: async (perk) => {
    set({ seasonPerk: perk })
    await get().beginSimulation()
  },

  beginSimulation: async () => {
    const {
      picks,
      driverPriority,
      simulationGrid: cachedGrid,
      phase,
      result,
      seasonPerk,
      runSeed,
      simulationEra,
      respinsUsed,
    } = get()
    if (!allSlotsFilled(picks)) return
    if (phase === 'simulate' && result) return
    if (simulationPromise) return simulationPromise

    simulationPromise = (async () => {
      set({ simulationError: null })

      try {
        const simulationGrid = await resolveSimulationGrid(cachedGrid, simulationEra)
        const simSeed =
          runSeed !== null ? deriveSeed(runSeed, 'sim') : Math.floor(Math.random() * 1_000_000)
        const seasonResult = simulateSeason(
          simulationGrid,
          picks,
          simSeed,
          driverPriority ?? 'equal',
          seasonPerk,
          { runSeed: runSeed ?? simSeed, simulationEra, respinsUsed },
        )
        set({
          result: seasonResult,
          simulationGrid,
          phase: 'simulate',
          seasonPack: null,
          spinEntry: null,
          simulationError: null,
        })
      } catch (err) {
        console.error('Failed to start simulation', err)
        set({
          phase: 'bandit',
          simulationError: 'Could not start the season. Please try again.',
        })
        throw err
      } finally {
        simulationPromise = null
      }
    })()

    return simulationPromise
  },

  selectPick: async (slot, option) => {
    if (get().phase === 'spinning' || get().pendingNextSpin) return
    const { picks, seasonPack, spinIndex, runSeed } = get()
    if (!seasonPack) return
    if (picks.some((p) => p.slot === slot)) return

    const newPick: DraftPick = {
      slot,
      option,
      sourceConstructorId: seasonPack.constructorId,
      sourceConstructorName: seasonPack.constructorName,
      sourceYear: seasonPack.year,
      historicalWccPosition: seasonPack.historicalWccPosition,
    }
    const newPicks = [...picks, newPick]

    set({ picks: newPicks, simulationError: null, spinError: null })

    if (allSlotsFilled(newPicks)) {
      set({ picks: newPicks, phase: 'bandit', seasonPerk: null, pendingNextSpin: false })
      return
    }

    const reqId = ++spinRequestId
    set({ phase: 'spinning', respinsAtCurrentSlot: 0, slotRolledConstructorIds: [] })
    try {
      const { rolledSpinKeys, draftFilter } = get()
      const spun = await spinForSlot(
        spinIndex,
        runSeed,
        newPicks.length,
        0,
        rolledSpinKeys,
        [],
        false,
        draftFilter,
      )
      if (reqId !== spinRequestId) return
      const rollRecord = recordRoll(rolledSpinKeys, [], spun.spinEntry)
      set({
        spinEntry: spun.spinEntry,
        seasonPack: spun.seasonPack,
        phase: 'draft',
        spinError: null,
        pendingNextSpin: false,
        rolledSpinKeys: rollRecord.rolledSpinKeys,
        slotRolledConstructorIds: rollRecord.slotRolledConstructorIds,
      })
    } catch (err) {
      if (reqId !== spinRequestId) return
      console.error('Failed to load next spin', err)
      set({
        phase: 'draft',
        pendingNextSpin: true,
        spinError: 'Could not load the next team. Tap below to retry.',
      })
    }
  },

  finishSimulation: () => {
    const { result, picks, runSeed, mode, respinsUsed, simulationEra, simulationEraPolicy, draftFilter } = get()
    if (result) {
      trackEvent('game_complete', {
        mode,
        tier: result.tier,
        era: simulationEra.type === '2026' ? '2026' : 'historical',
        wcc_position: result.wccPosition,
        respins_used: respinsUsed,
      })
      if (runSeed !== null) {
        archiveRun(result, picks, runSeed, {
          mode,
          eraPolicy: simulationEraPolicy,
          draftFilter,
        })
      }
    }
    set({ phase: 'results' })
  },

  runSimulation: async () => {
    await get().beginSimulation()
  },

  reset: () => {
    spinRequestId++
    set({
      phase: 'mode',
      driverPriority: null,
      spinEntry: null,
      seasonPack: null,
      simulationGrid: DEFAULT_SIMULATION_GRID,
      picks: [],
      result: null,
      respinsUsed: 0,
      spinError: null,
      pendingNextSpin: false,
      simulationError: null,
      seasonPerk: null,
      runSeed: null,
      simulationEra: { type: '2026' },
      simulationEraPolicy: '2026',
      draftFilter: 'all',
      respinsAtCurrentSlot: 0,
      rolledSpinKeys: [],
      slotRolledConstructorIds: [],
    })
  },

  goToPhase: (phase) => set({ phase }),
}))
