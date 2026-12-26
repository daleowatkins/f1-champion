import { describe, it, expect } from 'vitest'
import {
  autoFillBest,
  randomizeSquadSelection,
  randomizeSquadSources,
  selectionToPicks,
  type SlotSource,
} from '../src/engine/devDraft'
import type { DraftPool, SeasonPack, SlotType, SpinEntry } from '../src/types/game'
import { SLOT_ORDER } from '../src/types/game'

function stubPack(
  year: number,
  constructorId: string,
  pool: Partial<DraftPool>,
): SeasonPack {
  return {
    id: `${constructorId}-${year}`,
    constructorId,
    constructorName: constructorId,
    year,
    raceCount: 10,
    calendar: [],
    draftPool: {
      drivers: [],
      chassis: [],
      engines: [],
      teamPrincipals: [],
      pitTeams: [],
      devBudgets: [],
      reserves: [],
      ...pool,
    },
    opponents: [],
    historicalWccPosition: 1,
  }
}

describe('devDraft', () => {
  it('auto-fills highest rated unique drivers', () => {
    const source: SlotSource = { year: 2020, constructorId: 'mclaren' }
    const sources = Object.fromEntries(
      SLOT_ORDER.map((slot) => [slot, source]),
    ) as Record<SlotType, SlotSource>

    const pack = stubPack(2020, 'mclaren', {
      drivers: [
        { id: 'd-low', name: 'Low', rating: 70 },
        { id: 'd-high', name: 'High', rating: 90 },
        { id: 'd-mid', name: 'Mid', rating: 80 },
      ],
      chassis: [{ id: 'c1', name: 'Car', rating: 88 }],
      engines: [{ id: 'e1', name: 'Engine', rating: 85 }],
      teamPrincipals: [{ id: 'tp1', name: 'Boss', rating: 75 }],
      pitTeams: [{ id: 'p1', name: 'Pit', rating: 72 }],
      devBudgets: [{ id: 'db1', name: 'Budget', rating: 70 }],
      reserves: [{ id: 'r1', name: 'Reserve', rating: 60 }],
    })

    const selection = autoFillBest(sources, { '2020/mclaren': pack })
    expect(selection.driver1).toBe('d-high')
    expect(selection.driver2).toBe('d-mid')
    expect(selection.reserveDriver).toBe('d-low')

    const picks = selectionToPicks(selection, sources, { '2020/mclaren': pack })
    expect(picks).toHaveLength(8)
  })

  it('preserves locked slots when randomizing sources and selections', () => {
    const lockedSource: SlotSource = { year: 1988, constructorId: 'mclaren' }
    const otherSource: SlotSource = { year: 2020, constructorId: 'mercedes' }
    const currentSources = Object.fromEntries(
      SLOT_ORDER.map((slot) => [slot, lockedSource]),
    ) as Record<SlotType, SlotSource>
    const spinIndex: SpinEntry[] = [
      { id: 'mercedes-2020', constructorId: 'mercedes', constructorName: 'Mercedes', year: 2020, weight: 10 },
    ]
    const locked = new Set<SlotType>(['driver1', 'chassis'])

    const nextSources = randomizeSquadSources(spinIndex, locked, currentSources, () => 0)
    expect(nextSources.driver1).toEqual(lockedSource)
    expect(nextSources.chassis).toEqual(lockedSource)
    expect(nextSources.engine).toEqual(otherSource)

    const pack1 = stubPack(1988, 'mclaren', {
      drivers: [
        { id: 'senna', name: 'Senna', rating: 96 },
        { id: 'prost', name: 'Prost', rating: 94 },
      ],
      chassis: [{ id: 'mp4-4', name: 'MP4/4', rating: 98 }],
      engines: [{ id: 'honda', name: 'Honda', rating: 95 }],
      teamPrincipals: [{ id: 'tp', name: 'Dennis', rating: 92 }],
      pitTeams: [{ id: 'pit', name: 'Pit', rating: 88 }],
      devBudgets: [{ id: 'db', name: 'Budget', rating: 85 }],
      reserves: [{ id: 'res', name: 'Res', rating: 60 }],
    })
    const pack2 = stubPack(2020, 'mercedes', {
      drivers: [
        { id: 'senna', name: 'Senna Duplicate', rating: 96 },
        { id: 'hamilton', name: 'Hamilton', rating: 95 },
        { id: 'bottas', name: 'Bottas', rating: 80 },
      ],
      chassis: [{ id: 'w11', name: 'W11', rating: 97 }],
      engines: [{ id: 'merc-pu', name: 'Merc PU', rating: 96 }],
      teamPrincipals: [{ id: 'toto', name: 'Toto', rating: 94 }],
      pitTeams: [{ id: 'mpit', name: 'MPit', rating: 90 }],
      devBudgets: [{ id: 'mdb', name: 'MBudget', rating: 92 }],
      reserves: [{ id: 'r-merc', name: 'Russell', rating: 75 }],
    })

    const nextSelection = randomizeSquadSelection(
      nextSources,
      { '1988/mclaren': pack1, '2020/mercedes': pack2 },
      locked,
      { driver1: 'senna', chassis: 'mp4-4' },
      () => 0,
    )

    expect(nextSelection.driver1).toBe('senna')
    expect(nextSelection.chassis).toBe('mp4-4')
    // Must not duplicate locked 'senna' into driver2 or reserveDriver
    expect(nextSelection.driver2).not.toBe('senna')
    expect(nextSelection.reserveDriver).not.toBe('senna')
    expect(nextSelection.reserveDriver).not.toBe(nextSelection.driver2)
    expect(nextSelection.engine).toBe('merc-pu')
  })
})
