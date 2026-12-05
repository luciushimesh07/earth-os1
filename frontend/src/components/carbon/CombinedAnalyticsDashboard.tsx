import { useEffect, useMemo, useRef, useState } from 'react'
import './CombinedAnalyticsDashboard.css'

type Layer = 'carbon' | 'vegetation' | 'wildfires' | 'water'
type Plot = 'line' | 'area' | 'bar' | 'points'
type Tile = { id: string; layer: Layer; metric: string; plot: Plot; wide: boolean; minimized: boolean; maximized: boolean; title: string; maxSeries: number; chartHeight: number; showTable: boolean }
type Saved = { tiles: Tile[]; query: string; startYear: number; endYear: number; fireYear: number; scenario: string }
type CarbonData = { data: Array<{ entity: string; code: string; is_country: boolean; historical_series: Array<{ year: number; annual_co2_tons: number | null; cumulative_co2_tons: number | null }> }> }
type VegRow = { Entity: string; Code: string; Year: number; total_deforestation: number }
type FireRow = { Entity: string; Code: string; Year: number; [year: string]: string | number | null }
type WaterRow = { type: string; code: string | null; name: string; [key: string]: unknown }
type WaterArchive = { scenarios: string[]; sheets: Record<string, WaterRow[]> }
type Point = { label: string; name: string; code: string; value: number | null }
type DataBundle = { carbon: CarbonData; vegetation: VegRow[]; wildfires: FireRow[]; water: WaterArchive }

const STORAGE_KEY = 'earthos-combined-analytics-v1'
const LAYERS: Record<Layer, { label: string; color: string; description: string; measures: Array<{ id: string; label: string }> }> = {
  carbon: { label: 'Carbon emissions', color: '#8eb5ff', description: 'Annual CO₂ · tonnes', measures: [{ id: 'annual', label: 'Annual CO₂ emissions' }, { id: 'cumulative', label: 'Cumulative CO₂ emissions' }] },
  vegetation: { label: 'Vegetation', color: '#6bd0ad', description: 'Forest change · hectares', measures: [{ id: 'hectares', label: 'Deforested area' }, { id: 'share', label: 'Share of global area' }] },
  wildfires: { label: 'Wildfires', color: '#ff9d69', description: 'Burned area · hectares', measures: [{ id: 'cumulative', label: 'Cumulative area burned' }, { id: 'weekly', label: 'Area added per week' }] },
  water: { label: 'Water & oceans', color: '#70c9ed', description: 'Coastal exposure · archive scenarios', measures: [{ id: 'population', label: 'Population exposed' }, { id: 'land', label: 'Coastal land exposed' }, { id: 'gdp', label: 'GDP exposed' }, { id: 'agriculture', label: 'Agriculture exposed' }, { id: 'urban', label: 'Urban area exposed' }, { id: 'wetland', label: 'Wetland exposed' }] },
}
const defaultTile = (layer: Layer, id: string, wide = false): Tile => ({ id, layer, metric: LAYERS[layer].measures[0].id, plot: 'line', wide, minimized: false, maximized: false, title: LAYERS[layer].label, maxSeries: 7, chartHeight: 260, showTable: false })
const cleanTiles = (raw: unknown): Tile[] => Array.isArray(raw) ? raw.flatMap((candidate) => { const tile = candidate as Partial<Tile>; if (!tile || !tile.layer || !['carbon', 'vegetation', 'wildfires', 'water'].includes(tile.layer)) return []; const layer = tile.layer as Layer; return [{ ...defaultTile(layer, tile.id || `${layer}-${Date.now()}`), ...tile, title: tile.title || LAYERS[layer].label, maxSeries: [3, 5, 7, 10, 15, 20, 30].includes(tile.maxSeries || 0) ? tile.maxSeries! : 7, chartHeight: [200, 260, 340].includes(tile.chartHeight || 0) ? tile.chartHeight! : 260, minimized: false, maximized: false }] }) : []
const DEFAULT: Saved = { tiles: [defaultTile('carbon', 'carbon-main', true), defaultTile('vegetation', 'vegetation-main'), defaultTile('wildfires', 'wildfires-main'), defaultTile('water', 'water-main')], query: '', startYear: 2000, endYear: 2024, fireYear: 2025, scenario: '1m' }
const readSaved = (): Saved => { try { const raw = localStorage.getItem(STORAGE_KEY); if (!raw) return DEFAULT; const value = JSON.parse(raw) as Partial<Saved> & { worksheets?: Array<{ id: string; tiles: unknown[] }>; activeWorksheetId?: string }; const legacyTiles = value.worksheets?.find((sheet) => sheet.id === value.activeWorksheetId)?.tiles; return { ...DEFAULT, ...value, tiles: cleanTiles(value.tiles?.length ? value.tiles : legacyTiles) } } catch { return DEFAULT } }
const val = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
const compact = (value: number | null) => value == null ? '—' : new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 }).format(value)
const full = (value: number | null) => value == null ? 'No source value' : value.toLocaleString(undefined, { maximumFractionDigits: 2 })
const scenarioKey = (label: string) => {
  const match = label.trim().match(/^(\d+(?:\.\d+)?)\s*(?:m|meters?)$/i)
  return match ? `${match[1]}m` : label
}
const scenarioValue = (row: WaterRow, field: string, scenario: string) => { const values = row[field]; return values && typeof values === 'object' ? val((values as Record<string, unknown>)[scenario]) : null }

