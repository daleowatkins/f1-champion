import { gpCode } from '../data/gpCodes'
import type {
  ConstructorStanding,
  DraftPick,
  DriverPriority,
  DriverRaceCell,
  DriverSeasonStanding,
  MultiTeamSeasonResult,
  RaceResult,
  ResultTier,
  SandboxTeamEntry,
  SandboxTeamSummary,
  SeasonPack,
  SeasonPerk,
  SeasonResult,
  SimulationGrid,
  SimulationEraChoice,
} from '../types/game'
import { getEraRules, pointsForPosition } from './eraRules'
import {
  computeCarRating,
  computeDevBudgetGrowth,
  computeDriverRacePace,
  computeDriverStrengths,
  computeEngineerEffects,
  computeEngineerRating,
  computeSupportRating,
  computeSupportVarianceModifier,
  computeTeamRatings,
  computeTeamStrength,
} from './ratings'
import {
  type GridDriver,
  simulateRaceClassification,
  teamPointsFromClassification,
} from './raceGrid'
import { championshipPosition, rankedStandings } from './standingsRank'
import {
  buildPlayerDnfProfile,
  computePlayerDnfRates,
  creativeRulesCarMultiplier,
  devGrowthMultiplier,
} from './perks'

function seededRandom(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 16807 + 0) % 2147483647
    return (s - 1) / 2147483646
  }
}

function determineTier(
  wccPosition: number,
  wdcPosition: number,
  driver2WdcPosition: number,
): ResultTier {
  const bestWdc = Math.min(wdcPosition, driver2WdcPosition)
  if (wccPosition === 1 && bestWdc === 1) return 'double-champion'
  if (wccPosition === 1) return 'constructors-champion'
  if (wccPosition <= 3) return 'podium-team'
  if (wccPosition <= 10) return 'points-finisher'
  return 'backmarker'
}

function updateFormBoost(
  formBoost: { d1: number; d2: number },
  d1Pos: number | 'DNF',
  d2Pos: number | 'DNF',
  gridSize: number,
): { d1: number; d2: number } {
  const score = (pos: number | 'DNF') =>
    pos === 'DNF' ? 0 : Math.max(0, gridSize - pos + 1)

  return {
    d1: formBoost.d1 * 0.84 + score(d1Pos) * 0.14,
    d2: formBoost.d2 * 0.84 + score(d2Pos) * 0.14,
  }
}

function toRaceFinish(pos: number | 'DNF' | undefined): DriverRaceCell['position'] {
  if (pos === undefined || pos === 'DNF') return 'Ret'
  return pos
}

function buildGridDrivers(
  grid: SimulationGrid,
  picks: DraftPick[],
  driverPriority: DriverPriority,
  carRating: number,
  seasonCarBonus: number,
  formBoost: { d1: number; d2: number },
  playerDnfProfile?: ReturnType<typeof buildPlayerDnfProfile>,
): GridDriver[] {
  const strengths = computeDriverStrengths(
    picks,
    driverPriority,
    carRating,
    seasonCarBonus,
    formBoost,
  )
  const playerTeamStrength = computeTeamStrength(picks)

  const drivers: GridDriver[] = [
    {
      id: 'd1',
      name: picks.find((p) => p.slot === 'driver1')?.option.name ?? 'Driver 1',
      teamId: 'player',
      teamName: 'Dream Team',
      strength: strengths.d1,
      isPlayer: true,
      dnfProfile: playerDnfProfile,
    },
    {
      id: 'd2',
      name: picks.find((p) => p.slot === 'driver2')?.option.name ?? 'Driver 2',
      teamId: 'player',
      teamName: 'Dream Team',
      strength: strengths.d2,
      isPlayer: true,
      dnfProfile: playerDnfProfile,
    },
  ]

  for (const team of grid.teams) {
    const carRating = team.carRating ?? team.strength
    team.drivers.forEach((driver, index) => {
      const strength =
        driver.rating !== undefined
          ? computeDriverRacePace(driver.rating, carRating)
          : carRating * (index === 0 ? 1 : 0.93)

      drivers.push({
        id: driver.id,
        name: driver.name,
        teamId: team.id,
        teamName: team.name,
        strength,
        isPlayer: false,
      })
    })
  }

  void playerTeamStrength
  return drivers
}

