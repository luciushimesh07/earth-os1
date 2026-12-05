
import { useEffect, useState } from 'react'
import { apiUrl } from '../../api'

type RainfallData = {
  source: string
  latitude: number
  longitude: number
  timezone: string
  retrievedAt: string
  cached: boolean
  hourly: {
    time: string[]
    precipitation: (number | null)[]
    rain: (number | null)[]
    showers: (number | null)[]
    precipitation_probability: (number | null)[]
  }
  units: {
    precipitation: string
    rain: string
    showers: string
    precipitation_probability: string
  }
}

type RainfallPanelProps = {
  latitude: number
  longitude: number
}

function RainfallPanel({
  latitude,
  longitude,
}: RainfallPanelProps) {
  const [data, setData] = useState<RainfallData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    const fetchRainfall = async () => {
      setLoading(true)
      setError('')
      setData(null)

      try {
        const params = new URLSearchParams({
          latitude: String(latitude),
          longitude: String(longitude),
        })

        const response = await fetch(
          apiUrl(`/api/water/rainfall?${params}`),
          { signal: controller.signal }
        )

        const payload = await response.json()
        if (!response.ok) {
          throw new Error(payload.details || payload.error || `Rainfall request failed (${response.status})`)
        }

        const result: RainfallData = payload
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

    fetchRainfall()

    return () => controller.abort()
  }, [latitude, longitude, retryKey])

  if (loading && !data) {
    return <p>Loading rainfall data...</p>
  }

  if (error && !data) {
    return <div className="weather-error">Rainfall error: {error} <button className="water-retry" onClick={() => setRetryKey((value) => value + 1)}>Retry</button></div>
  }

  if (!data) return null

 // Get the current hour in the selected location's timezone
const currentTimeParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: data.timezone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
}).formatToParts(new Date())

const parts = Object.fromEntries(
  currentTimeParts.map((part) => [part.type, part.value])
)

const currentHourKey =
  `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:00`

const currentHourIndex = data.hourly.time.findIndex(
  (time) => time === currentHourKey
)

const currentRainfall =
  currentHourIndex >= 0
    ? data.hourly.precipitation[currentHourIndex]
    : null

// Get the next 12 hours starting from the current hour
const nextHours = data.hourly.time
  .slice(
    currentHourIndex >= 0 ? currentHourIndex : 0,
    (currentHourIndex >= 0 ? currentHourIndex : 0) + 12
  )
  .map((time, index) => {
    const actualIndex =
      (currentHourIndex >= 0 ? currentHourIndex : 0) + index

    return {
      time,
      precipitation: data.hourly.precipitation[actualIndex],
      probability:
        data.hourly.precipitation_probability[actualIndex],
    }
  })
  return (
    <div className="rainfall-panel">
      <div className="rainfall-header">
        <div>
          <p className="section-heading">RAINFALL MONITORING</p>
          <h3>Precipitation Overview</h3>
        </div>

        <span className="rainfall-status">CONNECTED</span>
      </div>

      <div className="rainfall-main-card">
        <span>HOURLY PRECIPITATION</span>

        <strong>
  {currentRainfall !== null
    ? `${currentRainfall.toFixed(1)} mm`
    : '—'}
</strong>

        <small>Modelled precipitation for the selected hour</small>
      </div>

      <div className="rainfall-forecast">
        <h4>NEXT 12 HOURS</h4>

        {nextHours.map((hour) => (
          <div className="rainfall-hour" key={hour.time}>
            <span>{hour.time.slice(11, 16)}</span>

            <strong>
              {hour.precipitation == null ? '—' : `${hour.precipitation.toFixed(1)} mm`}
            </strong>

            <small>{hour.probability == null ? '—' : `${hour.probability}% probability`}</small>
          </div>
        ))}
      </div>

      <div className="rainfall-footer">
        <span>Source: {data.source}</span>
        <span>{data.timezone}</span>
      </div>

      {error && <p className="rainfall-warning">{error}</p>}
    </div>
  )
}

export default RainfallPanel
