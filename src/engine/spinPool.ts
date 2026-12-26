import type {
  DraftFilterId,
  DraftOption,
  DraftPick,
  DraftPool,
  SeasonPack,
  SimulationGrid,
  SlotType,
  SpinEntry,
} from '../types/game'
import { SLOT_LABELS } from '../types/game'
import { publicUrl } from '../lib/publicUrl'
import bundledSimulationGrid from '../data/grid-2026.json'

export const SIMULATION_YEAR = 2026

export const DEFAULT_SIMULATION_GRID = bundledSimulationGrid as SimulationGrid

function isValidSimulationGrid(grid: unknown): grid is SimulationGrid {
  if (!grid || typeof grid !== 'object') return false
  const g = grid as SimulationGrid
  return (
    typeof g.year === 'number' &&
    typeof g.raceCount === 'number' &&
    Array.isArray(g.calendar) &&
    g.calendar.length > 0 &&
    Array.isArray(g.teams) &&
    g.teams.length > 0 &&
    g.teams.every(
      (t) =>
        Array.isArray(t.drivers) &&
        t.drivers.length > 0 &&
        t.drivers.every((d) => typeof d.id === 'string' && d.id.length > 0),
    )
  )
}

export function gridDriverId(teamId: string, driverId: string): string {
  return `${teamId}__${driverId}`
}

const FETCH_TIMEOUT_MS = 8000
const FETCH_RETRY_DELAYS_MS = [300, 800]

const seasonPackCache = new Map<string, SeasonPack>()

