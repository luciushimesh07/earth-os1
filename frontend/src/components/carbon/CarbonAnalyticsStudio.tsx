import { useEffect, useMemo, useState, type DragEvent, type Dispatch, type SetStateAction } from 'react'
import { buildCarbonAnalyticsIndex, carbonAnalyticsValue, getCarbonMeasureLabel, getCarbonMeasureUnit, loadCarbonArchive, selectCarbonComparisonSeries, selectCarbonComparisonTable } from './carbonData'
import type { CarbonAnalyticsIndex, CarbonAnalyticsMeasure } from './carbonData'
import VegetationAnalyticsStudio from '../vegetation/VegetationAnalyticsStudio'
import WaterAnalyticsStudio from '../water/WaterAnalyticsStudio'
import WildfireAnalyticsStudio from '../wildfire/WildfireAnalyticsStudio'
import CombinedAnalyticsDashboard from './CombinedAnalyticsDashboard'
import './CarbonAnalyticsStudio.css'

type ChartKind = 'line' | 'area' | 'bar' | 'ranking'
type ShelfName = 'columns' | 'rows' | 'color' | 'filters'
type FieldId = 'historical_year' | 'entity' | 'country_code' | 'annual' | 'cumulative' | 'share_of_world' | 'one_year_change' | 'year_range' | 'selected_entities'
type Worksheet = {
  id: string
  name: string
  entityIds: string[]
  measure: CarbonAnalyticsMeasure
  chart: ChartKind
  startYear: number
  endYear: number
  shelves: Record<ShelfName, FieldId[]>
  hiddenEntityIds: string[]
  span: 1 | 2
}
type Dashboard = { id: string; name: string; sheetIds: string[] }

const PALETTE = ['#6d9cff', '#b58bff', '#a85073', '#61c8b0', '#e5a45d', '#71bad8', '#e77373', '#b7ce77']
const EMPTY_ENTITIES: CarbonAnalyticsIndex['entities'] = []
const MEASURES: Array<{ id: CarbonAnalyticsMeasure; label: string; field: FieldId }> = [
  { id: 'annual', label: 'Annual emissions', field: 'annual' },
  { id: 'cumulative', label: 'Cumulative emissions', field: 'cumulative' },
  { id: 'share_of_world', label: 'Share of world', field: 'share_of_world' },
  { id: 'one_year_change', label: 'One-year change', field: 'one_year_change' },
]
const FIELD_GROUPS: Array<{ title: string; fields: Array<{ id: FieldId; label: string; kind: 'dimension' | 'measure' | 'filter' }> }> = [
  { title: 'DIMENSIONS', fields: [{ id: 'entity', label: 'Entity', kind: 'dimension' }, { id: 'country_code', label: 'Country / entity code', kind: 'dimension' }, { id: 'historical_year', label: 'Historical year', kind: 'dimension' }] },
  { title: 'MEASURES', fields: [{ id: 'annual', label: 'Annual CO₂', kind: 'measure' }, { id: 'cumulative', label: 'Cumulative CO₂', kind: 'measure' }, { id: 'share_of_world', label: 'Share of world', kind: 'measure' }, { id: 'one_year_change', label: 'One-year change', kind: 'measure' }] },
  { title: 'FILTERS', fields: [{ id: 'year_range', label: 'Year range', kind: 'filter' }, { id: 'selected_entities', label: 'Selected entities', kind: 'filter' }] },
]

const makeId = () => `sheet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
const initialSheet = (): Worksheet => ({ id: 'worksheet-initial', name: 'Emissions comparison', entityIds: ['IND', 'CHN'], measure: 'annual', chart: 'line', startYear: 1990, endYear: 2024, shelves: { columns: ['historical_year'], rows: ['annual'], color: ['entity'], filters: ['year_range'] }, hiddenEntityIds: [], span: 2 })

function formatValue(value: number | null | undefined, measure: CarbonAnalyticsMeasure, compact = false) {
  if (value == null || !Number.isFinite(value)) return '—'
  if (measure === 'share_of_world' || measure === 'one_year_change') return `${value.toFixed(Math.abs(value) < 1 ? 2 : 1)}%`
  if (compact) {
    const units = [{ value: 1e12, suffix: 'Tt' }, { value: 1e9, suffix: 'Gt' }, { value: 1e6, suffix: 'Mt' }, { value: 1e3, suffix: 'kt' }]
    const unit = units.find(({ value: threshold }) => Math.abs(value) >= threshold)
    return unit ? `${(value / unit.value).toFixed(2)} ${unit.suffix}` : `${Math.round(value).toLocaleString()} t`
  }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} t`
}

