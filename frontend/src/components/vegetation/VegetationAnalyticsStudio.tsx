import { useEffect, useMemo, useState } from 'react'
import {
  buildVegetationAnalyticsIndex,
  loadVegetationAnalyticsArchive,
  selectVegetationComparisonSeries,
  selectVegetationComparisonTable,
  vegetationAnalyticsValue,
} from './vegetationData'
import type { VegetationAnalyticsIndex, VegetationAnalyticsMeasure } from './vegetationData'
import './VegetationAnalyticsStudio.css'

type ChartKind = 'line' | 'area' | 'bar' | 'ranking'
type Worksheet = { id: string; name: string; entityIds: string[]; measure: VegetationAnalyticsMeasure; chart: ChartKind; startYear: number; endYear: number; hiddenEntityIds: string[]; span: 1 | 2 }
type Dashboard = { id: string; name: string; sheetIds: string[] }
const COLORS = ['#75a8ff', '#65c9ab', '#d6a66d', '#a897e8', '#66c2d3', '#df7f79', '#abc879', '#ca82a8']
const EMPTY_VEGETATION_ENTITIES: VegetationAnalyticsIndex['entities'] = []
const MEASURES: Array<{ id: VegetationAnalyticsMeasure; label: string }> = [
  { id: 'hectares', label: 'Annual deforestation' },
  { id: 'share_of_world', label: 'Share of world total' },
  { id: 'one_year_change', label: 'One-year change' },
]
const makeId = () => `veg-sheet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
const initial = (years: number[]): Worksheet => ({ id: 'veg-sheet-initial', name: 'Forest change comparison', entityIds: ['BRA', 'IDN'], measure: 'hectares', chart: 'line', startYear: years[0] ?? 2001, endYear: years.at(-1) ?? 2023, hiddenEntityIds: [], span: 2 })

function fmt(value: number | null | undefined, measure: VegetationAnalyticsMeasure, compact = false) {
  if (value == null || !Number.isFinite(value)) return '—'
  if (measure !== 'hectares') return `${value.toLocaleString(undefined, { maximumFractionDigits: Math.abs(value) < 1 ? 2 : 1 })}%`
  if (compact) return `${new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 }).format(value)} ha`
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ha`
}

