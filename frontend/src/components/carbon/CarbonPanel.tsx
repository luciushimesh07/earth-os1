import { useMemo, useState } from 'react'
import type { CarbonMetric, CarbonRecord } from './carbonData'
import { carbonValue } from './carbonData'
import './CarbonPanel.css'

type Props = {
  years: number[]
  year: number
  metric: CarbonMetric
  records: CarbonRecord[]
  allCountries: CarbonRecord[]
  simulationSeries: { year: number; emissions: number }[]
  simulationName: string
  selectedCode: string | null
  hoveredCode: string | null
  loading: boolean
  archiveError: string
  populationError: string
  onYear: (year: number) => void
  onMetric: (metric: CarbonMetric) => void
  onSelect: (code: string) => void
  onHover: (code: string | null) => void
}

const format = (value: number | null, metric: CarbonMetric) => value == null ? 'NO DATA' : metric === 'share_of_world'
  ? `${value.toFixed(value < 0.1 ? 3 : 2)}%`
  : `${value.toFixed(2)} t/person`

export default function CarbonPanel(props: Props) {
  const [query, setQuery] = useState('')
  const [annualCut, setAnnualCut] = useState(2)
  const [targetYear, setTargetYear] = useState(2035)
  const { years, year, metric, records, allCountries, selectedCode, simulationSeries } = props
  const selected = allCountries.find((record) => record.code === selectedCode) ?? null
  const ranked = useMemo(() => [...records].sort((a, b) => (carbonValue(b, metric) ?? -1) - (carbonValue(a, metric) ?? -1)), [records, metric])
  const matches = ranked.filter((record) => `${record.name} ${record.code}`.toLowerCase().includes(query.toLowerCase()))
  const filtered = matches.slice(0, 12)
  const activeMatch = matches.find((record) => record.code === selectedCode)
  if (activeMatch && !filtered.some((record) => record.code === activeMatch.code)) filtered.push(activeMatch)
  const yearIndex = years.indexOf(year)
  const latest = years.at(-1) === year
  const latestSimulationYear = simulationSeries.at(-1)?.year ?? 2029
  const minimumTargetYear = Math.max(2030, latestSimulationYear + 1)
  const maxTargetYear = Math.max(2050, latestSimulationYear + 1)
  const activeTargetYear = Math.min(maxTargetYear, Math.max(minimumTargetYear, targetYear))
  const legendValues = records.map((record) => carbonValue(record, metric)).filter((value): value is number => value != null && Number.isFinite(value))
  const legendMin = legendValues.length ? format(Math.min(...legendValues), metric) : 'NO DATA'
  const legendMax = legendValues.length ? format(Math.max(...legendValues), metric) : 'NO DATA'
  const simulation = useMemo(() => {
    const history = simulationSeries.slice(-5)
    if (history.length < 2) return null
    const first = history[0]
    const last = history.at(-1)!
    const span = Math.max(1, last.year - first.year)
    const rawTrend = Math.pow(last.emissions / first.emissions, 1 / span) - 1
    const baselineRate = Number.isFinite(rawTrend) ? Math.max(-0.1, Math.min(0.1, rawTrend)) : 0
    const horizon = Math.max(1, activeTargetYear - last.year)
    const baseline = last.emissions * Math.pow(1 + baselineRate, horizon)
    const scenarioRate = Math.max(-0.5, baselineRate - annualCut / 100)
    const scenario = last.emissions * Math.pow(1 + scenarioRate, horizon)
    let cumulativeSaved = 0
    for (let step = 1; step <= horizon; step += 1) {
      cumulativeSaved += last.emissions * (Math.pow(1 + baselineRate, step) - Math.pow(1 + scenarioRate, step))
    }
    return { history, last, baselineRate, scenarioRate, baseline, scenario, cumulativeSaved, horizon }
  }, [simulationSeries, annualCut, activeTargetYear])
  const projectionPoints = useMemo(() => {
    if (!simulation) return []
    const { last, baselineRate, scenarioRate, horizon } = simulation
    return Array.from({ length: horizon + 1 }, (_, step) => ({
      year: last.year + step,
      baseline: last.emissions * Math.pow(1 + baselineRate, step),
      scenario: last.emissions * Math.pow(1 + scenarioRate, step),
    }))
  }, [simulation])
  const graph = useMemo(() => {
    if (!simulation || projectionPoints.length < 2) return null
    const historyPoints = simulation.history.map((point) => ({ year: point.year, emissions: point.emissions }))
    const allValues = [...historyPoints.map((point) => point.emissions), ...projectionPoints.flatMap((point) => [point.baseline, point.scenario])]
    const floor = Math.min(...allValues) * 0.94
    const ceiling = Math.max(...allValues) * 1.06
    const startYear = historyPoints[0].year
    const endYear = projectionPoints.at(-1)!.year
    const x = (value: number) => 7 + ((value - startYear) / Math.max(1, endYear - startYear)) * 286
    const y = (value: number) => 90 - ((value - floor) / Math.max(1, ceiling - floor)) * 78
    const path = (points: { year: number; emissions: number }[]) => points.map((point, index) => `${index ? 'L' : 'M'}${x(point.year).toFixed(1)},${y(point.emissions).toFixed(1)}`).join(' ')
    const hist = path(historyPoints)
    const baseline = path([...historyPoints, ...projectionPoints.slice(1).map((point) => ({ year: point.year, emissions: point.baseline }))])
    const scenario = path([...historyPoints, ...projectionPoints.slice(1).map((point) => ({ year: point.year, emissions: point.scenario }))])
    return { hist, baseline, scenario, startYear, endYear }
  }, [simulation, projectionPoints])
  const formatEmissions = (value: number) => {
    if (value >= 1e9) return `${(value / 1e9).toFixed(2)} Gt`
    if (value >= 1e6) return `${(value / 1e6).toFixed(1)} Mt`
    if (value >= 1e3) return `${(value / 1e3).toFixed(1)} kt`
    return `${Math.round(value).toLocaleString()} t`
  }

  return <section className="carbon-panel" aria-label="Carbon emissions explorer">
    <header className="carbon-heading">
      <div><span className="carbon-eyebrow">GLOBAL TELEMETRY / CO₂</span><h2>Emissions monitor</h2></div>
      <span className="carbon-live"><i /> {props.loading ? 'SYNCING' : 'ARCHIVE'}</span>
    </header>
    <div className="carbon-year-readout"><span>ANALYSIS YEAR</span><strong>{year || '—'}</strong><small>{latest ? 'LATEST AVAILABLE' : 'HISTORICAL RECORD'}</small></div>
    <div className="carbon-timeline">
      <button aria-label="Previous year" disabled={yearIndex <= 0} onClick={() => props.onYear(years[yearIndex - 1])}>−</button>
      <input aria-label="Emissions year" type="range" min="0" max={Math.max(0, years.length - 1)} step="1" value={Math.max(0, yearIndex)} onChange={(event) => props.onYear(years[Number(event.target.value)])} />
      <button aria-label="Next year" disabled={yearIndex >= years.length - 1} onClick={() => props.onYear(years[yearIndex + 1])}>+</button>
    </div>
    <div className="carbon-year-ticks">{years.map((item) => <button key={item} aria-pressed={year === item} onClick={() => props.onYear(item)}>{item}</button>)}</div>

    <div className="carbon-mode" role="group" aria-label="Emissions metric">
      <button className={metric === 'per_capita' ? 'is-active' : ''} aria-pressed={metric === 'per_capita'} onClick={() => props.onMetric('per_capita')}>Per capita</button>
      <button className={metric === 'share_of_world' ? 'is-active' : ''} aria-pressed={metric === 'share_of_world'} onClick={() => props.onMetric('share_of_world')}>Share of world</button>
    </div>
    {metric === 'per_capita' && <p className="carbon-source-note">{props.populationError || (props.loading ? 'Loading population observations…' : 'CO₂ tonnes per resident · World Bank population series')}</p>}

    <div className="carbon-legend"><div className="carbon-ramp" /><div className="carbon-legend-ends"><span>{legendMin}</span><span>{legendMax}</span></div></div>
    <p className="carbon-map-key"><span className="carbon-key-dot" /> Dot size = country rank <span className="carbon-key-ring" /> Amber ring = active country</p>

    <label className="carbon-search-label" htmlFor="carbon-country-search">COUNTRY INSPECTOR</label>
    <input id="carbon-country-search" className="carbon-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search country or ISO code" />
    {props.archiveError && <p className="carbon-error" role="alert">{props.archiveError}</p>}
    <div className="carbon-country-list" role="listbox" aria-label="Ranked countries">
      {filtered.map((record, index) => <button key={record.code} role="option" aria-selected={record.code === selectedCode} className={`carbon-country ${record.code === selectedCode ? 'is-selected' : ''} ${record.code === props.hoveredCode ? 'is-hovered' : ''}`} onClick={() => props.onSelect(record.code)} onMouseEnter={() => props.onHover(record.code)} onMouseLeave={() => props.onHover(null)} onFocus={() => props.onHover(record.code)} onBlur={() => props.onHover(null)}>
        <span className="carbon-rank">{String(index + 1).padStart(2, '0')}</span><span className="carbon-country-name">{record.name}<small>{record.code}</small></span><strong>{format(carbonValue(record, metric), metric)}</strong>
      </button>)}
      {!filtered.length && <p className="carbon-empty">{props.archiveError ? 'Country rankings unavailable.' : props.loading ? 'Loading emissions archive…' : 'No country observations for this year.'}</p>}
    </div>
    {selected && <article className="carbon-detail" aria-live="polite"><div><span className="carbon-eyebrow">ACTIVE TARGET</span><h3>{selected.name}</h3></div><strong>{format(carbonValue(selected, metric), metric)}</strong><p>{selected.previousEmissions == null || selected.previousEmissions <= 0 ? 'No previous-year comparison' : `${selected.previousEmissions < selected.emissions ? '▲' : '▼'} ${Math.abs((selected.emissions / selected.previousEmissions - 1) * 100).toFixed(1)}% annual emissions change`}</p><small>{selected.emissions.toLocaleString(undefined, { maximumFractionDigits: 0 })} tonnes CO₂ emitted in {year}</small></article>}
    <section className="carbon-simulation" aria-label="Illustrative CO2 emissions scenario">
      <header className="carbon-simulation-heading"><div><span className="carbon-eyebrow">SCENARIO LAB / CO₂</span><h3>Emissions trajectory</h3></div><span className="carbon-simulation-tag">ILLUSTRATIVE</span></header>
      <div className="carbon-simulation-scope"><span>MODEL SCOPE</span><strong>{props.simulationName}</strong></div>
      {simulation && graph ? <>
        <div className="carbon-simulation-controls">
          <label><span>Additional annual reduction</span><strong>{annualCut.toFixed(1)} pp</strong></label>
          <input aria-label="Additional annual reduction in percentage points" type="range" min="0" max="10" step="0.5" value={annualCut} onChange={(event) => setAnnualCut(Number(event.target.value))} />
          <label className="carbon-target-label"><span>Target year</span><strong>{activeTargetYear}</strong></label>
          <input aria-label="Projection target year" type="range" min={minimumTargetYear} max={maxTargetYear} step="1" value={activeTargetYear} onChange={(event) => setTargetYear(Number(event.target.value))} />
        </div>
        <div className="carbon-simulation-chart">
          <svg viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label={`Historical and illustrative emissions projection for ${props.simulationName}`}>
            {[22, 45, 68, 90].map((y) => <line key={y} x1="6" x2="294" y1={y} y2={y} className="carbon-chart-grid" />)}
            <path d={graph.baseline} className="carbon-line-baseline" />
            <path d={graph.scenario} className="carbon-line-scenario" />
            <path d={graph.hist} className="carbon-line-history" />
          </svg>
          <div className="carbon-chart-years"><span>{graph.startYear}</span><span>{simulation.last.year} · archive</span><span>{graph.endYear}</span></div>
        </div>
        <div className="carbon-chart-legend"><span><i className="history-dot" /> OBSERVED</span><span><i className="baseline-dot" /> TREND BASELINE</span><span><i className="scenario-dot" /> SCENARIO</span></div>
        <div className="carbon-simulation-results">
          <div><span>BASELINE IN {activeTargetYear}</span><strong>{formatEmissions(simulation.baseline)}</strong></div>
          <div><span>SCENARIO IN {activeTargetYear}</span><strong>{formatEmissions(simulation.scenario)}</strong></div>
          <div className="carbon-saved"><span>MODELED CUMULATIVE DIFFERENCE</span><strong>{formatEmissions(simulation.cumulativeSaved)}</strong></div>
        </div>
        <p className="carbon-model-note">Uses the latest five available annual observations. Baseline growth is held within ±10% per year; the selected cut subtracts percentage points from that trend. This is a transparent sensitivity exercise, not an official forecast or policy pathway.</p>
      </> : <p className="carbon-empty">Not enough annual history to calculate a scenario for this target.</p>}
    </section>
    <p className="carbon-footer">Source: supplied CO₂ dataset · population: World Bank SP.POP.TOTL. Country boundaries: Natural Earth.</p>
  </section>
}
