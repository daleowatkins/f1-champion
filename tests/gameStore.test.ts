import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import { useGameStore } from '../src/store/gameStore'
import { clearSeasonPackCache } from '../src/engine/spinPool'
import type { DraftPick, SeasonPack, SpinEntry } from '../src/types/game'

function loadPack(constructorId: string): SeasonPack {
  const filePath = path.join(
    process.cwd(),
    `public/data/seasons/2025/${constructorId}.json`,
  )
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'))
}

function fullPicks(pack: SeasonPack): DraftPick[] {
  const pool = pack.draftPool
  const withSource = (slot: DraftPick['slot'], option: DraftPick['option']): DraftPick => ({
    slot,
    option,
    sourceConstructorId: pack.constructorId,
    sourceConstructorName: pack.constructorName,
    sourceYear: pack.year,
    historicalWccPosition: pack.historicalWccPosition,
  })
  return [
    withSource('driver1', pool.drivers[0]),
    withSource('driver2', pool.drivers[1] ?? pool.drivers[0]),
    withSource('chassis', pool.chassis[0]),
    withSource('engine', pool.engines[0]),
    withSource('teamPrincipal', pool.teamPrincipals[0]),
    withSource('engineerCrew', pool.pitTeams[0]),
    withSource('devBudget', pool.devBudgets[0]),
    withSource('reserveDriver', pool.reserves[0]),
  ]
}

describe('gameStore beginSimulation', () => {
  beforeEach(() => {
    useGameStore.getState().reset()
  })

  it('deduplicates concurrent beginSimulation calls', async () => {
    const pack = loadPack('ferrari')
    useGameStore.setState({
      phase: 'draft',
      driverPriority: 'equal',
      picks: fullPicks(pack),
    })

    const store = useGameStore.getState()
    await Promise.all([store.beginSimulation(), store.beginSimulation()])

    const state = useGameStore.getState()
    expect(state.phase).toBe('simulate')
    expect(state.simulationError).toBeNull()
  })

  it('starts the 2026 season after a full draft', async () => {
    const pack = loadPack('mclaren')
    useGameStore.setState({
      phase: 'draft',
      driverPriority: 'equal',
      picks: fullPicks(pack),
      simulationGrid: null,
    })

    await useGameStore.getState().beginSimulation()

    const state = useGameStore.getState()
    expect(state.simulationError).toBeNull()
    expect(state.phase).toBe('simulate')
    expect(state.result).not.toBeNull()
    expect(state.result?.raceResults).toHaveLength(24)
    expect(state.simulationGrid?.year).toBe(2026)
  })
})

describe('gameStore spin recovery & guards', () => {
  const sampleEntries: SpinEntry[] = [
    { id: 'mclaren-2025', constructorId: 'mclaren', constructorName: 'McLaren', year: 2025, weight: 10 },
    { id: 'ferrari-2025', constructorId: 'ferrari', constructorName: 'Ferrari', year: 2025, weight: 10 },
    { id: 'red-bull-2025', constructorId: 'red-bull', constructorName: 'Red Bull', year: 2025, weight: 10 },
  ]

  beforeEach(() => {
    clearSeasonPackCache()
    useGameStore.getState().reset()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('recovers startSpin back to spin phase when fetches fail', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'))
    vi.stubGlobal('fetch', fetchMock)

    useGameStore.setState({
      phase: 'spin',
      spinIndex: sampleEntries,
      driverPriority: 'equal',
    })

    const spinPromise = useGameStore.getState().startSpin()
    await vi.runAllTimersAsync()
    await spinPromise

    const state = useGameStore.getState()
    expect(state.phase).toBe('spin')
    expect(state.spinError).toBeTruthy()
  })

  it('recovers respinCurrent back to draft without consuming a respin on failure', async () => {
    vi.useFakeTimers()
    const pack = loadPack('mclaren')
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'))
    vi.stubGlobal('fetch', fetchMock)

    useGameStore.setState({
      phase: 'draft',
      spinIndex: sampleEntries,
      seasonPack: pack,
      respinsUsed: 1,
      driverPriority: 'equal',
    })

    const respinPromise = useGameStore.getState().respinCurrent()
    await vi.runAllTimersAsync()
    await respinPromise

    const state = useGameStore.getState()
    expect(state.phase).toBe('draft')
    expect(state.respinsUsed).toBe(1)
    expect(state.spinError).toBeTruthy()
  })

  it('ignores concurrent startSpin and respinCurrent calls while spinning', async () => {
    useGameStore.setState({
      phase: 'spinning',
      spinIndex: sampleEntries,
      respinsUsed: 0,
    })

    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await useGameStore.getState().startSpin()
    await useGameStore.getState().respinCurrent()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(useGameStore.getState().phase).toBe('spinning')
  })

  it('ignores a stale in-flight spin after reset()', async () => {
    vi.useFakeTimers()
    const pack = loadPack('ferrari')
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => pack,
    })
    vi.stubGlobal('fetch', fetchMock)

    useGameStore.setState({
      phase: 'spin',
      spinIndex: sampleEntries,
      driverPriority: 'equal',
    })

    const spinPromise = useGameStore.getState().startSpin()
    expect(useGameStore.getState().phase).toBe('spinning')

    useGameStore.getState().reset()
    expect(useGameStore.getState().phase).toBe('mode')

    await vi.runAllTimersAsync()
    await spinPromise

    expect(useGameStore.getState().phase).toBe('mode')
    expect(useGameStore.getState().seasonPack).toBeNull()
  })
})
