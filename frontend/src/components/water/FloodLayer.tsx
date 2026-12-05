
import { useEffect, useState } from 'react'
import { apiUrl } from '../../api'

type FloodData = {
  source: string
  model: string
  latitude: number
  longitude: number
  timezone: string
  retrievedAt: string
  cached: boolean
  daily: {
    time: string[]
    river_discharge: (number | null)[]
  }
  units: {
    river_discharge: string
  }
}

type FloodLayerProps = {
  latitude: number
  longitude: number
}

function FloodLayer({
  latitude,
  longitude,
}: FloodLayerProps) {
  const [data, setData] = useState<FloodData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    const fetchFloodData = async () => {
      setLoading(true)
      setError('')
      setData(null)

      try {
        const params = new URLSearchParams({
          latitude: String(latitude),
          longitude: String(longitude),
        })

        const response = await fetch(
          apiUrl(`/api/water/flood?${params}`),
          { signal: controller.signal }
        )

        if (!response.ok) {
          throw new Error('Unable to retrieve flood data.')
        }

        const result: FloodData = await response.json()
        setData(result)
      } catch (err) {
        if (err instanceof Error && err.name !== 'AbortError') {
          setError(err.message)
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    fetchFloodData()

    return () => controller.abort()
  }, [latitude, longitude, retryKey])

  if (loading && !data) {
    return <p className="weather-message">Loading river data...</p>
  }

  if (error && !data) {
    return <div className="weather-error">{error} <button className="water-retry" onClick={() => setRetryKey((value) => value + 1)}>Retry</button></div>
  }

  if (!data) return null

  const discharge = data.daily.river_discharge
  const dates = data.daily.time

const latestIndex = Math.min(7, Math.max(0, discharge.length - 1))
  const latestDischarge = discharge[latestIndex]

const todayIndex = 7

const forecastValues = discharge.slice(
  todayIndex + 1,
  todayIndex + 8
)

const forecastAverage =
  forecastValues.some((value) => value != null && Number.isFinite(value))
    ? forecastValues.reduce<number>((sum, value) => sum + (value != null && Number.isFinite(value) ? value : 0), 0) /
      forecastValues.filter((value) => value != null && Number.isFinite(value)).length
    : null

const maxDischarge = Math.max(...discharge.filter((value): value is number => value != null && Number.isFinite(value)), 1)

  return (
    <div className="flood-panel">
      <div className="rainfall-header">
        <div>
          <p className="section-heading">GLOBAL FLOOD MONITORING</p>
          <h3>River Discharge</h3>
        </div>

        <span className="rainfall-status">CONNECTED</span>
      </div>

      <div className="rainfall-main-card">
        <span>LATEST DAILY DISCHARGE</span>

        <strong>
          {latestDischarge != null
            ? `${latestDischarge.toFixed(2)} m³/s`
            : '—'}
        </strong>

        <small>
          {dates[latestIndex] ?? 'Date unavailable'}
        </small>
      </div>

      <div className="flood-metrics">
        <div className="weather-metric">
          <span>7-DAY FORECAST AVERAGE</span>
          <strong>
            {forecastAverage !== null
              ? `${forecastAverage.toFixed(2)} m³/s`
              : '—'}
          </strong>
        </div>

        <div className="weather-metric">
          <span>MODEL</span>
          <strong>{data.model}</strong>
        </div>
      </div>

      <div className="discharge-chart">
  <h4>RIVER FLOW TREND</h4>

  <div className="discharge-bars">
    {dates.map((date, index) => {
      const value = discharge[index]

      const barHeight = Math.max(
        4,
        (value == null ? 0 : value / maxDischarge) * 100
      )

      return (
        <div className="discharge-bar-item" key={date}>
          <div className="discharge-bar-track">
            <div
              className={`discharge-bar ${
                index > todayIndex ? 'forecast-bar' : ''
              }`}
              style={{ height: `${barHeight}%` }}
              title={`${date}: ${value == null ? 'no reading' : `${value.toFixed(2)} m³/s`}`}
            />
          </div>

          <span>{date.slice(8)}</span>
        </div>
      )
    })}
  </div>

  <div className="discharge-legend">
    <span>Historical / Current</span>
    <span>Forecast</span>
  </div>
</div>

      <div className="rainfall-forecast">
        <h4>DAILY RIVER DISCHARGE</h4>

        {dates.map((date, index) => (
          <div className="rainfall-hour" key={date}>
            <span>{date}</span>

            <strong>
              {discharge[index] == null ? '—' : `${discharge[index]?.toFixed(2)} m³/s`}
            </strong>

            <small>
              {index <= 7 ? 'Historical' : 'Forecast'}
            </small>
          </div>
        ))}
      </div>

      <div className="rainfall-footer">
        <span>{data.source}</span>
        <span>{data.units.river_discharge}</span>
      </div>

      <p className="earthquake-hint">
        River discharge is a flow measurement. Flood risk
        requires comparison with local historical thresholds
        and flood-impact information.
      </p>

      {error && <p className="rainfall-warning">{error}</p>}
    </div>
  )
}

export default FloodLayer
