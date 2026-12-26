import type {
  DraftFilterId,
  DraftPick,
  GameMode,
  SeasonResult,
  SimulationEraPolicy,
  SlotType,
} from '../types/game'
import { computeSeasonAchievements } from '../engine/seasonAchievements'
import { TIER_LABELS } from '../engine/simulateSeason'

const STORAGE_KEY = 'f1-champion-trophy-cabinet-v1'

export interface TrophySlot {
  id: string
  label: string
  emoji: string
  count: number
}

export interface ArchivedPickSummary {
  slot: SlotType
  name: string
  year: number
  constructorName: string
  rating: number
}

export interface ArchivedRun {
  id: string
  savedAt: string
  runSeed: number
  tier: string
  wccPosition: number
  year: number
  achievements: string[]
  totalPoints?: number
  wins?: number
  podiums?: number
  teamStrength?: number
  bestWdcPosition?: number
  mode?: GameMode
  eraPolicy?: SimulationEraPolicy
  draftFilter?: DraftFilterId
  picksSummary?: ArchivedPickSummary[]
}

export interface TrophyCabinetState {
  trophies: TrophySlot[]
  runs: ArchivedRun[]
}

export interface PersonalBests {
  totalRuns: number
  championships: number
  highestPoints: number | null
  mostWins: number | null
  lowestOvrChampion: { teamStrength: number; year: number; tier: string } | null
}

const TIER_TROPHIES: Record<string, { label: string; emoji: string }> = {
  'double-champion': { label: 'Double Champion', emoji: '🏆' },
  'constructors-champion': { label: 'Constructors Champion', emoji: '🥇' },
  'podium-team': { label: 'Podium Team', emoji: '🥈' },
  'points-finisher': { label: 'Points Finisher', emoji: '🥉' },
  backmarker: { label: 'Backmarker', emoji: '🏁' },
}

const ACHIEVEMENT_EMOJI: Record<string, string> = {
  wdc: '👑',
  wc: '💎',
  'podium-every-race': '🏅',
  'no-retirements': '🛡️',
  'win-every-race': '🔥',
  'total-domination': '⚡',
  'wcc-no-respins': '🎯',
  'wdc-no-respins': '🧊',
}

function loadState(): TrophyCabinetState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw) as TrophyCabinetState
  } catch {
    /* ignore */
  }
  return { trophies: [], runs: [] }
}

function saveState(state: TrophyCabinetState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}

function upsertTrophy(trophies: TrophySlot[], id: string, label: string, emoji: string): TrophySlot[] {
  const existing = trophies.find((t) => t.id === id)
  if (existing) {
    return trophies.map((t) => (t.id === id ? { ...t, count: t.count + 1 } : t))
  }
  return [...trophies, { id, label, emoji, count: 1 }]
}

export function archiveRun(
  result: SeasonResult,
  picks: DraftPick[],
  runSeed: number,
  meta?: {
    mode?: GameMode
    eraPolicy?: SimulationEraPolicy
    draftFilter?: DraftFilterId
  },
): TrophyCabinetState {
  const state = loadState()
  const achievements = computeSeasonAchievements(result)
  const achievedIds = achievements.filter((a) => a.achieved).map((a) => a.id)

  let trophies = [...state.trophies]
  const tierMeta = TIER_TROPHIES[result.tier]
  if (tierMeta) {
    trophies = upsertTrophy(trophies, `tier-${result.tier}`, tierMeta.label, tierMeta.emoji)
  }

  for (const achievement of achievements.filter((a) => a.achieved)) {
    trophies = upsertTrophy(
      trophies,
      achievement.id,
      achievement.shortLabel,
      ACHIEVEMENT_EMOJI[achievement.id] ?? '🏆',
    )
  }

  const picksSummary: ArchivedPickSummary[] = picks.map((p) => ({
    slot: p.slot,
    name: p.option.name,
    year: p.sourceYear,
    constructorName: p.sourceConstructorName,
    rating: p.option.rating,
  }))

  const run: ArchivedRun = {
    id: `${Date.now()}-${runSeed}`,
    savedAt: new Date().toISOString(),
    runSeed,
    tier: TIER_LABELS[result.tier],
    wccPosition: result.wccPosition,
    year: result.year,
    achievements: achievedIds,
    totalPoints: result.totalPoints,
    wins: result.wins,
    podiums: result.podiums,
    teamStrength: result.teamStrength,
    bestWdcPosition: Math.min(result.wdcPosition, result.driver2WdcPosition),
    mode: meta?.mode ?? 'classic',
    eraPolicy: meta?.eraPolicy ?? '2026',
    draftFilter: meta?.draftFilter ?? 'all',
    picksSummary,
  }

  const next: TrophyCabinetState = {
    trophies: trophies.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    runs: [run, ...state.runs].slice(0, 50),
  }
  saveState(next)
  return next
}

export function computePersonalBests(runs: ArchivedRun[]): PersonalBests {
  let championships = 0
  let highestPoints: number | null = null
  let mostWins: number | null = null
  let lowestOvrChampion: PersonalBests['lowestOvrChampion'] = null

  for (const run of runs) {
    const isChampion = run.wccPosition === 1
    if (isChampion) championships++

    if (typeof run.totalPoints === 'number') {
      if (highestPoints === null || run.totalPoints > highestPoints) {
        highestPoints = run.totalPoints
      }
    }
    if (typeof run.wins === 'number') {
      if (mostWins === null || run.wins > mostWins) {
        mostWins = run.wins
      }
    }
    if (isChampion && typeof run.teamStrength === 'number') {
      if (!lowestOvrChampion || run.teamStrength < lowestOvrChampion.teamStrength) {
        lowestOvrChampion = {
          teamStrength: run.teamStrength,
          year: run.year,
          tier: run.tier,
        }
      }
    }
  }

  return {
    totalRuns: runs.length,
    championships,
    highestPoints,
    mostWins,
    lowestOvrChampion,
  }
}

export function getTrophyCabinet(): TrophyCabinetState {
  return loadState()
}

export function clearTrophyCabinet(): void {
  localStorage.removeItem(STORAGE_KEY)
}
