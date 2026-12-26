import { describe, it, expect, beforeEach } from 'vitest'
import {
  archiveRun,
  clearTrophyCabinet,
  computePersonalBests,
  getTrophyCabinet,
  type ArchivedRun,
} from '../src/lib/trophyCabinet'
import type { DraftPick, SeasonResult } from '../src/types/game'

function makeResult(overrides: Partial<SeasonResult> = {}): SeasonResult {
  return {
    tier: 'double-champion',
    wccPosition: 1,
    wdcPosition: 1,
    driver2WdcPosition: 3,
    totalPoints: 512,
    wins: 14,
    podiums: 20,
    poles: 11,
    raceResults: [],
    standings: [],
    calendar: [],
    teamStrength: 84,
    teamRatings: { driverLineup: 88, car: 82, support: 80 },
    constructorName: 'Dream Team',
    year: 2026,
    seasonPerk: null,
    runSeed: 999,
    simulationEra: { type: '2026' },
    respinsUsed: 0,
    ...overrides,
  }
}

const samplePicks: DraftPick[] = [
  {
    slot: 'driver1',
    option: { id: 'senna', name: 'Ayrton Senna', rating: 96 },
    sourceConstructorId: 'mclaren',
    sourceConstructorName: 'McLaren',
    sourceYear: 1988,
    historicalWccPosition: 1,
  },
]

describe('trophyCabinet', () => {
  beforeEach(() => {
    clearTrophyCabinet()
  })

  it('archives run stats, filter metadata, and picks summary', () => {
    archiveRun(makeResult(), samplePicks, 999, {
      mode: 'expert',
      eraPolicy: 'historical-first-spin',
      draftFilter: 'turbo',
    })

    const cabinet = getTrophyCabinet()
    expect(cabinet.runs).toHaveLength(1)
    expect(cabinet.runs[0].totalPoints).toBe(512)
    expect(cabinet.runs[0].wins).toBe(14)
    expect(cabinet.runs[0].teamStrength).toBe(84)
    expect(cabinet.runs[0].draftFilter).toBe('turbo')
    expect(cabinet.runs[0].mode).toBe('expert')
    expect(cabinet.runs[0].picksSummary?.[0].name).toBe('Ayrton Senna')
  })

  it('computes personal bests cleanly including legacy records', () => {
    const legacy: ArchivedRun = {
      id: 'legacy-1',
      savedAt: '2026-01-01T00:00:00.000Z',
      runSeed: 1,
      tier: 'Constructors Champion',
      wccPosition: 1,
      year: 2026,
      achievements: [],
    }
    const runs: ArchivedRun[] = [
      legacy,
      {
        ...legacy,
        id: 'r2',
        wccPosition: 1,
        totalPoints: 480,
        wins: 10,
        teamStrength: 78,
      },
      {
        ...legacy,
        id: 'r3',
        wccPosition: 2,
        totalPoints: 520,
        wins: 12,
        teamStrength: 90,
      },
    ]

    const bests = computePersonalBests(runs)
    expect(bests.totalRuns).toBe(3)
    expect(bests.championships).toBe(2)
    expect(bests.highestPoints).toBe(520)
    expect(bests.mostWins).toBe(12)
    expect(bests.lowestOvrChampion?.teamStrength).toBe(78)
  })
})