function tilePoints(tile: Tile, data: DataBundle, state: Saved): Point[] {
  const filters = state
  const query = filters.query.trim().toLowerCase()
  const matches = (name: string, code: string) => !query || `${name} ${code}`.toLowerCase().includes(query)
  const maxSeries = tile.maxSeries || 7
  if (tile.layer === 'carbon') {
    const entities = data.carbon.data.filter((item) => matches(item.entity, item.code)).slice(0, maxSeries)
    const years = Array.from({ length: Math.max(0, filters.endYear - filters.startYear + 1) }, (_, i) => filters.startYear + i)
    const worldRows = data.carbon.data.find((item) => item.code === 'OWID_WRL')?.historical_series || []
    const worldTotal = new Map(worldRows.map((row) => [row.year, row.annual_co2_tons]))
    return entities.flatMap((item) => years.map((year) => {
      const row = item.historical_series.find((entry) => entry.year === year)
      let value = val(tile.metric === 'annual' ? row?.annual_co2_tons : row?.cumulative_co2_tons)
      if (tile.metric === 'share' && value != null) { const world = worldTotal.get(year); value = world ? value / world * 100 : null }
      return { label: String(year), name: item.entity, code: item.code, value }
    }))
  }
  if (tile.layer === 'vegetation') {
    const years = Array.from({ length: Math.max(0, filters.endYear - filters.startYear + 1) }, (_, i) => filters.startYear + i)
    const world = new Map(data.vegetation.filter((row) => row.Code === 'OWID_WRL').map((row) => [row.Year, row.total_deforestation]))
    const groups = new Map<string, VegRow[]>()
    data.vegetation.filter((row) => matches(row.Entity, row.Code)).forEach((row) => { const rows = groups.get(row.Code) || []; rows.push(row); groups.set(row.Code, rows) })
    return [...groups.values()].slice(0, maxSeries).flatMap((rows) => years.map((year) => {
      const row = rows.find((entry) => entry.Year === year)
      const value = row ? tile.metric === 'share' ? (world.get(year) ? row.total_deforestation / world.get(year)! * 100 : null) : row.total_deforestation : null
      return { label: String(year), name: rows[0].Entity, code: rows[0].Code, value }
    }))
  }
  if (tile.layer === 'wildfires') {
    const rows = data.wildfires.filter((row) => matches(row.Entity, row.Code)).slice(0, maxSeries)
    return rows.flatMap((row) => Array.from({ length: 52 }, (_, i) => {
      const week = i + 1
      const current = val(row[String(filters.fireYear)])
      const prior = week === 1 ? 0 : val(data.wildfires.find((item) => item.Code === row.Code && item.Year === week - 1)?.[String(filters.fireYear)])
      return { label: `W${week}`, name: row.Entity, code: row.Code, value: tile.metric === 'weekly' ? current == null || prior == null ? null : Math.max(0, current - prior) : current }
    }))
  }
  const metric = ({ population: ['impacted_population', 'people'], land: ['impacted_area_sq_km', 'km²'], gdp: ['impacted_gdp_million_usd', 'million USD'], agriculture: ['impacted_agriculture_extent_sq_km', 'km²'], urban: ['impacted_urban_extent_sq_km', 'km²'], wetland: ['impacted_wetland_sq_km', 'km²'] } as Record<string, [string, string]>)[tile.metric] || ['impacted_population', 'people']
  const rows = (data.water.sheets[({ land: 'Land', population: 'Population', gdp: 'GDP', agriculture: 'Agriculture', urban: 'UrbanExtent', wetland: 'Wetland' } as Record<string, string>)[tile.metric] || 'Population'] || []).filter((row) => row.type === 'country' && matches(row.name, row.code || '')).slice(0, maxSeries)
  return rows.map((row) => ({ label: filters.scenario, name: row.name, code: row.code || '', value: scenarioValue(row, metric[0], filters.scenario) }))
}

