import './AirQualityPanel.css'

type AirData = {
  current: Record<string, number | string | null>
  current_units?: Record<string, string>
  timezone?: string
  source?: string
  model?: string
  retrievedAt?: string
  cached?: boolean
  hourly?: {
    time: string[]
    us_aqi?: (number | null)[]
    european_aqi?: (number | null)[]
    pm2_5?: (number | null)[]
    pm10?: (number | null)[]
  }
}

type Props = {
  data: AirData | null
  loading: boolean
  error: string
  locationName: string
  onRetry: () => void
}

const format = (value: number | string | null | undefined, digits = 1) => {
  if (value == null || value === '') return '—'
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number.toFixed(digits) : '—'
}

function category(aqi: number) {
  if (aqi <= 50) return ['Good', 'good']
  if (aqi <= 100) return ['Moderate', 'moderate']
  if (aqi <= 150) return ['Sensitive groups', 'elevated']
  if (aqi <= 200) return ['Unhealthy', 'unhealthy']
  if (aqi <= 300) return ['Very unhealthy', 'very-unhealthy']
  return ['Hazardous', 'hazardous']
}

function Sparkline({ values }: { values: (number | null)[] }) {
  const points = values.map((value, index) => ({ value: Number(value), index }))
    .filter((point) => Number.isFinite(point.value))
  if (points.length < 2) return <div className="air-chart-empty">Forecast curve unavailable</div>
  const min = Math.min(...points.map((point) => point.value))
  const max = Math.max(...points.map((point) => point.value))
  const span = max - min || 1
  const coords = points.map((point) => `${(point.index / Math.max(values.length - 1, 1)) * 100},${90 - ((point.value - min) / span) * 76}`).join(' ')
  return <svg className="air-sparkline" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Air quality index forecast for the next three days">
    {[25, 50, 75].map((y) => <line key={y} x1="0" x2="100" y1={y} y2={y} className="air-gridline" />)}
    <polyline points={coords} className="air-sparkline-line" />
  </svg>
}

export default function AirQualityPanel({ data, loading, error, locationName, onRetry }: Props) {
  const rawAqi = data?.current.us_aqi
  const currentAqi = rawAqi == null ? Number.NaN : Number(rawAqi)
  const aqiState = Number.isFinite(currentAqi) ? category(currentAqi) : ['—', 'moderate']
  const forecast = data?.hourly?.us_aqi ?? []
  const futureAqi = forecast.slice(0, 48).filter((value) => value != null).map(Number).filter(Number.isFinite)
  const peak = futureAqi.length ? Math.max(...futureAqi) : null
  const minimum = futureAqi.length ? Math.min(...futureAqi) : null
  const pollutants = [
    ['PM2.5', 'pm2_5', 'µg/m³'], ['PM10', 'pm10', 'µg/m³'],
    ['OZONE', 'ozone', 'µg/m³'], ['NITROGEN DIOXIDE', 'nitrogen_dioxide', 'µg/m³'],
    ['SULPHUR DIOXIDE', 'sulphur_dioxide', 'µg/m³'], ['CARBON MONOXIDE', 'carbon_monoxide', 'µg/m³'],
  ] as const

  return <section className="air-panel" aria-label="Air quality intelligence">
    <header className="air-panel-heading">
      <div><span className="air-eyebrow">ATMOSPHERIC TELEMETRY / CAMS</span><h2>Air quality intelligence</h2>
        <p>{locationName || 'Select a point on the globe to inspect air quality.'}</p></div>
      <span className={`air-feed ${loading ? 'is-loading' : data ? 'is-live' : 'is-idle'}`}><i />{loading ? 'SYNCING' : data ? (data.cached ? 'CACHED' : 'LIVE FEED') : 'STANDBY'}</span>
    </header>
    {!locationName ? <div className="air-empty-state"><span>⌖</span><strong>Choose a location</strong><p>Click a point on the globe to load local pollutant readings and the 48 hour outlook.</p></div> : null}
    {loading && <div className="air-loading"><i /> Fetching modelled air quality for {locationName}…</div>}
    {error && <div className="air-error" role="alert"><span>{error}</span><button onClick={onRetry}>Retry ↻</button></div>}
    {data && !loading && <>
      <div className={`air-hero air-${aqiState[1]}`}>
        <div><span className="air-eyebrow">US AIR QUALITY INDEX</span><strong className="air-aqi-number">{format(data.current.us_aqi, 0)}</strong><span className="air-category">{aqiState[0]}</span></div>
        <div className="air-eu-aqi"><span>EUROPEAN AQI</span><strong>{format(data.current.european_aqi, 0)}</strong></div>
        <div className="air-hero-orbit" aria-hidden="true"><i /><i /><i /></div>
      </div>
      <div className="air-forecast-card">
        <div className="air-card-heading"><div><span className="air-eyebrow">MODEL OUTLOOK</span><h3>Next 48 hours</h3></div><span className="air-range">AQI {format(minimum, 0)}–{format(peak, 0)}</span></div>
        <Sparkline values={forecast.slice(0, 48)} />
        <div className="air-chart-labels"><span>NOW</span><span>+24H</span><span>+48H</span></div>
        <p className="air-forecast-caption">Hourly model guidance · local time {data.timezone || 'at selected location'}</p>
      </div>
      <div className="air-pollutant-heading"><span className="air-eyebrow">CURRENT COMPOSITION</span><span>CONCENTRATION</span></div>
      <div className="air-pollutants">{pollutants.map(([label, key, unit], index) => <article key={key} className="air-pollutant"><span className="air-pollutant-index">0{index + 1}</span><span>{label}</span><strong>{format(data.current[key])}<small> {unit}</small></strong></article>)}</div>
      <div className="air-method-note"><span className="air-method-mark">i</span><p>Forecast values are model estimates, not regulatory monitoring station measurements. AQI is a screening indicator and may differ from local official readings.</p></div>
      <footer className="air-attribution">SOURCE: <a href="https://open-meteo.com/en/docs/air-quality-api" target="_blank" rel="noreferrer">OPEN-METEO AIR QUALITY API</a> · CAMS GLOBAL FORECAST · {data.retrievedAt ? new Date(data.retrievedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}</footer>
    </>}
  </section>
}
