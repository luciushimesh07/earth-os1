type HourlyWeather = {
  time: string[]
  temperature_2m?: (number | null)[]
  precipitation_probability?: (number | null)[]
  precipitation?: (number | null)[]
  wind_speed_10m?: (number | null)[]
  wind_gusts_10m?: (number | null)[]
  wind_direction_10m?: (number | null)[]
  weather_code?: (number | null)[]
}

type DailyWeather = {
  time: string[]
  temperature_2m_max?: (number | null)[]
  temperature_2m_min?: (number | null)[]
  precipitation_probability_max?: (number | null)[]
  precipitation_sum?: (number | null)[]
  wind_gusts_10m_max?: (number | null)[]
  weather_code?: (number | null)[]
}

type WeatherForecast = {
  timezone?: string
  current?: { time?: string }
  hourly?: HourlyWeather
  daily?: DailyWeather
}

type AirForecast = {
  hourly?: {
    time: string[]
    us_aqi?: (number | null)[]
    pm2_5?: (number | null)[]
  }
}

type TrendSeries = { name: string; values: (number | null)[]; color: string }

type Props = {
  weather: WeatherForecast | null
  air: AirForecast | null
  weatherLoading: boolean
  airLoading: boolean
  weatherError: string
  airError: string
  satelliteView: boolean
  onToggleSatellite: () => void
  onOpenWater: () => void
}

function findStartIndex(times: string[], currentTime?: string) {
  if (!times.length) return 0
  if (currentTime) {
    const exactIndex = times.indexOf(currentTime.slice(0, 13) + ':00')
    if (exactIndex >= 0) return exactIndex
    const nearbyIndex = times.findIndex((time) => time.slice(0, 13) >= currentTime.slice(0, 13))
    if (nearbyIndex >= 0) return nearbyIndex
  }
  return 0
}

