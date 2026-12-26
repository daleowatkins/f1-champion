import { gpCode, gpFlag, wikiPositionBg } from '../data/gpCodes'
import { championshipPosition, rankedStandings } from '../engine/standingsRank'
import { useTheme } from '../hooks/useTheme'
import type { DriverSeasonStanding, SeasonResult } from '../types/game'

interface Props {
  result: SeasonResult
  highlightRound?: number
  /** When true, show every driver in championship order (final results screen). */
  showAllDrivers?: boolean
}

function FlagImg({ country, size = 16 }: { country: string; size?: number }) {
  return (
    <img
      src={`https://flagcdn.com/w20/${country}.png`}
      srcSet={`https://flagcdn.com/w40/${country}.png 2x`}
      width={size}
      height={Math.round(size * 0.75)}
      alt=""
      className="inline-block align-middle"
      loading="lazy"
    />
  )
}

function formatCell(cell: DriverSeasonStanding['races'][0] | undefined, dark: boolean) {
  if (!cell || cell.position === null) {
    return { text: '', bg: wikiPositionBg(null, 10, dark) }
  }

  const bg = wikiPositionBg(cell.position, 10, dark)
  if (cell.position === 'Ret') {
    return { text: 'Ret', bg }
  }

  let text = String(cell.position)
  const tags: string[] = []
  if (cell.pole) tags.push('P')
  if (cell.fastestLap) tags.push('F')
  if (tags.length > 0) text += ` ${tags.join('')}`

  return { text, bg }
}

