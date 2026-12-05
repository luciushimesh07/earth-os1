const express = require('express')
const { cacheSet } = require('../cache')
const { requestSignal } = require('../request')

const router = express.Router()
const cache = new Map()
const CACHE_MS = 15 * 60 * 1000

router.get('/', async (req, res) => {
  const latitude = Number(req.query.latitude)
  const longitude = Number(req.query.longitude)
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: 'Valid latitude and longitude are required.' })
  }

  const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`
  const cached = cache.get(key)
  if (cached && Date.now() - cached.timestamp < CACHE_MS) {
    return res.json({ ...cached.data, cached: true })
  }

  try {
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: 'european_aqi,us_aqi,pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone',
      hourly: 'european_aqi,us_aqi,pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone',
      forecast_days: '3',
      timezone: 'auto',
    })
    const response = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${params}`, {
      signal: requestSignal(res, 20000),
    })
    if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`)
    const data = await response.json()
    if (!data.current || !Array.isArray(data.hourly?.time)) {
      throw new Error(data.reason || 'Air quality forecast was incomplete')
    }
    const result = {
      source: 'Open-Meteo Air Quality API',
      model: 'CAMS global atmospheric composition forecast',
      latitude: data.latitude,
      longitude: data.longitude,
      timezone: data.timezone,
      retrievedAt: new Date().toISOString(),
      cached: false,
      current: data.current,
      current_units: data.current_units || {},
      hourly: data.hourly,
      hourly_units: data.hourly_units || {},
    }
    cacheSet(cache, key, result)
    return res.json(result)
  } catch (error) {
    console.error('Air quality API error:', error.message)
    return res.status(502).json({ error: 'Unable to retrieve air quality forecast', details: error.message })
  }
})

module.exports = router