function TrendChart({
  title,
  unit,
  times,
  series,
  fixedMax,
}: {
  title: string
  unit: string
  times: string[]
  series: TrendSeries[]
  fixedMax?: number
}) {
  const width = 320
  const height = 112
  const left = 8
  const right = 8
  const top = 12
  const bottom = 12
  const values = series.flatMap((item) => item.values.filter((value): value is number => value != null && Number.isFinite(value)))
  if (!times.length || !values.length) return null

  const floor = fixedMax ? 0 : Math.min(...values)
  const ceiling = fixedMax ?? Math.max(...values)
  const span = Math.max(ceiling - floor, 1)
  const low = fixedMax ? 0 : floor - span * 0.12
  const high = fixedMax ?? ceiling + span * 0.12
  const x = (index: number) => left + (times.length <= 1 ? 0 : index * (width - left - right) / (times.length - 1))
  const y = (value: number) => height - bottom - ((value - low) / Math.max(high - low, 1)) * (height - top - bottom)

  return (
    <section className="wx-chart">
      <div className="wx-chart-heading">
        <h4>{title}</h4>
        <span>{unit}</span>
      </div>
      <div className="wx-chart-frame">
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${title} trend over the next 24 hours`}>
          {[0, 1, 2].map((line) => {
            const gy = top + line * (height - top - bottom) / 2
            return <line key={line} x1={left} x2={width - right} y1={gy} y2={gy} className="wx-chart-gridline" />
          })}
          {series.map((item) => {
            let connected = false
            const path = item.values.map((value, index) => {
              if (value == null || !Number.isFinite(value)) {
                connected = false
                return ''
              }
              const command = connected ? 'L' : 'M'
              connected = true
              return `${command}${x(index).toFixed(1)},${y(value).toFixed(1)}`
            }).filter(Boolean).join(' ')
            return <path key={item.name} d={path} fill="none" stroke={item.color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          })}
        </svg>
      </div>
      <div className="wx-chart-axis">
        {[0, 6, 12, 18].map((hour) => <span key={hour}>{times[Math.min(hour, times.length - 1)]?.slice(11, 16) ?? '—'}</span>)}
        <span>{times[times.length - 1]?.slice(11, 16) ?? '—'}</span>
      </div>
      <div className="wx-chart-legend">
        {series.map((item) => <span key={item.name}><i style={{ backgroundColor: item.color }} />{item.name}</span>)}
      </div>
    </section>
  )
}

function weatherText(code: number | null | undefined) {
  if (code == null) return '—'
  if (code === 0) return 'CLEAR'
  if (code <= 3) return 'CLOUD'
  if (code <= 48) return 'FOG'
  if (code <= 57) return 'DRIZZLE'
  if (code <= 67) return 'RAIN'
  if (code <= 77) return 'SNOW'
  if (code === 85 || code === 86) return 'SNOW SHOWERS'
  if (code <= 82) return 'SHOWERS'
  if (code >= 95) return 'STORM'
  return 'SHOWERS'
}

function WeatherOutlook({
  weather,
  air,
  weatherLoading,
  airLoading,
  weatherError,
  airError,
  satelliteView,
  onToggleSatellite,
  onOpenWater,
}: Props) {
  const hourly = weather?.hourly
  const daily = weather?.daily
  const start = findStartIndex(hourly?.time ?? [], weather?.current?.time)
  const times = hourly?.time.slice(start, start + 24) ?? []
  const sliceSeries = (values?: (number | null)[]) => values?.slice(start, start + times.length) ?? []
  const airStart = findStartIndex(air?.hourly?.time ?? [], weather?.current?.time)
  const airTimes = air?.hourly?.time.slice(airStart, airStart + 24) ?? []
  const airValues = (values?: (number | null)[]) => values?.slice(airStart, airStart + airTimes.length) ?? []

  const precipitation = sliceSeries(hourly?.precipitation)
  const precipProbability = sliceSeries(hourly?.precipitation_probability)
  const wind = sliceSeries(hourly?.wind_speed_10m)
  const gusts = sliceSeries(hourly?.wind_gusts_10m)
  const directions = sliceSeries(hourly?.wind_direction_10m)
  const weatherCodes = sliceSeries(hourly?.weather_code)
  const validPrecipitation = precipitation.filter((value): value is number => value != null && Number.isFinite(value))
  const validProbabilities = precipProbability.filter((value): value is number => value != null && Number.isFinite(value))
  const validGusts = gusts.filter((value): value is number => value != null && Number.isFinite(value))
  const rainTotal = validPrecipitation.reduce((total, amount) => total + amount, 0)
  const peakProbability = validProbabilities.length ? Math.max(...validProbabilities) : null
  const peakGust = validGusts.length ? Math.max(...validGusts) : null
  const stormHours = weatherCodes.filter((code) => code != null && code >= 95).length
  const rainSignalHours = precipitation.filter((amount) => amount != null && amount >= 5).length
  const strongestWindIndex = gusts.reduce<number>((best, value, index) => value != null && Number.isFinite(value) && (gusts[best] == null || value > (gusts[best] as number)) ? index : best, 0)
  const hasImpactData = validPrecipitation.length + validProbabilities.length + validGusts.length + weatherCodes.filter((code) => code != null).length > 0
  const dayCount = Math.min(5, daily?.time.length ?? 0)

  return (
    <section className="weather-outlook">
      <div className="wx-module-header">
        <div>
          <p className="section-heading">ATMOSPHERIC MODEL / 01</p>
          <h3>Forecast systems</h3>
        </div>
        <span className="wx-live-chip"><i /> MODEL LINK</span>
      </div>

      <button type="button" className={`wx-satellite-toggle ${satelliteView ? 'is-active' : ''}`} onClick={onToggleSatellite} aria-pressed={satelliteView}>
        <span className="wx-satellite-icon">◉</span>
        <span className="wx-satellite-copy"><strong>{satelliteView ? 'SATELLITE VIEW ON' : 'ENABLE SATELLITE VIEW'}</strong><small>Esri World Imagery · satellite mosaic</small></span>
        <span className="wx-switch" aria-hidden="true"><i /></span>
      </button>

      {weatherLoading && <p className="weather-message">Loading local forecast…</p>}
      {weatherError && <p className="weather-error">{weatherError}</p>}
      {!weather && !weatherLoading && !weatherError && <p className="earthquake-hint">Select a point on the globe to load a local forecast and atmospheric trends.</p>}

      {weather && !weatherLoading && (
        <>
          <div className="wx-outlook-meta">
            <span>NEXT 24 HOURS</span>
            <span>{weather.timezone || 'LOCAL TIME'}</span>
          </div>

          <div className="wx-chart-stack">
            <TrendChart
              title="AIR TEMPERATURE"
              unit="°C"
              times={times}
              series={[{ name: 'Temperature', values: sliceSeries(hourly?.temperature_2m), color: '#77b5ff' }]}
            />
            <TrendChart
              title="PRECIPITATION PROBABILITY"
              unit="%"
              times={times}
              fixedMax={100}
              series={[{ name: 'Hourly probability', values: precipProbability, color: '#62c8ff' }]}
            />
            <TrendChart
              title="WIND PROFILE"
              unit="KM/H"
              times={times}
              series={[
                { name: 'Sustained', values: wind, color: '#5de0ce' },
                { name: 'Gusts', values: gusts, color: '#9baaff' },
              ]}
            />
          </div>

          <div className="wx-wind-readout">
            <span className="wx-wind-direction" style={{ transform: `rotate(${((directions[strongestWindIndex] ?? 0) + 180) % 360}deg)` }}>↑</span>
            <div><small>PEAK GUST DIRECTION</small><strong>{directions[strongestWindIndex] == null ? '—' : `${Math.round(directions[strongestWindIndex] as number)}°`} <em>FROM NORTH</em></strong></div>
            <div className="wx-wind-speed"><small>MAX GUST</small><strong>{peakGust == null ? '—' : <>{peakGust.toFixed(0)} <em>KM/H</em></>}</strong></div>
          </div>

          {dayCount > 0 && (
            <div className="wx-days">
              <div className="wx-subhead"><h4>FIVE-DAY OUTLOOK</h4><span>DAILY FORECAST</span></div>
              {daily?.time.slice(0, dayCount).map((date, index) => (
                <div className="wx-day" key={date}>
                  <span>{new Date(`${date}T12:00:00`).toLocaleDateString('en', { weekday: 'short' }).toUpperCase()}</span>
                  <span className="wx-day-code">{weatherText(daily?.weather_code?.[index])}</span>
                  <span className="wx-day-rain">{daily?.precipitation_probability_max?.[index] == null ? '—' : `${Math.round(daily.precipitation_probability_max[index] as number)}%`}</span>
                  <strong>{daily?.temperature_2m_min?.[index] == null ? '—' : `${Math.round(daily.temperature_2m_min[index] as number)}°`} / {daily?.temperature_2m_max?.[index] == null ? '—' : `${Math.round(daily.temperature_2m_max[index] as number)}°`}</strong>
                </div>
              ))}
            </div>
          )}

          <div className="wx-impact-card">
            <div className="wx-subhead"><h4>STORM & WATER SIGNAL</h4><span>24H MODEL WINDOW</span></div>
            <div className="wx-signal-grid">
              <div><span>RAIN TOTAL</span><strong>{validPrecipitation.length ? <>{rainTotal.toFixed(1)} <small>MM</small></> : '—'}</strong></div>
              <div><span>PEAK RAIN ODDS</span><strong>{peakProbability == null ? '—' : <>{Math.round(peakProbability)}<small>%</small></>}</strong></div>
              <div><span>STORM HOURS</span><strong>{stormHours.toString().padStart(2, '0')}</strong></div>
              <div><span>HEAVY RAIN HOURS</span><strong>{rainSignalHours.toString().padStart(2, '0')}</strong></div>
            </div>
            <p>{!hasImpactData ? 'Forecast signal data is unavailable for this period.' : stormHours > 0 ? `Thunderstorm codes appear in ${stormHours} forecast hour${stormHours === 1 ? '' : 's'}. Lightning, gusts, and runoff are possible local effects; check official alerts.` : rainSignalHours > 0 ? `${rainSignalHours} forecast hour${rainSignalHours === 1 ? '' : 's'} show 5 mm or more of precipitation; runoff may increase locally.` : peakGust != null && peakGust >= 50 ? 'The model shows elevated gusts; local wind exposure may affect outdoor conditions.' : 'No strong precipitation or thunderstorm signal appears in this 24-hour forecast window.'}</p>
            <button type="button" className="wx-water-link" onClick={onOpenWater}>OPEN WATER & FLOOD SYSTEMS <span>↗</span></button>
          </div>

          {airLoading && <p className="weather-message">Loading air quality forecast…</p>}
          {airError && <p className="weather-error">{airError}</p>}
          {air?.hourly && !airLoading && (
            <>
              <div className="wx-air-header">
                <div><p className="section-heading">ATMOSPHERIC MODEL / 02</p><h3>Air quality trend</h3></div>
                <span className="wx-live-chip wx-air-chip"><i /> CAMS</span>
              </div>
              <TrendChart
                title="US AIR QUALITY INDEX"
                unit="AQI"
                times={airTimes}
                fixedMax={Math.max(100, ...airValues(air.hourly.us_aqi).filter((value): value is number => value != null))}
                series={[{ name: 'US AQI', values: airValues(air.hourly.us_aqi), color: '#c1a1ff' }]}
              />
              <div className="wx-air-current">
                <span>PM2.5 · 24H MODEL</span>
                <strong>{airValues(air.hourly.pm2_5)[0] == null ? '—' : `${(airValues(air.hourly.pm2_5)[0] as number).toFixed(1)} µg/m³`}</strong>
              </div>
            </>
          )}

          <p className="wx-attribution">Forecast: <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> · Air quality: Copernicus CAMS ENSEMBLE via <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> · Satellite imagery: Esri World Imagery mosaic. Gridded model output; local conditions can differ.</p>
        </>
      )}
    </section>
  )
}

export default WeatherOutlook