function MiniChart({ tile, points }: { tile: Tile; points: Point[] }) {
  const names = [...new Set(points.map((point) => point.name))]
  const labels = [...new Set(points.map((point) => point.label))]
  const usable = points.filter((point) => point.value != null)
  if (!usable.length) return <div className="cad-empty">NO VALUES FOR THESE FILTERS</div>
  const w = 860, h = 300, pad = { l: 76, r: 22, t: 18, b: 38 }
  const max = Math.max(1, ...usable.map((point) => point.value!))
  const x = (label: string) => pad.l + labels.indexOf(label) / Math.max(1, labels.length - 1) * (w - pad.l - pad.r)
  const y = (value: number) => h - pad.b - value / max * (h - pad.t - pad.b)
  const colors = names.map((_name, i) => ['#8eb5ff', '#70d2b0', '#ffb371', '#c2a6ff', '#6dd3e7', '#ff8290', '#d6c56a'][i % 7])
  return <><svg className="cad-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${LAYERS[tile.layer].label}: ${LAYERS[tile.layer].measures.find((item) => item.id === tile.metric)?.label}`}>
    {Array.from({ length: 5 }, (_, i) => { const value = max * (1 - i / 4); return <g key={i}><line x1={pad.l} x2={w - pad.r} y1={y(value)} y2={y(value)} className="cad-gridline"/><text x={pad.l - 10} y={y(value) + 4} textAnchor="end">{compact(value)}</text></g>})}
    {tile.plot === 'bar' ? labels.map((label) => names.map((name, ni) => { const point = points.find((entry) => entry.name === name && entry.label === label); if (point?.value == null) return null; const group = (w - pad.l - pad.r) / Math.max(labels.length, 1) * .72; const bw = Math.max(1, group / names.length); return <rect key={`${name}-${label}`} x={x(label) - group / 2 + ni * bw} y={y(point.value)} width={Math.max(1, bw - 2)} height={h - pad.b - y(point.value)} fill={colors[ni]} opacity=".88"><title>{`${name} · ${label}: ${full(point.value)}`}</title></rect> })) : names.map((name, ni) => {
      const segment = labels.map((label) => points.find((point) => point.name === name && point.label === label)).filter((point): point is Point => Boolean(point && point.value != null))
      if (!segment.length) return null
      const coords = segment.map((point) => `${x(point.label)},${y(point.value!)}`).join(' ')
      return <g key={name}>{tile.plot === 'area' && segment.length > 1 && <polygon points={`${x(segment[0].label)},${h - pad.b} ${coords} ${x(segment.at(-1)!.label)},${h - pad.b}`} fill={colors[ni]} opacity=".13"/>}{tile.plot !== 'points' && <polyline points={coords} fill="none" stroke={colors[ni]} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>}{segment.filter((_point, i) => i === 0 || i === segment.length - 1 || segment.length < 12 || tile.plot === 'points').map((point) => <circle key={point.label} cx={x(point.label)} cy={y(point.value!)} r={tile.plot === 'points' ? 5 : 3.6} fill={colors[ni]}><title>{`${name} · ${point.label}: ${full(point.value)}`}</title></circle>)}</g>
    })}
    {labels.filter((_label, i) => i === 0 || i === labels.length - 1 || i % Math.max(1, Math.ceil(labels.length / 8)) === 0).map((label) => <text key={label} x={x(label)} y={h - 10} textAnchor="middle">{label}</text>)}
  </svg><div className="cad-legend">{names.map((name, index) => <span key={name}><i style={{ background: colors[index] }}/>{name}</span>)}</div></>
}