function VegChart({ index, sheet, hoveredYear, onYear, onEntity }: { index: VegetationAnalyticsIndex; sheet: Worksheet; hoveredYear: number | null; onYear: (year: number) => void; onEntity: (id: string) => void }) {
  const series = useMemo(() => selectVegetationComparisonSeries(index, sheet.entityIds.filter((id) => !sheet.hiddenEntityIds.includes(id)), sheet.startYear, sheet.endYear, sheet.measure), [index, sheet.entityIds, sheet.hiddenEntityIds, sheet.startYear, sheet.endYear, sheet.measure])
  const width = 1040
  const height = 440
  const pad = { left: 100, right: 32, top: 30, bottom: 52 }
  const all = series.flatMap((line) => line.values.map((point) => point.value).filter((value): value is number => value != null && Number.isFinite(value)))
  if (!all.length) return <div className="vas-empty"><strong>NO VALID OBSERVATIONS</strong><p>Choose another range or entity. Missing years remain gaps.</p></div>
  const min = Math.min(0, ...all)
  const max = Math.max(0, ...all)
  const spread = Math.max(1e-12, max - min)
  const low = min < 0 ? min - spread * .1 : 0
  const high = max + spread * .1 || 1
  const x = (year: number) => pad.left + (year - sheet.startYear) / Math.max(1, sheet.endYear - sheet.startYear) * (width - pad.left - pad.right)
  const y = (value: number) => pad.top + (high - value) / (high - low || 1) * (height - pad.top - pad.bottom)
  const ticks = Array.from({ length: 5 }, (_, i) => high - (high - low) * i / 4)
  const labelYears = [...new Set([sheet.startYear, Math.round((sheet.startYear + sheet.endYear) / 2), sheet.endYear])]
  const segmentsFor = (points: Array<{ year: number; value: number | null }>) => {
    const segments: Array<Array<{ year: number; value: number }>> = []
    for (const point of points) {
      if (point.value == null) { if (segments.at(-1)?.length) segments.push([]); continue }
      if (!segments.length || !segments.at(-1)!.length) segments.push([])
      segments.at(-1)!.push({ year: point.year, value: point.value })
    }
    return segments.filter((segment) => segment.length)
  }

  if (sheet.chart === 'ranking') {
    const ranked = index.entities.map((entity) => ({ entity, value: vegetationAnalyticsValue(index, entity.id, sheet.endYear, sheet.measure) }))
      .filter((entry) => entry.value != null).sort((a, b) => b.value! - a.value!).slice(0, 20)
    const maximum = Math.max(1, ...ranked.map((entry) => entry.value ?? 0))
    return <div className="vas-ranking">{ranked.map(({ entity, value }, i) => <button key={entity.id} className="vas-rank-row" onClick={() => onEntity(entity.id)}><span>{String(i + 1).padStart(2, '0')}</span><strong>{entity.name}</strong><i><b style={{ width: `${Math.max(0, value! / maximum * 100)}%`, background: COLORS[i % COLORS.length] }} /></i><em>{fmt(value, sheet.measure, true)}</em></button>)}</div>
  }

  return <svg className="vas-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${MEASURES.find((item) => item.id === sheet.measure)?.label} comparison from ${sheet.startYear} to ${sheet.endYear}`}>
    {ticks.map((tick, i) => <g key={i}><line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="vas-grid-line" /><text x={pad.left - 12} y={y(tick) + 4} textAnchor="end" className="vas-axis-label">{fmt(tick, sheet.measure, true)}</text></g>)}
    {labelYears.map((year) => <text key={year} x={x(year)} y={height - 17} textAnchor="middle" className="vas-axis-label">{year}</text>)}
    {sheet.chart === 'bar' ? series.flatMap((line, lineIndex) => line.values.map((point) => {
      if (point.value == null) return null
      const yearCount = Math.max(1, sheet.endYear - sheet.startYear + 1)
      const groupWidth = (width - pad.left - pad.right) / yearCount
      const barWidth = Math.max(1, Math.min(13, groupWidth * .78 / series.length))
      const start = x(point.year) - groupWidth / 2 + lineIndex * barWidth + Math.max(0, (groupWidth - barWidth * series.length) / 2)
      const yValue = y(point.value)
      const yZero = y(0)
      return <rect key={`${line.id}-${point.year}`} x={start} y={Math.min(yValue, yZero)} width={barWidth} height={Math.max(1, Math.abs(yZero - yValue))} fill={COLORS[lineIndex % COLORS.length]} opacity={hoveredYear == null || hoveredYear === point.year ? .88 : .3} onMouseEnter={() => { onYear(point.year); onEntity(line.id) }}><title>{`${line.name} · ${point.year} · ${fmt(point.value, sheet.measure)}`}</title></rect>
    })) : series.map((line, lineIndex) => segmentsFor(line.values).map((segment, segmentIndex) => {
      const path = segment.map((point, i) => `${i ? 'L' : 'M'}${x(point.year).toFixed(2)},${y(point.value).toFixed(2)}`).join(' ')
      const area = sheet.chart === 'area' && segment.length > 1 ? `${path} L${x(segment.at(-1)!.year)},${y(0)} L${x(segment[0].year)},${y(0)} Z` : ''
      return <g key={`${line.id}-${segmentIndex}`}>
        {area && <path d={area} fill={COLORS[lineIndex % COLORS.length]} opacity=".12" />}
        <path d={path} fill="none" stroke={COLORS[lineIndex % COLORS.length]} strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
        {segment.map((point) => <circle key={point.year} cx={x(point.year)} cy={y(point.value)} r={hoveredYear === point.year ? 4.5 : segment.length < 40 ? 2.7 : 1.8} fill={COLORS[lineIndex % COLORS.length]} stroke="#0b121b" strokeWidth="1.2" onMouseEnter={() => { onYear(point.year); onEntity(line.id) }}><title>{`${line.name} · ${point.year} · ${fmt(point.value, sheet.measure)}`}</title></circle>)}
      </g>
    }))}
    {hoveredYear != null && hoveredYear >= sheet.startYear && hoveredYear <= sheet.endYear && <line x1={x(hoveredYear)} x2={x(hoveredYear)} y1={pad.top} y2={height - pad.bottom} className="vas-hover-line" />}
  </svg>
}