export function simulateSeason(
  grid: SimulationGrid,
  picks: DraftPick[],
  seed: number = Math.floor(Math.random() * 1_000_000),
  driverPriority: DriverPriority = 'equal',
  seasonPerk: SeasonPerk | null = null,
  meta: { runSeed?: number; simulationEra?: SimulationEraChoice; respinsUsed?: number } = {},
): SeasonResult {
  const rand = seededRandom(seed)
  const rules = getEraRules(grid.year)
  const teamRatings = computeTeamRatings(picks)
  const baseTeamStrength = computeTeamStrength(picks)
  const carRating = computeCarRating(picks)
  const supportRating = computeSupportRating(picks)
  const engineerRating = computeEngineerRating(picks)
  const engineerEffects = computeEngineerEffects(engineerRating)
  const varianceMod = computeSupportVarianceModifier(supportRating)
  const devGrowth = computeDevBudgetGrowth(picks) * devGrowthMultiplier(seasonPerk)

  const carReliability = carRating / 100
  const dnfChance = Math.min(
    0.22,
    engineerEffects.dnfChance + Math.max(0, 0.06 - carReliability * 0.05),
  )
  const playerDnfRates = computePlayerDnfRates(engineerEffects, carReliability, varianceMod)
  const playerDnfProfile = buildPlayerDnfProfile(playerDnfRates, seasonPerk)

  const raceCount = grid.raceCount
  const gridSize = grid.teams.length + 1

  const teamPoints: Record<string, number> = { player: 0 }
  for (const team of grid.teams) {
    teamPoints[team.id] = 0
  }

  const driverPoints: Record<string, number> = {}
  const driverPoles: Record<string, number> = {}
  const driverRaceLog: Record<string, DriverRaceCell[]> = {}

  const allDriverMeta: { id: string; name: string; teamName: string; teamId: string; isPlayer: boolean }[] =
    []

  let playerPoints = 0
  let d1Points = 0
  let d2Points = 0
  let wins = 0
  let podiums = 0
  let poles = 0
  const raceResults: RaceResult[] = []
  let formBoost = { d1: 0, d2: 0 }

  for (let round = 0; round < raceCount; round++) {
    const gp = grid.calendar[round] ?? `Round ${round + 1}`
    const seasonProgress = raceCount > 1 ? round / (raceCount - 1) : 0
    const seasonCarBonus = devGrowth * seasonProgress
    const roundCarRating = carRating * creativeRulesCarMultiplier(round, seasonPerk)

    const gridDrivers = buildGridDrivers(
      grid,
      picks,
      driverPriority,
      roundCarRating,
      seasonCarBonus,
      formBoost,
      playerDnfProfile,
    )

    if (round === 0) {
      for (const d of gridDrivers) {
        allDriverMeta.push({
          id: d.id,
          name: d.name,
          teamName: d.teamName,
          teamId: d.teamId,
          isPlayer: d.isPlayer,
        })
        driverRaceLog[d.id] = []
        driverPoints[d.id] = 0
        driverPoles[d.id] = 0
      }
    }

    const classification = simulateRaceClassification(
      gridDrivers,
      rand,
      varianceMod,
      dnfChance,
      engineerEffects,
    )

    const d1Pos = classification.positions.get('d1') ?? 'DNF'
    const d2Pos = classification.positions.get('d2') ?? 'DNF'

    formBoost = updateFormBoost(formBoost, d1Pos, d2Pos, gridSize)

    const d1Pts =
      d1Pos === 'DNF' || d1Pos > rules.racePoints.length
        ? 0
        : (rules.racePoints[d1Pos - 1] ?? 0)
    const d2Pts =
      d2Pos === 'DNF' || d2Pos > rules.racePoints.length
        ? 0
        : (rules.racePoints[d2Pos - 1] ?? 0)

    const teamPts = teamPointsFromClassification(['d1', 'd2'], classification.positions, rules)
    playerPoints += teamPts
    d1Points += d1Pts
    d2Points += d2Pts
    teamPoints.player = (teamPoints.player ?? 0) + teamPts

    const positions = [d1Pos, d2Pos].filter((p) => p !== 'DNF') as number[]
    if (positions.some((p) => p === 1)) wins++
    if (positions.some((p) => p <= 3)) podiums++

    if (classification.poleDriverId === 'd1' || classification.poleDriverId === 'd2') {
      poles++
    }

    raceResults.push({
      round: round + 1,
      grandPrix: gp,
      grandPrixCode: gpCode(gp),
      driver1Position: d1Pos,
      driver2Position: d2Pos,
      driver1Points: d1Pts,
      driver2Points: d2Pts,
      teamPoints: teamPts,
    })

    for (const d of gridDrivers) {
      const pos = classification.positions.get(d.id)
      const finish = toRaceFinish(pos)
      const pts =
        pos !== undefined && pos !== 'DNF' && pos <= rules.racePoints.length
          ? pointsForPosition(pos, rules)
          : 0

      driverPoints[d.id] = (driverPoints[d.id] ?? 0) + pts
      if (classification.poleDriverId === d.id) {
        driverPoles[d.id] = (driverPoles[d.id] ?? 0) + 1
      }

      driverRaceLog[d.id].push({
        position: finish,
        pole: classification.poleDriverId === d.id,
        fastestLap: classification.fastestLapDriverId === d.id,
      })
    }

    for (const team of grid.teams) {
      const teamDriverIds = team.drivers.map((d) => d.id)
      const pts = teamPointsFromClassification(teamDriverIds, classification.positions, rules)
      teamPoints[team.id] = (teamPoints[team.id] ?? 0) + pts
    }
  }

  const allTeams = [
    { id: 'player', points: playerPoints },
    ...grid.teams.map((t) => ({ id: t.id, points: teamPoints[t.id] ?? 0 })),
  ].sort((a, b) => b.points - a.points)

  const wccPosition = allTeams.findIndex((t) => t.id === 'player') + 1

  const standings: DriverSeasonStanding[] = rankedStandings(
    allDriverMeta.map((d) => ({
      id: d.id,
      name: d.name,
      teamName: d.teamName,
      isPlayer: d.isPlayer,
      races: driverRaceLog[d.id] ?? [],
      totalPoints: driverPoints[d.id] ?? 0,
    })),
  )

  const wdcPosition = championshipPosition('d1', standings)
  const driver2WdcPosition = championshipPosition('d2', standings)

  const reliability = carReliability * (engineerRating / 100)

  return {
    tier: determineTier(wccPosition, wdcPosition, driver2WdcPosition),
    wccPosition,
    wdcPosition,
    driver2WdcPosition,
    totalPoints: playerPoints,
    wins,
    podiums,
    poles: Math.max(poles, Math.round(wins * 0.6 * reliability)),
    raceResults,
    standings,
    calendar: grid.calendar,
    teamStrength: baseTeamStrength,
    teamRatings,
    constructorName: 'Dream Team',
    year: grid.year,
    seasonPerk,
    runSeed: meta.runSeed ?? seed,
    simulationEra: meta.simulationEra ?? { type: '2026' },
    respinsUsed: meta.respinsUsed ?? 0,
  }
}