export function WikipediaSeasonTable({ result, highlightRound, showAllDrivers = false }: Props) {
  const { isDark } = useTheme()
  const calendar =
    result.calendar.length > 0 ? result.calendar : result.raceResults.map((r) => r.grandPrix)

  const tableDrivers = showAllDrivers
    ? rankedStandings(result.standings)
    : result.standings
        .filter((d) => d.isPlayer)
        .sort((a, b) => (a.id === 'd1' ? -1 : b.id === 'd1' ? 1 : 0))

  const nameColWidth = showAllDrivers ? '12%' : '14%'
  const raceColPct = `${Math.max(2.2, (100 - (showAllDrivers ? 28 : 18)) / calendar.length)}%`

  const borderColor = isDark ? 'border-[#3a3a36]' : 'border-[#a2a9b1]'
  const headerBg = isDark ? 'bg-[#22221e]' : 'bg-[#eaecf0]'
  const containerBg = isDark ? 'bg-[#161613] text-[#f0efe9]' : 'bg-white text-[#202122]'
  const mutedText = isDark ? 'text-[#a3a39b]' : 'text-[#54595d]'
  const codeText = isDark ? 'text-[#7db3ff]' : 'text-[#0645ad]'
  const footerBg = isDark ? 'bg-[#1a1a17]' : 'bg-[#f8f9fa]'
  const ringClass = isDark ? 'ring-2 ring-inset ring-[#7db3ff]' : 'ring-2 ring-inset ring-[#3366cc]'

  const legend = isDark
    ? [
        { label: 'Winner', color: '#5c4f14' },
        { label: '2nd', color: '#3d3f44' },
        { label: '3rd', color: '#5c3d18' },
        { label: 'Points', color: '#1d4728' },
        { label: 'Finished', color: '#233057' },
        { label: 'Retired', color: '#4a254d' },
      ]
    : [
        { label: 'Winner', color: '#FFFFBF' },
        { label: '2nd', color: '#DFDFDF' },
        { label: '3rd', color: '#FFDF9F' },
        { label: 'Points', color: '#DFFFDF' },
        { label: 'Finished', color: '#CFCFFF' },
        { label: 'Retired', color: '#EFCFFF' },
      ]

  return (
    <div
      className={`w-full border ${borderColor} ${containerBg} text-xs shadow-sm ${
        showAllDrivers ? 'max-h-[70vh] overflow-auto' : 'overflow-x-auto'
      }`}
    >
      <table
        className="border-collapse w-full table-fixed min-w-[680px]"
        style={{ fontFamily: 'sans-serif' }}
      >
        <colgroup>
          <col className="w-[2.5rem]" />
          <col style={{ width: nameColWidth }} />
          {showAllDrivers && <col className="w-[10%]" />}
          {calendar.map((gp, index) => (
            <col key={`${gp}-${index}`} style={{ width: raceColPct }} />
          ))}
          <col className="w-[3rem]" />
        </colgroup>
        <thead>
          <tr className={headerBg}>
            <th
              className={`sticky left-0 z-20 ${headerBg} border ${borderColor} px-1 py-1 text-center font-normal`}
            >
              Pos
            </th>
            <th
              className={`sticky left-[2.5rem] z-20 ${headerBg} border ${borderColor} px-2 py-1 text-left font-normal`}
            >
              Driver
            </th>
            {showAllDrivers && (
              <th
                className={`sticky left-[calc(2.5rem+12%)] z-20 ${headerBg} border ${borderColor} px-2 py-1 text-left font-normal`}
              >
                Team
              </th>
            )}
            {calendar.map((gp, index) => (
              <th
                key={`${gp}-${index}`}
                className={`border ${borderColor} px-0.5 py-1 text-center font-normal ${
                  highlightRound === index + 1 ? ringClass : ''
                }`}
              >
                <div className={codeText}>{gpCode(gp)}</div>
                <div className="flex justify-center mt-0.5">
                  <FlagImg country={gpFlag(gp)} size={14} />
                </div>
              </th>
            ))}
            <th className={`border ${borderColor} px-2 py-1 text-center font-bold ${headerBg}`}>
              Pts
            </th>
          </tr>
        </thead>
        <tbody>
          {tableDrivers.map((driver, index) => {
            const rowBg = isDark
              ? driver.isPlayer
                ? '#2b2412'
                : '#161613'
              : driver.isPlayer
                ? '#fff8e6'
                : '#ffffff'
            const position = showAllDrivers
              ? index + 1
              : championshipPosition(driver.id, result.standings)

            return (
              <tr key={driver.id} className={driver.isPlayer ? 'font-medium' : undefined}>
                <td
                  className={`sticky left-0 z-10 border ${borderColor} px-2 py-0.5 text-center`}
                  style={{ backgroundColor: rowBg }}
                >
                  {position}
                </td>
                <td
                  className={`sticky left-[2.5rem] z-10 border ${borderColor} px-2 py-0.5 text-left truncate`}
                  style={{ backgroundColor: rowBg }}
                >
                  <span className={`truncate ${driver.isPlayer ? 'font-bold' : ''}`}>
                    {driver.name}
                  </span>
                </td>
                {showAllDrivers && (
                  <td
                    className={`sticky left-[calc(2.5rem+12%)] z-10 border ${borderColor} px-2 py-0.5 text-left truncate ${mutedText}`}
                    style={{ backgroundColor: rowBg }}
                  >
                    {driver.teamName}
                  </td>
                )}
                {driver.races.map((cell, raceIndex) => {
                  const { text, bg } = formatCell(cell, isDark)
                  return (
                    <td
                      key={raceIndex}
                      className={`border ${borderColor} px-0.5 py-0.5 text-center ${
                        highlightRound === raceIndex + 1 ? ringClass : ''
                      }`}
                      style={{ backgroundColor: bg }}
                    >
                      {text}
                    </td>
                  )
                })}
                <td
                  className={`border ${borderColor} px-2 py-0.5 text-center font-bold`}
                  style={{ backgroundColor: rowBg }}
                >
                  {driver.totalPoints}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className={`px-2 py-1 text-[10px] ${mutedText} ${footerBg} border-t ${borderColor}`}>
        {legend.map((item, idx) => (
          <span key={item.label} className={idx > 0 ? 'ml-2' : ''}>
            <span
              className={`inline-block w-3 h-3 mr-1 align-middle border ${borderColor}`}
              style={{ background: item.color }}
            />
            {item.label}
          </span>
        ))}
        {' · '}P = Pole · F = Fastest lap
      </p>
    </div>
  )
}
