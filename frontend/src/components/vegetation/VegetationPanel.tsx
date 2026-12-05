import { useEffect, useMemo, useState } from 'react'
import type { VegetationMetric, VegetationRecord } from './vegetationData'
import { formatHectares, vegetationThresholds, vegetationValue } from './vegetationData'
import VegetationJsonInspector from './VegetationJsonInspector'
import './VegetationPanel.css'

type Props = {
  years: number[]
  year: number
  metric: VegetationMetric
  records: VegetationRecord[]
  selectedCode: string | null
  hoveredCode: string | null
  loading: boolean
  error: string
  globalTotal: number
  showFill: boolean
  showMarks: boolean
  showNdviImagery: boolean
  onYear: (year: number) => void
  onMetric: (metric: VegetationMetric) => void
  onSelect: (code: string) => void
  onHover: (code: string | null) => void
  onShowFill: (show: boolean) => void
  onShowMarks: (show: boolean) => void
  onShowNdviImagery: (show: boolean) => void
}

const valueLabel = (value: number | null, metric: VegetationMetric) => value == null ? 'NO DATA' : metric === 'share' ? `${value.toFixed(value < 0.1 ? 3 : 1)}%` : `${formatHectares(value)} ha`
const scaleLabel = (value: number, metric: VegetationMetric) => metric === 'share' ? `${value.toFixed(value < 0.1 ? 2 : 1)}%` : new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value)

