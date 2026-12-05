import { useEffect, useMemo, useState } from 'react'
import './WaterAnalyticsStudio.css'

type EntityType = 'global' | 'region' | 'country'
type MetricId = 'land' | 'population' | 'gdp' | 'agriculture' | 'urban' | 'wetland'
type ValueMode = 'share' | 'impact'
type ChartKind = 'line' | 'area' | 'bar'
type ImpactRow = { type: EntityType; code: string | null; name: string; [key: string]: unknown }
type Archive = { reference: string; source_file: string; scenarios: string[]; sheets: Record<string, ImpactRow[]> }
type Metric = { id: MetricId; sheet: string; title: string; unit: string; impacted: string; total: string; percent: string; compactUnit: string }
type Worksheet = { id: string; name: string; metricId: MetricId; scenario: string; scope: EntityType; selectedIds: string[]; hiddenIds: string[]; chart: ChartKind; valueMode: ValueMode; topN: number }
type Dashboard = { id: string; name: string; sheetIds: string[] }

const METRICS: Metric[] = [
  { id: 'land', sheet: 'Land', title: 'Coastal land', unit: 'km²', impacted: 'impacted_area_sq_km', total: 'country_area_sq_km', percent: 'pct_country_area_impacted', compactUnit: 'km²' },
  { id: 'population', sheet: 'Population', title: 'Population', unit: 'people', impacted: 'impacted_population', total: 'country_population', percent: 'pct_country_population_impacted', compactUnit: 'people' },
  { id: 'gdp', sheet: 'GDP', title: 'GDP exposure', unit: 'million USD', impacted: 'impacted_gdp_million_usd', total: 'total_gdp_million_usd', percent: 'pct_gdp_impacted', compactUnit: 'M USD' },
  { id: 'agriculture', sheet: 'Agriculture', title: 'Agriculture', unit: 'km²', impacted: 'impacted_agriculture_extent_sq_km', total: 'total_agriculture_area_sq_km', percent: 'pct_agriculture_area_impacted', compactUnit: 'km²' },
  { id: 'urban', sheet: 'UrbanExtent', title: 'Urban extent', unit: 'km²', impacted: 'impacted_urban_extent_sq_km', total: 'total_urban_area_sq_km', percent: 'pct_urban_extent_impacted', compactUnit: 'km²' },
  { id: 'wetland', sheet: 'Wetland', title: 'Wetlands', unit: 'km²', impacted: 'impacted_wetland_sq_km', total: 'total_wetland_area_sq_km', percent: 'pct_wetland_impacted', compactUnit: 'km²' },
]
const SCENARIO_KEYS = ['1m', '2m', '3m', '4m', '5m']
const PALETTE = ['#75a8ff', '#69d5b6', '#c3a2ff', '#e1a670', '#70cfe1', '#e47d91']
const metricFor = (id: MetricId) => METRICS.find((metric) => metric.id === id) || METRICS[1]
const entityId = (row: ImpactRow) => row.code || `${row.type}:${row.name}`
const getScenarioValue = (row: ImpactRow | undefined, field: string, scenario: string) => {
  const values = row?.[field]
  const value = values && typeof values === 'object' ? (values as Record<string, unknown>)[scenario] : null
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
const number = (value: number | null, digits = 1) => value == null ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: digits })
const compact = (value: number | null, suffix: string) => value == null ? '—' : `${new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 }).format(value)} ${suffix}`
const initialSheet = (): Worksheet => ({ id: 'slr-sheet-1', name: 'Coastal exposure comparison', metricId: 'population', scenario: '1m', scope: 'country', selectedIds: ['BGD', 'IND', 'IDN', 'VNM'], hiddenIds: [], chart: 'line', valueMode: 'share', topN: 10 })
const makeId = () => `slr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

function ExposureChart({ metric, rows, valueMode, kind, hiddenIds, onToggle }: { metric: Metric; rows: ImpactRow[]; valueMode: ValueMode; kind: ChartKind; hiddenIds: string[]; onToggle: (id: string) => void }) {
  const width = 1240
  const height = 520
  const pad = { left: 88, right: 34, top: 34, bottom: 54 }
  const field = valueMode === 'share' ? metric.percent : metric.impacted
  const shown = rows.filter((row) => !hiddenIds.includes(entityId(row)))
  const values = shown.flatMap((row) => SCENARIO_KEYS.map((scenario) => getScenarioValue(row, field, scenario))).filter((value): value is number => value != null)
  const max = Math.max(1, ...values)
  const x = (index: number) => pad.left + index / (SCENARIO_KEYS.length - 1) * (width - pad.left - pad.right)
  const y = (value: number) => height - pad.bottom - value / max * (height - pad.top - pad.bottom)
  const ticks = Array.from({ length: 5 }, (_, index) => max * (1 - index / 4))
  const unit = valueMode === 'share' ? '%' : metric.compactUnit
  if (!rows.length) return <div className="was-chart-empty">ADD COUNTRIES OR REGIONS TO BUILD A COMPARISON</div>
  return <>
    <svg className="was-slr-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${metric.title} ${valueMode} across sea-level scenarios`}>
      {ticks.map((tick, index) => <g key={index}><line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke="rgba(196,214,239,.13)" strokeDasharray="4 7"/><text x={pad.left - 14} y={y(tick) + 5} textAnchor="end">{compact(tick, unit)}</text></g>)}
      {SCENARIO_KEYS.map((scenario, index) => <g key={scenario}><line x1={x(index)} x2={x(index)} y1={pad.top} y2={height - pad.bottom} stroke="rgba(196,214,239,.045)"/><text x={x(index)} y={height - 17} textAnchor="middle">{scenario.replace('m', ' m')}</text></g>)}
      {kind === 'bar' ? shown.map((row, rowIndex) => SCENARIO_KEYS.map((scenario, scenarioIndex) => {
        const value = getScenarioValue(row, field, scenario)
        if (value == null) return null
        const groupWidth = Math.min(82, (width - pad.left - pad.right) / 5 * .58)
        const barWidth = Math.max(3, groupWidth / Math.max(1, shown.length))
        const barX = x(scenarioIndex) - groupWidth / 2 + rowIndex * barWidth
        return <g key={`${entityId(row)}-${scenario}`}><rect x={barX} y={y(value)} width={barWidth - 2} height={Math.max(1, height - pad.bottom - y(value))} rx="2" fill={PALETTE[rowIndex % PALETTE.length]} opacity=".84"><title>{row.name} · {scenario}: {number(value, 2)} {unit}</title></rect></g>
      })) : shown.map((row, rowIndex) => {
        const color = PALETTE[rowIndex % PALETTE.length]
        const points = SCENARIO_KEYS.map((scenario, index) => {
          const value = getScenarioValue(row, field, scenario)
          return value == null ? null : `${x(index)},${y(value)}`
        }).filter((point): point is string => point != null)
        if (!points.length) return null
        const firstX = points[0].split(',')[0]
        const lastX = points.at(-1)?.split(',')[0]
        return <g key={entityId(row)}>{kind === 'area' && points.length > 1 && <polygon points={`${firstX},${height - pad.bottom} ${points.join(' ')} ${lastX},${height - pad.bottom}`} fill={color} opacity=".09"/>}<polyline points={points.join(' ')} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>{points.map((point, index) => { const [cx, cy] = point.split(','); return <circle key={index} cx={cx} cy={cy} r="4.5" fill="#08111d" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke"/> })}</g>
      })}
    </svg>
    <div className="was-slr-legend">{rows.map((row, index) => <button key={entityId(row)} className={hiddenIds.includes(entityId(row)) ? 'is-hidden' : ''} onClick={() => onToggle(entityId(row))}><i style={{ background: PALETTE[index % PALETTE.length] }}/>{row.name}<b>{hiddenIds.includes(entityId(row)) ? '＋' : '−'}</b></button>)}</div>
  </>
}

function ExposureTable({ metric, rows, scenario, search, sortDirection, onSearch, onSort, onSelect }: { metric: Metric; rows: ImpactRow[]; scenario: string; search: string; sortDirection: 'high' | 'low'; onSearch: (value: string) => void; onSort: () => void; onSelect: (row: ImpactRow) => void }) {
  return <section className="was-slr-table"><header><div><span>DATA GRID / SCENARIO VALUES</span><h3>{metric.title} by geography</h3></div><div className="was-slr-table-tools"><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Filter table…" aria-label="Filter data table"/><button onClick={onSort}>SORT: {sortDirection === 'high' ? 'HIGH → LOW' : 'LOW → HIGH'}</button><small>Selected scenario: {scenario.replace('m', ' m')}</small></div></header><div className="was-slr-table-scroll"><table><thead><tr><th>GEOGRAPHY</th><th>CODE / TYPE</th>{SCENARIO_KEYS.map((key) => <th key={key}>{key.replace('m', ' M')} IMPACT</th>)}<th>{scenario.replace('m', ' M')} SHARE</th></tr></thead><tbody>{rows.map((row) => <tr key={entityId(row)} onClick={() => onSelect(row)}><td>{row.name}</td><td>{row.code || row.type.toUpperCase()}</td>{SCENARIO_KEYS.map((key) => <td key={key}>{compact(getScenarioValue(row, metric.impacted, key), metric.compactUnit)}</td>)}<td>{number(getScenarioValue(row, metric.percent, scenario), 2)}%</td></tr>)}{!rows.length && <tr><td colSpan={8}>No matching records in this view.</td></tr>}</tbody></table></div><footer>Reported archive values · blank or unavailable values are not inferred.</footer></section>
}

export default function WaterAnalyticsStudio({ onClose, onChangeLayer }: { onClose: () => void; onChangeLayer: () => void }) {
  const [archive, setArchive] = useState<Archive | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [worksheets, setWorksheets] = useState<Worksheet[]>([initialSheet()])
  const [activeSheetId, setActiveSheetId] = useState('slr-sheet-1')
  const [workspaceMode, setWorkspaceMode] = useState<'worksheet' | 'dashboard'>('worksheet')
  const [dashboards, setDashboards] = useState<Dashboard[]>([])
  const [activeDashboardId, setActiveDashboardId] = useState('')
  const [renameSheet, setRenameSheet] = useState(false)
  const [search, setSearch] = useState('')
  const [tableSearch, setTableSearch] = useState('')
  const [focused, setFocused] = useState(false)
  const [sortDirection, setSortDirection] = useState<'high' | 'low'>('high')

  useEffect(() => {
    let active = true
    setError('')
    fetch(`${import.meta.env.BASE_URL}data/water/slr-impacts_nov2010.json`)
      .then(async (response) => { if (!response.ok) throw new Error(`Archive request failed (${response.status})`); return response.json() as Promise<Archive> })
      .then((data) => { if (active) setArchive(data) })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load the supplied sea-level-rise archive.') })
    return () => { active = false }
  }, [reload])

  const activeSheet = worksheets.find((sheet) => sheet.id === activeSheetId) || worksheets[0]
  const activeDashboard = dashboards.find((dashboard) => dashboard.id === activeDashboardId) || dashboards[0]
  const metric = metricFor(activeSheet.metricId)
  const sheetRows = archive?.sheets[metric.sheet] || []
  const availableRows = sheetRows.filter((row) => row.type === activeSheet.scope)
  const matchingRows = availableRows.filter((row) => `${row.name} ${row.code || ''}`.toLowerCase().includes(search.trim().toLowerCase()))
  const selectedRows = activeSheet.selectedIds.map((id) => sheetRows.find((row) => entityId(row) === id)).filter((row): row is ImpactRow => Boolean(row))
  const visibleTableRows = useMemo(() => {
    const query = tableSearch.trim().toLowerCase()
    const field = activeSheet.valueMode === 'share' ? metric.percent : metric.impacted
    return [...availableRows].filter((row) => `${row.name} ${row.code || ''}`.toLowerCase().includes(query)).sort((a, b) => {
      const delta = (getScenarioValue(a, field, activeSheet.scenario) ?? -1) - (getScenarioValue(b, field, activeSheet.scenario) ?? -1)
      return sortDirection === 'high' ? -delta : delta
    }).slice(0, 40)
  }, [availableRows, tableSearch, activeSheet.valueMode, activeSheet.scenario, metric, sortDirection])
  const globalRow = sheetRows.find((row) => row.type === 'global')
  const worldImpact = getScenarioValue(globalRow, metric.impacted, activeSheet.scenario)
  const worldShare = getScenarioValue(globalRow, metric.percent, activeSheet.scenario)
  const peakEntity = [...availableRows].sort((a, b) => (getScenarioValue(b, metric.percent, activeSheet.scenario) ?? -1) - (getScenarioValue(a, metric.percent, activeSheet.scenario) ?? -1))[0]
  const updateSheet = <K extends keyof Worksheet,>(key: K, value: Worksheet[K]) => setWorksheets((current) => current.map((sheet) => sheet.id === activeSheet.id ? { ...sheet, [key]: value } : sheet))
  const toggleRow = (row: ImpactRow) => {
    const id = entityId(row)
    updateSheet('selectedIds', activeSheet.selectedIds.includes(id) ? activeSheet.selectedIds.filter((item) => item !== id) : activeSheet.selectedIds.length < 6 ? [...activeSheet.selectedIds, id] : activeSheet.selectedIds)
  }
  const setPreset = (ids: string[]) => updateSheet('selectedIds', ids.filter((id) => sheetRows.some((row) => entityId(row) === id)).slice(0, 6))
  const addWorksheet = () => {
    const id = makeId()
    const next = { ...activeSheet, id, name: `Worksheet ${worksheets.length + 1}`, selectedIds: [...activeSheet.selectedIds], hiddenIds: [...activeSheet.hiddenIds] }
    setWorksheets((current) => [...current, next]); setActiveSheetId(id); setWorkspaceMode('worksheet'); setRenameSheet(true)
  }
  const deleteWorksheet = () => {
    if (worksheets.length <= 1) return
    const next = worksheets.filter((sheet) => sheet.id !== activeSheet.id)
    setWorksheets(next); setActiveSheetId(next[0].id)
    setDashboards((current) => current.map((dashboard) => ({ ...dashboard, sheetIds: dashboard.sheetIds.filter((id) => id !== activeSheet.id) })))
  }
  const createDashboard = () => {
    const id = makeId()
    const dashboard = { id, name: `Dashboard ${dashboards.length + 1}`, sheetIds: [] }
    setDashboards((current) => [...current, dashboard]); setActiveDashboardId(id); setWorkspaceMode('dashboard')
  }
  const addActiveSheet = () => {
    if (!activeDashboard || activeDashboard.sheetIds.includes(activeSheet.id)) return
    setDashboards((current) => current.map((dashboard) => dashboard.id === activeDashboard.id ? { ...dashboard, sheetIds: [...dashboard.sheetIds, activeSheet.id] } : dashboard))
  }
  const updateSheetById = (sheetId: string, key: keyof Worksheet, value: unknown) => setWorksheets((current) => current.map((sheet) => sheet.id === sheetId ? { ...sheet, [key]: value } as Worksheet : sheet))

  return <main className={`carbon-analytics-studio water-analytics-studio was-slr-studio${focused ? ' is-focused' : ''}`} aria-label="Sea-level-rise impacts analytics">
    <header className="cas-header"><div className="cas-brand"><span className="cas-brand-glyph">≈</span><div><small>EARTH OS / INTELLIGENCE STUDIO</small><h1>Water &amp; Oceans <b>sea-level impact analysis</b></h1></div></div><div className="cas-source-stamp"><i className={error ? 'was-source-degraded' : ''}/> DATA ARCHIVE <strong>{archive ? 'NOV 2010 SCENARIOS' : error ? 'LOAD ERROR' : 'LOADING'}</strong></div><button className="cas-back-to-layers" onClick={onChangeLayer}>← <span>CHANGE LAYER</span></button><button className="cas-focus-toggle" onClick={() => setFocused(true)} aria-label="Expand the analysis canvas">⌗ <span>FOCUS CANVAS</span></button><button className="cas-close" onClick={onClose}><span>←</span> RETURN TO GLOBE</button></header>
    {focused && <div className="cas-focus-dock"><button onClick={() => setFocused(false)}>☷ <span>SHOW PANELS</span></button><button onClick={onClose}>← <span>EXIT STUDIO</span></button></div>}
    {error ? <section className="was-empty"><span>ARCHIVE UNAVAILABLE</span><h3>Couldn’t load the supplied dataset</h3><p>{error}</p><button onClick={() => setReload((token) => token + 1)}>RETRY ARCHIVE</button></section> : !archive ? <section className="was-empty"><span>READING SOURCE FILE</span><h3>Loading sea-level impact records</h3></section> : <div className="cas-body was-slr-body">
      <aside className="cas-explorer was-slr-explorer">
        <div className="cas-panel-heading"><span>01 / ENTITY REGISTER</span><small>{availableRows.length} {activeSheet.scope.toUpperCase()} RECORDS</small></div>
        <div className="was-slr-scope"><span>GEOGRAPHY SCOPE</span>{(['country', 'region', 'global'] as const).map((scope) => <button key={scope} className={activeSheet.scope === scope ? 'active' : ''} onClick={() => { updateSheet('scope', scope); updateSheet('selectedIds', []) }}>{scope === 'country' ? 'COUNTRIES' : scope === 'region' ? 'REGIONS' : 'GLOBAL'}</button>)}</div>
        <label className="cas-search"><span>SEARCH GEOGRAPHIES</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or code"/></label>
        <div className="was-slr-entity-list">{matchingRows.map((row) => <button key={entityId(row)} className={activeSheet.selectedIds.includes(entityId(row)) ? 'selected' : ''} onClick={() => toggleRow(row)} disabled={activeSheet.selectedIds.length >= 6 && !activeSheet.selectedIds.includes(entityId(row))}><i/><span>{row.name}<small>{row.code || row.type.toUpperCase()} · {activeSheet.selectedIds.includes(entityId(row)) ? 'IN COMPARISON' : 'ADD TO COMPARISON'}</small></span><b>{activeSheet.selectedIds.includes(entityId(row)) ? '−' : '+'}</b></button>)}{!matchingRows.length && <p>No geographies match.</p>}</div>
        <div className="was-slr-presets"><span>QUICK COMPARISONS</span><button onClick={() => setPreset(['BGD', 'IND', 'IDN', 'VNM'])}>SOUTH &amp; SOUTHEAST ASIA</button><button onClick={() => setPreset(['BHS', 'GUY', 'SUR', 'TWN'])}>COASTAL / ISLAND SET</button><button onClick={() => setPreset(availableRows.slice(0, 4).map(entityId))}>TOP SOURCE RECORDS</button><button onClick={() => updateSheet('selectedIds', [])}>CLEAR SELECTION</button></div>
        <div className="was-slr-archive"><span>ARCHIVE REGISTER</span><p>{sheetRows.length} records in this measure</p><p>{archive.scenarios.length} source scenarios · Nov 2010</p><small>Supplied JSON · source workbook metadata retained</small></div>
      </aside>
      <section className="cas-workbench was-slr-workbench">
        <div className="cas-workbench-head"><div className="cas-tabs" role="tablist" aria-label="Analytics workspace"><button className={workspaceMode === 'worksheet' ? 'active' : ''} onClick={() => setWorkspaceMode('worksheet')}>WORKSHEET</button><button className={workspaceMode === 'dashboard' ? 'active' : ''} onClick={() => { if (!dashboards.length) createDashboard(); else setWorkspaceMode('dashboard') }}>DASHBOARD</button></div><div className="cas-actions"><button onClick={addWorksheet}>＋ NEW WORKSHEET</button><button onClick={createDashboard}>＋ NEW DASHBOARD</button></div></div>
        {workspaceMode === 'worksheet' && <>
          <div className="cas-sheet-register"><div className="cas-sheet-tabs" role="tablist" aria-label="Worksheets">{worksheets.map((sheet, index) => <button key={sheet.id} className={sheet.id === activeSheet.id ? 'active' : ''} onClick={() => { setActiveSheetId(sheet.id); setRenameSheet(false) }}><span>{String(index + 1).padStart(2, '0')}</span>{sheet.name}</button>)}</div><div className="cas-sheet-edit">{renameSheet ? <input autoFocus aria-label="Worksheet name" value={activeSheet.name} onChange={(event) => updateSheet('name', event.target.value)} onBlur={() => setRenameSheet(false)} onKeyDown={(event) => { if (event.key === 'Enter') setRenameSheet(false) }}/> : <button onClick={() => setRenameSheet(true)}>✎ RENAME</button>}<button disabled={worksheets.length <= 1} onClick={deleteWorksheet}>⌫ DELETE</button></div></div>
          <div className="was-slr-controlbar"><label><span>IMPACT MEASURE</span><select value={activeSheet.metricId} onChange={(event) => updateSheet('metricId', event.target.value as MetricId)}>{METRICS.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label><label><span>SEA-LEVEL SCENARIO</span><select value={activeSheet.scenario} onChange={(event) => updateSheet('scenario', event.target.value)}>{SCENARIO_KEYS.map((key) => <option key={key} value={key}>{key.replace('m', ' metre')}</option>)}</select></label><label><span>CHART VALUE</span><select value={activeSheet.valueMode} onChange={(event) => updateSheet('valueMode', event.target.value as ValueMode)}><option value="share">Share of baseline (%)</option><option value="impact">Impact amount ({metric.unit})</option></select></label><label><span>CHART TYPE</span><select value={activeSheet.chart} onChange={(event) => updateSheet('chart', event.target.value as ChartKind)}><option value="line">Scenario line</option><option value="area">Filled area</option><option value="bar">Grouped bars</option></select></label><label><span>RANKING ROWS</span><select value={activeSheet.topN} onChange={(event) => updateSheet('topN', Number(event.target.value))}><option value={10}>Top 10</option><option value={20}>Top 20</option><option value={40}>Top 40</option></select></label></div>
          <div className="was-slr-context"><span>ACTIVE COMPARISON</span>{selectedRows.map((row, index) => <button key={entityId(row)} onClick={() => toggleRow(row)}><i style={{ background: PALETTE[index % PALETTE.length] }}/>{row.name}<b>×</b></button>)}{!selectedRows.length && <small>Choose a country or region in the entity register.</small>}</div>
          <div className="was-slr-kpis"><article><span>GLOBAL {metric.title.toUpperCase()} IMPACT</span><strong>{compact(worldImpact, metric.compactUnit)}</strong><small>{activeSheet.scenario.replace('m', ' m')} scenario · source aggregate</small></article><article><span>GLOBAL BASELINE SHARE</span><strong>{number(worldShare, 2)}<em>%</em></strong><small>Source-reported affected share</small></article><article><span>HIGHEST {activeSheet.scope.toUpperCase()} SHARE</span><strong>{number(getScenarioValue(peakEntity, metric.percent, activeSheet.scenario), 2)}<em>%</em></strong><small>{peakEntity?.name || 'No source value'} · current scenario</small></article><article><span>ACTIVE COMPARISONS</span><strong>{selectedRows.length}<em> / 6</em></strong><small>{activeSheet.scope === 'global' ? 'Global aggregate' : `${activeSheet.scope} curves enabled`}</small></article></div>
          <div className="was-chart-panel was-slr-chart-panel"><div className="was-slr-chart-heading"><div><span>SCENARIO COMPARISON / 1–5 M RISE</span><h3>{metric.title} exposure across selected geographies</h3></div><small>{activeSheet.valueMode === 'share' ? '% of baseline' : metric.unit}</small></div><div className="was-slr-chart-frame"><ExposureChart metric={metric} rows={selectedRows} valueMode={activeSheet.valueMode} kind={activeSheet.chart} hiddenIds={activeSheet.hiddenIds} onToggle={(id) => updateSheet('hiddenIds', activeSheet.hiddenIds.includes(id) ? activeSheet.hiddenIds.filter((item) => item !== id) : [...activeSheet.hiddenIds, id])}/></div></div>
          <ExposureTable metric={metric} rows={visibleTableRows.slice(0, activeSheet.topN)} scenario={activeSheet.scenario} search={tableSearch} sortDirection={sortDirection} onSearch={setTableSearch} onSort={() => setSortDirection((direction) => direction === 'high' ? 'low' : 'high')} onSelect={(row) => { if (!activeSheet.selectedIds.includes(entityId(row)) && activeSheet.selectedIds.length < 6) toggleRow(row) }}/>
          <div className="was-slr-method"><span>SOURCE NOTE</span><p>{archive.reference}. Historical comparative scenario estimates from the supplied November 2010 workbook; these are not current observations or forecasts. Reported categories and baselines are kept separate as defined by the source.</p></div>
        </>}
        {workspaceMode === 'dashboard' && <section className="cas-dashboard-view was-slr-dashboard"><div className="cas-dashboard-tabs">{dashboards.map((dashboard) => <button key={dashboard.id} className={dashboard.id === activeDashboard?.id ? 'active' : ''} onClick={() => setActiveDashboardId(dashboard.id)}>{dashboard.name}</button>)}</div>{activeDashboard && <><header><div><span>COMPOSITE SCENARIO WORKSPACE</span><input aria-label="Dashboard name" value={activeDashboard.name} onChange={(event) => setDashboards((current) => current.map((dashboard) => dashboard.id === activeDashboard.id ? { ...dashboard, name: event.target.value } : dashboard))}/></div><button disabled={activeDashboard.sheetIds.includes(activeSheet.id)} onClick={addActiveSheet}>＋ ADD ACTIVE WORKSHEET</button></header><div className="was-slr-dashboard-grid">{activeDashboard.sheetIds.map((id) => { const sheet = worksheets.find((item) => item.id === id); if (!sheet) return null; const cardMetric = metricFor(sheet.metricId); const cardRows = sheet.selectedIds.map((entity) => archive.sheets[cardMetric.sheet].find((row) => entityId(row) === entity)).filter((row): row is ImpactRow => Boolean(row)); return <article key={id}><header><button onClick={() => { setActiveSheetId(id); setWorkspaceMode('worksheet') }}>{sheet.name} ↗</button><div><button onClick={() => setDashboards((current) => current.map((dashboard) => dashboard.id === activeDashboard.id ? { ...dashboard, sheetIds: dashboard.sheetIds.filter((sheetId) => sheetId !== id) } : dashboard))}>REMOVE</button></div></header><p>{cardMetric.title} · {sheet.scenario.replace('m', ' m')} · {sheet.valueMode === 'share' ? 'share of baseline' : cardMetric.unit}</p><ExposureChart metric={cardMetric} rows={cardRows} valueMode={sheet.valueMode} kind={sheet.chart} hiddenIds={sheet.hiddenIds} onToggle={(entity) => updateSheetById(sheet.id, 'hiddenIds', sheet.hiddenIds.includes(entity) ? sheet.hiddenIds.filter((item) => item !== entity) : [...sheet.hiddenIds, entity])}/></article>})}{!activeDashboard.sheetIds.length && <div className="cas-dashboard-empty"><span>NO VIEWS REGISTERED</span><p>Create a worksheet, then add it to this dashboard.</p></div>}</div></>}</section>}
      </section>
    </div>}
    {archive && !error && <footer className="cas-footer was-slr-footer"><span>DATA SOURCE · {archive.source_file} · NOV 2010 REFERENCE</span><span>EARTH OS / ANALYTICS STUDIO</span><span>{archive.scenarios.join(' · ')}</span></footer>}
  </main>
}
