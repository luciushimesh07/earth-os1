import { useEffect, useState } from 'react'
import { apiUrl } from '../../api'

type MarineData = {
  source: string
  model: string
  latitude: number
  longitude: number
  timezone: string
  retrievedAt: string
  cached: boolean
  hourly: {
    time: string[]
    sea_surface_temperature?: (number | null)[]
    wave_height?: (number | null)[]
    wave_period?: (number | null)[]
    ocean_current_velocity?: (number | null)[]
    ocean_current_direction?: (number | null)[]
  }
  units: Record<string, string>
}

type Props = { latitude: number; longitude: number }

function MarinePanel({ latitude, longitude }: Props) {
  const [data, setData] = useState<MarineData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setData(null)
    const params = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude) })

    fetch(apiUrl(`/api/water/marine?${params}`), { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok) throw new Error(result.details || result.error || 'Marine data request failed.')
        return result as MarineData
      })
      .then(setData)
      .catch((err: unknown) => {
        if (err instanceof Error && err.name !== 'AbortError') setError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [latitude, longitude, retryKey])

  const currentHourKey = data ? (() => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: data.timezone,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date())
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    return `${values.year}-${values.month}-${values.day}T${values.hour}:00`
  })() : ''
  const currentIndex = data ? data.hourly.time.findIndex((time) => time === currentHourKey) : -1

  const value = (series?: (number | null)[]) => {
    const reading = currentIndex >= 0 ? series?.[currentIndex] : null
    return typeof reading === 'number' ? reading : null
  }
  const metrics = [
    ['SEA SURFACE TEMPERATURE', value(data?.hourly.sea_surface_temperature), data?.units.sea_surface_temperature, 1],
    ['WAVE HEIGHT', value(data?.hourly.wave_height), data?.units.wave_height, 2],
    ['WAVE PERIOD', value(data?.hourly.wave_period), data?.units.wave_period, 1],
    ['CURRENT SPEED', value(data?.hourly.ocean_current_velocity), data?.units.ocean_current_velocity, 1],
  ] as const

  return (
    <section className="marine-panel">
      <div className="rainfall-header">
        <div><p className="section-heading">OCEAN CONDITIONS</p><h3>Marine Outlook</h3></div>
        <span className="rainfall-status">{loading ? 'LOADING' : error ? 'UNAVAILABLE' : 'MODEL'}</span>
      </div>
      {loading && <p className="earthquake-hint">Loading marine forecast for this coordinate…</p>}
      {error && <p className="rainfall-warning">Marine data unavailable here: {error} <button className="water-retry" onClick={() => setRetryKey((value) => value + 1)}>Retry</button></p>}
      {data && !loading && (
        <>
          <div className="marine-metrics">
            {metrics.map(([label, reading, unit, digits]) => (
              <div className="marine-metric" key={label}>
                <span>{label}</span>
                <strong>{reading === null ? '—' : `${reading.toFixed(digits)} ${unit || ''}`}</strong>
              </div>
            ))}
          </div>
          {currentIndex < 0 && <p className="earthquake-hint">No reading is available for the current hour; the forecast series is retained below.</p>}
          <div className="marine-hourly">
            <h4>NEXT 12 HOURS · WAVE HEIGHT</h4>
            {data.hourly.time.slice(Math.max(currentIndex, 0), Math.max(currentIndex, 0) + 12).map((time, offset) => {
              const height = data.hourly.wave_height?.[Math.max(currentIndex, 0) + offset]
              return <div className="rainfall-hour" key={time}>
                <span>{time.slice(11, 16)}</span>
                <strong>{height == null ? '—' : `${height.toFixed(1)} ${data.units.wave_height || 'm'}`}</strong>
                <small>forecast</small>
              </div>
            })}
          </div>
          <p className="marine-attribution">{data.source} · {data.model} · Retrieved {new Date(data.retrievedAt).toLocaleString()}</p>
          <p className="earthquake-hint">Forecast model output, not a direct ocean observation. Grid coordinates may differ from the selected point; coastal and nearshore accuracy is limited.</p>
        </>
      )}
    </section>
  )
}

export default MarinePanel