export default function VegetationPanel(props: Props) {
  const { years, year, metric, records, selectedCode } = props
  const [query, setQuery] = useState('')
  const [playing, setPlaying] = useState(false)
  const selected = records.find((record) => record.code === selectedCode) ?? null
  const hovered = records.find((record) => record.code === props.hoveredCode) ?? null
  const inspected = hovered ?? selected
  const ranked = useMemo(() => [...records].filter((record) => vegetationValue(record, metric) != null).sort((a, b) => (vegetationValue(b, metric) ?? 0) - (vegetationValue(a, metric) ?? 0)), [records, metric])
  const filtered = ranked.filter((record) => `${record.name} ${record.code}`.toLowerCase().includes(query.toLowerCase()))
  const visible = filtered.slice(0, 10)
  const activeMatch = filtered.find((record) => record.code === selectedCode)
  if (activeMatch && !visible.some((record) => record.code === selectedCode)) visible.push(activeMatch)
  const yearIndex = years.indexOf(year)
  const max = Math.max(1, ...ranked.map((record) => vegetationValue(record, metric) ?? 0))
  const breaks = vegetationThresholds(ranked, metric)
  const scaleStops = ranked.length ? [vegetationValue(ranked.at(-1)!, metric) ?? 0, ...breaks, vegetationValue(ranked[0], metric) ?? 0] : []
  const trend = inspected?.history.filter((item) => item.year <= year).slice(-7) ?? []
  const trendMax = Math.max(1, ...trend.map((item) => item.hectares))
  const selectedRow = inspected ? { Entity: inspected.name, Code: inspected.code, Year: inspected.year, total_deforestation: inspected.hectares } : null

  useEffect(() => {
    if (!playing || !years.length) return
    const timer = window.setInterval(() => props.onYear(years[(Math.max(0, years.indexOf(year)) + 1) % years.length]), 1200)
    return () => window.clearInterval(timer)
  }, [playing, year, years, props.onYear])

  return <section className="vegetation-panel" aria-label="Forest change explorer">
    <header className="veg-heading">
      <div><span className="veg-kicker">FOREST SYSTEMS / CHANGE RECORD</span><h2>Vegetation monitor</h2></div>
      <span className={`veg-archive-status ${props.loading ? 'is-syncing' : ''}`}><i />{props.loading ? 'LOADING' : 'ARCHIVE'}</span>
    </header>

    <div className="veg-scope"><span>DATA WINDOW</span><strong>{years[0] ?? '—'}—{years.at(-1) ?? '—'}</strong><small>AGRICULTURE & PLANTATION DEFORESTATION · HA / YEAR</small></div>
    <p className="veg-scope-note">Country marks and shading show the historical forest-change archive. NDVI shows the selected year’s December NASA MODIS monthly composite.</p>

    {props.error && <p className="veg-error" role="alert">{props.error}</p>}
    <div className="veg-year-row"><span>SELECTED YEAR</span><strong>{year || '—'}</strong><button className="veg-play" onClick={() => setPlaying(!playing)} aria-pressed={playing} aria-label={playing ? 'Pause year animation' : 'Play year animation'}>{playing ? 'Ⅱ PAUSE' : '▶ PLAY'}</button></div>
    <div className="veg-timeline"><button aria-label="Previous year" disabled={yearIndex <= 0} onClick={() => { setPlaying(false); props.onYear(years[yearIndex - 1]) }}>−</button><input aria-label="Historical forest change year" type="range" min="0" max={Math.max(0, years.length - 1)} value={Math.max(0, yearIndex)} step="1" onChange={(event) => { setPlaying(false); props.onYear(years[Number(event.target.value)]) }} /><button aria-label="Next year" disabled={yearIndex >= years.length - 1} onClick={() => { setPlaying(false); props.onYear(years[yearIndex + 1]) }}>+</button></div>
    <div className="veg-year-ticks">{years.map((item, index) => <button key={item} aria-pressed={year === item} onClick={() => { setPlaying(false); props.onYear(item) }}>{index % 4 === 0 || index === years.length - 1 ? item : '·'}</button>)}</div>

    <div className="veg-metric-toggle" role="group" aria-label="Map metric"><button className={metric === 'hectares' ? 'active' : ''} aria-pressed={metric === 'hectares'} onClick={() => props.onMetric('hectares')}>Annual hectares</button><button className={metric === 'share' ? 'active' : ''} aria-pressed={metric === 'share'} onClick={() => props.onMetric('share')}>Share of world</button></div>

    <div className="veg-total"><span>WORLD TOTAL · {year}</span><strong>{formatHectares(props.globalTotal)} <small>ha</small></strong><i>MODELED AGRICULTURAL & PLANTATION LOSS</i></div>

    <div className="veg-map-controls"><span className="veg-kicker">MAP LAYERS</span><label><input type="checkbox" checked={props.showNdviImagery} onChange={(event) => props.onShowNdviImagery(event.target.checked)} /> NDVI satellite layer</label><label><input type="checkbox" checked={props.showFill} onChange={(event) => props.onShowFill(event.target.checked)} /> Country intensity</label><label><input type="checkbox" checked={props.showMarks} onChange={(event) => props.onShowMarks(event.target.checked)} /> Country marks</label></div>
    <div className="veg-legend"><div className="veg-legend-title"><span>LOW</span><span>COUNTRY QUANTILE · {metric === 'share' ? 'WORLD SHARE' : 'ANNUAL HA'}</span><span>HIGH</span></div><div className="veg-colour-ramp" /><div className="veg-scale-ticks">{scaleStops.map((value, index) => <span key={`${index}-${value}`}>{scaleLabel(value, metric)}</span>)}</div></div>
    <p className="veg-key-note"><i /> Dot size = relative annual loss · amber outline = selected country</p>

    <label className="veg-search-label" htmlFor="veg-country-search">COUNTRY INSPECTOR · {ranked.length} RECORDS</label>
    <input id="veg-country-search" className="veg-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search country or ISO code" />
    <div className="veg-country-list" role="listbox" aria-label="Ranked countries">
      {visible.map((record, index) => <button key={record.code} role="option" aria-selected={record.code === selectedCode} className={`veg-country ${record.code === selectedCode ? 'selected' : ''} ${record.code === props.hoveredCode ? 'hovered' : ''}`} onClick={() => props.onSelect(record.code)} onMouseEnter={() => props.onHover(record.code)} onMouseLeave={() => props.onHover(null)} onFocus={() => props.onHover(record.code)} onBlur={() => props.onHover(null)}>
        <span className="veg-rank">{String(index + 1).padStart(2, '0')}</span><span className="veg-name">{record.name}<small>{record.code}</small></span><strong>{valueLabel(vegetationValue(record, metric), metric)}</strong><span className="veg-bar"><i style={{ width: `${Math.max(1, (vegetationValue(record, metric) ?? 0) / max * 100)}%` }} /></span>
      </button>)}
      {!visible.length && <p className="veg-empty">{props.error ? 'The historical record is unavailable.' : 'No country records match this search.'}</p>}
    </div>

    {inspected && <section className="veg-country-detail" aria-live="polite"><div className="veg-detail-title"><div><span className="veg-kicker">{hovered ? 'HOVER TARGET' : 'ACTIVE REGION'} · {inspected.code}</span><h3>{inspected.name}</h3></div><strong>{valueLabel(vegetationValue(inspected, metric), metric)}</strong></div>
      <div className="veg-trend-head"><span>ANNUAL RECORD</span><span>{trend[0]?.year ?? '—'}—{year}</span></div>
      <div className="veg-trend-bars" role="img" aria-label={`${inspected.name} annual deforestation trend`}>
        {trend.map((item) => <div key={item.year} title={`${item.year}: ${formatHectares(item.hectares)} hectares`}><i style={{ height: `${Math.max(3, item.hectares / trendMax * 100)}%` }} /><small>{String(item.year).slice(-2)}</small></div>)}
      </div>
      <p className="veg-detail-delta">{inspected.hectares == null || inspected.previousHectares == null ? 'No previous-year comparison' : `${inspected.hectares >= inspected.previousHectares ? '▲' : '▼'} ${Math.abs(inspected.hectares - inspected.previousHectares).toLocaleString(undefined, { maximumFractionDigits: 0 })} ha vs ${year - 1}`}</p>
      <VegetationJsonInspector value={{ source: 'Singh et al. / Our World in Data', indicator: 'total_deforestation', unit: 'hectares', current: selectedRow, series: inspected.history }} title={`${inspected.name} · ${year}`} />
    </section>}

    <footer className="veg-attribution">Country values: Singh et al. (2026), major processing by Our World in Data; modeled commodity-driven forest conversion. NDVI backdrop: NASA GIBS MODIS Terra, December monthly composite for the selected year. NDVI is a separate satellite product and does not supply the country deforestation values.</footer>
  </section>
}
