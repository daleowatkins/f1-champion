/**
 * Odds when cherry-picking great components across spins / generations.
 * Run: npx tsx scripts/frankenstein-odds-analysis.ts
 */
import fs from 'fs'
import path from 'path'
import { simulateSeason } from '../src/engine/simulateSeason'
import { computeSeasonAchievements } from '../src/engine/seasonAchievements'
import {
  chassisOptionsForDraft,
  getAllAvailableOptionGroups,
  pickRandomSpin,
  spinEntryKey,
} from '../src/engine/spinPool'
import { SLOT_ORDER } from '../src/types/game'
import type { DraftPick, DraftOption, SeasonPack, SimulationGrid, SlotType, SpinEntry } from '../src/types/game'

const RUNS = 15_000

function loadGrid(): SimulationGrid {
  return JSON.parse(fs.readFileSync(path.join('src/data/grid-2026.json'), 'utf-8'))
}

function loadPack(year: number, constructorId: string): SeasonPack {
  return JSON.parse(
    fs.readFileSync(path.join('public/data/seasons', String(year), `${constructorId}.json`), 'utf-8'),
  )
}

const packCache = new Map<string, SeasonPack>()
function cachedPack(year: number, constructorId: string): SeasonPack {
  const key = `${year}/${constructorId}`
  let pack = packCache.get(key)
  if (!pack) {
    pack = loadPack(year, constructorId)
    packCache.set(key, pack)
  }
  return pack
}

function loadSpinIndex(): SpinEntry[] {
  return JSON.parse(fs.readFileSync(path.join('public/data/spin-index.json'), 'utf-8'))
}

function withSource(pack: SeasonPack, slot: SlotType, option: DraftOption): DraftPick {
  return {
    slot,
    option,
    sourceConstructorId: pack.constructorId,
    sourceConstructorName: pack.constructorName,
    sourceYear: pack.year,
    historicalWccPosition: pack.historicalWccPosition,
  }
}

function seededRandom(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 16807 + 0) % 2147483647
    return (s - 1) / 2147483646
  }
}

interface FlatOption {
  slot: SlotType
  option: DraftOption
  pack: SeasonPack
}

function flattenOptions(pack: SeasonPack, picks: DraftPick[]): FlatOption[] {
  const groups = getAllAvailableOptionGroups(pack.draftPool, picks)
  const flat: FlatOption[] = []

  for (const group of groups) {
    for (const item of group.options) {
      flat.push({ slot: item.slot, option: item.option, pack })
    }
    for (const item of group.driverOptions ?? []) {
      for (const slot of item.availableSlots) {
        flat.push({
          slot: slot as SlotType,
          option: item.option,
          pack,
        })
      }
    }
  }
  return flat
}

function pickRatingBySlot(picks: DraftPick[]): Map<SlotType, number> {
  const map = new Map<SlotType, number>()
  for (const p of picks) map.set(p.slot, p.option.rating)
  return map
}

/** One pick per spin: always take the highest-rated open card on the reel. */
function skilledOnePerSpinDraft(seed: number, spinIndex: SpinEntry[]): DraftPick[] {
  const rand = seededRandom(seed + 11_000)
  const picks: DraftPick[] = []
  const excluded = new Set<string>()
  let guard = 0

  while (picks.length < SLOT_ORDER.length && guard++ < 40) {
    const entry = pickRandomSpin(spinIndex, rand, { excludedKeys: excluded })
    excluded.add(spinEntryKey(entry))
    const pack = cachedPack(entry.year, entry.constructorId)
    const options = flattenOptions(pack, picks)
    if (options.length === 0) continue

    const best = [...options].sort((a, b) => b.option.rating - a.option.rating)[0]
    picks.push(withSource(best.pack, best.slot, best.option))
  }

  return picks
}

/** Each spin: grab every card that upgrades a slot you still need. */
function skilledUpgradeDraft(seed: number, spinIndex: SpinEntry[]): DraftPick[] {
  const rand = seededRandom(seed + 22_000)
  const picks: DraftPick[] = []
  const bestBySlot = pickRatingBySlot(picks)
  const excluded = new Set<string>()
  let guard = 0

  while (picks.length < SLOT_ORDER.length && guard++ < 40) {
    const entry = pickRandomSpin(spinIndex, rand, { excludedKeys: excluded })
    excluded.add(spinEntryKey(entry))
    const pack = cachedPack(entry.year, entry.constructorId)
    const options = flattenOptions(pack, picks)

    const upgrades = options
      .filter((o) => !bestBySlot.has(o.slot) || o.option.rating > (bestBySlot.get(o.slot) ?? 0))
      .sort((a, b) => b.option.rating - a.option.rating)

    if (upgrades.length === 0) {
      const fallback = [...options].sort((a, b) => b.option.rating - a.option.rating)[0]
      if (!fallback) continue
      picks.push(withSource(fallback.pack, fallback.slot, fallback.option))
      bestBySlot.set(fallback.slot, fallback.option.rating)
      continue
    }

    for (const up of upgrades) {
      if (picks.some((p) => p.slot === up.slot)) {
        const idx = picks.findIndex((p) => p.slot === up.slot)
        picks[idx] = withSource(up.pack, up.slot, up.option)
      } else {
        picks.push(withSource(up.pack, up.slot, up.option))
      }
      bestBySlot.set(up.slot, up.option.rating)
      if (picks.length >= SLOT_ORDER.length) break
    }
  }

  return picks
}

