const express = require('express')
const { cacheSet } = require('../cache')
const { requestSignal } = require('../request')

const router = express.Router()
const reverseCache = new Map()
const CACHE_DURATION = 24 * 60 * 60 * 1000
const MIN_REQUEST_INTERVAL = 1100

let lastRequestAt = 0
let lookupQueue = Promise.resolve()

const queueNominatimLookup = (url, clientResponse) => {
  const lookup = lookupQueue.then(async () => {
    const wait = MIN_REQUEST_INTERVAL - (Date.now() - lastRequestAt)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    if (clientResponse.destroyed && !clientResponse.writableEnded) {
      throw new Error('Place lookup was cancelled because the selected point changed.')
    }
    lastRequestAt = Date.now()

    const upstreamResponse = await fetch(url, {
      headers: {
        'User-Agent': 'EARTH-OS-Planetary-Intelligence/1.0',
        'Accept-Language': 'en',
      },
      signal: requestSignal(clientResponse, 8000),
    })

    if (!upstreamResponse.ok) {
      throw new Error(`OpenStreetMap place lookup returned HTTP ${upstreamResponse.status}`)
    }

    return upstreamResponse.json()
  })

  lookupQueue = lookup.catch(() => undefined)
  return lookup
}

router.get('/reverse', async (req, res) => {
  const latitude = Number(req.query.latitude)
  const longitude = Number(req.query.longitude)

  if (
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180
  ) {
    return res.status(400).json({ error: 'Valid latitude and longitude are required.' })
  }

  const cacheKey = `${latitude.toFixed(3)},${longitude.toFixed(3)}`
  const cached = reverseCache.get(cacheKey)
  if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
    return res.json({ ...cached.data, cached: true })
  }

  try {
    const params = new URLSearchParams({
      lat: String(latitude),
      lon: String(longitude),
      format: 'jsonv2',
      addressdetails: '1',
      // A globe click is rarely on the exact address point. Resolve at a
      // broader map scale so rural and suburban clicks still get a place.
      zoom: '10',
      layer: 'address,poi',
    })
    const result = await queueNominatimLookup(
      `https://nominatim.openstreetmap.org/reverse?${params}`,
      res
    )
    const address = result.address || {}
    const locality =
      address.city || address.town || address.village || address.hamlet ||
      address.municipality || address.suburb || address.county ||
      address.state_district || address.state || result.name ||
      result.display_name?.split(',')[0] || address.country || null
    const context = [address.state, address.country]
      .find((value) => value && value.toLowerCase() !== locality?.toLowerCase())
    const data = {
      name: locality ? [locality, context].filter(Boolean).join(', ') : null,
      source: 'OpenStreetMap Nominatim',
      retrievedAt: new Date().toISOString(),
    }

    cacheSet(reverseCache, cacheKey, data)
    return res.json(data)
  } catch (error) {
    console.error('Place-name lookup failed:', error.message)
    return res.status(502).json({
      error: 'Unable to resolve a place name.',
      details: error.message,
    })
  }
})

module.exports = router
