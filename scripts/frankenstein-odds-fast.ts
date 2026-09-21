/**
 * Fast Frankenstein odds (3k sims). Run: npx tsx scripts/frankenstein-odds-fast.ts
 */
import fs from 'fs'
import path from 'path'
import { simulateSeason } from '../src/engine/simulateSeason'
import { computeSeasonAchievements } from '../src/engine/seasonAchievements'
import { chassisOptionsForDraft, pickRandomSpin, spinEntryKey } from '../src/engine/spinPool'
import { SLOT_ORDER } from '../src/types/game'
import type { DraftPick, DraftOption, SeasonPack, SimulationGrid, SlotType, SpinEntry } from '../src/types/game'

const RUNS = 3_000

const packCache = new Map<string, SeasonPack>()
function cachedPack(year: number, constructorId: string): SeasonPack {
  const key = `${year}/${constructorId}`
  if (!packCache.has(key)) {
    packCache.set(
      key,
      JSON.parse(
        fs.readFileSync(
          path.join('public/data/seasons', String(year), `${constructorId}.json`),
          'utf-8',
        ),
      ),
    )
  }
  return packCache.get(key)!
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

function optionsForOpenSlots(pack: SeasonPack, filled: Set<SlotType>, usedDriverIds: Set<string>): FlatOption[] {
  const pool = pack.draftPool
  const out: FlatOption[] = []
  const add = (slot: SlotType, options: DraftOption[]) => {
    if (filled.has(slot)) return
    for (const option of options) out.push({ slot, option, pack })
  }
  if (!filled.has('driver1') || !filled.has('driver2') || !filled.has('reserveDriver')) {
    for (const d of pool.drivers) {
      if (usedDriverIds.has(d.id)) continue
      if (!filled.has('driver1')) out.push({ slot: 'driver1', option: d, pack })
      if (!filled.has('driver2')) out.push({ slot: 'driver2', option: d, pack })
    }
    if (!filled.has('reserveDriver')) {
      for (const d of pool.reserves) {
        if (!usedDriverIds.has(d.id)) out.push({ slot: 'reserveDriver', option: d, pack })
      }
    }
  }
  add('chassis', chassisOptionsForDraft(pool.chassis))
  add('engine', pool.engines)
  add('teamPrincipal', pool.teamPrincipals)
  add('engineerCrew', pool.pitTeams)
  add('devBudget', pool.devBudgets)
  return out
}

interface FlatOption {
  slot: SlotType
  option: DraftOption
  pack: SeasonPack
}

function skilledHoardDraft(seed: number, spinIndex: SpinEntry[]): DraftPick[] {
  const rand = seededRandom(seed)
  const picks: DraftPick[] = []
  const filled = new Set<SlotType>()
  const bestRating = new Map<SlotType, number>()
  const usedDrivers = new Set<string>()
  const excluded = new Set<string>()

  for (let spin = 0; picks.length < SLOT_ORDER.length && spin < 30; spin++) {
    const entry = pickRandomSpin(spinIndex, rand, { excludedKeys: excluded })
    excluded.add(spinEntryKey(entry))
    const pack = cachedPack(entry.year, entry.constructorId)
    const options = optionsForOpenSlots(pack, filled, usedDrivers)

    const upgrades = options.filter(
      (o) => !bestRating.has(o.slot) || o.option.rating > (bestRating.get(o.slot) ?? 0),
    )
    if (upgrades.length === 0) {
      const fallback = [...options].sort((a, b) => b.option.rating - a.option.rating)[0]
      if (!fallback) continue
      applyPick(fallback)
      continue
    }

    for (const up of upgrades.sort((a, b) => b.option.rating - a.option.rating)) {
      applyPick(up)
      if (picks.length >= SLOT_ORDER.length) break
    }
  }

  function applyPick(choice: FlatOption) {
    const isDriver =
      choice.slot === 'driver1' || choice.slot === 'driver2' || choice.slot === 'reserveDriver'
    const existing = picks.findIndex((p) => p.slot === choice.slot)
    const pick = withSource(choice.pack, choice.slot, choice.option)
    if (existing >= 0) {
      const old = picks[existing]
      if (isDriver) usedDrivers.delete(old.option.id)
      picks[existing] = pick
    } else {
      picks.push(pick)
      filled.add(choice.slot)
    }
    if (isDriver) usedDrivers.add(choice.option.id)
    bestRating.set(choice.slot, choice.option.rating)
  }

  return picks
}

function buildDreamTeam(spinIndex: SpinEntry[]): DraftPick[] {
  const bestDriver: DraftPick[] = []
  const bestOther = new Map<SlotType, DraftPick>()

  for (const entry of spinIndex) {
    const pack = cachedPack(entry.year, entry.constructorId)
    const pool = pack.draftPool
    for (const d of pool.drivers) {
      const pick = withSource(pack, 'driver1', d)
      if (bestDriver.length < 2 || d.rating > bestDriver[bestDriver.length - 1].option.rating) {
        bestDriver.push(pick)
        bestDriver.sort((a, b) => b.option.rating - a.option.rating)
        while (bestDriver.length > 2) bestDriver.pop()
      }
    }
    const slots: [SlotType, DraftOption[]][] = [
      ['chassis', chassisOptionsForDraft(pool.chassis)],
      ['engine', pool.engines],
      ['teamPrincipal', pool.teamPrincipals],
      ['engineerCrew', pool.pitTeams],
      ['devBudget', pool.devBudgets],
      ['reserveDriver', pool.reserves],
    ]
    for (const [slot, options] of slots) {
      for (const option of options) {
        const cur = bestOther.get(slot)
        if (!cur || option.rating > cur.option.rating) {
          bestOther.set(slot, withSource(pack, slot, option))
        }
      }
    }
  }

  const d1 = bestDriver[0]
  const d2 = bestDriver.find((p) => p.option.id !== d1.option.id) ?? bestDriver[1]
  return SLOT_ORDER.map((slot) => {
    if (slot === 'driver1') return { ...d1, slot: 'driver1' as const }
    if (slot === 'driver2') return { ...d2, slot: 'driver2' as const }
    return bestOther.get(slot)!
  })
}

function buildCuratedMix(): DraftPick[] {
  const pairs: [number, string][] = [
    [1988, 'mclaren'],
    [2004, 'ferrari'],
    [2011, 'red-bull'],
    [2020, 'mercedes'],
    [2009, 'brawn'],
    [2023, 'red-bull'],
    [1951, 'ferrari'],
    [2022, 'red-bull'],
  ]
  const packs = pairs.map(([y, c]) => cachedPack(y, c))
  const best = (arr: DraftOption[]) => [...arr].sort((a, b) => b.rating - a.rating)[0]
  const topDrivers = packs
    .flatMap((p) => p.draftPool.drivers.map((d) => withSource(p, 'driver1', d)))
    .sort((a, b) => b.option.rating - a.option.rating)
  const d1 = topDrivers[0]
  const d2 = topDrivers.find((p) => p.option.id !== d1.option.id)!
  const chassis = packs
    .flatMap((p) => chassisOptionsForDraft(p.draftPool.chassis).map((c) => withSource(p, 'chassis', c)))
    .sort((a, b) => b.option.rating - a.option.rating)[0]
  const engine = packs
    .flatMap((p) => p.draftPool.engines.map((e) => withSource(p, 'engine', e)))
    .sort((a, b) => b.option.rating - a.option.rating)[0]
  const tp = packs
    .flatMap((p) => p.draftPool.teamPrincipals.map((t) => withSource(p, 'teamPrincipal', t)))
    .sort((a, b) => b.option.rating - a.option.rating)[0]
  const pit = packs
    .flatMap((p) => p.draftPool.pitTeams.map((t) => withSource(p, 'engineerCrew', t)))
    .sort((a, b) => b.option.rating - a.option.rating)[0]
  const budget = packs
    .flatMap((p) => p.draftPool.devBudgets.map((b) => withSource(p, 'devBudget', b)))
    .sort((a, b) => b.option.rating - a.option.rating)[0]
  const reserve = packs
    .flatMap((p) => p.draftPool.reserves.map((r) => withSource(p, 'reserveDriver', r)))
    .sort((a, b) => b.option.rating - a.option.rating)[0]
  return [
    { ...d1, slot: 'driver1' },
    { ...d2, slot: 'driver2' },
    chassis,
    engine,
    tp,
    pit,
    budget,
    reserve,
  ]
}

function run(grid: SimulationGrid, picks: DraftPick[]) {
  const counts = new Map<string, number>()
  for (let seed = 0; seed < RUNS; seed++) {
    const r = simulateSeason(grid, picks, seed, 'equal', null, { respinsUsed: 0 })
    for (const a of computeSeasonAchievements(r)) {
      if (a.achieved) counts.set(a.shortLabel, (counts.get(a.shortLabel) ?? 0) + 1)
    }
  }
  return counts
}

function print(title: string, counts: Map<string, number>) {
  console.log(`── ${title} ──`)
  for (const label of ['WDC', 'WC', 'Podium Every Race', 'Pure WCC', 'Pure WDC', 'Win Every Race']) {
    const n = counts.get(label) ?? 0
    console.log(`  ${label.padEnd(20)} ${((n / RUNS) * 100).toFixed(1).padStart(5)}%  (~1 in ${n ? Math.round(RUNS / n) : '∞'})`)
  }
  console.log()
}

const grid = JSON.parse(fs.readFileSync('src/data/grid-2026.json', 'utf-8')) as SimulationGrid
const spinIndex = JSON.parse(fs.readFileSync('public/data/spin-index.json', 'utf-8')) as SpinEntry[]
for (const e of spinIndex) cachedPack(e.year, e.constructorId)

const dream = buildDreamTeam(spinIndex)
console.log('Dream team (global best per slot):')
for (const p of dream) console.log(`  ${p.slot}: ${p.option.name} ${p.option.rating} (${p.sourceYear} ${p.sourceConstructorName})`)

const curated = buildCuratedMix()
console.log('\nCurated GOAT mix (1988 McLaren, 2004 Ferrari, 2011/23 RB, 2020 Merc, 2009 Brawn, etc.):')
for (const p of curated) console.log(`  ${p.slot}: ${p.option.name} ${p.option.rating} (${p.sourceYear} ${p.sourceConstructorName})`)
console.log()

print(`Dream team (${RUNS} sims)`, run(grid, dream))
print(`Curated GOAT mix (${RUNS} sims)`, run(grid, curated))

const hoardCounts = new Map<string, number>()
let valid = 0
for (let seed = 0; seed < RUNS; seed++) {
  const picks = skilledHoardDraft(seed, spinIndex)
  if (picks.length < SLOT_ORDER.length) continue
  valid++
  const r = simulateSeason(grid, picks, seed, 'equal', null, { respinsUsed: 0 })
  for (const a of computeSeasonAchievements(r)) {
    if (a.achieved) hoardCounts.set(a.shortLabel, (hoardCounts.get(a.shortLabel) ?? 0) + 1)
  }
}
console.log(`── Skilled hoard across spins (${valid} valid drafts / ${RUNS} seeds) ──`)
for (const label of ['WDC', 'WC', 'Podium Every Race', 'Pure WCC', 'Pure WDC', 'Win Every Race']) {
  const n = hoardCounts.get(label) ?? 0
  console.log(`  ${label.padEnd(20)} ${((n / valid) * 100).toFixed(1).padStart(5)}%  (~1 in ${n ? Math.round(valid / n) : '∞'})`)
}

const sample = skilledHoardDraft(42, spinIndex)
console.log('\nExample hoard draft (seed 42):')
for (const p of sample) console.log(`  ${p.slot}: ${p.option.name} (${p.sourceYear} ${p.sourceConstructorName}, ${p.option.rating})`)
