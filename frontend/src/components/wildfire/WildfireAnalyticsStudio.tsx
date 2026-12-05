import { useEffect, useMemo, useState } from 'react'
import './WildfireAnalyticsStudio.css'

type FireRow = { Entity: string; Code: string; Year: number; [year: string]: string | number | null }
type FireArchive = FireRow[]
type Mode = 'years' | 'entities' | 'playback'
type ChartKind = 'line' | 'area' | 'bar' | 'heatmap'
type Measure = 'cumulative' | 'weekly' | 'share'
type Worksheet = { id: string; name: string; mode: Mode; entityCode: string; years: string[]; selectedCodes: string[]; year: string; playbackYear: string; measure: Measure; chart: ChartKind; startWeek: number; endWeek: number; topN: number; hiddenSeries: string[] }
type Dashboard = { id: string; name: string; sheetIds: string[] }
type Series = { key: string; label: string; color: string; values: (number | null)[] }

const COLORS = ['#ff9d69', '#ffcb70', '#f47a58', '#d7a5ff', '#7ac6ff', '#62d9bb']
const yearsFor = (rows: FireArchive) => Object.keys(rows[0] || {}).filter((key) => /^20\d{2}$/.test(key)).sort()
const entitiesFor = (rows: FireArchive) => [...new Map(rows.map((row) => [row.Code, row.Entity])).entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name))
const startSheet = (): Worksheet => ({ id: 'fire-sheet-1', name: 'Global season comparison', mode: 'years', entityCode: 'OWID_WRL', years: ['2015', '2020', '2023', '2024', '2025'], selectedCodes: ['OWID_WRL', 'USA', 'BRA', 'AUS'], year: '2025', playbackYear: '2012', measure: 'cumulative', chart: 'line', startWeek: 1, endWeek: 52, topN: 20, hiddenSeries: [] })
const makeId = () => `fire-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
const short = (value: number | null, digits = 2) => value == null ? '—' : new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: digits }).format(value)
const full = (value: number | null, digits = 1) => value == null ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: digits })
const valueFor = (lookup: Map<string, FireRow>, code: string, year: string, week: number) => {
  const value = lookup.get(`${code}:${week}`)?.[year]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
const measuredValue = (lookup: Map<string, FireRow>, code: string, year: string, week: number, measure: Measure) => {
  const value = valueFor(lookup, code, year, week)
  if (value == null) return null
  if (measure === 'cumulative') return value
  const previous = week > 1 ? valueFor(lookup, code, year, week - 1) : 0
  if (measure === 'weekly') return previous == null ? null : Math.max(0, value - previous)
  const yearEnd = valueFor(lookup, code, year, 52)
  return yearEnd == null || yearEnd <= 0 ? null : value / yearEnd * 100
}

function FireChart({ series, weeks, kind, measure, hidden, onToggle }: { series: Series[]; weeks: number[]; kind: ChartKind; measure: Measure; hidden: string[]; onToggle: (key: string) => void }) {
  const active = series.filter((line) => !hidden.includes(line.key))
  const unit = measure === 'share' ? '%' : 'ha'
  if (!active.length) return <div className="fas-chart-empty">SELECT ONE OR MORE SERIES TO DRAW</div>
  if (kind === 'heatmap') {
    const heatMax = Math.max(1, ...active.flatMap((line) => line.values.filter((value): value is number => value != null)))
    return <><div className="fas-heatmap" style={{ '--fas-week-count': weeks.length } as React.CSSProperties}>
    <div className="fas-heatmap-head"><span>SERIES</span>{weeks.map((week) => <b key={week}>{week % 4 === 1 || week === 52 ? week : ''}</b>)}</div>
    {active.map((line) => {
      return <div className="fas-heatmap-row" key={line.key}><strong title={line.label}>{line.label}</strong>{line.values.map((value, index) => <i key={`${line.key}-${weeks[index]}`} title={`${line.label} · Week ${weeks[index]}: ${value == null ? 'no source value' : `${full(value)} ${unit}`}`} style={{ background: value == null ? 'rgba(189,204,224,.05)' : `rgba(255,126,80,${.12 + .82 * value / heatMax})` }}/>)}</div>
    })}
    </div><div className="fas-legend">{series.map((line) => <button key={line.key} className={hidden.includes(line.key) ? 'is-hidden' : ''} onClick={() => onToggle(line.key)}><i style={{ background: line.color }}/>{line.label}</button>)}</div></>
  }
  const width = 1480
  const height = 540
  const pad = { left: 100, right: 28, top: 38, bottom: 60 }
  const vals = active.flatMap((line) => line.values).filter((value): value is number => value != null)
  const max = Math.max(1, ...vals)
  const x = (index: number) => pad.left + index / Math.max(1, weeks.length - 1) * (width - pad.left - pad.right)
  const y = (value: number) => height - pad.bottom - (value / max) * (height - pad.top - pad.bottom)
  const ticks = Array.from({ length: 6 }, (_, index) => max * (1 - index / 5))
  const labels = new Set([0, Math.floor((weeks.length - 1) / 4), Math.floor((weeks.length - 1) / 2), Math.floor((weeks.length - 1) * 3 / 4), weeks.length - 1])
  return <><svg className="fas-main-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Weekly cumulative area burnt comparison">
    <defs>{active.map((line) => <linearGradient key={line.key} id={`fas-${line.key.replace(/[^a-z0-9]/gi, '')}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={line.color} stopOpacity=".42"/><stop offset="100%" stopColor={line.color} stopOpacity=".015"/></linearGradient>)}</defs>
    {ticks.map((tick, index) => <g key={index}><line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke="rgba(220,230,241,.17)" strokeDasharray="4 7"/><text x={pad.left - 16} y={y(tick) + 5} textAnchor="end">{short(tick)}{unit === '%' ? '%' : ''}</text></g>)}
    {weeks.map((week, index) => labels.has(index) && <g key={week}><line x1={x(index)} x2={x(index)} y1={pad.top} y2={height - pad.bottom} stroke="rgba(220,230,241,.055)"/><text x={x(index)} y={height - 22} textAnchor="middle">WK {week}</text></g>)}
    {kind === 'bar' ? active.map((line, lineIndex) => line.values.map((value, index) => {
      if (value == null) return null
      const group = Math.min(25, (width - pad.left - pad.right) / weeks.length * .82)
      const barWidth = Math.max(1, group / active.length)
      return <rect key={`${line.key}-${index}`} x={x(index) - group / 2 + lineIndex * barWidth} y={y(value)} width={Math.max(1, barWidth - 1)} height={Math.max(1, height - pad.bottom - y(value))} fill={line.color} opacity=".9"><title>{line.label} · week {weeks[index]} · {full(value)} {unit}</title></rect>
    })) : active.map((line) => {
      const segments: Array<Array<{ x: number; y: number; week: number; value: number }>> = []
      line.values.forEach((value, index) => {
        if (value == null) return
        const point = { x: x(index), y: y(value), week: weeks[index], value }
        const segment = segments.at(-1)
        if (segment && segment.at(-1)?.week === point.week - 1) segment.push(point)
        else segments.push([point])
      })
      if (!segments.length) return null
      return <g key={line.key}>{segments.map((points, segmentIndex) => {
        const coords = points.map((point) => `${point.x},${point.y}`).join(' ')
        return <g key={`${line.key}-${segmentIndex}`}>{kind === 'area' && points.length > 1 && <polygon points={`${points[0].x},${height - pad.bottom} ${coords} ${points.at(-1)?.x},${height - pad.bottom}`} fill={`url(#fas-${line.key.replace(/[^a-z0-9]/gi, '')})`}/>}<polyline points={coords} fill="none" stroke={line.color} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>{points.filter((_, index) => index === 0 || index === points.length - 1 || index % Math.max(1, Math.floor(points.length / 10)) === 0).map((point) => <circle key={point.week} cx={point.x} cy={point.y} r="4" fill="#0a111c" stroke={line.color} strokeWidth="2" vectorEffect="non-scaling-stroke"><title>{line.label} · week {point.week} · {full(point.value)} {unit}</title></circle>)}</g>
      })}</g>
    })}
  </svg><div className="fas-legend">{series.map((line) => <button key={line.key} className={hidden.includes(line.key) ? 'is-hidden' : ''} onClick={() => onToggle(line.key)}><i style={{ background: line.color }}/>{line.label}</button>)}</div></>
}