function SeriesChart({ index, sheet, hoveredYear, onYear, onEntity }: { index: CarbonAnalyticsIndex; sheet: Worksheet; hoveredYear: number | null; onYear: (year: number) => void; onEntity: (id: string) => void }) {
  const series = useMemo(() => selectCarbonComparisonSeries(index, sheet.entityIds.filter((id) => !sheet.hiddenEntityIds.includes(id)), sheet.startYear, sheet.endYear, sheet.measure), [index, sheet.entityIds, sheet.hiddenEntityIds, sheet.startYear, sheet.endYear, sheet.measure])
  const w = 960
  const h = 390
  const p = { left: 82, right: 28, top: 28, bottom: 50 }
  const all = series.flatMap((line) => line.values.map((point) => point.value).filter((value): value is number => value != null && Number.isFinite(value)))
  if (!all.length) return <div className="cas-chart-empty"><span>NO VALID OBSERVATIONS</span><p>Choose another year range or entity. Missing years are kept as gaps.</p></div>
  const min = Math.min(0, ...all)
  const max = Math.max(...all)
  const spread = Math.max(1e-12, max - min)
  const lo = min < 0 ? min - spread * .08 : 0
  const hi = max + spread * .1
  const x = (year: number) => p.left + (year - sheet.startYear) / Math.max(1, sheet.endYear - sheet.startYear) * (w - p.left - p.right)
  const y = (value: number) => p.top + (hi - value) / (hi - lo || 1) * (h - p.top - p.bottom)
  const ticks = Array.from({ length: 5 }, (_, i) => hi - (hi - lo) * i / 4)
  const yearTicks = [sheet.startYear, Math.round((sheet.startYear + sheet.endYear) / 2), sheet.endYear]
  const segmentsFor = (points: Array<{ year: number; value: number | null }>) => {
    const segments: Array<Array<{ year: number; value: number }>> = []
    for (const point of points) {
      if (point.value == null || !Number.isFinite(point.value)) { if (segments.at(-1)?.length) segments.push([]); continue }
      if (!segments.length) segments.push([])
      if (!segments.at(-1)!.length) segments[segments.length - 1].push({ year: point.year, value: point.value })
      else segments.at(-1)!.push({ year: point.year, value: point.value })
    }
    return segments.filter((segment) => segment.length)
  }

  return <svg className="cas-plot" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${getCarbonMeasureLabel(sheet.measure)} comparison, ${sheet.startYear} to ${sheet.endYear}`}>
    {ticks.map((tick, i) => <g key={i}><line x1={p.left} x2={w - p.right} y1={y(tick)} y2={y(tick)} className="cas-grid-line" /><text x={p.left - 11} y={y(tick) + 4} textAnchor="end" className="cas-axis-label">{formatValue(tick, sheet.measure, true)}</text></g>)}
    {yearTicks.map((tick) => <text key={tick} x={x(tick)} y={h - 18} textAnchor="middle" className="cas-axis-label">{tick}</text>)}
    {sheet.chart === 'bar' ? <>
      {series.flatMap((line, lineIndex) => line.values.map((point) => {
        if (point.value == null) return null
        const yearCount = Math.max(1, sheet.endYear - sheet.startYear + 1)
        const groupWidth = (w - p.left - p.right) / yearCount
        const barWidth = Math.max(1, Math.min(12, groupWidth * .78 / Math.max(1, series.length)))
        const bx = x(point.year) - groupWidth / 2 + lineIndex * barWidth + Math.max(0, (groupWidth - barWidth * series.length) / 2)
        return <rect key={`${line.id}-${point.year}`} x={bx} y={y(point.value)} width={barWidth} height={Math.max(1, y(0) - y(point.value))} fill={PALETTE[lineIndex % PALETTE.length]} opacity={hoveredYear == null || hoveredYear === point.year ? .82 : .28} onMouseEnter={() => { onYear(point.year); onEntity(line.id) }}><title>{`${line.name} · ${point.year} · ${formatValue(point.value, sheet.measure)} ${getCarbonMeasureUnit(sheet.measure)}`}</title></rect>
      }))}
    </> : series.map((line, lineIndex) => segmentsFor(line.values).map((segment, segmentIndex) => {
      const d = segment.map((point, pointIndex) => `${pointIndex ? 'L' : 'M'}${x(point.year).toFixed(2)},${y(point.value).toFixed(2)}`).join(' ')
      const area = sheet.chart === 'area' && segment.length > 1 ? `${d} L${x(segment.at(-1)!.year)},${y(0)} L${x(segment[0].year)},${y(0)} Z` : ''
      return <g key={`${line.id}-${segmentIndex}`} onMouseEnter={() => onEntity(line.id)}>
        {area && <path d={area} fill={PALETTE[lineIndex % PALETTE.length]} opacity={.12} />}
        <path d={d} fill="none" stroke={PALETTE[lineIndex % PALETTE.length]} strokeWidth={hoveredYear == null ? 2.2 : 2.8} vectorEffect="non-scaling-stroke" />
        {segment.map((point) => <circle key={point.year} cx={x(point.year)} cy={y(point.value)} r={hoveredYear === point.year ? 4.3 : segment.length < 45 ? 2.4 : 1.7} fill={PALETTE[lineIndex % PALETTE.length]} stroke="#0a1018" strokeWidth="1.3" onMouseEnter={() => { onYear(point.year); onEntity(line.id) }}><title>{`${line.name} · ${point.year} · ${formatValue(point.value, sheet.measure)} ${getCarbonMeasureUnit(sheet.measure)}`}</title></circle>)}
      </g>
    }))}
    {hoveredYear != null && hoveredYear >= sheet.startYear && hoveredYear <= sheet.endYear && <line x1={x(hoveredYear)} x2={x(hoveredYear)} y1={p.top} y2={h - p.bottom} className="cas-hover-line" />}
  </svg>
}

function RankingChart({ index, sheet, onEntity }: { index: CarbonAnalyticsIndex; sheet: Worksheet; onEntity: (id: string) => void }) {
  const ranked = useMemo(() => index.entities.map((entity) => ({ entity, value: carbonAnalyticsValue(index, entity.id, sheet.endYear, sheet.measure) }))
    .filter((item) => item.value != null && Number.isFinite(item.value))
    .sort((a, b) => b.value! - a.value!).slice(0, 18), [index, sheet.endYear, sheet.measure])
  const max = ranked[0]?.value ?? 1
  return ranked.length ? <div className="cas-ranking" role="list" aria-label={`Entity ranking for ${sheet.endYear}`}>
    {ranked.map(({ entity, value }, i) => <button key={entity.id} className="cas-rank-row" role="listitem" onClick={() => onEntity(entity.id)}>
      <span>{String(i + 1).padStart(2, '0')}</span><strong>{entity.name}</strong><i><b style={{ width: `${Math.max(0, value! / max * 100)}%`, background: PALETTE[i % PALETTE.length] }} /></i><em>{formatValue(value, sheet.measure, true)}</em>
    </button>)}
  </div> : <div className="cas-chart-empty"><span>NO VALID OBSERVATIONS</span><p>No comparable values are available for this year and measure.</p></div>
}

function FieldToken({ id, label, onAdd }: { id: FieldId; label: string; onAdd?: (id: FieldId) => void }) {
  return <button type="button" className="cas-field-token" draggable onDragStart={(event) => event.dataTransfer.setData('text/plain', id)} onClick={() => onAdd?.(id)} title="Drag to a shelf or click to add">⠿ {label}{onAdd && <span>+</span>}</button>
}

function ChartPanel({ index, sheet, onChange, onSelectEntity, hoveredYear, onYear }: { index: CarbonAnalyticsIndex; sheet: Worksheet; onChange: <K extends keyof Worksheet>(key: K, value: Worksheet[K]) => void; onSelectEntity: (id: string) => void; hoveredYear: number | null; onYear: (year: number) => void }) {
  const [showBuilder, setShowBuilder] = useState(false)
  const pushField = (shelf: ShelfName, id: FieldId) => {
    const unique = sheet.shelves[shelf].includes(id) ? sheet.shelves[shelf] : [...sheet.shelves[shelf], id]
    onChange('shelves', { ...sheet.shelves, [shelf]: unique })
    const measure = MEASURES.find((item) => item.field === id)
    if (shelf === 'rows' && measure) onChange('measure', measure.id)
    if (shelf === 'columns' && id === 'entity') onChange('chart', 'ranking')
    if (shelf === 'columns' && id === 'historical_year' && sheet.chart === 'ranking') onChange('chart', 'line')
  }
  const removeField = (shelf: ShelfName, id: FieldId) => onChange('shelves', { ...sheet.shelves, [shelf]: sheet.shelves[shelf].filter((item) => item !== id) })
  const acceptDrop = (shelf: ShelfName, event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const id = event.dataTransfer.getData('text/plain') as FieldId
    if (FIELD_GROUPS.some((group) => group.fields.some((field) => field.id === id))) pushField(shelf, id)
  }
  const configValid = sheet.entityIds.length > 0 && sheet.startYear <= sheet.endYear && sheet.shelves.rows.some((id) => MEASURES.some((measure) => measure.field === id)) && sheet.shelves.columns.length > 0

  return <>
    <div className="cas-chart-toolbar">
      <div><span>MEASURE</span><select value={sheet.measure} onChange={(event) => onChange('measure', event.target.value as CarbonAnalyticsMeasure)} aria-label="Emissions measure">{MEASURES.map((measure) => <option key={measure.id} value={measure.id}>{measure.label}</option>)}</select></div>
      <div><span>MARK TYPE</span><select value={sheet.chart} onChange={(event) => onChange('chart', event.target.value as ChartKind)} aria-label="Chart type"><option value="line">Line</option><option value="area">Area</option><option value="bar">Bars</option><option value="ranking">Ranking</option></select></div>
      <button className={`cas-builder-toggle ${showBuilder ? 'is-active' : ''}`} onClick={() => setShowBuilder((value) => !value)} aria-expanded={showBuilder}>⌘ ANALYTICAL BUILDER</button>
    </div>
    {showBuilder && <section className="cas-builder" aria-label="Advanced chart builder">
      <div className="cas-fields">
        {FIELD_GROUPS.map((group) => <div className="cas-field-group" key={group.title}><h4>{group.title}</h4>{group.fields.map((field) => <FieldToken key={field.id} id={field.id} label={field.label} onAdd={(id) => pushField(group.title === 'DIMENSIONS' ? 'columns' : group.title === 'MEASURES' ? 'rows' : 'filters', id)} />)}</div>)}
      </div>
      <div className="cas-shelves">
        {(['columns', 'rows', 'color', 'filters'] as ShelfName[]).map((shelf) => <div key={shelf} className={`cas-shelf cas-shelf-${shelf}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => acceptDrop(shelf, event)}>
          <span>{shelf.toUpperCase()}</span><div>{sheet.shelves[shelf].map((fieldId) => {
            const field = FIELD_GROUPS.flatMap((group) => group.fields).find((field) => field.id === fieldId)
            return <button key={fieldId} className="cas-shelf-pill" onClick={() => removeField(shelf, fieldId)} title="Click to remove">{field?.label ?? fieldId} ×</button>
          })}{!sheet.shelves[shelf].length && <small>Drop or click a field here</small>}</div>
        </div>)}
        <p className={configValid ? 'cas-config-valid' : 'cas-config-invalid'}>{configValid ? 'CONFIGURATION VALID · READY TO GENERATE' : 'ADD AN ENTITY, A MEASURE AND AT LEAST ONE COLUMN FIELD'}</p>
      </div>
    </section>}
    <div className="cas-plot-heading"><div><h3>{getCarbonMeasureLabel(sheet.measure)}</h3><p>{sheet.startYear}–{sheet.endYear} · {getCarbonMeasureUnit(sheet.measure)}</p></div><span>{sheet.chart === 'ranking' ? `${sheet.endYear} RANKING` : `${sheet.entityIds.length} SERIES`}</span></div>
    <div className="cas-plot-wrap">{sheet.chart === 'ranking' ? <RankingChart index={index} sheet={sheet} onEntity={onSelectEntity} /> : <SeriesChart index={index} sheet={sheet} hoveredYear={hoveredYear} onYear={onYear} onEntity={onSelectEntity} />}</div>
    <div className="cas-legend">{sheet.entityIds.map((id, colorIndex) => <button key={id} className={sheet.hiddenEntityIds.includes(id) ? 'is-hidden' : ''} onClick={() => onChange('hiddenEntityIds', sheet.hiddenEntityIds.includes(id) ? sheet.hiddenEntityIds.filter((item) => item !== id) : [...sheet.hiddenEntityIds, id])} aria-pressed={!sheet.hiddenEntityIds.includes(id)}><i style={{ background: PALETTE[colorIndex % PALETTE.length] }} />{index.byId.get(id)?.name ?? id}<small>{index.byId.get(id)?.startYear}—{index.byId.get(id)?.endYear}</small></button>)}</div>
  </>
}

