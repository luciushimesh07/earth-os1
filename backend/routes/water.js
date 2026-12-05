
const express = require('express')
const { cacheSet } = require('../cache')
const { requestSignal } = require('../request')

const router = express.Router()

// Rainfall data cache
const rainfallCache = new Map()

const CACHE_DURATION = 10 * 60 * 1000 // 10 minutes

// GET /api/water/rainfall?latitude=26.85&longitude=80.94
router.get('/rainfall', async (req, res) => {
  try {
    const latitude = Number(req.query.latitude)
    const longitude = Number(req.query.longitude)

    // Validate coordinates
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return res.status(400).json({
        error: 'Valid latitude and longitude are required.'
      })
    }

    const cacheKey = `${latitude},${longitude}`

    // Check cache
    const cached = rainfallCache.get(cacheKey)

    if (
      cached &&
      Date.now() - cached.timestamp < CACHE_DURATION
    ) {
      return res.json({
        ...cached.data,
        cached: true
      })
    }

    // Open-Meteo API
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      hourly: [
        'precipitation',
        'rain',
        'showers',
        'precipitation_probability'
      ].join(','),
      forecast_days: '3',
      timezone: 'auto'
    })

    let data
    let lastError
    for (const hourly of [
      'precipitation,rain,showers,precipitation_probability',
      'precipitation,rain,showers',
    ]) {
      const attemptParams = new URLSearchParams(params)
      attemptParams.set('hourly', hourly)
      try {
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?${attemptParams}`, {
          signal: requestSignal(res, 12000),
        })
        if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`)
        const candidate = await response.json()
        if (!candidate.hourly || !Array.isArray(candidate.hourly.time)) {
          throw new Error(candidate.reason || 'Rainfall forecast response was incomplete')
        }
        data = candidate
        break
      } catch (error) {
        if (error.name === 'AbortError') throw error
        lastError = error
      }
    }
    if (!data) throw lastError || new Error('Rainfall forecast is unavailable')

    const result = {
      source: 'Open-Meteo',
      latitude: data.latitude,
      longitude: data.longitude,
      timezone: data.timezone,
      retrievedAt: new Date().toISOString(),
      cached: false,
      hourly: data.hourly,
      units: data.hourly_units
    }

    // Save cache
    cacheSet(rainfallCache, cacheKey, result)

    console.log(
      `Rainfall data received for ${latitude}, ${longitude}`
    )

    res.json(result)

  } catch (error) {
    console.error('Rainfall API error:', error.message)

    res.status(502).json({
      error: 'Unable to retrieve rainfall data',
      details: error.message
    })
  }
})


const floodCache = new Map()
const FLOOD_CACHE_DURATION = 60 * 60 * 1000

const marineCache = new Map()
const MARINE_CACHE_DURATION = 30 * 60 * 1000

// GET /api/water/marine?latitude=...&longitude=...
router.get('/marine', async (req, res) => {
  try {
    const latitude = Number(req.query.latitude)
    const longitude = Number(req.query.longitude)

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 ||
      longitude < -180 || longitude > 180
    ) {
      return res.status(400).json({ error: 'Valid latitude and longitude are required.' })
    }

    const cacheKey = `${latitude.toFixed(3)},${longitude.toFixed(3)}`
    const cached = marineCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < MARINE_CACHE_DURATION) {
      return res.json({ ...cached.data, cached: true })
    }

    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      hourly: 'sea_surface_temperature,wave_height,wave_period,ocean_current_velocity,ocean_current_direction',
      forecast_days: '3',
      timezone: 'auto',
      cell_selection: 'sea',
    })
    let data
    let lastError
    for (const hourly of [
      'sea_surface_temperature,wave_height,wave_period,ocean_current_velocity,ocean_current_direction',
      'wave_height,wave_period,sea_surface_temperature',
      'wave_height',
    ]) {
      const attemptParams = new URLSearchParams(params)
      attemptParams.set('hourly', hourly)
      try {
        const response = await fetch(`https://marine-api.open-meteo.com/v1/marine?${attemptParams}`, {
          signal: requestSignal(res, 12000),
        })
        if (!response.ok) throw new Error(`Open-Meteo Marine API returned HTTP ${response.status}`)
        const candidate = await response.json()
        if (!candidate.hourly || !Array.isArray(candidate.hourly.time) || candidate.hourly.time.length === 0) {
          throw new Error(candidate.reason || 'Marine data is unavailable for this coordinate.')
        }
        data = candidate
        break
      } catch (error) {
        if (error.name === 'AbortError') throw error
        lastError = error
      }
    }
    if (!data) throw lastError || new Error('Marine forecast is unavailable')

    const result = {
      source: 'Open-Meteo Marine API',
      model: 'Best Match marine forecast',
      latitude: data.latitude,
      longitude: data.longitude,
      timezone: data.timezone,
      retrievedAt: new Date().toISOString(),
      cached: false,
      hourly: data.hourly,
      units: data.hourly_units || {},
    }
    cacheSet(marineCache, cacheKey, result)
    return res.json(result)
  } catch (error) {
    console.error('Marine API error:', error.message)
    return res.status(502).json({ error: 'Unable to retrieve marine conditions', details: error.message })
  }
})

