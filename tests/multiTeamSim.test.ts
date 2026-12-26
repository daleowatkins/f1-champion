import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { simulateMultiTeamSeason } from '../src/engine/simulateSeason'
import type { DraftPick, SandboxTeamEntry, SeasonPack, SimulationGrid } from '../src/types/game'

function loadGrid(): SimulationGrid {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'src/data/grid-2026.json'), 'utf-8'),
  )
}

function loadPack(year: number, constructorId: string): SeasonPack {
  return JSON.parse(
    fs.readFileSync(
      path.join(process.cwd(), `public/data/seasons/${year}/${constructorId}.json`),
      'utf-8',
    ),
  )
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

describe('simulateMultiTeamSeason', () => {
  const grid = loadGrid()

  it('races 3 custom teams together in one 24-race 2026 championship', () => {
    const customTeams: SandboxTeamEntry[] = [
      {
        id: 'custom-1',
        name: '1988 McLaren',
        picks: fullPicks(loadPack(1988, 'mclaren')),
        driverPriority: 'equal',
        seasonPerk: null,
      },
      {
        id: 'custom-2',
        name: '2004 Ferrari',
        picks: fullPicks(loadPack(2004, 'ferrari')),
        driverPriority: 'priority-d1',
        seasonPerk: null,
      },
      {
        id: 'custom-3',
        name: '2023 Red Bull',
        picks: fullPicks(loadPack(2023, 'red-bull')),
        driverPriority: 'best-form',
        seasonPerk: 'huge-sponsor',
      },
    ]

    const result = simulateMultiTeamSeason(grid, customTeams, 4242, {
      includeGridOpponents: true,
    })

    expect(result.year).toBe(2026)
    expect(result.calendar).toHaveLength(24)
    expect(result.teamSummaries).toHaveLength(3)
    expect(result.constructorStandings).toHaveLength(grid.teams.length + 3)
    expect(result.standings).toHaveLength((grid.teams.length + 3) * 2)

    // Constructor standings sorted descending by points
    for (let i = 1; i < result.constructorStandings.length; i++) {
      expect(result.constructorStandings[i - 1].points).toBeGreaterThanOrEqual(
        result.constructorStandings[i].points,
      )
    }

    // Unique finishing positions in every round
    for (let r = 0; r < result.calendar.length; r++) {
      const positions = result.standings
        .map((d) => d.races[r]?.position)
        .filter((p): p is number => typeof p === 'number')
      expect(positions.length).toBe(new Set(positions).size)
    }

    // Team summary points match driver totals
    for (const summary of result.teamSummaries) {
      const driverSum = result.standings
        .filter((d) => d.teamName === summary.name)
        .reduce((sum, d) => sum + d.totalPoints, 0)
      expect(summary.totalPoints).toBe(driverSum)
    }
  })

  it('supports custom-teams-only championship without AI grid', () => {
    const customTeams: SandboxTeamEntry[] = [
      {
        id: 'custom-1',
        name: 'Alpha Squad',
        picks: fullPicks(loadPack(1988, 'mclaren')),
        driverPriority: 'equal',
        seasonPerk: null,
      },
      {
        id: 'custom-2',
        name: 'Beta Squad',
        picks: fullPicks(loadPack(2004, 'ferrari')),
        driverPriority: 'equal',
        seasonPerk: null,
      },
    ]

    const result = simulateMultiTeamSeason(grid, customTeams, 777, {
      includeGridOpponents: false,
    })

    expect(result.constructorStandings).toHaveLength(2)
    expect(result.standings).toHaveLength(4)
  })
})