export default function CombinedAnalyticsDashboard({ onClose, onChangeLayer }: { onClose: () => void; onChangeLayer: () => void }) {
  const [state, setState] = useState<Saved>(readSaved)
  const [data, setData] = useState<DataBundle | null>(null)
  const [error, setError] = useState('')
  const [dragged, setDragged] = useState<string | null>(null)
  const boardRef = useRef<HTMLElement>(null)
  useEffect(() => { let alive = true; Promise.all([
    fetch(`${import.meta.env.BASE_URL}data/carbon/co2-emissions-2024-full.json`).then((response) => { if (!response.ok) throw new Error('Carbon archive unavailable'); return response.json() as Promise<CarbonData> }),
    fetch(`${import.meta.env.BASE_URL}data/vegetation/deforestation-agriculture-plantations.json`).then((response) => { if (!response.ok) throw new Error('Vegetation archive unavailable'); return response.json() as Promise<VegRow[]> }),
    fetch(`${import.meta.env.BASE_URL}data/wildfires/cumulative-area-burnt-by-wildfires-by-week.json`).then((response) => { if (!response.ok) throw new Error('Wildfire archive unavailable'); return response.json() as Promise<FireRow[]> }),
    fetch(`${import.meta.env.BASE_URL}data/water/slr-impacts_nov2010.json`).then((response) => { if (!response.ok) throw new Error('Coastal exposure archive unavailable'); return response.json() as Promise<WaterArchive> }),
  ]).then(([carbon, vegetation, wildfires, water]) => { if (alive) { setData({ carbon, vegetation, wildfires, water }); const fireYears = [...new Set(wildfires.flatMap((row) => Object.keys(row).filter((key) => /^20\d{2}$/.test(key)).map(Number)))].sort((a,b)=>a-b); const scenarioKeys = (water.scenarios || []).map(scenarioKey); setState((current) => ({ ...current, startYear: Math.max(current.startYear, 1750), endYear: Math.min(current.endYear, 2024), fireYear: fireYears.includes(current.fireYear) ? current.fireYear : fireYears.at(-1) || current.fireYear, scenario: scenarioKeys.includes(scenarioKey(current.scenario)) ? scenarioKey(current.scenario) : scenarioKeys[0] || '1m' })) } }).catch((cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : 'One or more analytics archives could not be loaded.') }); return () => { alive = false } }, [])
  useEffect(() => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)) } catch { /* browser storage can be disabled */ } }, [state])
  const update = <K extends Exclude<keyof Saved, 'tiles'>,>(key: K, value: Saved[K]) => setState((current) => ({ ...current, [key]: value }))
  const setTiles = (tiles: Tile[]) => setState((current) => ({ ...current, tiles }))
  const addTile = (layer: Layer) => setTiles([...state.tiles, defaultTile(layer, `${layer}-${Date.now().toString(36)}`)])
  const updateTile = (id: string, change: Partial<Tile>) => setTiles(state.tiles.map((tile) => tile.id === id ? { ...tile, ...change } : tile))
  const removeTile = (id: string) => setTiles(state.tiles.filter((tile) => tile.id !== id))
  const years = useMemo(() => data ? [...new Set(data.carbon.data.flatMap((item) => item.historical_series.map((row) => row.year)).concat(data.vegetation.map((row) => row.Year)))].filter(Number.isFinite).sort((a, b) => a - b) : [], [data])
  const wildfireYears = useMemo(() => data ? [...new Set(data.wildfires.flatMap((row) => Object.keys(row).filter((key) => /^20\d{2}$/.test(key)).map(Number)))].sort((a, b) => a - b) : [], [data])
  const options = useMemo(() => { if (!data) return []; const map = new Map<string, string>(); data.carbon.data.forEach((item) => map.set(item.code, item.entity)); data.vegetation.forEach((item) => map.set(item.Code, item.Entity)); return [...map].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name)) }, [data])
  const hasMaximizedTile = state.tiles.some((tile) => tile.maximized)
  useEffect(() => { if (!hasMaximizedTile) return; const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setState((current) => ({ ...current, tiles: current.tiles.map((tile) => ({ ...tile, maximized: false })) })) }; window.addEventListener('keydown', onKeyDown); return () => window.removeEventListener('keydown', onKeyDown) }, [hasMaximizedTile])
  const downloadCsv = () => {
    if (!data) return
    const rows = state.tiles.flatMap((tile) => tilePoints(tile, data, state).map((point) => ({ view: tile.title, source: LAYERS[tile.layer].label, measure: LAYERS[tile.layer].measures.find((item) => item.id === tile.metric)?.label || tile.metric, entity: point.name, code: point.code, period: point.label, value: point.value ?? '', scenario: tile.layer === 'water' ? state.scenario : '' })))
    const keys = ['view', 'source', 'measure', 'entity', 'code', 'period', 'value', 'scenario']
    const csv = [keys.join(','), ...rows.map((row) => keys.map((key) => `"${String(row[key as keyof typeof row]).replaceAll('"', '""')}"`).join(','))].join('\n')
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); link.download = 'earth-os-combined-analytics.csv'; link.click(); window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  const downloadDashboard = () => {
    if (!boardRef.current) return
    const css = `.combined-analytics{margin:0;padding:28px;background:#070b12;color:#eff4fc;font:14px system-ui,sans-serif}.cad-board-head{margin-bottom:18px}.cad-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.cad-card{padding:20px;border:1px solid #2d3d52;border-top:2px solid var(--layer-color);background:#0d1420;break-inside:avoid}.cad-card.is-wide{grid-column:1/-1}.cad-card-actions,.cad-card-controls,.cad-table-toggle{display:none!important}.cad-card-title input{border:0;color:#eff4fc;background:transparent;font-size:22px}.cad-chart{height:300px}.cad-chart text{fill:#d4deeb}.cad-gridline{stroke:#526177;stroke-opacity:.5}.cad-legend{display:flex;flex-wrap:wrap;gap:10px;color:#dbe6f5}.cad-legend span{display:flex;align-items:center;gap:6px}.cad-legend i{width:8px;height:8px;transform:rotate(45deg)}@media(max-width:800px){.cad-grid{grid-template-columns:1fr}.cad-card.is-wide{grid-column:auto}}@media print{.combined-analytics{background:#fff;color:#111}.cad-card{background:#fff;border-color:#999}.cad-chart text{fill:#222}.cad-board-head,.cad-card-foot{color:#222}}`
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Earth OS · Combined analytics</title><style>${css}</style></head><body><main class="combined-analytics"><header><small>EARTH OS / INTELLIGENCE STUDIO</small><h1>Combined analytics dashboard</h1><p>Place: ${state.query || 'All places'} · Annual range: ${state.startYear}–${state.endYear} · Wildfire year: ${state.fireYear} · Coastal scenario: ${state.scenario}</p></header>${boardRef.current.innerHTML}</main></body></html>`
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' })); link.download = 'earth-os-combined-analytics.html'; link.click(); window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  const moveTile = (target: string) => { if (!dragged || dragged === target) return; const tiles = [...state.tiles], from = tiles.findIndex((tile) => tile.id === dragged), to = tiles.findIndex((tile) => tile.id === target); if (from < 0 || to < 0) return; const [item] = tiles.splice(from, 1); tiles.splice(to, 0, item); setTiles(tiles); setDragged(null) }

  return <main className="carbon-analytics-studio combined-analytics" aria-label="Combined analytics dashboard">
    <header className="cas-header"><div className="cas-brand"><span className="cas-brand-glyph">▦</span><div><small>EARTH OS / INTELLIGENCE STUDIO</small><h1>Combined analytics <b>cross-layer dashboard</b></h1></div></div><div className="cas-source-stamp"><i/> FOUR LOCAL DATA ARCHIVES <strong>READY TO COMBINE</strong></div><button className="cas-back-to-layers" onClick={onChangeLayer}>← <span>CHANGE ANALYSIS</span></button><button className="cas-close" onClick={onClose}><span>←</span> RETURN TO GLOBE</button></header>
    {error ? <section className="cad-loading"><b>DATA LOAD ERROR</b><p>{error}</p></section> : !data ? <section className="cad-loading"><b>ASSEMBLING DATA WORKSPACE</b><p>Reading the four supplied analytics archives…</p></section> : <>
      <section className="cad-toolbar"><div className="cad-intro"><span>COMPOSITE WORKSPACE / {state.tiles.length} VIEWS</span><h2>One board. Multiple Earth systems.</h2><p>Combine layer views, then tune each chart to compare the signals you need.</p></div><div className="cad-export"><button onClick={downloadDashboard}>⇩ DOWNLOAD DASHBOARD</button><button onClick={downloadCsv}>⇩ EXPORT FILTERED DATA</button></div></section>
        <section className="cad-filterbar" aria-label="Shared dashboard filters"><div className="cad-filter-title"><span>01</span><strong>SHARED FILTERS</strong><small>Applied to every view</small></div><label className="cad-geography"><span>GEOGRAPHY · NAME OR CODE</span><input list="cad-geography-options" value={state.query} onChange={(event) => update('query', event.target.value)} placeholder="All entities · e.g. India, IND"/><datalist id="cad-geography-options">{options.map((item) => <option key={item.code} value={item.name}/>)}</datalist></label><label className="cad-year-filter"><span>ANNUAL RANGE · {state.startYear}—{state.endYear}</span><div><input aria-label="Annual range start" type="range" min={years[0] || 1750} max={years.at(-1) || 2024} value={Math.min(state.startYear, state.endYear)} onChange={(event) => update('startYear', Math.min(Number(event.target.value), state.endYear))}/><input aria-label="Annual range end" type="range" min={years[0] || 1750} max={years.at(-1) || 2024} value={Math.max(state.endYear, state.startYear)} onChange={(event) => update('endYear', Math.max(Number(event.target.value), state.startYear))}/></div><small>Carbon &amp; vegetation trends</small></label><label className="cad-special-filter"><span>WILDFIRE YEAR</span><select value={state.fireYear} onChange={(event) => update('fireYear', Number(event.target.value))}>{wildfireYears.map((year) => <option key={year}>{year}</option>)}</select></label><label className="cad-special-filter"><span>COASTAL SCENARIO</span><select value={state.scenario} onChange={(event) => update('scenario', event.target.value)}>{data.water.scenarios.map((scenario) => <option key={scenario} value={scenarioKey(scenario)}>{scenario}</option>)}</select></label><button className="cad-clear" onClick={() => update('query', '')}>CLEAR PLACE</button></section>
      <div className="cad-layout"><aside className="cad-add-panel"><span>02 / ADD LAYER VIEW</span><p>Add one or more sources to build a combined dashboard. Each card has its own chart controls.</p>{(Object.keys(LAYERS) as Layer[]).map((layer) => <button key={layer} onClick={() => addTile(layer)} style={{ '--layer-color': LAYERS[layer].color } as React.CSSProperties}><i/>{LAYERS[layer].label}<b>＋</b></button>)}<div className="cad-guidance"><b>WORKSPACE NOTES</b><p>Drag cards to reorder. Use the card controls to resize, minimize, maximize, rename or change each chart.</p></div><button className="cad-reset" onClick={() => { localStorage.removeItem(STORAGE_KEY); setState(DEFAULT) }}>RESET BOARD</button></aside>
        <section className="cad-board" ref={boardRef} aria-label="Dashboard views"><div className="cad-board-head"><div><span>03 / YOUR DASHBOARD</span><strong>{state.tiles.length} views · {state.query || 'global coverage'}</strong></div><small>DRAG CARDS TO REORDER · RESIZE, MINIMIZE OR MAXIMIZE ANY VIEW</small></div>{state.tiles.length ? <div className="cad-grid">{state.tiles.map((tile) => { const layer = LAYERS[tile.layer]; const points = tilePoints(tile, data, state); const names = [...new Set(points.map((point) => point.name))]; const unit = tile.layer === 'carbon' ? 'tonnes CO₂' : tile.layer === 'water' ? tile.metric === 'population' ? 'people' : tile.metric === 'gdp' ? 'million USD' : 'km²' : tile.layer === 'wildfires' || tile.metric === 'hectares' || tile.metric === 'cumulative' || tile.metric === 'weekly' ? 'ha' : '%'; const availableMax = Math.max(0, ...points.map((point) => point.value ?? 0)); const latestByEntity = names.map((name) => [...points].reverse().find((point) => point.name === name)).filter((point): point is Point => Boolean(point)); return <article key={tile.id} className={`cad-card${tile.wide ? ' is-wide' : ''}${tile.minimized ? ' is-minimized' : ''}${tile.maximized ? ' is-maximized' : ''}`} style={{ '--layer-color': layer.color, '--chart-height': `${tile.chartHeight}px` } as React.CSSProperties} draggable={!tile.maximized} onDragStart={() => setDragged(tile.id)} onDragOver={(event) => event.preventDefault()} onDrop={() => moveTile(tile.id)} onDragEnd={() => setDragged(null)}><header className="cad-card-head"><div className="cad-card-title"><span>{layer.label.toUpperCase()} / SOURCE VIEW</span><input aria-label={`${layer.label} view title`} value={tile.title} onChange={(event) => updateTile(tile.id, { title: event.target.value })}/><small>{layer.description}</small></div><div className="cad-card-actions"><button title={tile.wide ? 'Use half width' : 'Use full width'} onClick={() => updateTile(tile.id, { wide: !tile.wide })}>{tile.wide ? '½ WIDTH' : 'FULL WIDTH'}</button><button title={tile.minimized ? 'Restore view' : 'Minimize view'} onClick={() => updateTile(tile.id, { minimized: !tile.minimized, maximized: false })}>{tile.minimized ? 'RESTORE' : 'MINIMIZE'}</button><button title={tile.maximized ? 'Exit maximize' : 'Maximize view'} onClick={() => updateTile(tile.id, { maximized: !tile.maximized, minimized: false })}>{tile.maximized ? '↙' : '⛶'}</button><button title="Remove view" onClick={() => removeTile(tile.id)}>×</button></div></header>{!tile.minimized && <><div className="cad-card-controls"><label><span>MEASURE</span><select value={tile.metric} onChange={(event) => updateTile(tile.id, { metric: event.target.value })}>{layer.measures.map((measure) => <option key={measure.id} value={measure.id}>{measure.label}</option>)}</select></label><label><span>VISUAL</span><select value={tile.plot} onChange={(event) => updateTile(tile.id, { plot: event.target.value as Plot })}><option value="line">Line</option><option value="area">Area</option><option value="bar">Bars</option><option value="points">Points</option></select></label><label><span>COMPARE UP TO</span><select value={tile.maxSeries} onChange={(event) => updateTile(tile.id, { maxSeries: Number(event.target.value) })}>{[3, 5, 7, 10, 15, 20, 30].map((count) => <option key={count} value={count}>{count} entities</option>)}</select></label><label><span>CHART HEIGHT</span><select value={tile.chartHeight} onChange={(event) => updateTile(tile.id, { chartHeight: Number(event.target.value) })}><option value={200}>Compact</option><option value={260}>Standard</option><option value={340}>Tall</option></select></label><div className="cad-current-filter">{tile.layer === 'wildfires' ? `${state.fireYear} · 52 weekly points` : tile.layer === 'water' ? `${state.scenario} sea-level rise scenario` : `${state.startYear}—${state.endYear} annual series`}</div><button className={`cad-table-toggle${tile.showTable ? ' active' : ''}`} onClick={() => updateTile(tile.id, { showTable: !tile.showTable })}>{tile.showTable ? 'HIDE DATA' : 'SHOW DATA'}</button></div><div className="cad-chart-wrap"><MiniChart tile={tile} points={points}/></div>{tile.showTable && <div className="cad-inline-table"><table><thead><tr><th>ENTITY</th><th>CODE</th><th>PERIOD</th><th>VALUE</th></tr></thead><tbody>{latestByEntity.map((point) => <tr key={`${point.code}-${point.name}`}><td>{point.name}</td><td>{point.code}</td><td>{point.label}</td><td>{full(point.value)}</td></tr>)}</tbody></table></div>}<div className="cad-card-foot"><span>{names.length} matching entities · {Math.min(tile.maxSeries, names.length)} plotted</span><strong>MAX {compact(availableMax)} {unit}</strong></div></>}</article> })}</div> : <div className="cad-empty-board"><span>NO VIEWS ON BOARD</span><p>Add an analytics source from the panel to begin assembling your dashboard.</p></div>}</section>
      </div><footer className="cad-footer"><span>SOURCE ARCHIVES · CO₂ / FOREST CHANGE / WEEKLY BURN AREA / COASTAL EXPOSURE</span><span>DOWNLOAD DASHBOARD creates a portable HTML snapshot · EXPORT DATA downloads the current filtered rows as CSV</span></footer>
    </>}
  </main>
}
