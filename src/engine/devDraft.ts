import type {
  DraftOption,
  DraftPick,
  DraftPool,
  SeasonPack,
  SlotType,
  SpinEntry,
} from '../types/game'
import { SLOT_ORDER } from '../types/game'
import { publicUrl } from '../lib/publicUrl'
import { chassisOptionsForDraft, reserveDriverOptions } from './spinPool'

export interface SlotSource {
  year: number
  constructorId: string
}

export type PoolKey = keyof DraftPool

export const SLOT_POOL_KEY: Record<SlotType, PoolKey> = {
  driver1: 'drivers',
  driver2: 'drivers',
  chassis: 'chassis',
  engine: 'engines',
  teamPrincipal: 'teamPrincipals',
  engineerCrew: 'pitTeams',
  devBudget: 'devBudgets',
  reserveDriver: 'reserves',
}

export interface SandboxCatalogEntry {
  y: number
  c: string
  cn: string
  s: PoolKey
  id: string
  n: string
  r: number
}

let catalogCache: SandboxCatalogEntry[] | null = null
let catalogPromise: Promise<SandboxCatalogEntry[]> | null = null

export async function loadSandboxCatalog(): Promise<SandboxCatalogEntry[]> {
  if (catalogCache) return catalogCache
  if (catalogPromise) return catalogPromise
  catalogPromise = fetch(publicUrl('data/sandbox-catalog.json'))
    .then(async (res) => {
      if (!res.ok) throw new Error('Failed to load sandbox catalog')
      const data = (await res.json()) as SandboxCatalogEntry[]
      catalogCache = data
      return data
    })
    .finally(() => {
      catalogPromise = null
    })
  return catalogPromise
}

export function packCacheKey(source: SlotSource): string {
  return `${source.year}/${source.constructorId}`
}

export function optionsForSlot(
  pack: SeasonPack,
  slot: SlotType,
  usedDriverIds: Set<string> = new Set(),
): DraftOption[] {
  if (slot === 'reserveDriver') {
    return reserveDriverOptions(pack.draftPool, usedDriverIds)
  }
  if (slot === 'chassis') {
    return chassisOptionsForDraft(pack.draftPool.chassis)
  }
  return pack.draftPool[SLOT_POOL_KEY[slot]] as DraftOption[]
}

export function buildDraftPick(
  slot: SlotType,
  option: DraftOption,
  pack: SeasonPack,
): DraftPick {
  return {
    slot,
    option,
    sourceConstructorId: pack.constructorId,
    sourceConstructorName: pack.constructorName,
    sourceYear: pack.year,
    historicalWccPosition: pack.historicalWccPosition,
  }
}

export function pickRandomSlotSource(
  spinIndex: SpinEntry[],
  rand: () => number = Math.random,
): SlotSource {
  if (spinIndex.length === 0) return { year: 2026, constructorId: 'mclaren' }
  const idx = Math.floor(rand() * spinIndex.length)
  const chosen = spinIndex[Math.min(idx, spinIndex.length - 1)]
  return { year: chosen.year, constructorId: chosen.constructorId }
}

export function randomizeSquadSources(
  spinIndex: SpinEntry[],
  lockedSlots: ReadonlySet<SlotType>,
  currentSources: Record<SlotType, SlotSource>,
  rand: () => number = Math.random,
): Record<SlotType, SlotSource> {
  const next = { ...currentSources }
  for (const slot of SLOT_ORDER) {
    if (lockedSlots.has(slot)) continue
    next[slot] = pickRandomSlotSource(spinIndex, rand)
  }
  return next
}

export function randomizeSquadSelection(
  sources: Record<SlotType, SlotSource>,
  packs: Record<string, SeasonPack>,
  lockedSlots: ReadonlySet<SlotType>,
  currentSelection: Partial<Record<SlotType, string>>,
  rand: () => number = Math.random,
): Partial<Record<SlotType, string>> {
  const next: Partial<Record<SlotType, string>> = {}
  const usedDriverIds = new Set<string>()

  // Reserve locked drivers first so unlocked slots never collide with them
  for (const slot of SLOT_ORDER) {
    if (!lockedSlots.has(slot)) continue
    const val = currentSelection[slot]
    if (!val) continue
    next[slot] = val
    if (slot === 'driver1' || slot === 'driver2' || slot === 'reserveDriver') {
      usedDriverIds.add(val)
    }
  }

  for (const slot of SLOT_ORDER) {
    if (lockedSlots.has(slot) && next[slot]) continue
    const pack = packs[packCacheKey(sources[slot])]
    if (!pack) continue

    const isDriverSlot =
      slot === 'driver1' || slot === 'driver2' || slot === 'reserveDriver'
    const candidates = optionsForSlot(pack, slot, usedDriverIds).filter(
      (o) => !isDriverSlot || !usedDriverIds.has(o.id),
    )
    if (candidates.length === 0) continue

    const chosen = candidates[Math.min(Math.floor(rand() * candidates.length), candidates.length - 1)]
    next[slot] = chosen.id
    if (isDriverSlot) usedDriverIds.add(chosen.id)
  }

  return next
}

export function autoFillBest(
  sources: Record<SlotType, SlotSource>,
  packs: Record<string, SeasonPack>,
): Record<SlotType, string> {
  const selection: Partial<Record<SlotType, string>> = {}
  const usedDriverIds = new Set<string>()

  for (const slot of SLOT_ORDER) {
    const pack = packs[packCacheKey(sources[slot])]
    if (!pack) continue

    const isDriverSlot =
      slot === 'driver1' || slot === 'driver2' || slot === 'reserveDriver'
    const options = [...optionsForSlot(pack, slot, usedDriverIds)].sort(
      (a, b) => b.rating - a.rating,
    )

    const pick = options.find((o) => !isDriverSlot || !usedDriverIds.has(o.id))
    if (!pick) continue

    selection[slot] = pick.id
    if (isDriverSlot) usedDriverIds.add(pick.id)
  }

  return selection as Record<SlotType, string>
}

export function selectionToPicks(
  selection: Partial<Record<SlotType, string>>,
  sources: Record<SlotType, SlotSource>,
  packs: Record<string, SeasonPack>,
): DraftPick[] | null {
  const picks: DraftPick[] = []

  for (const slot of SLOT_ORDER) {
    const optionId = selection[slot]
    if (!optionId) return null

    const pack = packs[packCacheKey(sources[slot])]
    if (!pack) return null

    const usedDriverIds = new Set(
      picks
        .filter((p) => p.slot === 'driver1' || p.slot === 'driver2')
        .map((p) => p.option.id),
    )
    const option = optionsForSlot(pack, slot, usedDriverIds).find((o) => o.id === optionId)
    if (!option) return null

    picks.push(buildDraftPick(slot, option, pack))
  }

  const driverIds = picks
    .filter((p) => p.slot === 'driver1' || p.slot === 'driver2' || p.slot === 'reserveDriver')
    .map((p) => p.option.id)
  if (new Set(driverIds).size !== driverIds.length) return null

  return picks
}