/** Build simulation grid from a season pack (opponents + calendar). */
export function seasonPackToSimulationGrid(pack: SeasonPack): SimulationGrid {
  return {
    year: pack.year,
    raceCount: pack.raceCount,
    calendar: pack.calendar,
    teams: pack.opponents.map((opp) => ({
      id: opp.id,
      name: opp.name,
      strength: opp.strength,
      drivers: [
        { id: `${opp.id}-d1`, name: `${opp.name} #1` },
        { id: `${opp.id}-d2`, name: `${opp.name} #2` },
      ],
    })),
  }
}

export function simulateMultiTeamSeason(
  grid: SimulationGrid,
  customTeams: SandboxTeamEntry[],
  seed: number = Math.floor(Math.random() * 1_000_000),
  options: {
    includeGridOpponents?: boolean
    simulationEra?: SimulationEraChoice
  } = {},
): MultiTeamSeasonResult {
  if (customTeams.length === 0) {
    throw new Error('At least one custom team is required for multi-team simulation.')
  }

  const rand = seededRandom(seed)
  const rules = getEraRules(grid.year)
  const includeGrid = options.includeGridOpponents !== false
  const raceCount = grid.raceCount
  const aiTeams = includeGrid ? grid.teams : []
  const gridSize = aiTeams.length + customTeams.length

  const teamStates = customTeams.map((team, idx) => {
    const teamRatings = computeTeamRatings(team.picks)
    const baseTeamStrength = computeTeamStrength(team.picks)
    const carRating = computeCarRating(team.picks)
    const supportRating = computeSupportRating(team.picks)
    const engineerRating = computeEngineerRating(team.picks)
    const engineerEffects = computeEngineerEffects(engineerRating)
    const varianceMod = computeSupportVarianceModifier(supportRating)
    const devGrowth = computeDevBudgetGrowth(team.picks) * devGrowthMultiplier(team.seasonPerk)
    const carReliability = carRating / 100
    const dnfRates = computePlayerDnfRates(engineerEffects, carReliability, varianceMod)
    const dnfProfile = buildPlayerDnfProfile(dnfRates, team.seasonPerk)

    const d1Id = idx === 0 ? 'd1' : `${team.id}__d1`
    const d2Id = idx === 0 ? 'd2' : `${team.id}__d2`
    const driver1Name = team.picks.find((p) => p.slot === 'driver1')?.option.name ?? 'Driver 1'
    const driver2Name = team.picks.find((p) => p.slot === 'driver2')?.option.name ?? 'Driver 2'

    return {
      entry: team,
      d1Id,
      d2Id,
      driver1Name,
      driver2Name,
      teamRatings,
      baseTeamStrength,
      carRating,
      carReliability,
      engineerRating,
      engineerEffects,
      varianceMod,
      devGrowth,
      dnfProfile,
      formBoost: { d1: 0, d2: 0 },
      points: 0,
      wins: 0,
      podiums: 0,
      poles: 0,
      raceResults: [] as RaceResult[],
    }
  })

  const aiTeamPoints: Record<string, number> = {}
  const aiTeamWins: Record<string, number> = {}
  const aiTeamPodiums: Record<string, number> = {}
  for (const t of aiTeams) {
    aiTeamPoints[t.id] = 0
    aiTeamWins[t.id] = 0
    aiTeamPodiums[t.id] = 0
  }

  const avgCarReliability =
    teamStates.reduce((s, t) => s + t.carReliability, 0) / teamStates.length
  const avgEngineerDnf =
    teamStates.reduce((s, t) => s + t.engineerEffects.dnfChance, 0) / teamStates.length
  const aiDnfChance = Math.min(
    0.22,
    avgEngineerDnf + Math.max(0, 0.06 - avgCarReliability * 0.05),
  )

  const driverPoints: Record<string, number> = {}
  const driverRaceLog: Record<string, DriverRaceCell[]> = {}
  const allDriverMeta: {
    id: string
    name: string
    teamName: string
    teamId: string
    isPlayer: boolean
  }[] = []

  for (let round = 0; round < raceCount; round++) {
    const gp = grid.calendar[round] ?? `Round ${round + 1}`
    const seasonProgress = raceCount > 1 ? round / (raceCount - 1) : 0

    const gridDrivers: GridDriver[] = []
    for (const ts of teamStates) {
      const seasonCarBonus = ts.devGrowth * seasonProgress
      const roundCarRating = ts.carRating * creativeRulesCarMultiplier(round, ts.entry.seasonPerk)
      const strengths = computeDriverStrengths(
        ts.entry.picks,
        ts.entry.driverPriority,
        roundCarRating,
        seasonCarBonus,
        ts.formBoost,
      )
      const pitEffects = {
        pitstopRisk: ts.engineerEffects.pitstopRisk,
        pitstopPenalty: ts.engineerEffects.pitstopPenalty,
      }
      gridDrivers.push(
        {
          id: ts.d1Id,
          name: ts.driver1Name,
          teamId: ts.entry.id,
          teamName: ts.entry.name,
          strength: strengths.d1,
          isPlayer: true,
          dnfProfile: ts.dnfProfile,
          varianceMod: ts.varianceMod,
          pitEffects,
        },
        {
          id: ts.d2Id,
          name: ts.driver2Name,
          teamId: ts.entry.id,
          teamName: ts.entry.name,
          strength: strengths.d2,
          isPlayer: true,
          dnfProfile: ts.dnfProfile,
          varianceMod: ts.varianceMod,
          pitEffects,
        },
      )
    }

    for (const team of aiTeams) {
      const carRating = team.carRating ?? team.strength
      team.drivers.forEach((driver, index) => {
        const strength =
          driver.rating !== undefined
            ? computeDriverRacePace(driver.rating, carRating)
            : carRating * (index === 0 ? 1 : 0.93)
        gridDrivers.push({
          id: driver.id,
          name: driver.name,
          teamId: team.id,
          teamName: team.name,
          strength,
          isPlayer: false,
          varianceMod: 1,
        })
      })
    }

    if (round === 0) {
      for (const d of gridDrivers) {
        allDriverMeta.push({
          id: d.id,
          name: d.name,
          teamName: d.teamName,
          teamId: d.teamId,
          isPlayer: d.isPlayer,
        })
        driverRaceLog[d.id] = []
        driverPoints[d.id] = 0
      }
    }

    const classification = simulateRaceClassification(gridDrivers, rand, 1, aiDnfChance)

    for (const ts of teamStates) {
      const d1Pos = classification.positions.get(ts.d1Id) ?? 'DNF'
      const d2Pos = classification.positions.get(ts.d2Id) ?? 'DNF'
      ts.formBoost = updateFormBoost(ts.formBoost, d1Pos, d2Pos, gridSize)

      const d1Pts =
        d1Pos === 'DNF' || d1Pos > rules.racePoints.length
          ? 0
          : (rules.racePoints[d1Pos - 1] ?? 0)
      const d2Pts =
        d2Pos === 'DNF' || d2Pos > rules.racePoints.length
          ? 0
          : (rules.racePoints[d2Pos - 1] ?? 0)
      const tPts = teamPointsFromClassification(
        [ts.d1Id, ts.d2Id],
        classification.positions,
        rules,
      )
      ts.points += tPts

      const positions = [d1Pos, d2Pos].filter((p): p is number => p !== 'DNF')
      if (positions.some((p) => p === 1)) ts.wins++
      if (positions.some((p) => p <= 3)) ts.podiums++
      if (
        classification.poleDriverId === ts.d1Id ||
        classification.poleDriverId === ts.d2Id
      ) {
        ts.poles++
      }

      ts.raceResults.push({
        round: round + 1,
        grandPrix: gp,
        grandPrixCode: gpCode(gp),
        driver1Position: d1Pos,
        driver2Position: d2Pos,
        driver1Points: d1Pts,
        driver2Points: d2Pts,
        teamPoints: tPts,
      })
    }

    for (const team of aiTeams) {
      const teamDriverIds = team.drivers.map((d) => d.id)
      const pts = teamPointsFromClassification(teamDriverIds, classification.positions, rules)
      aiTeamPoints[team.id] += pts
      const positions = teamDriverIds
        .map((id) => classification.positions.get(id))
        .filter((p): p is number => p !== undefined && p !== 'DNF')
      if (positions.some((p) => p === 1)) aiTeamWins[team.id]++
      if (positions.some((p) => p <= 3)) aiTeamPodiums[team.id]++
    }

    for (const d of gridDrivers) {
      const pos = classification.positions.get(d.id)
      const finish = toRaceFinish(pos)
      const pts =
        pos !== undefined && pos !== 'DNF' && pos <= rules.racePoints.length
          ? pointsForPosition(pos, rules)
          : 0
      driverPoints[d.id] = (driverPoints[d.id] ?? 0) + pts
      driverRaceLog[d.id].push({
        position: finish,
        pole: classification.poleDriverId === d.id,
        fastestLap: classification.fastestLapDriverId === d.id,
      })
    }
  }

  const constructorStandings: ConstructorStanding[] = [
    ...teamStates.map((ts) => ({
      id: ts.entry.id,
      name: ts.entry.name,
      points: ts.points,
      wins: ts.wins,
      podiums: ts.podiums,
      isCustom: true,
      teamStrength: ts.baseTeamStrength,
    })),
    ...aiTeams.map((t) => ({
      id: t.id,
      name: t.name,
      points: aiTeamPoints[t.id] ?? 0,
      wins: aiTeamWins[t.id] ?? 0,
      podiums: aiTeamPodiums[t.id] ?? 0,
      isCustom: false,
      teamStrength: t.carRating ?? t.strength,
    })),
  ].sort((a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums)

  const standings: DriverSeasonStanding[] = rankedStandings(
    allDriverMeta.map((d) => ({
      id: d.id,
      name: d.name,
      teamName: d.teamName,
      isPlayer: d.isPlayer,
      races: driverRaceLog[d.id] ?? [],
      totalPoints: driverPoints[d.id] ?? 0,
    })),
  )

  const teamSummaries: SandboxTeamSummary[] = teamStates.map((ts) => {
    const wccPosition = constructorStandings.findIndex((c) => c.id === ts.entry.id) + 1
    const wdcPosition = championshipPosition(ts.d1Id, standings)
    const driver2WdcPosition = championshipPosition(ts.d2Id, standings)
    const reliability = ts.carReliability * (ts.engineerRating / 100)
    return {
      id: ts.entry.id,
      name: ts.entry.name,
      wccPosition,
      wdcPosition,
      driver2WdcPosition,
      totalPoints: ts.points,
      wins: ts.wins,
      podiums: ts.podiums,
      poles: Math.max(ts.poles, Math.round(ts.wins * 0.6 * reliability)),
      tier: determineTier(wccPosition, wdcPosition, driver2WdcPosition),
      teamStrength: ts.baseTeamStrength,
      teamRatings: ts.teamRatings,
      driver1Name: ts.driver1Name,
      driver2Name: ts.driver2Name,
      seasonPerk: ts.entry.seasonPerk,
    }
  })

  const primary = teamStates[0]
  const primarySummary = teamSummaries[0]
  const primaryResult: SeasonResult = {
    tier: primarySummary.tier,
    wccPosition: primarySummary.wccPosition,
    wdcPosition: primarySummary.wdcPosition,
    driver2WdcPosition: primarySummary.driver2WdcPosition,
    totalPoints: primarySummary.totalPoints,
    wins: primarySummary.wins,
    podiums: primarySummary.podiums,
    poles: primarySummary.poles,
    raceResults: primary.raceResults,
    standings,
    calendar: grid.calendar,
    teamStrength: primary.baseTeamStrength,
    teamRatings: primary.teamRatings,
    constructorName: primary.entry.name,
    year: grid.year,
    seasonPerk: primary.entry.seasonPerk,
    runSeed: seed,
    simulationEra: options.simulationEra ?? { type: '2026' },
    respinsUsed: 0,
  }

  return {
    year: grid.year,
    calendar: grid.calendar,
    runSeed: seed,
    constructorStandings,
    teamSummaries,
    standings,
    primaryResult,
  }
}

export const TIER_LABELS: Record<ResultTier, string> = {
  'double-champion': 'Double Champion',
  'constructors-champion': 'Constructors Champion',
  'podium-team': 'Podium Team',
  'points-finisher': 'Points Finisher',
  backmarker: 'Backmarker',
}

export const TIER_DESCRIPTIONS: Record<ResultTier, string> = {
  'double-champion': 'WCC and WDC — the ultimate season.',
  'constructors-champion': 'You won the Constructors\' Championship.',
  'podium-team': 'A front-running season, just short of the title.',
  'points-finisher': 'Respectable points, but no silverware.',
  backmarker: 'A tough season at the back of the grid.',
}