function FireTable({ weeks, series, measure }: { weeks: number[]; series: Series[]; measure: Measure }) {
  const unit = measure === 'share' ? '%' : 'ha'
  return <section className="fas-table"><header><div><span>WEEKLY DATA GRID</span><h3>Values behind the comparison</h3></div><small>{weeks.length} weekly records · {unit}</small></header><div className="fas-table-scroll"><table><thead><tr><th>WEEK</th>{series.map((line) => <th key={line.key}>{line.label}</th>)}</tr></thead><tbody>{weeks.map((week, index) => <tr key={week}><td>Week {week}</td>{series.map((line) => <td key={line.key}>{full(line.values[index])}</td>)}</tr>)}</tbody></table></div><footer>Source values are cumulative area in hectares; weekly added area is calculated as the difference between adjacent cumulative weeks.</footer></section>
}

function Kpi({ label, value, unit, caption, tone = 'ember' }: { label: string; value: string; unit?: string; caption: string; tone?: string }) {
  return <article className={`fas-kpi fas-${tone}`}><span>{label}</span><strong>{value}<small>{unit}</small></strong><p>{caption}</p></article>
}

export default function WildfireAnalyticsStudio({ onClose, onChangeLayer }: { onClose: () => void; onChangeLayer: () => void }) {
  const [archive, setArchive] = useState<FireArchive | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [worksheets, setWorksheets] = useState<Worksheet[]>([startSheet()])
  const [activeSheetId, setActiveSheetId] = useState('fire-sheet-1')
  const [workspaceMode, setWorkspaceMode] = useState<'worksheet' | 'dashboard'>('worksheet')
  const [dashboards, setDashboards] = useState<Dashboard[]>([])
  const [activeDashboardId, setActiveDashboardId] = useState('')
  const [search, setSearch] = useState('')
  const [rename, setRename] = useState(false)
  const [focused, setFocused] = useState(false)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    let active = true
    setError('')
    fetch(`${import.meta.env.BASE_URL}data/wildfires/cumulative-area-burnt-by-wildfires-by-week.json`)
      .then(async (response) => { if (!response.ok) throw new Error(`Archive request failed (${response.status})`); return response.json() as Promise<FireArchive> })
      .then((data) => { if (active) setArchive(data) })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load the supplied wildfire archive.') })
    return () => { active = false }
  }, [reload])

  const activeSheet = worksheets.find((sheet) => sheet.id === activeSheetId) || worksheets[0]
  const activeDashboard = dashboards.find((dashboard) => dashboard.id === activeDashboardId) || dashboards[0]
  const yearKeys = useMemo(() => archive ? yearsFor(archive) : [], [archive])
  const playbackYear = yearKeys.includes(activeSheet.playbackYear) ? activeSheet.playbackYear : yearKeys[0] || activeSheet.playbackYear
  const entities = useMemo(() => archive ? entitiesFor(archive) : [], [archive])
  const entityByCode = useMemo(() => new Map(entities.map((entity) => [entity.code, entity.name])), [entities])
  const rowLookup = useMemo(() => new Map((archive || []).map((row) => [`${row.Code}:${row.Year}`, row])), [archive])
  const matches = useMemo(() => entities.filter((entity) => `${entity.name} ${entity.code}`.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 100), [entities, search])
  const weeks = useMemo(() => Array.from({ length: Math.max(0, activeSheet.endWeek - activeSheet.startWeek + 1) }, (_, index) => activeSheet.startWeek + index), [activeSheet.startWeek, activeSheet.endWeek])
  const selectedSeries = useMemo<Series[]>(() => {
    const identifiers = activeSheet.mode === 'years' ? activeSheet.years : activeSheet.mode === 'playback' ? [playbackYear] : activeSheet.selectedCodes
    return identifiers.map((identifier, index) => {
      const code = activeSheet.mode === 'entities' ? identifier : activeSheet.entityCode
      const year = activeSheet.mode === 'years' ? identifier : activeSheet.mode === 'playback' ? playbackYear : activeSheet.year
      const label = activeSheet.mode === 'years' || activeSheet.mode === 'playback' ? year : entityByCode.get(identifier) || identifier
      return { key: identifier, label, color: COLORS[index % COLORS.length], values: weeks.map((week) => measuredValue(rowLookup, code, year, week, activeSheet.measure)) }
    })
  }, [activeSheet, playbackYear, weeks, rowLookup, entityByCode])
  const tableSeries = selectedSeries.filter((series) => !activeSheet.hiddenSeries.includes(series.key))
  const primaryYear = activeSheet.mode === 'years' ? [...activeSheet.years].sort().at(-1) || activeSheet.year : activeSheet.mode === 'playback' ? playbackYear : activeSheet.year
  const primaryCode = activeSheet.mode === 'entities' ? activeSheet.selectedCodes[0] || activeSheet.entityCode : activeSheet.entityCode
  const primaryValues = weeks.map((week) => measuredValue(rowLookup, primaryCode, primaryYear, week, 'cumulative'))
  const lastValue = [...primaryValues].reverse().find((value) => value != null) ?? null
  const weeklyIncrements = primaryValues.map((value, index) => { if (value == null) return null; const previous = index > 0 ? primaryValues[index - 1] : 0; return previous == null ? null : Math.max(0, value - previous) })
  const increments = weeklyIncrements.filter((value): value is number => value != null)
  const peakIncrement = increments.length ? Math.max(0, ...increments) : null
  const peakIndex = weeklyIncrements.findIndex((value) => value != null && value === peakIncrement)
  const peakWeek = peakIndex >= 0 ? peakIndex + activeSheet.startWeek : null
  const updateSheet = <K extends keyof Worksheet,>(key: K, value: Worksheet[K]) => setWorksheets((current) => current.map((sheet) => sheet.id === activeSheet.id ? { ...sheet, [key]: value } : sheet))
  useEffect(() => {
    if (!playing || activeSheet.mode !== 'playback' || yearKeys.length < 2) return
    const index = yearKeys.indexOf(playbackYear)
    if (index >= yearKeys.length - 1) { setPlaying(false); return }
    const timer = window.setInterval(() => {
      setWorksheets((current) => current.map((sheet) => sheet.id === activeSheet.id ? { ...sheet, playbackYear: yearKeys[index + 1] } : sheet))
    }, 1100)
    return () => window.clearInterval(timer)
  }, [playing, activeSheet.id, activeSheet.mode, playbackYear, yearKeys])
  const setPlaybackYear = (year: string) => updateSheet('playbackYear', year)
  const stepPlayback = (delta: number) => {
    const index = yearKeys.indexOf(playbackYear)
    setPlaybackYear(yearKeys[Math.max(0, Math.min(yearKeys.length - 1, index + delta))] || playbackYear)
  }
  const toggleYear = (year: string) => updateSheet('years', activeSheet.years.includes(year) ? activeSheet.years.filter((item) => item !== year) : activeSheet.years.length < 6 ? [...activeSheet.years, year].sort() : activeSheet.years)
  const toggleCode = (code: string) => updateSheet('selectedCodes', activeSheet.selectedCodes.includes(code) ? activeSheet.selectedCodes.filter((item) => item !== code) : activeSheet.selectedCodes.length < 6 ? [...activeSheet.selectedCodes, code] : activeSheet.selectedCodes)
  const addWorksheet = () => { const id = makeId(); setWorksheets((current) => [...current, { ...activeSheet, id, name: `Worksheet ${current.length + 1}`, years: [...activeSheet.years], selectedCodes: [...activeSheet.selectedCodes], hiddenSeries: [...activeSheet.hiddenSeries] }]); setActiveSheetId(id); setWorkspaceMode('worksheet'); setRename(true) }
  const deleteWorksheet = () => { if (worksheets.length < 2) return; const next = worksheets.filter((sheet) => sheet.id !== activeSheet.id); setWorksheets(next); setActiveSheetId(next[0].id); setDashboards((current) => current.map((dashboard) => ({ ...dashboard, sheetIds: dashboard.sheetIds.filter((id) => id !== activeSheet.id) }))) }
  const createDashboard = () => { const id = makeId(); setDashboards((current) => [...current, { id, name: `Dashboard ${current.length + 1}`, sheetIds: [] }]); setActiveDashboardId(id); setWorkspaceMode('dashboard') }
  const addToDashboard = () => { if (!activeDashboard || activeDashboard.sheetIds.includes(activeSheet.id)) return; setDashboards((current) => current.map((item) => item.id === activeDashboard.id ? { ...item, sheetIds: [...item.sheetIds, activeSheet.id] } : item)) }
  const setEntityPreset = (codes: string[]) => updateSheet('selectedCodes', codes.filter((code) => entityByCode.has(code)).slice(0, 6))
  const setTopEntities = () => {
    const ranked = entities.map((entity) => ({ ...entity, value: valueFor(rowLookup, entity.code, activeSheet.year, 52) })).filter((entity) => entity.value != null).sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 6).map((entity) => entity.code)
    updateSheet('selectedCodes', ranked)
  }
  const updateById = (id: string, key: keyof Worksheet, value: unknown) => setWorksheets((current) => current.map((sheet) => sheet.id === id ? { ...sheet, [key]: value } as Worksheet : sheet))

  return <main className={`carbon-analytics-studio wildfire-analytics-studio${focused ? ' is-focused' : ''}`} aria-label="Wildfire burned area analytics">
    <header className="cas-header"><div className="cas-brand"><span className="cas-brand-glyph">♨</span><div><small>EARTH OS / INTELLIGENCE STUDIO</small><h1>Wildfires <b>weekly burned-area analytics</b></h1></div></div><div className="cas-source-stamp"><i className={error ? 'fas-bad' : ''}/> SOURCE ARCHIVE <strong>{archive ? '2012–2026 · GWIS' : error ? 'LOAD ERROR' : 'LOADING'}</strong></div><button className="cas-back-to-layers" onClick={onChangeLayer}>← <span>CHANGE LAYER</span></button><button className="cas-focus-toggle" onClick={() => setFocused(true)}>⌗ <span>FOCUS CANVAS</span></button><button className="cas-close" onClick={onClose}><span>←</span> RETURN TO GLOBE</button></header>
    {focused && <div className="cas-focus-dock"><button onClick={() => setFocused(false)}>☷ <span>SHOW PANELS</span></button><button onClick={onClose}>← <span>EXIT STUDIO</span></button></div>}
    {error ? <section className="fas-empty"><span>ARCHIVE UNAVAILABLE</span><h3>Couldn’t load the wildfire dataset</h3><p>{error}</p><button onClick={() => setReload((value) => value + 1)}>RETRY SOURCE</button></section> : !archive ? <section className="fas-empty"><span>READING SOURCE FILE</span><h3>Loading weekly burned-area records…</h3></section> : <div className="cas-body fas-body">
      <aside className="cas-explorer fas-explorer">
        <div className="cas-panel-heading"><span>01 / COMPARISON REGISTER</span><small>{entities.length} ENTITIES</small></div>
        <div className="fas-mode-control"><span>ANALYSIS MODE</span><div><button className={activeSheet.mode === 'years' ? 'active' : ''} onClick={() => { setPlaying(false); updateSheet('mode', 'years') }}>COMPARE YEARS</button><button className={activeSheet.mode === 'entities' ? 'active' : ''} onClick={() => { setPlaying(false); updateSheet('mode', 'entities') }}>COMPARE PLACES</button><button className={activeSheet.mode === 'playback' ? 'active' : ''} onClick={() => { setPlaying(false); updateSheet('mode', 'playback') }}>YEAR PLAYBACK</button></div></div>
        {activeSheet.mode !== 'entities' ? <>
          <label className="cas-search"><span>FOCUS ENTITY</span><input value={entityByCode.get(activeSheet.entityCode) || activeSheet.entityCode} readOnly/></label>
          <label className="fas-search"><span>FIND ENTITY</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Country, region, or code"/></label>
          <div className="fas-entity-list">{matches.map((entity) => <button key={entity.code} className={entity.code === activeSheet.entityCode ? 'selected' : ''} onClick={() => updateSheet('entityCode', entity.code)}><i/><span>{entity.name}<small>{entity.code}</small></span><b>{entity.code === activeSheet.entityCode ? '●' : '○'}</b></button>)}</div>
          {activeSheet.mode === 'years' && <><div className="fas-selection"><span>COMPARE SEASONS · {activeSheet.years.length}/6</span><div>{yearKeys.map((year) => <button key={year} className={activeSheet.years.includes(year) ? 'selected' : ''} onClick={() => toggleYear(year)}>{year}</button>)}</div></div>
          <div className="fas-presets"><span>YEAR PRESETS</span><button onClick={() => updateSheet('years', ['2012', '2015', '2020', '2024', '2025'])}>LONG VIEW</button><button onClick={() => updateSheet('years', yearKeys.slice(-5))}>RECENT YEARS</button><button onClick={() => updateSheet('years', yearKeys.filter((year) => ['2015', '2020', '2025'].includes(year)))}>FIVE-YEAR STEPS</button></div></>}
        </> : <>
          <label className="fas-year-select"><span>SEASON YEAR</span><select value={activeSheet.year} onChange={(event) => updateSheet('year', event.target.value)}>{yearKeys.map((year) => <option key={year} value={year}>{year}</option>)}</select></label>
          <label className="fas-search"><span>FIND ENTITIES</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Country, region, or code"/></label>
          <div className="fas-entity-list">{matches.map((entity) => <button key={entity.code} className={activeSheet.selectedCodes.includes(entity.code) ? 'selected' : ''} onClick={() => toggleCode(entity.code)} disabled={activeSheet.selectedCodes.length >= 6 && !activeSheet.selectedCodes.includes(entity.code)}><i/><span>{entity.name}<small>{entity.code}</small></span><b>{activeSheet.selectedCodes.includes(entity.code) ? '−' : '+'}</b></button>)}</div>
          <div className="fas-presets"><span>ENTITY COMPARISONS · {activeSheet.selectedCodes.length}/6</span><button onClick={() => setEntityPreset(['OWID_WRL', 'USA', 'BRA', 'AUS'])}>WORLD &amp; LARGE COUNTRIES</button><button onClick={setTopEntities}>TOP BURN AREA · {activeSheet.year}</button><button onClick={() => setEntityPreset([])}>CLEAR</button></div>
        </>}
        <div className="fas-source-note"><span>ARCHIVE COVERAGE</span><p>52 weekly records · {yearKeys.length} years · {entities.length} entities</p><small>Missing source values remain blank.</small></div>
      </aside>
      <section className="cas-workbench fas-workbench">
        <div className="cas-workbench-head"><div className="cas-tabs" role="tablist" aria-label="Analytics workspace"><button className={workspaceMode === 'worksheet' ? 'active' : ''} onClick={() => setWorkspaceMode('worksheet')}>WORKSHEET</button><button className={workspaceMode === 'dashboard' ? 'active' : ''} onClick={() => { if (!dashboards.length) createDashboard(); else setWorkspaceMode('dashboard') }}>DASHBOARD</button></div><div className="cas-actions"><button onClick={addWorksheet}>＋ NEW WORKSHEET</button><button onClick={createDashboard}>＋ NEW DASHBOARD</button></div></div>
        {workspaceMode === 'worksheet' && <>
          <div className="cas-sheet-register"><div className="cas-sheet-tabs" role="tablist" aria-label="Fire worksheets">{worksheets.map((sheet, index) => <button key={sheet.id} className={sheet.id === activeSheet.id ? 'active' : ''} onClick={() => { setActiveSheetId(sheet.id); setRename(false) }}><span>{String(index + 1).padStart(2, '0')}</span>{sheet.name}</button>)}</div><div className="cas-sheet-edit">{rename ? <input autoFocus aria-label="Worksheet name" value={activeSheet.name} onChange={(event) => updateSheet('name', event.target.value)} onBlur={() => setRename(false)} onKeyDown={(event) => { if (event.key === 'Enter') setRename(false) }}/> : <button onClick={() => setRename(true)}>✎ RENAME</button>}<button disabled={worksheets.length < 2} onClick={deleteWorksheet}>⌫ DELETE</button></div></div>
          <div className="fas-controlbar"><label><span>MEASURE</span><select value={activeSheet.measure} onChange={(event) => updateSheet('measure', event.target.value as Measure)}><option value="cumulative">Cumulative area · hectares</option><option value="weekly">Weekly added area · hectares</option><option value="share">Share of final value · %</option></select></label><label><span>CHART TYPE</span><select value={activeSheet.chart} onChange={(event) => updateSheet('chart', event.target.value as ChartKind)}><option value="line">Line comparison</option><option value="area">Filled area</option><option value="bar">Grouped bars</option><option value="heatmap">Weekly heatmap</option></select></label><label><span>FIRST WEEK</span><select value={activeSheet.startWeek} onChange={(event) => updateSheet('startWeek', Math.min(Number(event.target.value), activeSheet.endWeek))}>{Array.from({ length: 52 }, (_, index) => index + 1).map((week) => <option key={week} value={week}>Week {week}</option>)}</select></label><label><span>LAST WEEK</span><select value={activeSheet.endWeek} onChange={(event) => updateSheet('endWeek', Math.max(Number(event.target.value), activeSheet.startWeek))}>{Array.from({ length: 52 }, (_, index) => index + 1).map((week) => <option key={week} value={week}>Week {week}</option>)}</select></label><label><span>TABLE ROWS</span><select value={activeSheet.topN} onChange={(event) => updateSheet('topN', Number(event.target.value))}><option value={10}>10 weeks</option><option value={26}>26 weeks</option><option value={52}>52 weeks</option></select></label></div>
          {activeSheet.mode === 'playback' && <section className="fas-playback" aria-label="Year by year wildfire playback"><div className="fas-playback-top"><div><span>ANNUAL FIRE-SEASON PLAYBACK</span><strong>{playbackYear}</strong><small>{entityByCode.get(activeSheet.entityCode) || activeSheet.entityCode} · {yearKeys.length ? `${yearKeys[0]}—${yearKeys.at(-1)}` : 'archive'}</small></div><div className="fas-playback-actions"><button aria-label="Previous year" onClick={() => { setPlaying(false); stepPlayback(-1) }}>‹</button><button className="fas-play-toggle" onClick={() => setPlaying((value) => !value)}>{playing ? 'Ⅱ  PAUSE' : '▶  PLAY'}</button><button aria-label="Next year" onClick={() => { setPlaying(false); stepPlayback(1) }}>›</button></div></div><input aria-label="Select wildfire data year" type="range" min="0" max={Math.max(0, yearKeys.length - 1)} step="1" value={Math.max(0, yearKeys.indexOf(playbackYear))} onChange={(event) => { setPlaying(false); setPlaybackYear(yearKeys[Number(event.target.value)] || playbackYear) }}/><div className="fas-playback-scale"><span>{yearKeys[0]}</span><span>{playing ? 'PLAYING · 1.1 SEC / YEAR' : 'DRAG TO SCRUB · PLAY TO ADVANCE'}</span><span>{yearKeys.at(-1)}</span></div></section>}
          <div className="fas-kpis"><Kpi label={`CUMULATIVE AREA · ${primaryYear}`} value={short(lastValue)} unit=" ha" caption={`${entityByCode.get(primaryCode) || primaryCode} · last available selected week`} tone="ember"/><Kpi label="PEAK WEEKLY AREA ADDED" value={short(peakIncrement)} unit=" ha" caption={peakWeek == null ? 'No weekly values in selected window' : `Largest weekly increase · week ${peakWeek}`} tone="amber"/><Kpi label="SELECTED SERIES" value={String(selectedSeries.length)} caption={activeSheet.mode === 'years' ? 'Season years for one entity' : activeSheet.mode === 'playback' ? 'Single year in playback' : `Entities in ${activeSheet.year}`} tone="violet"/><Kpi label="WEEK WINDOW" value={`${activeSheet.startWeek}–${activeSheet.endWeek}`} caption={`${weeks.length} source weeks displayed`} tone="blue"/></div>
          <section className="fas-chart-panel"><header><div><span>WEEKLY BURNED AREA / {activeSheet.mode === 'entities' ? activeSheet.year : entityByCode.get(activeSheet.entityCode) || activeSheet.entityCode}</span><h2>{activeSheet.mode === 'years' ? 'Compare seasonal burn curves' : activeSheet.mode === 'playback' ? `Weekly burn curve · ${playbackYear}` : 'Compare entities through the season'}</h2></div><div className="fas-chart-info">{activeSheet.measure === 'cumulative' ? 'CUMULATIVE · ha' : activeSheet.measure === 'weekly' ? 'WEEKLY INCREASE · ha' : 'NORMALIZED · %'}</div></header><div className="fas-chart-stage"><FireChart series={selectedSeries} weeks={weeks} kind={activeSheet.chart} measure={activeSheet.measure} hidden={activeSheet.hiddenSeries} onToggle={(key) => updateSheet('hiddenSeries', activeSheet.hiddenSeries.includes(key) ? activeSheet.hiddenSeries.filter((item) => item !== key) : [...activeSheet.hiddenSeries, key])}/></div><div className="fas-chart-foot"><span>HOVER MARKS FOR EXACT VALUES</span><span>{activeSheet.startWeek === 1 && activeSheet.endWeek === 52 ? 'FULL SEASON · 52 WEEKS' : `WEEK WINDOW · ${activeSheet.startWeek}–${activeSheet.endWeek}`}</span></div></section>
          <FireTable weeks={weeks.slice(0, activeSheet.topN)} series={tableSeries} measure={activeSheet.measure}/>
          <div className="fas-method"><span>DATA &amp; INTERPRETATION</span><p>Cumulative area burnt by wildfires by week, sourced from the supplied Our World in Data export. Values are hectares; week numbers represent weeks from the start of the calendar year. The latest year can be partial, and missing values are shown as gaps. Weekly added area is calculated from adjacent cumulative records.</p></div>
        </>}
        {workspaceMode === 'dashboard' && <section className="cas-dashboard-view fas-dashboard"><div className="cas-dashboard-tabs">{dashboards.map((dashboard) => <button key={dashboard.id} className={dashboard.id === activeDashboard?.id ? 'active' : ''} onClick={() => setActiveDashboardId(dashboard.id)}>{dashboard.name}</button>)}</div>{activeDashboard && <><header><div><span>COMPOSITE FIRE-SEASON WORKSPACE</span><input aria-label="Dashboard name" value={activeDashboard.name} onChange={(event) => setDashboards((current) => current.map((dashboard) => dashboard.id === activeDashboard.id ? { ...dashboard, name: event.target.value } : dashboard))}/></div><button disabled={activeDashboard.sheetIds.includes(activeSheet.id)} onClick={addToDashboard}>＋ ADD ACTIVE WORKSHEET</button></header><div className="fas-dashboard-grid">{activeDashboard.sheetIds.map((id) => { const sheet = worksheets.find((item) => item.id === id); if (!sheet) return null; const codes = sheet.mode === 'years' ? [sheet.entityCode] : sheet.selectedCodes; const ids = sheet.mode === 'years' ? sheet.years : sheet.selectedCodes; const series = ids.map((identifier, index) => { const code = sheet.mode === 'years' ? sheet.entityCode : identifier; const year = sheet.mode === 'years' ? identifier : sheet.year; return { key: identifier, label: sheet.mode === 'years' ? identifier : entityByCode.get(identifier) || identifier, color: COLORS[index % COLORS.length], values: Array.from({ length: sheet.endWeek - sheet.startWeek + 1 }, (_, i) => measuredValue(rowLookup, code, year, sheet.startWeek + i, sheet.measure)) } }); return <article key={id}><header><button onClick={() => { setActiveSheetId(id); setWorkspaceMode('worksheet') }}>{sheet.name} ↗</button><button onClick={() => setDashboards((current) => current.map((dashboard) => dashboard.id === activeDashboard.id ? { ...dashboard, sheetIds: dashboard.sheetIds.filter((sheetId) => sheetId !== id) } : dashboard))}>REMOVE</button></header><p>{sheet.mode === 'years' ? entityByCode.get(codes[0]) : sheet.year} · {sheet.measure} · {sheet.chart}</p><FireChart series={series} weeks={Array.from({ length: sheet.endWeek - sheet.startWeek + 1 }, (_, i) => sheet.startWeek + i)} kind={sheet.chart} measure={sheet.measure} hidden={sheet.hiddenSeries} onToggle={(key) => updateById(id, 'hiddenSeries', sheet.hiddenSeries.includes(key) ? sheet.hiddenSeries.filter((item) => item !== key) : [...sheet.hiddenSeries, key])}/></article>})}{!activeDashboard.sheetIds.length && <div className="cas-dashboard-empty"><span>NO VIEWS REGISTERED</span><p>Create and configure a worksheet, then add it to this dashboard.</p></div>}</div></>}</section>}
      </section>
    </div>}
    {archive && <footer className="cas-footer fas-footer"><span>DATA · GWIS / OUR WORLD IN DATA · 2012–2026</span><span>WEEKLY BURN AREA · HECTARES</span><span>EARTH OS / ANALYTICS STUDIO</span></footer>}
  </main>
}