function TableView({ index, entityIds, year, hoveredEntity, onEntity }: { index: CarbonAnalyticsIndex; entityIds: string[]; year: number; hoveredEntity: string | null; onEntity: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<'annual' | 'cumulative' | 'share' | 'change'>('annual')
  const rows = useMemo(() => {
    const ids = entityIds.length ? entityIds : index.entities.filter((entity) => entity.isCountry).map((entity) => entity.id)
    return selectCarbonComparisonTable(index, ids, year).filter((row) => `${row.name} ${row.code}`.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => (b[sortKey] ?? -Infinity) - (a[sortKey] ?? -Infinity))
  }, [index, entityIds, year, query, sortKey])
  return <section className="cas-table-section">
    <header><div><span>DATA EXPLORER</span><h3>Comparison table</h3></div><label><span>FIND</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or code" /></label></header>
    <div className="cas-table-scroll"><table><thead><tr><th>ENTITY</th><th>CODE</th>{([{ id: 'annual', label: 'ANNUAL CO₂' }, { id: 'cumulative', label: 'CUMULATIVE' }, { id: 'share', label: 'WORLD SHARE' }, { id: 'change', label: '1Y CHANGE' }, { id: 'perCapita', label: 'PER CAPITA' }] as const).map((column) => <th key={column.id}><button onClick={() => setSortKey(column.id === 'annual' || column.id === 'cumulative' || column.id === 'share' || column.id === 'change' ? column.id : sortKey)}>{column.label} ↕</button></th>)}</tr></thead><tbody>
      {rows.map((row) => <tr key={row.id} className={hoveredEntity === row.id ? 'is-linked' : ''} onMouseEnter={() => onEntity(row.id)}><td>{row.name}</td><td className="cas-code">{row.code}</td><td>{formatValue(row.annual, 'annual')}</td><td>{formatValue(row.cumulative, 'cumulative')}</td><td>{formatValue(row.share, 'share_of_world')}</td><td>{formatValue(row.change, 'one_year_change')}</td><td className="cas-no-data" title="Per-capita values are null throughout this supplied archive">{formatValue(row.perCapita, 'per_capita')}</td></tr>)}
      {!rows.length && <tr><td colSpan={7} className="cas-no-rows">No valid observations in this selection.</td></tr>}
      </tbody></table></div>
    <footer>Reference {year} · missing observations remain blank · values from supplied archive</footer>
  </section>
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="cas-load-error"><span>ARCHIVE UNAVAILABLE</span><p>{message}</p><button onClick={onRetry}>RETRY SOURCE</button></div>
}

const ANALYTICS_LAYERS = [
  { id: 'carbon', name: 'Carbon Emissions', icon: '♧', description: 'Historical and comparative emissions analysis' },
  { id: 'wildfires', name: 'Wildfires', icon: '♨', description: 'Weekly burned area · 2012–2026' },
  { id: 'water', name: 'Water & Oceans', icon: '≈', description: 'Sea-level rise exposure scenarios' },
  { id: 'vegetation', name: 'Vegetation', icon: '♣', description: 'Deforestation trends and comparisons' },
] as const

function AnalyticsLayerPicker({ onSelect, onClose }: { onSelect: (layer: 'carbon' | 'vegetation' | 'water' | 'wildfires' | 'combined') => void; onClose: () => void }) {
  return <section className="cas-layer-picker" aria-label="Choose an analytical layer">
    <div className="cas-picker-shell">
      <div className="cas-picker-top">
        <div>
          <p>EARTH LAYERS / ANALYTICS STUDIO</p>
          <h2>Choose a layer to analyze</h2>
          <span>Choose from the layer analytics available in this studio.</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close Analytics Studio">×</button>
      </div>
      <button type="button" className="cas-combined-launch" onClick={() => onSelect('combined')}><span>▦</span><div><strong>BUILD A COMBINED DASHBOARD</strong><small>Mix Carbon, Vegetation, Wildfire and Coastal Exposure views with shared filters.</small></div><b>OPEN WORKSPACE ↗</b></button>
      <ol className="cas-picker-list">
        {ANALYTICS_LAYERS.map((layer, index) => {
          return <li key={layer.id} style={{ '--picker-index': index } as React.CSSProperties}>
            <button type="button" className="cas-picker-item is-available" data-layer-id={layer.id} onClick={() => onSelect(layer.id)}>
              <span className="cas-picker-number">{String(index + 1).padStart(2, '0')}</span>
              <span className="cas-picker-icon" aria-hidden="true">{layer.icon}</span>
              <span className="cas-picker-copy"><strong>{layer.name}</strong><small>{layer.description}</small></span>
              <span className="cas-picker-state">OPEN ANALYSIS ↗</span>
            </button>
          </li>
        })}
      </ol>
    </div>
  </section>
}

export default function CarbonAnalyticsStudio({ onClose }: {
  onClose: () => void
}) {
  const [selectedAnalyticsLayer, setSelectedAnalyticsLayer] = useState<'carbon' | 'vegetation' | 'water' | 'wildfires' | 'combined' | null>(null)
  const [index, setIndex] = useState<CarbonAnalyticsIndex | null>(null)
  const [error, setError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [worksheets, setWorksheets] = useState<Worksheet[]>(() => [initialSheet()])
  const [activeSheetId, setActiveSheetId] = useState('worksheet-initial')
  const [search, setSearch] = useState('')
  const [hoveredYear, setHoveredYear] = useState<number | null>(null)
  const [hoveredEntity, setHoveredEntity] = useState<string | null>(null)
  const [workspaceMode, setWorkspaceMode] = useState<'worksheet' | 'dashboard'>('worksheet')
  const [dashboards, setDashboards] = useState<Dashboard[]>([])
  const [activeDashboardId, setActiveDashboardId] = useState('')
  const [renameSheet, setRenameSheet] = useState(false)
  const [countryLimitNotice, setCountryLimitNotice] = useState('')
  const [focusCanvas, setFocusCanvas] = useState(false)

  useEffect(() => {
    if (selectedAnalyticsLayer !== 'carbon') return
    let alive = true
    void loadCarbonArchive().then((loaded) => {
      if (!alive) return
      const validated = buildCarbonAnalyticsIndex(loaded)
      setIndex(validated)
      if (validated.entities.length) setWorksheets((current) => current.map((sheet) => ({ ...sheet, entityIds: sheet.entityIds.filter((id) => validated.byId.has(id)) })))
    }).catch((loadError: unknown) => {
      if (alive) setError(loadError instanceof Error ? loadError.message : 'Unable to load the supplied CO₂ dataset.')
    })
    return () => { alive = false }
  }, [reloadToken, selectedAnalyticsLayer])

  const activeSheet = worksheets.find((sheet) => sheet.id === activeSheetId) ?? worksheets[0]
  const activeDashboard = dashboards.find((dashboard) => dashboard.id === activeDashboardId) ?? dashboards[0]
  const currentEntityIds = activeSheet?.entityIds ?? []
  const loading = !index && !error
  const entities = index?.entities ?? EMPTY_ENTITIES
  const matches = useMemo(() => entities.filter((entity) => `${entity.name} ${entity.code}`.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 9), [entities, search])
  const updateSheet = <K extends keyof Worksheet,>(key: K, value: Worksheet[K]) => setWorksheets((current) => current.map((sheet) => sheet.id === activeSheet?.id ? { ...sheet, [key]: value } : sheet))
  const updateSelected = (nextIds: string[]) => {
    if (nextIds.length > 8) { setCountryLimitNotice('Up to eight series are shown together for chart legibility.'); return }
    setCountryLimitNotice('')
    const validIds = [...new Set(nextIds)].filter((id) => index?.byId.has(id))
    updateSheet('entityIds', validIds)
    updateSheet('hiddenEntityIds', (activeSheet?.hiddenEntityIds ?? []).filter((id) => validIds.includes(id)))
  }
  const chooseEntity = (id: string) => updateSelected(currentEntityIds.includes(id) ? currentEntityIds.filter((item) => item !== id) : [...currentEntityIds, id])
  const preset = (ids: string[]) => updateSelected(ids)
  const addWorksheet = () => {
    if (!activeSheet) return
    const id = makeId()
    setWorksheets((current) => [...current, { ...activeSheet, id, name: `Worksheet ${current.length + 1}`, shelves: { ...activeSheet.shelves, columns: [...activeSheet.shelves.columns], rows: [...activeSheet.shelves.rows], color: [...activeSheet.shelves.color], filters: [...activeSheet.shelves.filters] }, hiddenEntityIds: [...activeSheet.hiddenEntityIds] }])
    setActiveSheetId(id)
    setWorkspaceMode('worksheet')
    setRenameSheet(true)
  }
  const deleteWorksheet = () => {
    if (worksheets.length <= 1 || !activeSheet) return
    const next = worksheets.filter((sheet) => sheet.id !== activeSheet.id)
    setWorksheets(next)
    setActiveSheetId(next[0].id)
    setDashboards((current) => current.map((dashboard) => ({ ...dashboard, sheetIds: dashboard.sheetIds.filter((id) => id !== activeSheet.id) })))
  }
  const createDashboard = () => {
    const id = makeId()
    setDashboards((current) => [...current, { id, name: `Dashboard ${current.length + 1}`, sheetIds: [] }])
    setActiveDashboardId(id)
    setWorkspaceMode('dashboard')
  }
  const addViewToDashboard = () => {
    if (!activeDashboard || !activeSheet || activeDashboard.sheetIds.includes(activeSheet.id)) return
    setDashboards((current) => current.map((dashboard) => dashboard.id === activeDashboard.id ? { ...dashboard, sheetIds: [...dashboard.sheetIds, activeSheet.id] } : dashboard))
  }
  const reorderDashboardView = (from: number, to: number) => {
    if (!activeDashboard) return
    const ids = [...activeDashboard.sheetIds]
    const [item] = ids.splice(from, 1)
    ids.splice(to, 0, item)
    setDashboards((current) => current.map((dashboard) => dashboard.id === activeDashboard.id ? { ...dashboard, sheetIds: ids } : dashboard))
  }
  const onDropDashboard = (targetId: string, event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    const sourceId = event.dataTransfer.getData('text/plain')
    if (!activeDashboard || sourceId === targetId) return
    const from = activeDashboard.sheetIds.indexOf(sourceId)
    const to = activeDashboard.sheetIds.indexOf(targetId)
    if (from >= 0 && to >= 0) reorderDashboardView(from, to)
  }
  const availablePreset = (codes: string[]) => codes.filter((id) => index?.byId.has(id))

  if (selectedAnalyticsLayer === 'vegetation') return <VegetationAnalyticsStudio onClose={onClose} onChangeLayer={() => setSelectedAnalyticsLayer(null)} />
  if (selectedAnalyticsLayer === 'water') return <WaterAnalyticsStudio onClose={onClose} onChangeLayer={() => setSelectedAnalyticsLayer(null)} />
  if (selectedAnalyticsLayer === 'wildfires') return <WildfireAnalyticsStudio onClose={onClose} onChangeLayer={() => setSelectedAnalyticsLayer(null)} />
  if (selectedAnalyticsLayer === 'combined') return <CombinedAnalyticsDashboard onClose={onClose} onChangeLayer={() => setSelectedAnalyticsLayer(null)} />
  if (!selectedAnalyticsLayer) return <main className="carbon-analytics-studio cas-picker-mode" aria-label="Analytics Studio layer selection"><AnalyticsLayerPicker onSelect={setSelectedAnalyticsLayer} onClose={onClose} /></main>

  return <main className={`carbon-analytics-studio${focusCanvas ? ' is-focused' : ''}`} aria-label="CO₂ emissions comparative intelligence">
    <header className="cas-header">
      <div className="cas-brand"><span className="cas-brand-glyph">▥</span><div><small>EARTH OS / INTELLIGENCE STUDIO</small><h1>CO₂ emissions <b>comparative intelligence</b></h1></div></div>
      <div className="cas-source-stamp"><i /> SOURCE REGISTER <strong>2024 REFERENCE</strong></div>
      <button className="cas-back-to-layers" onClick={() => { setFocusCanvas(false); setSelectedAnalyticsLayer(null) }}>← <span>CHANGE LAYER</span></button>
      <button className="cas-focus-toggle" onClick={() => setFocusCanvas(true)} aria-label="Hide workspace bars and expand the analysis canvas">⌗ <span>FOCUS CANVAS</span></button>
      <button className="cas-close" onClick={onClose}><span>←</span> RETURN TO GLOBE</button>
    </header>
    {focusCanvas && <div className="cas-focus-dock"><button onClick={() => setFocusCanvas(false)}>☷ <span>SHOW PANELS</span></button><button onClick={onClose} aria-label="Return to globe">← <span>EXIT STUDIO</span></button></div>}
    <div className="cas-body">
      <aside className="cas-explorer">
        <div className="cas-panel-heading"><span>01 / ENTITY REGISTER</span><small>{index ? `${index.entities.length} VALID IDS` : 'CHECKING SOURCE'}</small></div>
        {loading && <p className="cas-status">Loading supplied emissions archive…</p>}
        {error && <ErrorState message={error} onRetry={() => { setIndex(null); setError(''); setReloadToken((token) => token + 1) }} />}
        {index && <>
          <label className="cas-search"><span>SEARCH COUNTRY OR REGION</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or entity code" /></label>
          <div className="cas-entity-results" role="listbox" aria-label="Countries and regions">
            {matches.map((entity) => <button key={entity.id} role="option" aria-selected={currentEntityIds.includes(entity.id)} onClick={() => chooseEntity(entity.id)}>
              <i className={entity.isCountry ? 'cas-entity-mark country' : 'cas-entity-mark region'} /> <span>{entity.name}<small>{entity.code} · {entity.isCountry ? 'COUNTRY' : 'AGGREGATE'} · {entity.startYear}—{entity.endYear}</small></span><b>{currentEntityIds.includes(entity.id) ? '−' : '+'}</b>
            </button>)}
            {!matches.length && <p>No valid entities match this search.</p>}
          </div>
          <div className="cas-selected-entities"><span>IN COMPARISON · {currentEntityIds.length}/8</span></div>
          {countryLimitNotice && <p className="cas-inline-note" role="status">{countryLimitNotice}</p>}
          <div className="cas-presets"><span>COMPARISON PRESETS</span><button onClick={() => preset(availablePreset(['IND', 'CHN']))}>INDIA / CHINA</button><button onClick={() => preset(availablePreset(['IND', 'USA']))}>INDIA / UNITED STATES</button><button onClick={() => preset(availablePreset(['CHN', 'USA']))}>CHINA / UNITED STATES</button><button onClick={() => preset(availablePreset([currentEntityIds.find((id) => id !== index.worldId) ?? 'IND', index.worldId ?? 'OWID_WRL']))}>COUNTRY / WORLD</button></div>
          <div className="cas-archive-quality"><span>ARCHIVE VALIDATION</span><p>{index.dataCount} declared entities · {index.entities.length} selectable by unique code</p><p>{index.excludedCount} records excluded due to missing or invalid IDs / series</p><p>Per-capita field unavailable for {index.perCapitaUnavailableCount} entities</p><small>Supplied JSON · reference year {index.referenceYear}</small></div>
        </>}
      </aside>

      <section className="cas-workbench">
        <div className="cas-workbench-head">
          <div className="cas-tabs" role="tablist" aria-label="Studio view"><button className={workspaceMode === 'worksheet' ? 'active' : ''} role="tab" aria-selected={workspaceMode === 'worksheet'} onClick={() => setWorkspaceMode('worksheet')}>WORKSHEET</button><button className={workspaceMode === 'dashboard' ? 'active' : ''} role="tab" aria-selected={workspaceMode === 'dashboard'} onClick={() => { if (!dashboards.length) createDashboard(); else setWorkspaceMode('dashboard') }}>DASHBOARD</button></div>
          <div className="cas-actions"><button onClick={addWorksheet}>＋ NEW WORKSHEET</button><button onClick={createDashboard}>＋ NEW DASHBOARD</button></div>
        </div>

        {workspaceMode === 'worksheet' && activeSheet && index && <>
          <div className="cas-sheet-register">
            <div className="cas-sheet-tabs" role="tablist" aria-label="Worksheets">{worksheets.map((sheet, i) => <button key={sheet.id} className={sheet.id === activeSheet.id ? 'active' : ''} role="tab" aria-selected={sheet.id === activeSheet.id} onClick={() => { setActiveSheetId(sheet.id); setRenameSheet(false) }}><span>{String(i + 1).padStart(2, '0')}</span>{sheet.name}</button>)}</div>
            <div className="cas-sheet-edit">{renameSheet ? <input autoFocus aria-label="Worksheet name" value={activeSheet.name} onChange={(event) => updateSheet('name', event.target.value)} onBlur={() => setRenameSheet(false)} onKeyDown={(event) => { if (event.key === 'Enter') setRenameSheet(false) }} /> : <button title="Rename active worksheet" onClick={() => setRenameSheet(true)}>✎ RENAME</button>}<button disabled={worksheets.length <= 1} title="Delete worksheet" onClick={deleteWorksheet}>⌫ DELETE</button></div>
          </div>
          <div className="cas-time-controls">
            <label><span>START YEAR</span><input type="number" min={Math.min(...entities.map((entity) => entity.startYear))} max={activeSheet.endYear} value={activeSheet.startYear} onChange={(event) => updateSheet('startYear', Math.min(Number(event.target.value), activeSheet.endYear))} /></label>
            <div className="cas-range-track"><i style={{ left: `${Math.max(0, (activeSheet.startYear - 1750) / 275 * 100)}%`, right: `${Math.max(0, (2100 - activeSheet.endYear) / 275 * 100)}%` }} /></div>
            <label><span>END YEAR</span><input type="number" min={activeSheet.startYear} max={Math.max(...entities.map((entity) => entity.endYear))} value={activeSheet.endYear} onChange={(event) => updateSheet('endYear', Math.max(Number(event.target.value), activeSheet.startYear))} /></label>
            <span className="cas-reference">2024 DATASET REFERENCE · FULL OBSERVED SERIES RETAINED</span>
          </div>
          <div className="cas-context-strip" aria-label="Active analysis selections">
            <span className="cas-context-label">ACTIVE SELECTIONS</span>
            {currentEntityIds.map((id, colorIndex) => <button className="cas-context-chip" key={id} onClick={() => chooseEntity(id)} aria-label={`Remove ${index.byId.get(id)?.name ?? id} from comparison`}><i style={{ background: PALETTE[colorIndex % PALETTE.length] }} />{index.byId.get(id)?.name ?? id}<b>×</b></button>)}
            <button className="cas-context-chip" onClick={() => updateSheet('measure', 'annual')} aria-label="Reset measure to annual emissions"><i className="cas-chip-mark measure" />{getCarbonMeasureLabel(activeSheet.measure)}<b>×</b></button>
            <button className="cas-context-chip" onClick={() => { updateSheet('startYear', Math.min(...entities.map((entity) => entity.startYear))); updateSheet('endYear', Math.max(...entities.map((entity) => entity.endYear))) }} aria-label="Reset to the full observed year range"><i className="cas-chip-mark range" />{activeSheet.startYear}–{activeSheet.endYear}<b>×</b></button>
          </div>
          <div className="cas-chart-panel"><ChartPanel index={index} sheet={activeSheet} onChange={updateSheet} onSelectEntity={(id) => { setHoveredEntity(id); if (!currentEntityIds.includes(id)) chooseEntity(id) }} hoveredYear={hoveredYear} onYear={setHoveredYear} /></div>
          <div className="cas-chart-underbar"><span>{getCarbonMeasureUnit(activeSheet.measure)} · annual observations · gaps denote missing values</span><span>HOVER CHART POINTS TO LINK YEAR AND ENTITY</span></div>
          <TableView index={index} entityIds={currentEntityIds} year={hoveredYear ?? activeSheet.endYear} hoveredEntity={hoveredEntity} onEntity={setHoveredEntity} />
        </>}

        {workspaceMode === 'dashboard' && <section className="cas-dashboard-view">
          <div className="cas-dashboard-tabs">{dashboards.map((dashboard) => <button className={dashboard.id === activeDashboard?.id ? 'active' : ''} key={dashboard.id} onClick={() => setActiveDashboardId(dashboard.id)}>{dashboard.name}</button>)}</div>
          {activeDashboard && <><header><div><span>COMPOSITE WORKSPACE</span><input aria-label="Dashboard name" value={activeDashboard.name} onChange={(event) => setDashboards((current) => current.map((item) => item.id === activeDashboard.id ? { ...item, name: event.target.value } : item))} /></div><button onClick={addViewToDashboard} disabled={!activeSheet || activeDashboard.sheetIds.includes(activeSheet.id)}>＋ ADD ACTIVE WORKSHEET</button></header>
            <div className="cas-dashboard-grid" onDragOver={(event) => event.preventDefault()}>
              {activeDashboard.sheetIds.map((sheetId, position) => {
                const sheet = worksheets.find((item) => item.id === sheetId)
                if (!sheet || !index) return null
                return <article key={sheetId} className={`cas-dashboard-card span-${sheet.span}`} draggable onDragStart={(event) => event.dataTransfer.setData('text/plain', sheetId)} onDrop={(event) => onDropDashboard(sheetId, event)} onDragOver={(event) => event.preventDefault()}>
                  <header><button onClick={() => { setActiveSheetId(sheet.id); setWorkspaceMode('worksheet') }}>{sheet.name} ↗</button><div><button onClick={() => updateSheetForId(setWorksheets, sheet.id, 'span', sheet.span === 1 ? 2 : 1)}>{sheet.span === 1 ? 'WIDE' : 'HALF'}</button><button disabled={position === 0} onClick={() => reorderDashboardView(position, position - 1)}>↑</button><button disabled={position === activeDashboard.sheetIds.length - 1} onClick={() => reorderDashboardView(position, position + 1)}>↓</button><button onClick={() => setDashboards((current) => current.map((item) => item.id === activeDashboard.id ? { ...item, sheetIds: item.sheetIds.filter((id) => id !== sheetId) } : item))}>×</button></div></header>
                  <div className="cas-dashboard-mini"><ChartPanel index={index} sheet={sheet} onChange={(key, value) => updateSheetForId(setWorksheets, sheet.id, key, value)} onSelectEntity={(id) => setHoveredEntity(id)} hoveredYear={hoveredYear} onYear={setHoveredYear} /></div>
                </article>
              })}
              {!activeDashboard.sheetIds.length && <div className="cas-dashboard-empty"><span>NO VIEWS REGISTERED</span><p>Create a worksheet, then add it to this dashboard.</p></div>}
            </div>
          </>}
        </section>}
        {loading && <div className="cas-loading-ribbon">CONNECTING TO SUPPLIED CO₂ ARCHIVE</div>}
      </section>
    </div>
    <footer className="cas-footer"><span>DATA SOURCE · CO₂ EMISSIONS 2024 REFERENCE JSON</span><span>EARTH OS / ANALYTICS STUDIO</span><span>WGS 84 GLOBE CONTEXT PRESERVED</span></footer>
  </main>
}

function updateSheetForId<K extends keyof Worksheet>(setWorksheets: Dispatch<SetStateAction<Worksheet[]>>, id: string, key: K, value: Worksheet[K]) {
  setWorksheets((current) => current.map((sheet) => sheet.id === id ? { ...sheet, [key]: value } : sheet))
}
