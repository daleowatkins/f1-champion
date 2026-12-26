import { describe, it, expect } from 'vitest'
import { generateSeasonHeadlines } from '../src/engine/seasonHeadlines'
import type { DraftPick, SeasonResult } from '../src/types/game'

function makePick(slot: DraftPick['slot'], name: string, rating = 80): DraftPick {
  return {
    slot,
    option: { id: slot, name, rating },
    sourceConstructorId: 'mclaren',
    sourceConstructorName: 'McLaren',
    sourceYear: 1988,
    historicalWccPosition: 1,
  }
}

const samplePicks: DraftPick[] = [
  makePick('driver1', 'Ayrton Senna', 96),
  makePick('driver2', 'Alain Prost', 94),
]

function baseResult(overrides: Partial<SeasonResult> = {}): SeasonResult {
  return {
    tier: 'double-champion',
    wccPosition: 1,
    wdcPosition: 1,
    driver2WdcPosition: 2,
    totalPoints: 400,
    wins: 10,
    podiums: 16,
    poles: 8,
    raceResults: [
      {
        round: 1,
        grandPrix: 'Australia',
        grandPrixCode: 'AUS',
        driver1Position: 1,
        driver2Position: 2,
        driver1Points: 25,
        driver2Points: 18,
        teamPoints: 43,
      },
      {
        round: 2,
        grandPrix: 'China',
        grandPrixCode: 'CHN',
        driver1Position: 1,
        driver2Position: 3,
        driver1Points: 25,
        driver2Points: 15,
        teamPoints: 40,
      },
    ],
    standings: [
      { id: 'd1', name: 'Ayrton Senna', teamName: 'Dream Team', isPlayer: true, races: [], totalPoints: 210 },
      { id: 'd2', name: 'Alain Prost', teamName: 'Dream Team', isPlayer: true, races: [], totalPoints: 190 },
      { id: 'ai1', name: 'Rival One', teamName: 'Mercedes', isPlayer: false, races: [], totalPoints: 180 },
      { id: 'ai2', name: 'Rival Two', teamName: 'Mercedes', isPlayer: false, races: [], totalPoints: 170 },
    ],
    calendar: ['Australia', 'China'],
    teamStrength: 92,
    teamRatings: { driverLineup: 95, car: 91, support: 88 },
    constructorName: 'Dream Team',
    year: 2026,
    seasonPerk: null,
    runSeed: 123,
    simulationEra: { type: '2026' },
    respinsUsed: 0,
    ...overrides,
  }
}

describe('generateSeasonHeadlines', () => {
  it('generates double champion and bulletproof engineering headlines', () => {
    const headlines = generateSeasonHeadlines(baseResult(), samplePicks)
    expect(headlines).toHaveLength(3)
    expect(headlines[0].headline).toContain('DOUBLE DELIGHT')
    expect(headlines[2].headline).toBe('BULLETPROOF ENGINEERING')
  })

  it('flags high retirement counts as reliability crisis', () => {
    const result = baseResult({
      raceResults: Array.from({ length: 6 }, (_, i) => ({
        round: i + 1,
        grandPrix: `GP ${i + 1}`,
        grandPrixCode: `G${i + 1}`,
        driver1Position: 'DNF' as const,
        driver2Position: 4,
        driver1Points: 0,
        driver2Points: 12,
        teamPoints: 12,
      })),
    })
    const headlines = generateSeasonHeadlines(result, samplePicks)
    expect(headlines[2].kicker).toBe('Reliability Crisis')
    expect(headlines[2].headline).toContain('6 RETIREMENTS')
  })

  it('writes backmarker lead story when finishing at the back', () => {
    const result = baseResult({
      tier: 'backmarker',
      wccPosition: 11,
      wdcPosition: 21,
      driver2WdcPosition: 22,
      totalPoints: 0,
      wins: 0,
      podiums: 0,
      raceResults: [
        {
          round: 1,
          grandPrix: 'Monaco',
          grandPrixCode: 'MON',
          driver1Position: 16,
          driver2Position: 'DNF',
          driver1Points: 0,
          driver2Points: 0,
          teamPoints: 0,
        },
      ],
    })
    const headlines = generateSeasonHeadlines(result, samplePicks)
    expect(headlines[0].kicker).toBe('Back of the Grid')
    expect(headlines[2].headline).toContain('PEAK P16')
  })

  it('detects underdog podium surprises', () => {
    const result = baseResult({
      tier: 'podium-team',
      wccPosition: 3,
      teamStrength: 68,
    })
    const headlines = generateSeasonHeadlines(result, samplePicks)
    expect(headlines[0].kicker).toBe('Giant Killers')
    expect(headlines[0].headline).toContain('68-OVR')
  })
})
