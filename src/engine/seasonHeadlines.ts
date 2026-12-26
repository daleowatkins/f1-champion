import type { DraftPick, SeasonResult } from '../types/game'

export interface SeasonHeadline {
  kicker: string
  headline: string
  subhead: string
}

function shortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/)
  return parts.length > 1 ? parts[parts.length - 1] : fullName
}

function constructorMarginInfo(result: SeasonResult): {
  marginToSecond: number | null
  gapToFirst: number | null
} {
  const totals = new Map<string, number>()
  for (const d of result.standings) {
    totals.set(d.teamName, (totals.get(d.teamName) ?? 0) + d.totalPoints)
  }
  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1])
  if (sorted.length < 2) return { marginToSecond: null, gapToFirst: null }

  const playerPoints = result.totalPoints
  if (result.wccPosition === 1) {
    const second = sorted.find(([name]) => name !== result.constructorName)?.[1] ?? sorted[1][1]
    return { marginToSecond: Math.max(0, playerPoints - second), gapToFirst: 0 }
  }
  return { marginToSecond: null, gapToFirst: Math.max(0, sorted[0][1] - playerPoints) }
}

function countPlayerDnfs(result: SeasonResult): number {
  let dnfs = 0
  for (const race of result.raceResults) {
    if (race.driver1Position === 'DNF') dnfs++
    if (race.driver2Position === 'DNF') dnfs++
  }
  return dnfs
}

function bestRaceSummary(result: SeasonResult): {
  winGp: string | null
  bestFinish: number | null
  bestGp: string | null
  longestWinStreak: number
} {
  let winGp: string | null = null
  let bestFinish: number | null = null
  let bestGp: string | null = null
  let streak = 0
  let longestWinStreak = 0

  for (const r of result.raceResults) {
    const nums = [r.driver1Position, r.driver2Position].filter(
      (p): p is number => typeof p === 'number',
    )
    const raceBest = nums.length ? Math.min(...nums) : null
    if (raceBest === 1) {
      if (!winGp) winGp = r.grandPrix
      streak++
      longestWinStreak = Math.max(longestWinStreak, streak)
    } else {
      streak = 0
    }
    if (raceBest !== null && (bestFinish === null || raceBest < bestFinish)) {
      bestFinish = raceBest
      bestGp = r.grandPrix
    }
  }

  return { winGp, bestFinish, bestGp, longestWinStreak }
}

