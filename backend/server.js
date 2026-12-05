
const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '.env') })

const express = require('express')
const cors = require('cors')
const { parse } = require('csv-parse/sync')
const { requestSignal } = require('./request')

const app = express()
const waterRoutes = require('./routes/water')
const locationRoutes = require('./routes/location')
const airQualityRoutes = require('./routes/airQuality')
const futureRoutes = require('./routes/future')
const PORT = process.env.PORT || 5000

const allowedOrigins = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://luciushimesh07.github.io',
  ...(process.env.FRONTEND_ORIGIN || '').split(',').map((origin) => origin.trim()).filter(Boolean),
])
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true)
    return callback(new Error('Origin is not allowed by CORS'))
  },
}))

app.use(express.json())
app.use('/api/water', waterRoutes)
app.use('/api/future', futureRoutes)
app.use('/api/location', locationRoutes)
app.use('/api/air-quality', airQualityRoutes)

// Health check
app.get('/', (req, res) => {
  res.json({
    name: 'EARTH OS API',
    status: 'online',
    module: 'Wildfire Intelligence'
  })
})

app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    nasaKeyConfigured: Boolean(process.env.NASA_FIRMS_MAP_KEY)
  })
})

// Wildfire data cache
let wildfireCache = {
  data: null,
  timestamp: 0
}

const CACHE_DURATION = 5 * 60 * 1000 // 5 minutes

// NASA FIRMS Wildfire API
app.get('/api/wildfires', async (req, res) => {
  try {
    const mapKey = process.env.NASA_FIRMS_MAP_KEY?.trim()

    if (!mapKey) {
      return res.status(500).json({
        error: 'NASA FIRMS API key is not configured'
      })
    }

    // Return cached data if it is still fresh
    const now = Date.now()

    if (
      wildfireCache.data &&
      now - wildfireCache.timestamp < CACHE_DURATION
    ) {
      return res.json({
        ...wildfireCache.data,
        cached: true
      })
    }

    // Prefer the newest NOAA-20 feed, then fall back to the other global
    // VIIRS sensors if FIRMS has a temporary feed outage.
    const sources = ['VIIRS_NOAA20_NRT', 'VIIRS_NOAA21_NRT', 'VIIRS_SNPP_NRT']
    const area = 'world'
    const days = 1

    let source
    let csvText
    let feedError
    for (const candidateSource of sources) {
      try {
        const nasaUrl = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${mapKey}/${candidateSource}/${area}/${days}`
        const response = await fetch(nasaUrl, { signal: requestSignal(res, 30000) })
        if (!response.ok) throw new Error(`NASA FIRMS ${candidateSource} returned HTTP ${response.status}`)
        const candidateCsv = await response.text()
        if (!candidateCsv.trim()) throw new Error(`NASA FIRMS ${candidateSource} returned an empty response`)
        const normalized = candidateCsv.trim().toLowerCase()
        if (/invalid.{0,32}map[_ ]?key|map[_ ]?key.{0,32}invalid/.test(normalized)) {
          return res.status(502).json({
            error: 'NASA FIRMS rejected the configured map key',
            details: 'Check NASA_FIRMS_MAP_KEY in backend/.env and restart the backend.'
          })
        }
        source = candidateSource
        csvText = candidateCsv
        break
      } catch (error) {
        if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error
        feedError = error
      }
    }

    if (!csvText) throw feedError || new Error('All NASA FIRMS VIIRS feeds are unavailable')
    console.log(`Fetching wildfire data from NASA FIRMS (${source})...`)

    // Convert NASA CSV into JavaScript objects
    const records = parse(csvText, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true
    })

    if (
      records.length > 0 &&
      (!('latitude' in records[0]) ||
       !('longitude' in records[0]))
    ) {
      throw new Error('Unexpected NASA FIRMS CSV format')
    }

    // Keep only the fields EARTH OS currently needs
    const fires = records.map((fire) => ({
      latitude: Number(fire.latitude),
      longitude: Number(fire.longitude),
      brightness: Number(fire.bright_ti4),
      confidence: fire.confidence,
      frp: Number(fire.frp),
      acquisitionDate: fire.acq_date,
      acquisitionTime: fire.acq_time,
      satellite: fire.satellite,
      instrument: fire.instrument,
      daynight: fire.daynight
    })).filter((fire) =>
      Number.isFinite(fire.latitude) &&
      Number.isFinite(fire.longitude) &&
      Number.isFinite(fire.frp) &&
      Number.isFinite(fire.brightness) &&
      fire.latitude >= -90 &&
      fire.latitude <= 90 &&
      fire.longitude >= -180 &&
      fire.longitude <= 180
    )

    const result = {
      source,
      area,
      dayRange: days,
      totalDetections: fires.length,
      retrievedAt: new Date().toISOString(),
      cached: false,
      fires
    }

    // Save result in cache
    wildfireCache = {
      data: result,
      timestamp: Date.now()
    }

    console.log(`Received ${fires.length} wildfire detections.`)

    res.json(result)

  } catch (error) {
    console.error('Wildfire API error:', error.message)

    res.status(502).json({
      error: 'Unable to fetch wildfire data',
      details: error.message
    })
  }
})

// Start server
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EARTH OS Backend running on port ${PORT}`)
  }).on('error', (error) => {
    console.error('EARTH OS Backend failed to start:', error.message)
    process.exitCode = 1
  })
}

module.exports = app