router.get('/flood', async (req, res) => {
  try {
    const latitude = Number(req.query.latitude)
    const longitude = Number(req.query.longitude)

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return res.status(400).json({
        error: 'Valid latitude and longitude are required.',
      })
    }

    const cacheKey = `${latitude},${longitude}`
    const cached = floodCache.get(cacheKey)

    if (
      cached &&
      Date.now() - cached.timestamp < FLOOD_CACHE_DURATION
    ) {
      return res.json({
        ...cached.data,
        cached: true,
      })
    }

    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      daily: 'river_discharge',
      past_days: '7',
      forecast_days: '14',
      timezone: 'GMT',
      cell_selection: 'land',
    })

    const apiUrl =
      `https://flood-api.open-meteo.com/v1/flood?${params}`

    const response = await fetch(apiUrl, {
      signal: requestSignal(res, 30000),
    })

    if (!response.ok) {
      throw new Error(`GloFAS API error: ${response.status}`)
    }

    const data = await response.json()

    if (!data.daily || !data.daily.time) {
      throw new Error('Invalid flood data received.')
    }

    const result = {
      source: 'Open-Meteo Global Flood API',
      model: 'GloFAS v4',
      latitude: data.latitude,
      longitude: data.longitude,
      timezone: data.timezone,
      retrievedAt: new Date().toISOString(),
      cached: false,
      daily: data.daily,
      units: data.daily_units,
    }

    cacheSet(floodCache, cacheKey, result)

    console.log(
      `Flood data retrieved for ${latitude}, ${longitude}`
    )

    return res.json(result)
  } catch (error) {
    console.error('Flood API error:', error)

    return res.status(502).json({
      error: 'Unable to retrieve flood data.',
      details: error.message,
    })
  }
})

// Find nearby named waterways using OpenStreetMap

// Nearby waterways cache
const riversCache = new Map()
const RIVERS_CACHE_DURATION = 30 * 60 * 1000 // 30 minutes

// GET /api/water/nearby-rivers?latitude=26.85&longitude=80.94
router.get('/nearby-rivers', async (req, res) => {
  try {
    const latitude = Number(req.query.latitude)
    const longitude = Number(req.query.longitude)

    // Validate coordinates
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return res.status(400).json({
        error: 'Valid latitude and longitude are required.'
      })
    }

    // Cache key rounded to 4 decimal places
    const cacheKey =
      `${latitude.toFixed(4)},${longitude.toFixed(4)}`

    // Check cache
    const cached = riversCache.get(cacheKey)

    if (
      cached &&
      Date.now() - cached.timestamp < RIVERS_CACHE_DURATION
    ) {
      return res.json({
        ...cached.data,
        cached: true
      })
    }

    // Overpass QL query: named rivers, streams and canals
    const query = `
      [out:json][timeout:15];
      (
        way(around:1000,${latitude},${longitude})
          ["waterway"~"river|stream|canal"]
          ["name"];
      );
      out tags center;
    `

    console.log('Searching nearby waterways:', cacheKey)

    const overpassEndpoints = [
      'https://ovp.dresel.systems/api-as/interpreter',
      'https://overpass-api.de/api/interpreter',
    ]
    let response
    let lastError
    for (const endpoint of overpassEndpoints) {
      try {
        const candidate = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'EARTH OS (nearby waterways lookup)',
            Accept: 'application/json',
          },
          body: new URLSearchParams({ data: query }),
          signal: requestSignal(res, 10000),
        })

        if (!candidate.ok) {
          lastError = new Error(`OpenStreetMap returned HTTP ${candidate.status}`)
          continue
        }

        response = candidate
        break
      } catch (error) {
        lastError = error
      }
    }

    if (!response) {
      throw lastError || new Error('OpenStreetMap lookup failed.')
    }

    const data = await response.json()

    if (!Array.isArray(data.elements)) {
      throw new Error('Invalid OpenStreetMap response')
    }

    const waterways = data.elements
      .filter(item => item.tags?.name)
      .map(item => ({
        id: item.id,
        name: item.tags.name,
        waterway: item.tags.waterway,
        nameEn: item.tags['name:en'] || null,
        length: item.tags.length || null,
        center: item.center || null
      }))

    const result = {
      source: 'OpenStreetMap',
      searchRadius: 1000,
      latitude,
      longitude,
      retrievedAt: new Date().toISOString(),
      cached: false,
      count: waterways.length,
      waterways
    }

    // Save result in cache
    cacheSet(riversCache, cacheKey, result)

    console.log(
      `Found ${waterways.length} named waterways near ${cacheKey}`
    )

    return res.json(result)

  } catch (error) {
    console.error('Nearby river lookup failed:', error)

    const isTimeout =
      error.name === 'TimeoutError' ||
      error.name === 'AbortError'

    return res.status(isTimeout ? 504 : 502).json({
      error: 'Unable to identify nearby waterways',
      details: error.message
    })
  }
})

router.get('/test', (req, res) => {
  res.json({
    message: 'Water router is working'
  })
})
module.exports = router