function VegTable({ index, entityIds, year, hoveredEntity, onEntity }: { index: VegetationAnalyticsIndex; entityIds: string[]; year: number; hoveredEntity: string | null; onEntity: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'hectares' | 'share' | 'change'>('hectares')
  const rows = useMemo(() => {
    const ids = entityIds.length ? entityIds : index.entities.filter((item) => item.isCountry).map((item) => item.id)
    return selectVegetationComparisonTable(index, ids, year).filter((row) => `${row.name} ${row.code}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity))
  }, [index, entityIds, year, query, sort])
  return <section className="cas-table-section"><header><div><span>DATA EXPLORER</span><h3>Forest-change table</h3></div><label><span>SEARCH</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or code" /></label></header><div className="cas-table-scroll"><table><thead><tr><th>ENTITY</th><th>CODE</th>{([{ id: 'hectares', label: 'DEFORESTATION · HA' }, { id: 'share', label: 'WORLD SHARE' }, { id: 'change', label: '1Y CHANGE' }] as const).map((column) => <th key={column.id}><button onClick={() => setSort(column.id)}>{column.label} ↕</button></th>)}</tr></thead><tbody>{rows.map((row) => <tr key={row.id} className={hoveredEntity === row.id ? 'is-linked' : ''} onMouseEnter={() => onEntity(row.id)}><td>{row.name}</td><td className="cas-code">{row.code}</td><td>{fmt(row.hectares, 'hectares')}</td><td>{fmt(row.share, 'share_of_world')}</td><td>{fmt(row.change, 'one_year_change')}</td></tr>)}{!rows.length && <tr><td colSpan={5} className="cas-no-rows">No valid observations for this selection.</td></tr>}</tbody></table></div><footer>Reference {year} · unreported years remain blank · supplied archive values</footer></section>
}

export default function VegetationAnalyticsStudio({ onClose, onChangeLayer }: { onClose: () => void; onChangeLayer: () => void }) {
  const [index, setIndex] = useState<VegetationAnalyticsIndex | null>(null)
  const [error, setError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [sheets, setSheets] = useState<Worksheet[]>([])
  const [activeSheetId, setActiveSheetId] = useState('veg-sheet-initial')
  const [search, setSearch] = useState('')
  const [hoveredYear, setHoveredYear] = useState<number | null>(null)
  const [hoveredEntity, setHoveredEntity] = useState<string | null>(null)
  const [focusCanvas, setFocusCanvas] = useState(false)
  const [dashboards, setDashboards] = useState<Dashboard[]>([])
  const [activeDashboardId, setActiveDashboardId] = useState('')
  const [mode, setMode] = useState<'worksheet' | 'dashboard'>('worksheet')
  const [renameSheet, setRenameSheet] = useState(false)

  useEffect(() => {
    let alive = true
    void loadVegetationAnalyticsArchive().then((data) => {
      if (!alive) return
      const validated = buildVegetationAnalyticsIndex(data)
      setIndex(validated)
      setSheets((current) => current.length ? current.map((sheet) => ({ ...sheet, entityIds: sheet.entityIds.filter((id) => validated.byId.has(id)) })) : [initial(validated.years)])
    }).catch((cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : 'Unable to load the supplied forest-change archive.') })
    return () => { alive = false }
  }, [reloadToken])

  const sheet = sheets.find((item) => item.id === activeSheetId) ?? sheets[0]
  const currentIds = sheet?.entityIds ?? []
  const entities = index?.entities ?? EMPTY_VEGETATION_ENTITIES
  const matches = useMemo(() => entities.filter((item) => `${item.name} ${item.code}`.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 10), [entities, search])
  const dashboardsForUse = dashboards.find((item) => item.id === activeDashboardId) ?? dashboards[0]
  const updateSheet = <K extends keyof Worksheet,>(key: K, value: Worksheet[K]) => setSheets((current) => current.map((item) => item.id === sheet?.id ? { ...item, [key]: value } : item))
  const selectEntity = (id: string) => {
    if (!sheet) return
    const next = currentIds.includes(id) ? currentIds.filter((item) => item !== id) : currentIds.length < 8 ? [...currentIds, id] : currentIds
    setSheets((current) => current.map((item) => item.id === sheet.id ? { ...item, entityIds: next, hiddenEntityIds: item.hiddenEntityIds.filter((hidden) => next.includes(hidden)) } : item))
  }
  const addSheet = () => {
    if (!sheet) return
    const id = makeId()
    setSheets((current) => [...current, { ...sheet, id, name: `Worksheet ${current.length + 1}`, hiddenEntityIds: [...sheet.hiddenEntityIds] }])
    setActiveSheetId(id)
    setMode('worksheet')
  }
  const newDashboard = () => {
    const id = makeId()
    setDashboards((current) => [...current, { id, name: `Dashboard ${current.length + 1}`, sheetIds: [] }])
    setActiveDashboardId(id)
    setMode('dashboard')
  }
  const addActiveSheet = () => {
    if (!dashboardsForUse || !sheet || dashboardsForUse.sheetIds.includes(sheet.id)) return
    setDashboards((current) => current.map((item) => item.id === dashboardsForUse.id ? { ...item, sheetIds: [...item.sheetIds, sheet.id] } : item))
  }
  const deleteSheet = () => {
    if (!sheet || sheets.length < 2) return
    const next = sheets.filter((item) => item.id !== sheet.id)
    setSheets(next)
    setActiveSheetId(next[0].id)
    setDashboards((current) => current.map((item) => ({ ...item, sheetIds: item.sheetIds.filter((id) => id !== sheet.id) })))
  }
  const reorder = (indexA: number, indexB: number) => setDashboards((current) => current.map((dashboard) => {
    if (dashboard.id !== dashboardsForUse?.id) return dashboard
    const sheetIds = [...dashboard.sheetIds]
    const [entry] = sheetIds.splice(indexA, 1)
    sheetIds.splice(indexB, 0, entry)
    return { ...dashboard, sheetIds }
  }))

  return <main className={`carbon-analytics-studio vegetation-analytics-studio${focusCanvas ? ' is-focused' : ''}`} aria-label="Vegetation comparative intelligence">
    <header className="cas-header"><div className="cas-brand"><span className="cas-brand-glyph">♣</span><div><small>EARTH OS / INTELLIGENCE STUDIO</small><h1>Vegetation <b>forest change intelligence</b></h1></div></div><div className="cas-source-stamp"><i /> ARCHIVE <strong>2001–2023</strong></div><button className="cas-back-to-layers" onClick={() => { setFocusCanvas(false); onChangeLayer() }}>← <span>CHANGE LAYER</span></button><button className="cas-focus-toggle" onClick={() => setFocusCanvas(true)} aria-label="Hide workspace bars and expand the analysis canvas">⌗ <span>FOCUS CANVAS</span></button><button className="cas-close" onClick={onClose}><span>←</span> RETURN TO GLOBE</button></header>
    {focusCanvas && <div className="cas-focus-dock"><button onClick={() => setFocusCanvas(false)}>☷ <span>SHOW PANELS</span></button><button onClick={onClose}>← <span>EXIT STUDIO</span></button></div>}
    <div className="cas-body">
      <aside className="cas-explorer vas-explorer"><div className="cas-panel-heading"><span>02 / VEGETATION REGISTER</span><small>{index ? `${index.entities.length} VALID IDS` : 'LOADING SOURCE'}</small></div>
        {error ? <div className="cas-load-error"><span>ARCHIVE UNAVAILABLE</span><p>{error}</p><button onClick={() => { setIndex(null); setError(''); setReloadToken((token) => token + 1) }}>RETRY SOURCE</button></div> : !index ? <p className="cas-status">Loading supplied forest-change archive…</p> : <>
          <p className="vas-source-note">One source indicator: annual modeled deforestation area. Agricultural and plantation categories are not separate fields in this archive.</p>
          <label className="cas-search"><span>SEARCH COUNTRY OR REGION</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or entity code" /></label>
          <div className="cas-entity-results" role="listbox" aria-label="Countries and regions">{matches.map((entity) => <button key={entity.id} role="option" aria-selected={currentIds.includes(entity.id)} onClick={() => selectEntity(entity.id)}><i className={`cas-entity-mark ${entity.isCountry ? 'country' : 'region'}`} /><span>{entity.name}<small>{entity.code} · {entity.isCountry ? 'COUNTRY / ENTITY' : 'AGGREGATE'} · {entity.startYear}—{entity.endYear}</small></span><b>{currentIds.includes(entity.id) ? '−' : '+'}</b></button>)}{!matches.length && <p>No coded entities match this search.</p>}</div>
          <div className="cas-selected-entities"><span>IN COMPARISON · {currentIds.length}/8</span></div>
          <div className="cas-presets"><span>COMPARISON PRESETS</span><button onClick={() => updateSheet('entityIds', ['BRA', 'IDN'])}>BRAZIL / INDONESIA</button><button onClick={() => updateSheet('entityIds', ['BRA', 'COD'])}>BRAZIL / DR CONGO</button><button onClick={() => updateSheet('entityIds', ['IDN', 'OWID_WRL'])}>INDONESIA / WORLD</button><button onClick={() => updateSheet('entityIds', ['IND', 'OWID_WRL'])}>INDIA / WORLD</button></div>
          <div className="cas-archive-quality"><span>ARCHIVE VALIDATION</span><p>{index.dataCount.toLocaleString()} records · {index.entities.length} coded entities</p><p>{index.excludedCount} rows excluded for invalid or missing identifiers / values</p><small>Supplied source · {index.years[0]}–{index.years.at(-1)} · hectares</small></div>
        </>}
      </aside>
      <section className="cas-workbench">
        <div className="cas-workbench-head"><div className="cas-tabs" role="tablist" aria-label="Studio view"><button className={mode === 'worksheet' ? 'active' : ''} role="tab" aria-selected={mode === 'worksheet'} onClick={() => setMode('worksheet')}>WORKSHEET</button><button className={mode === 'dashboard' ? 'active' : ''} role="tab" aria-selected={mode === 'dashboard'} onClick={() => { if (!dashboards.length) newDashboard(); else setMode('dashboard') }}>DASHBOARD</button></div><div className="cas-actions"><button onClick={addSheet}>＋ NEW WORKSHEET</button><button onClick={newDashboard}>＋ NEW DASHBOARD</button></div></div>
        {mode === 'worksheet' && sheet && index && <>
          <div className="cas-sheet-register"><div className="cas-sheet-tabs" role="tablist" aria-label="Worksheets">{sheets.map((item, i) => <button key={item.id} className={item.id === sheet.id ? 'active' : ''} role="tab" aria-selected={item.id === sheet.id} onClick={() => { setActiveSheetId(item.id); setRenameSheet(false) }}><span>{String(i + 1).padStart(2, '0')}</span>{item.name}</button>)}</div><div className="cas-sheet-edit">{renameSheet ? <input autoFocus aria-label="Worksheet name" value={sheet.name} onChange={(event) => updateSheet('name', event.target.value)} onBlur={() => setRenameSheet(false)} onKeyDown={(event) => { if (event.key === 'Enter') setRenameSheet(false) }} /> : <button title="Rename active worksheet" onClick={() => setRenameSheet(true)}>✎ RENAME</button>}<button disabled={sheets.length < 2} title="Delete worksheet" onClick={deleteSheet}>⌫ DELETE</button></div></div>
          <div className="cas-time-controls"><label><span>START YEAR</span><input type="number" min={index.years[0]} max={sheet.endYear} value={sheet.startYear} onChange={(event) => updateSheet('startYear', Math.min(Number(event.target.value), sheet.endYear))} /></label><div className="cas-range-track"><i style={{ left: `${(sheet.startYear - index.years[0]) / Math.max(1, index.years.at(-1)! - index.years[0]) * 100}%`, right: `${(index.years.at(-1)! - sheet.endYear) / Math.max(1, index.years.at(-1)! - index.years[0]) * 100}%` }} /></div><label><span>END YEAR</span><input type="number" min={sheet.startYear} max={index.years.at(-1)} value={sheet.endYear} onChange={(event) => updateSheet('endYear', Math.max(Number(event.target.value), sheet.startYear))} /></label><span className="cas-reference">SOURCE PERIOD · 2001–2023</span></div>
          <div className="cas-context-strip"><span className="cas-context-label">ACTIVE SELECTIONS</span>{currentIds.map((id, i) => <button className="cas-context-chip" key={id} onClick={() => selectEntity(id)} aria-label={`Remove ${index.byId.get(id)?.name ?? id} from comparison`}><i style={{ background: COLORS[i % COLORS.length] }} />{index.byId.get(id)?.name ?? id}<b>×</b></button>)}<button className="cas-context-chip" onClick={() => updateSheet('measure', 'hectares')}><i className="cas-chip-mark measure" />{MEASURES.find((item) => item.id === sheet.measure)?.label}<b>×</b></button><button className="cas-context-chip" onClick={() => { updateSheet('startYear', index.years[0]); updateSheet('endYear', index.years.at(-1)!) }}><i className="cas-chip-mark range" />{sheet.startYear}–{sheet.endYear}<b>×</b></button></div>
          <div className="vas-chart-panel"><div className="vas-chart-toolbar"><label><span>MEASURE</span><select aria-label="Deforestation measure" value={sheet.measure} onChange={(event) => updateSheet('measure', event.target.value as VegetationAnalyticsMeasure)}>{MEASURES.map((measure) => <option key={measure.id} value={measure.id}>{measure.label}</option>)}</select></label><label><span>MARK TYPE</span><select aria-label="Chart type" value={sheet.chart} onChange={(event) => updateSheet('chart', event.target.value as ChartKind)}><option value="line">Line</option><option value="area">Area</option><option value="bar">Bars</option><option value="ranking">Ranking</option></select></label></div><div className="vas-chart-title"><div><h2>{MEASURES.find((item) => item.id === sheet.measure)?.label}</h2><p>{sheet.startYear}–{sheet.endYear} · {sheet.measure === 'hectares' ? 'hectares per year' : 'percent'}</p></div><span>{sheet.entityIds.length} SERIES</span></div><div className="vas-chart-wrap"><VegChart index={index} sheet={sheet} hoveredYear={hoveredYear} onYear={setHoveredYear} onEntity={(id) => { setHoveredEntity(id); if (!currentIds.includes(id)) selectEntity(id) }} /></div><div className="cas-legend">{sheet.entityIds.map((id, i) => <button key={id} className={sheet.hiddenEntityIds.includes(id) ? 'is-hidden' : ''} onClick={() => updateSheet('hiddenEntityIds', sheet.hiddenEntityIds.includes(id) ? sheet.hiddenEntityIds.filter((item) => item !== id) : [...sheet.hiddenEntityIds, id])} aria-pressed={!sheet.hiddenEntityIds.includes(id)}><i style={{ background: COLORS[i % COLORS.length] }} />{index.byId.get(id)?.name ?? id}<small>{index.byId.get(id)?.startYear}—{index.byId.get(id)?.endYear}</small></button>)}</div><div className="cas-chart-underbar"><span>ANNUAL DEFORESTATION · HECTARES · MISSING YEARS SHOWN AS GAPS</span><span>HOVER POINTS TO LINK YEAR & ENTITY</span></div></div>
          <VegTable index={index} entityIds={currentIds} year={hoveredYear ?? sheet.endYear} hoveredEntity={hoveredEntity} onEntity={setHoveredEntity} />
        </>}
        {mode === 'dashboard' && <section className="cas-dashboard-view"><div className="cas-dashboard-tabs">{dashboards.map((dashboard) => <button key={dashboard.id} className={dashboard.id === dashboardsForUse?.id ? 'active' : ''} onClick={() => setActiveDashboardId(dashboard.id)}>{dashboard.name}</button>)}</div>{dashboardsForUse && <><header><div><span>COMPOSITE WORKSPACE</span><input aria-label="Dashboard name" value={dashboardsForUse.name} onChange={(event) => setDashboards((current) => current.map((item) => item.id === dashboardsForUse.id ? { ...item, name: event.target.value } : item))} /></div><button onClick={addActiveSheet} disabled={!sheet || dashboardsForUse.sheetIds.includes(sheet.id)}>＋ ADD ACTIVE WORKSHEET</button></header><div className="cas-dashboard-grid">{dashboardsForUse.sheetIds.map((sheetId, position) => { const item = sheets.find((entry) => entry.id === sheetId); if (!item || !index) return null; return <article key={sheetId} className={`cas-dashboard-card span-${item.span}`}><header><button onClick={() => { setActiveSheetId(item.id); setMode('worksheet') }}>{item.name} ↗</button><div><button onClick={() => setSheets((current) => current.map((entry) => entry.id === item.id ? { ...entry, span: entry.span === 1 ? 2 : 1 } : entry))}>{item.span === 1 ? 'WIDE' : 'HALF'}</button><button disabled={position === 0} onClick={() => reorder(position, position - 1)}>↑</button><button disabled={position === dashboardsForUse.sheetIds.length - 1} onClick={() => reorder(position, position + 1)}>↓</button><button onClick={() => setDashboards((current) => current.map((entry) => entry.id === dashboardsForUse.id ? { ...entry, sheetIds: entry.sheetIds.filter((id) => id !== item.id) } : entry))}>×</button></div></header><div className="vas-dashboard-chart"><VegChart index={index} sheet={item} hoveredYear={hoveredYear} onYear={setHoveredYear} onEntity={setHoveredEntity} /></div></article> })}{!dashboardsForUse.sheetIds.length && <div className="cas-dashboard-empty"><span>NO VIEWS REGISTERED</span><p>Switch to a worksheet and add it to this dashboard.</p></div>}</div></>}</section>}
      </section>
    </div>
    <footer className="cas-footer"><span>DATA SOURCE · SUPPLIED DEFORESTATION ARCHIVE</span><span>EARTH OS / VEGETATION ANALYTICS</span><span>2001–2023 OBSERVED PERIOD</span></footer>
  </main>
}