/** Theoretical ceiling: best OVR per slot across the entire spin index. */
function buildGlobalDreamTeam(spinIndex: SpinEntry[]): DraftPick[] {
  const best = new Map<SlotType, DraftPick>()

  for (const entry of spinIndex) {
    const pack = cachedPack(entry.year, entry.constructorId)
    const pool = pack.draftPool

    const consider = (slot: SlotType, options: DraftOption[]) => {
      for (const option of options) {
        const current = best.get(slot)
        if (!current || option.rating > current.option.rating) {
          best.set(slot, withSource(pack, slot, option))
        }
      }
    }

    consider('driver1', pool.drivers)
    consider('driver2', pool.drivers)
    consider('chassis', chassisOptionsForDraft(pool.chassis))
    consider('engine', pool.engines)
    consider('teamPrincipal', pool.teamPrincipals)
    consider('engineerCrew', pool.pitTeams)
    consider('devBudget', pool.devBudgets)
    consider('reserveDriver', pool.reserves)
  }

  const drivers = [...best.values()]
    .filter((p) => p.slot === 'driver1' || p.slot === 'driver2')
    .sort((a, b) => b.option.rating - a.option.rating)

  const d1 = drivers[0]
  const d2 = drivers.find((p) => p.option.id !== d1.option.id) ?? drivers[1]

  return SLOT_ORDER.map((slot) => {
    if (slot === 'driver1') return { ...d1, slot: 'driver1' as const }
    if (slot === 'driver2') return { ...d2, slot: 'driver2' as const }
    const pick = best.get(slot)
    if (!pick) throw new Error(`Missing slot ${slot} in dream team`)
    return pick
  })
}

function runSims(grid: SimulationGrid, picks: DraftPick[], respinsUsed = 0) {
  const counts = new Map<string, number>()
  for (let seed = 0; seed < RUNS; seed++) {
    const result = simulateSeason(grid, picks, seed, 'equal', null, { respinsUsed })
    for (const a of computeSeasonAchievements(result)) {
      if (a.achieved) counts.set(a.shortLabel, (counts.get(a.shortLabel) ?? 0) + 1)
    }
  }
  return counts
}

function printCounts(title: string, counts: Map<string, number>) {
  const labels = [
    'WDC',
    'WC',
    'Podium Every Race',
    'No Retirements',
    'Win Every Race',
    'Total Domination',
    'Pure WCC',
    'Pure WDC',
  ]
  console.log(`── ${title} ──`)
  for (const label of labels) {
    const n = counts.get(label) ?? 0
    const pct = (n / RUNS) * 100
    const odds = n > 0 ? `~1 in ${Math.round(RUNS / n).toLocaleString()}` : '—'
    console.log(`  ${label.padEnd(20)} ${pct.toFixed(2).padStart(7)}%  ${odds}`)
  }
  console.log()
}

const grid = loadGrid()
const spinIndex = loadSpinIndex()

console.log('Preloading season packs from spin index…')
for (const entry of spinIndex) cachedPack(entry.year, entry.constructorId)
console.log(`Loaded ${packCache.size} packs.\n`)

const dreamTeam = buildGlobalDreamTeam(spinIndex)
console.log('Global dream team (best OVR per slot, any era):')
for (const p of dreamTeam) {
  console.log(`  ${p.slot.padEnd(14)} ${p.option.name} — ${p.option.rating} OVR (${p.sourceConstructorName} ${p.sourceYear})`)
}
console.log()

printCounts('Dream team · all-time best per slot (0 respins)', runSims(grid, dreamTeam))

let onePerSpinTotals = new Map<string, number>()
for (let seed = 0; seed < RUNS; seed++) {
  const picks = skilledOnePerSpinDraft(seed, spinIndex)
  if (picks.length < SLOT_ORDER.length) continue
  const result = simulateSeason(grid, picks, seed, 'equal', null, { respinsUsed: 0 })
  for (const a of computeSeasonAchievements(result)) {
    if (a.achieved) onePerSpinTotals.set(a.shortLabel, (onePerSpinTotals.get(a.shortLabel) ?? 0) + 1)
  }
}
printCounts('Skilled · one best pick per spin until full (0 respins)', onePerSpinTotals)

let upgradeTotals = new Map<string, number>()
for (let seed = 0; seed < RUNS; seed++) {
  const picks = skilledUpgradeDraft(seed, spinIndex)
  if (picks.length < SLOT_ORDER.length) continue
  const result = simulateSeason(grid, picks, seed, 'equal', null, { respinsUsed: 0 })
  for (const a of computeSeasonAchievements(result)) {
    if (a.achieved) upgradeTotals.set(a.shortLabel, (upgradeTotals.get(a.shortLabel) ?? 0) + 1)
  }
}
printCounts('Skilled · hoard upgrades each spin (0 respins)', upgradeTotals)

// Sample draft from seed 42 for illustration
const sample = skilledUpgradeDraft(42, spinIndex)
console.log('Example hoard-upgrade draft (seed 42):')
for (const p of sample) {
  console.log(`  ${p.slot}: ${p.option.name} (${p.sourceConstructorName} ${p.sourceYear}, ${p.option.rating} OVR)`)
}
