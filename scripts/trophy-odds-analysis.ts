/**
 * Monte Carlo odds for season achievement pills.
 * Run: npx tsx scripts/trophy-odds-analysis.ts
 */
import fs from 'fs'
import path from 'path'
import { simulateSeason } from '../src/engine/simulateSeason'
import { computeSeasonAchievements } from '../src/engine/seasonAchievements'
import { chassisOptionsForDraft } from '../src/engine/spinPool'
import type { DraftPick, DraftPool, SeasonPack, SimulationGrid, SpinEntry } from '../src/types/game'

const RUNS = 15_000

function loadGrid(): SimulationGrid {
  return JSON.parse(fs.readFileSync(path.join('src/data/grid-2026.json'), 'utf-8'))
}

function loadPack(year: number, constructorId: string): SeasonPack {
  return JSON.parse(
    fs.readFileSync(path.join('public/data/seasons', String(year), `${constructorId}.json`), 'utf-8'),
  )
}

function loadSpinIndex(): SpinEntry[] {
  return JSON.parse(fs.readFileSync(path.join('public/data/spin-index.json'), 'utf-8'))
}

function best<T extends { rating: number }>(arr: T[]): T {
  return [...arr].sort((a, b) => b.rating - a.rating)[0]
}

function pickRandom<T>(arr: T[], rand: () => number): T {
  return arr[Math.floor(rand() * arr.length)]
}

function withSource(pack: SeasonPack, slot: DraftPick['slot'], option: DraftPick['option']): DraftPick {
  return {
    slot,
    option,
    sourceConstructorId: pack.constructorId,
    sourceConstructorName: pack.constructorName,
    sourceYear: pack.year,
    historicalWccPosition: pack.historicalWccPosition,
  }
}

function elitePicksFromPack(pack: SeasonPack): DraftPick[] {
  const pool = pack.draftPool
  const drivers = [...pool.drivers].sort((a, b) => b.rating - a.rating)
  const chassis = chassisOptionsForDraft(pool.chassis)
  return [
    withSource(pack, 'driver1', drivers[0]),
    withSource(pack, 'driver2', drivers[1] ?? drivers[0]),
    withSource(pack, 'chassis', best(chassis)),
    withSource(pack, 'engine', best(pool.engines)),
    withSource(pack, 'teamPrincipal', best(pool.teamPrincipals)),
    withSource(pack, 'engineerCrew', best(pool.pitTeams)),
    withSource(pack, 'devBudget', best(pool.devBudgets)),
    withSource(pack, 'reserveDriver', pool.reserves[0]),
  ]
}

function randomPicksFromPack(pack: SeasonPack, rand: () => number): DraftPick[] {
  const pool = pack.draftPool
  const drivers = [...pool.drivers]
  const d1 = pickRandom(drivers, rand)
  const d2 = pickRandom(drivers.filter((d) => d.id !== d1.id).concat(d1), rand)
  const chassis = chassisOptionsForDraft(pool.chassis)
  return [
    withSource(pack, 'driver1', d1),
    withSource(pack, 'driver2', d2),
    withSource(pack, 'chassis', pickRandom(chassis, rand)),
    withSource(pack, 'engine', pickRandom(pool.engines, rand)),
    withSource(pack, 'teamPrincipal', pickRandom(pool.teamPrincipals, rand)),
    withSource(pack, 'engineerCrew', pickRandom(pool.pitTeams, rand)),
    withSource(pack, 'devBudget', pickRandom(pool.devBudgets, rand)),
    withSource(pack, 'reserveDriver', pickRandom(pool.reserves, rand)),
  ]
}

function medianPicksFromPack(pack: SeasonPack): DraftPick[] {
  const pool = pack.draftPool
  const median = <T extends { rating: number }>(arr: T[]) =>
    [...arr].sort((a, b) => a.rating - b.rating)[Math.floor(arr.length / 2)]
  const drivers = [...pool.drivers].sort((a, b) => b.rating - a.rating)
  const chassis = chassisOptionsForDraft(pool.chassis)
  return [
    withSource(pack, 'driver1', drivers[0]),
    withSource(pack, 'driver2', drivers[drivers.length - 1] ?? drivers[0]),
    withSource(pack, 'chassis', median(chassis)),
    withSource(pack, 'engine', median(pool.engines)),
    withSource(pack, 'teamPrincipal', median(pool.teamPrincipals)),
    withSource(pack, 'engineerCrew', median(pool.pitTeams)),
    withSource(pack, 'devBudget', median(pool.devBudgets)),
    withSource(pack, 'reserveDriver', pool.reserves[0]),
  ]
}

