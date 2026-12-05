import { useEffect, useState } from 'react'
import { apiUrl } from '../../api'

type Waterway = {
  id: number
  name: string
  nameEn: string | null
  waterway: string
  center: { lat: number; lon: number } | null
}

type Props = { latitude: number; longitude: number }

function NearbyWaterwaysPanel({ latitude, longitude }: Props) {
  const [waterways, setWaterways] = useState<Waterway[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setWaterways([])
    const params = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude) })

    fetch(apiUrl(`/api/water/nearby-rivers?${params}`), { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok) throw new Error(result.details || result.error || 'Waterway lookup failed.')
        return result as { waterways: Waterway[] }
      })
      .then((result) => setWaterways(result.waterways || []))
      .catch((err: unknown) => {
        if (err instanceof Error && err.name !== 'AbortError') setError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [latitude, longitude, retryKey])

  return (
    <section className="nearby-waterways-panel">
      <div className="rainfall-header">
        <div><p className="section-heading">RIVER IDENTIFICATION</p><h3>Nearby Named Waterways</h3></div>
        <span className="rainfall-status">{loading ? 'SEARCHING' : error ? 'UNAVAILABLE' : `${waterways.length} FOUND`}</span>
      </div>
      {loading && <p className="earthquake-hint">Searching OpenStreetMap within 1 km…</p>}
      {error && <p className="rainfall-warning">Waterway lookup unavailable: {error} <button className="water-retry" onClick={() => setRetryKey((value) => value + 1)}>Retry</button></p>}
      {!loading && !error && waterways.length === 0 && <p className="earthquake-hint">No named river, stream, or canal was mapped within 1 km. This does not mean no waterway exists.</p>}
      {waterways.length > 0 && (
        <div className="nearby-waterway-list">
          {waterways.map((waterway) => (
            <article className="nearby-waterway" key={`${waterway.id}-${waterway.waterway}`}>
              <strong>{waterway.nameEn || waterway.name}</strong>
              <span>{waterway.waterway}{waterway.nameEn && waterway.nameEn !== waterway.name ? ` · ${waterway.name}` : ''}</span>
            </article>
          ))}
        </div>
      )}
      <p className="marine-attribution">Source: OpenStreetMap · © OpenStreetMap contributors · Search radius: 1 km</p>
    </section>
  )
}

export default NearbyWaterwaysPanel