export function generateSeasonHeadlines(
  result: SeasonResult,
  picks: DraftPick[],
): SeasonHeadline[] {
  const headlines: SeasonHeadline[] = []
  const d1Name = picks.find((p) => p.slot === 'driver1')?.option.name ?? 'Driver 1'
  const d2Name = picks.find((p) => p.slot === 'driver2')?.option.name ?? 'Driver 2'
  const d1Pts = result.raceResults.reduce((sum, r) => sum + r.driver1Points, 0)
  const d2Pts = result.raceResults.reduce((sum, r) => sum + r.driver2Points, 0)
  const d1Last = shortName(d1Name)
  const d2Last = shortName(d2Name)
  const { marginToSecond, gapToFirst } = constructorMarginInfo(result)

  // 1. Lead Championship Story
  if (result.tier === 'double-champion') {
    const marginText =
      marginToSecond !== null && marginToSecond <= 15
        ? `a nail-biting ${marginToSecond}-point margin`
        : marginToSecond !== null
          ? `${marginToSecond} points clear`
          : 'commanding fashion'
    headlines.push({
      kicker: 'Front Page · Championship',
      headline: `DOUBLE DELIGHT IN ${result.year}`,
      subhead: `${result.constructorName} sweep both crowns in ${marginText} with ${result.wins} wins and ${result.totalPoints} points.`,
    })
  } else if (result.wccPosition === 1) {
    headlines.push({
      kicker: 'Front Page · Constructors',
      headline: 'CONSTRUCTORS’ CROWN SECURED',
      subhead:
        marginToSecond !== null && marginToSecond <= 15
          ? `Title clinched by just ${marginToSecond} points despite missing out on the drivers’ crown.`
          : `Team glory delivered with ${result.totalPoints} points across ${result.raceResults.length} rounds.`,
    })
  } else if (result.teamStrength < 75 && result.wccPosition <= 3) {
    headlines.push({
      kicker: 'Giant Killers',
      headline: `P${result.wccPosition} STUNNER FROM ${result.teamStrength}-OVR CAR`,
      subhead: `Against the odds, ${result.constructorName} stormed onto the championship podium with ${result.podiums} podium finishes.`,
    })
  } else if (result.wccPosition <= 3) {
    headlines.push({
      kicker: 'Title Contenders',
      headline: `SHORT OF GLORY BY ${gapToFirst ?? 0} POINTS`,
      subhead: `A strong P${result.wccPosition} Constructors’ finish in ${result.year}, collecting ${result.wins} wins along the way.`,
    })
  } else if (result.tier === 'backmarker') {
    headlines.push({
      kicker: 'Back of the Grid',
      headline: `LONG ${result.year} CAMPAIGN FOR ${result.constructorName.toUpperCase()}`,
      subhead: `Finished P${result.wccPosition} in the WCC with ${result.totalPoints} points. Back to the wind tunnel for next season.`,
    })
  } else {
    headlines.push({
      kicker: 'Midfield Dispatch',
      headline: `SOLID P${result.wccPosition} IN ${result.year} STANDINGS`,
      subhead: `${result.constructorName} banked ${result.totalPoints} points and ${result.podiums} podiums in a competitive midfield battle.`,
    })
  }

  // 2. Driver Duel / Star Performer
  const ptsDiff = Math.abs(d1Pts - d2Pts)
  const leaderLast = d1Pts >= d2Pts ? d1Last : d2Last
  const leaderPts = Math.max(d1Pts, d2Pts)
  const trailerPts = Math.min(d1Pts, d2Pts)
  const bestWdc = Math.min(result.wdcPosition, result.driver2WdcPosition)

  if (ptsDiff <= 15 && result.totalPoints > 0) {
    headlines.push({
      kicker: 'Garage Rivalry',
      headline: `${d1Last.toUpperCase()} & ${d2Last.toUpperCase()} NECK-AND-NECK`,
      subhead: `Just ${ptsDiff} points separated the teammates (${d1Pts}–${d2Pts}) across the full campaign.`,
    })
  } else if (bestWdc === 1) {
    headlines.push({
      kicker: 'World Champion',
      headline: `${leaderLast.toUpperCase()} RULES THE ${result.year} GRID`,
      subhead: `Crowned Drivers’ Champion with ${leaderPts} points, outscoring teammate by ${ptsDiff}.`,
    })
  } else if (leaderPts > 0 && leaderPts >= trailerPts * 2) {
    headlines.push({
      kicker: 'Team Leader',
      headline: `${leaderLast.toUpperCase()} CARRIES THE SQUAD`,
      subhead: `Scored ${leaderPts} of the team’s ${result.totalPoints} points to finish P${bestWdc} in the WDC.`,
    })
  } else {
    headlines.push({
      kicker: 'Drivers’ Desk',
      headline: `P${result.wdcPosition} & P${result.driver2WdcPosition} FOR THE PAIRING`,
      subhead: `${d1Last} (${d1Pts} pts) and ${d2Last} (${d2Pts} pts) teamed up for ${result.totalPoints} total points.`,
    })
  }

  // 3. Reliability or Season Highlight
  const dnfs = countPlayerDnfs(result)
  const raceInfo = bestRaceSummary(result)

  if (dnfs === 0) {
    headlines.push({
      kicker: 'Reliability Report',
      headline: 'BULLETPROOF ENGINEERING',
      subhead: `Zero retirements across all ${result.raceResults.length} Grands Prix — every car saw the chequered flag.`,
    })
  } else if (dnfs >= 5) {
    headlines.push({
      kicker: 'Reliability Crisis',
      headline: `${dnfs} RETIREMENTS COST DEARLY`,
      subhead: `Mechanical gremlins and crashes haunted the garage, leaving valuable championship points on the table.`,
    })
  } else if (raceInfo.longestWinStreak >= 3) {
    headlines.push({
      kicker: 'Hot Streak',
      headline: `${raceInfo.longestWinStreak} WINS ON THE BOUNCE`,
      subhead: `Unstoppable mid-season momentum powered a run of ${raceInfo.longestWinStreak} straight victories.`,
    })
  } else if (raceInfo.winGp) {
    headlines.push({
      kicker: 'Race Highlight',
      headline: `TOP STEP AT ${raceInfo.winGp.toUpperCase()}`,
      subhead: `Claimed ${result.wins} ${result.wins === 1 ? 'victory' : 'victories'} and ${result.podiums} podiums with only ${dnfs} ${dnfs === 1 ? 'DNF' : 'DNFs'}.`,
    })
  } else if (raceInfo.bestFinish !== null && raceInfo.bestGp) {
    headlines.push({
      kicker: 'Season Best',
      headline: `PEAK P${raceInfo.bestFinish} AT ${raceInfo.bestGp.toUpperCase()}`,
      subhead: `Best result of the year came at the ${raceInfo.bestGp} GP with ${dnfs} total ${dnfs === 1 ? 'retirement' : 'retirements'}.`,
    })
  }

  return headlines.slice(0, 3)
}