function seededRandom(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 16807 + 0) % 2147483647
    return (s - 1) / 2147483646
  }
}

interface Scenario {
  label: string
  picks: (seed: number) => DraftPick[]
  respinsUsed?: number
}

function runScenario(grid: SimulationGrid, scenario: Scenario) {
  const counts = new Map<string, number>()
  for (let seed = 0; seed < RUNS; seed++) {
    const result = simulateSeason(
      grid,
      scenario.picks(seed),
      seed,
      'equal',
      null,
      { respinsUsed: scenario.respinsUsed ?? 0 },
    )
    for (const a of computeSeasonAchievements(result)) {
      if (a.achieved) counts.set(a.shortLabel, (counts.get(a.shortLabel) ?? 0) + 1)
    }
  }
  return counts
}

function formatRow(label: string, count: number) {
  const pct = (count / RUNS) * 100
  const odds = count > 0 ? Math.round(RUNS / count) : null
  const oddsText = odds ? `~1 in ${odds.toLocaleString()}` : '—'
  return { label, pct, oddsText }
}

const grid = loadGrid()
const spinIndex = loadSpinIndex()

const fixedScenarios: Scenario[] = [
  { label: 'Elite · 1988 McLaren (single-team GOAT)', picks: () => elitePicksFromPack(loadPack(1988, 'mclaren')) },
  { label: 'Elite · 2023 Red Bull (single-team GOAT)', picks: () => elitePicksFromPack(loadPack(2023, 'red-bull')) },
  { label: 'Elite · 2026 McLaren (modern front-runner)', picks: () => elitePicksFromPack(loadPack(2026, 'mclaren')) },
  { label: 'Median · 2022 Williams (midfield)', picks: () => medianPicksFromPack(loadPack(2022, 'williams')) },
  { label: 'Median · 2012 Caterham (backmarker)', picks: () => medianPicksFromPack(loadPack(2012, 'caterham')) },
]

const achievementLabels = [
  'WDC',
  'WC',
  'Podium Every Race',
  'No Retirements',
  'Win Every Race',
  'Total Domination',
  'Pure WCC',
  'Pure WDC',
]

console.log(`Trophy / pill odds (${RUNS.toLocaleString()} sims each, 2026 grid, no season perk, equal driver priority)`)
console.log('Pure WCC/WDC assume 0 respins used.\n')

for (const scenario of fixedScenarios) {
  const counts = runScenario(grid, scenario)
  console.log(`── ${scenario.label} ──`)
  for (const label of achievementLabels) {
    const row = formatRow(label, counts.get(label) ?? 0)
    console.log(`  ${label.padEnd(20)} ${row.pct.toFixed(2).padStart(7)}%  ${row.oddsText}`)
  }
  console.log()
}

// Weighted random spin-index team, random component picks (typical casual run)
let randomSpinCounts = new Map<string, number>()
for (let seed = 0; seed < RUNS; seed++) {
  const rand = seededRandom(seed + 900_000)
  const entry = pickRandom(spinIndex, rand)
  const pack = loadPack(entry.year, entry.constructorId)
  const result = simulateSeason(grid, randomPicksFromPack(pack, rand), seed, 'equal', null, {
    respinsUsed: Math.floor(rand() * 4),
  })
  for (const a of computeSeasonAchievements(result)) {
    if (a.achieved) randomSpinCounts.set(a.shortLabel, (randomSpinCounts.get(a.shortLabel) ?? 0) + 1)
  }
}

console.log('── Random spin + random picks (0–3 respins, spin-index weighted) ──')
for (const label of achievementLabels) {
  const row = formatRow(label, randomSpinCounts.get(label) ?? 0)
  console.log(`  ${label.padEnd(20)} ${row.pct.toFixed(2).padStart(7)}%  ${row.oddsText}`)
}