export function clearSeasonPackCache(): void {
  seasonPackCache.clear()
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchJsonWithRetry<T>(
  url: string,
  errorMessage: string,
  opts: { timeoutMs?: number; retries?: number } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS
  const retries = opts.retries ?? FETCH_RETRY_DELAYS_MS.length
  let lastError: unknown = null

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
    try {
      const res = await fetch(url, controller ? { signal: controller.signal } : undefined)
      if (!res.ok) {
        const err = new Error(`${errorMessage} (HTTP ${res.status})`)
        if (attempt < retries && isRetryableStatus(res.status)) {
          lastError = err
          await delay(FETCH_RETRY_DELAYS_MS[Math.min(attempt, FETCH_RETRY_DELAYS_MS.length - 1)])
          continue
        }
        throw err
      }
      return (await res.json()) as T
    } catch (err) {
      lastError = err
      const message = err instanceof Error ? err.message : ''
      const nonRetryableHttp = /HTTP (4\d\d)/.test(message) && !/HTTP 429/.test(message)
      if (attempt < retries && !nonRetryableHttp) {
        await delay(FETCH_RETRY_DELAYS_MS[Math.min(attempt, FETCH_RETRY_DELAYS_MS.length - 1)])
        continue
      }
      throw lastError instanceof Error ? lastError : new Error(errorMessage)
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  throw lastError instanceof Error ? lastError : new Error(errorMessage)
}

export async function loadSpinIndex(): Promise<SpinEntry[]> {
  return fetchJsonWithRetry<SpinEntry[]>(
    publicUrl('data/spin-index.json'),
    'Failed to load spin index',
  )
}

export async function loadSeasonPack(year: number, constructorId: string): Promise<SeasonPack> {
  const key = `${year}/${constructorId}`
  const cached = seasonPackCache.get(key)
  if (cached) return cached
  const pack = await fetchJsonWithRetry<SeasonPack>(
    publicUrl(`data/seasons/${year}/${constructorId}.json`),
    `Failed to load season pack for ${constructorId} ${year}`,
  )
  seasonPackCache.set(key, pack)
  return pack
}

export async function loadSimulationGrid(): Promise<SimulationGrid> {
  try {
    const res = await fetch(publicUrl(`data/seasons/${SIMULATION_YEAR}/grid.json`))
    if (res.ok) {
      const grid = await res.json()
      if (isValidSimulationGrid(grid)) return grid
      console.warn('Fetched simulation grid was invalid; using bundled fallback')
    }
  } catch (err) {
    console.warn('Failed to fetch simulation grid; using bundled fallback', err)
  }
  return DEFAULT_SIMULATION_GRID
}

export function spinEntryKey(entry: SpinEntry): string {
  return `${entry.constructorId}-${entry.year}`
}

/** ~20% extra weight for stronger seasons (higher base weight in spin-index). */
const QUALITY_BOOST = 0.2

export interface SpinPickOptions {
  excludedKeys?: ReadonlySet<string>
  excludedConstructorIds?: ReadonlySet<string>
}

/** Filter the spin pool by era or underdog rule-set. Falls back to all entries if empty. */
export function filterSpinEntries(
  entries: SpinEntry[],
  filter: DraftFilterId,
): SpinEntry[] {
  if (filter === 'all') return entries
  const filtered = entries.filter((e) => {
    if (filter === 'turbo') return e.year >= 1977 && e.year <= 1988
    if (filter === 'v10') return e.year >= 1995 && e.year <= 2005
    if (filter === 'hybrid') return e.year >= 2014 && e.year <= 2025
    if (filter === 'underdogs') return (e.historicalWccPosition ?? 99) > 2
    return true
  })
  return filtered.length > 0 ? filtered : entries
}

/** Teams already rolled — excluded from the next spin. */
export function availableSpinEntries(
  entries: SpinEntry[],
  excluded: ReadonlySet<string>,
  excludedConstructorIds: ReadonlySet<string> = new Set(),
): SpinEntry[] {
  const withoutKeys = entries.filter((e) => !excluded.has(spinEntryKey(e)))
  const withoutConstructors = withoutKeys.filter(
    (e) => !excludedConstructorIds.has(e.constructorId),
  )
  if (withoutConstructors.length > 0) return withoutConstructors
  if (withoutKeys.length > 0) return withoutKeys
  return entries
}

function effectiveSpinWeight(entry: SpinEntry, pool: SpinEntry[]): number {
  const weights = pool.map((e) => e.weight)
  const minW = Math.min(...weights)
  const maxW = Math.max(...weights)
  const range = maxW - minW || 1
  const quality = (entry.weight - minW) / range
  return entry.weight * (1 + QUALITY_BOOST * quality)
}

export function pickRandomSpin(
  entries: SpinEntry[],
  rand: () => number = Math.random,
  options: SpinPickOptions = {},
): SpinEntry {
  const excluded = options.excludedKeys ?? new Set()
  const excludedConstructors = options.excludedConstructorIds ?? new Set()
  const pool = availableSpinEntries(entries, excluded, excludedConstructors)
  const totalWeight = pool.reduce((sum, e) => sum + effectiveSpinWeight(e, pool), 0)
  let r = rand() * totalWeight
  for (const entry of pool) {
    r -= effectiveSpinWeight(entry, pool)
    if (r <= 0) return entry
  }
  return pool[pool.length - 1]
}

export interface PoolOption {
  option: DraftOption
  slot: SlotType
  fillsLabel: string
}

export type DriverSlot = 'driver1' | 'driver2' | 'reserveDriver'

export interface DriverPoolOption {
  option: DraftOption
  availableSlots: DriverSlot[]
}

export interface OptionGroup {
  category: string
  options: PoolOption[]
  driverOptions?: DriverPoolOption[]
}

function isSlotFilled(picks: DraftPick[], slot: SlotType): boolean {
  return picks.some((p) => p.slot === slot)
}

function usedDriverIds(picks: DraftPick[]): Set<string> {
  return new Set(
    picks
      .filter((p) => p.slot === 'driver1' || p.slot === 'driver2' || p.slot === 'reserveDriver')
      .map((p) => p.option.id),
  )
}

/** Placeholder reserve entries with no real driver name. */
export function isSyntheticReserveOption(option: DraftOption): boolean {
  return option.id.startsWith('reserve-')
}

/** Reserve slot draws from the spun team's race lineup first, then named reserves. */
/** Largest model number in a chassis id (e.g. lotus-33 → 33, mclaren-mcl38 → 38). */
export function chassisModelNumber(id: string): number {
  const matches = id.match(/\d+/g)
  if (!matches?.length) return 0
  return Math.max(...matches.map((n) => Number(n)))
}

/** When a team-year has several chassis, keep only the latest spec for the draft pool. */
export function pickLatestChassisOption(options: DraftOption[]): DraftOption | null {
  if (options.length === 0) return null
  if (options.length === 1) return options[0]
  return [...options].sort((a, b) => {
    const modelDiff = chassisModelNumber(b.id) - chassisModelNumber(a.id)
    if (modelDiff !== 0) return modelDiff
    const ratingDiff = b.rating - a.rating
    if (ratingDiff !== 0) return ratingDiff
    return options.indexOf(b) - options.indexOf(a)
  })[0]
}

export function chassisOptionsForDraft(options: DraftOption[]): DraftOption[] {
  const latest = pickLatestChassisOption(options)
  return latest ? [latest] : []
}

export function reserveDriverOptions(
  pool: DraftPool,
  usedDriverIds: Set<string>,
): DraftOption[] {
  const lineup = pool.drivers.filter((d) => !usedDriverIds.has(d.id))
  if (lineup.length > 0) return lineup

  const namedReserves = pool.reserves.filter(
    (o) => !usedDriverIds.has(o.id) && !isSyntheticReserveOption(o),
  )
  if (namedReserves.length > 0) return namedReserves

  return pool.reserves.filter((o) => !usedDriverIds.has(o.id))
}

export function getAllAvailableOptionGroups(pool: DraftPool, picks: DraftPick[]): OptionGroup[] {
  const groups: OptionGroup[] = []
  const usedDrivers = usedDriverIds(picks)

  const availableDriverSlots: DriverSlot[] = []
  if (!isSlotFilled(picks, 'driver1')) availableDriverSlots.push('driver1')
  if (!isSlotFilled(picks, 'driver2')) availableDriverSlots.push('driver2')
  if (!isSlotFilled(picks, 'reserveDriver')) availableDriverSlots.push('reserveDriver')

  if (availableDriverSlots.length > 0) {
    const lineupDrivers = pool.drivers.filter((d) => !usedDrivers.has(d.id))
    const driverOptions: DriverPoolOption[] = lineupDrivers.map((option) => ({
      option,
      availableSlots: availableDriverSlots,
    }))

    if (
      availableDriverSlots.includes('reserveDriver') &&
      lineupDrivers.length === 0
    ) {
      const lineupIds = new Set(pool.drivers.map((d) => d.id))
      for (const option of reserveDriverOptions(pool, usedDrivers)) {
        if (lineupIds.has(option.id)) continue
        driverOptions.push({ option, availableSlots: ['reserveDriver'] })
      }
    }

    if (driverOptions.length > 0) {
      groups.push({
        category: 'Drivers',
        options: [],
        driverOptions,
      })
    }
  }

  const singleSlots: { slot: SlotType; poolKey: keyof DraftPool; category: string }[] = [
    { slot: 'chassis', poolKey: 'chassis', category: 'Chassis' },
    { slot: 'engine', poolKey: 'engines', category: 'Engines' },
    { slot: 'teamPrincipal', poolKey: 'teamPrincipals', category: 'Team Principals' },
    { slot: 'engineerCrew', poolKey: 'pitTeams', category: 'Engineer Crew' },
    { slot: 'devBudget', poolKey: 'devBudgets', category: 'Development Budget' },
  ]

  for (const { slot, poolKey, category } of singleSlots) {
    if (isSlotFilled(picks, slot)) continue
    const raw = pool[poolKey] as DraftOption[]
    const available = slot === 'chassis' ? chassisOptionsForDraft(raw) : raw
    if (available.length > 0) {
      groups.push({
        category,
        options: available.map((option) => ({
          option,
          slot,
          fillsLabel: SLOT_LABELS[slot],
        })),
      })
    }
  }

  return groups
}
