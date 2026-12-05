const express = require('express')
const source = require('../services/futureClimateSource')
const { BASELINE_PERIOD, VARIABLE_SPECS } = require('../services/futureClimateProcessing')
const pipeline = require('../services/futureClimatePipeline')

const router = express.Router()
const projectionYears = [2030, 2040, 2050, 2060, 2070, 2080, 2090, 2100]
const VARIABLE_IDS = ['tas', 'tasmax', 'tasmin', 'pr']

function queryString(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function getBounds(query) {
  if (query.latitude != null && query.longitude != null) {
    const latitude = Number(query.latitude)
    const longitude = Number(query.longitude)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw Object.assign(new Error('latitude and longitude must be numeric.'), { code: 'INVALID_REGION' })
    return { north: latitude + 0.125, south: latitude - 0.125, east: longitude + 0.125, west: longitude - 0.125 }
  }
  const bounds = { north: Number(query.north), south: Number(query.south), east: Number(query.east), west: Number(query.west) }
  return pipeline.validateBounds(bounds)
}

function sendError(res, error) {
  const validationCodes = new Set(['INVALID_REGION', 'REGION_TOO_LARGE', 'INVALID_SCENARIO', 'INVALID_VARIABLE', 'INVALID_YEAR', 'INVALID_MODEL'])
  const status = validationCodes.has(error.code) ? 400 : error.code === 'SOURCE_COMBINATION_UNAVAILABLE' ? 404 : 503
  res.status(status).json({
    status: 'unavailable',
    metadata: null,
    error: {
      code: error.code || 'NASA_CLIMATE_SOURCE_UNAVAILABLE',
      message: error.message || 'NASA climate data is temporarily unavailable.',
      providerHttpStatus: error.httpStatus ?? null,
      providerDetails: error.providerDetails ?? null,
      sourceCombination: error.details ?? null,
    },
  })
}

router.get('/scenarios', async (req, res) => {
  try {
    const { model, scenarios, modelCount } = await source.getScenariosForRepresentativeModel({ model: queryString(req.query.model, 'ACCESS-CM2') })
    res.json({
      status: 'source_catalog',
      dataset: { id: source.DATASET_ID, title: source.DATASET_TITLE, source: source.SOURCE_URL, version: '2.0' },
      scenarios: Object.values(source.SCENARIOS).map(({ id, label }) => ({ id, label, dataAvailability: scenarios.includes(id) ? 'verified_for_representative_model' : 'not_verified_for_representative_model' })),
      projectionYears,
      variables: VARIABLE_IDS.map((id) => ({ id, ...source.SOURCE_VARIABLES[id], temporalResolution: 'daily', temporalAggregation: VARIABLE_SPECS[id].aggregation })),
      models: { discovery: '/api/future/models', representativeModel: model, modelCount, individualModelsAvailable: true, ensembleAvailable: false },
      historicalBaseline: BASELINE_PERIOD,
      sourceLimitations: ['Availability is discovered from NASA S3 catalog paths; it varies by model, scenario, variable and year.', 'A source directory listing does not mean that processed projection values are available.'],
    })
  } catch (error) { sendError(res, error) }
})

router.get('/models', async (req, res) => {
  try {
    const scenario = queryString(req.query.scenario, 'ssp245')
    const variable = queryString(req.query.variable, 'tas')
    const result = await source.discoverAvailableModels({ scenario, variable })
    res.json({
      status: 'source_catalog', dataset: { id: source.DATASET_ID, version: '2.0', source: source.SOURCE_URL },
      scenario, variable, availableModels: result.availableModels.map(({ id, ensembleMembers, availableYears }) => ({ id, ensembleMembers, availableYears })),
      unavailableModels: result.unavailableModels.map(({ id, status, availableYears = [] }) => ({ id, status, availableYears })),
      individualModelSelection: true, ensembleSelection: 'not exposed until a compatible common period and region can be processed',
    })
  } catch (error) { sendError(res, error) }
})

router.get('/metadata', async (req, res) => {
  try {
    const scenario = queryString(req.query.scenario, 'ssp245')
    const variable = queryString(req.query.variable, 'tas')
    if (!Object.hasOwn(source.SCENARIOS, scenario)) throw Object.assign(new Error('Unsupported SSP scenario.'), { code: 'INVALID_SCENARIO' })
    if (!Object.hasOwn(source.SOURCE_VARIABLES, variable)) throw Object.assign(new Error('Unsupported NASA NEX-GDDP-CMIP6 variable.'), { code: 'INVALID_VARIABLE' })
    const discovery = await source.discoverAvailableModels({ scenario, variable })
    res.json({
      status: 'source_catalog', dataset: { id: source.DATASET_ID, title: source.DATASET_TITLE, version: '2.0', source: source.SOURCE_URL, format: 'NetCDF4', cadence: 'daily', spatialResolutionDegrees: 0.25, spatialReference: 'WGS84', coverage: { historical: [1950, 2014], projection: [2015, 2100] } },
      scenario: source.SCENARIOS[scenario], variable: { ...source.SOURCE_VARIABLES[variable], aggregation: VARIABLE_SPECS[variable].aggregation },
      modelsVerified: discovery.availableModels.length, modelIds: discovery.availableModels.map(({ id }) => id),
      availableYearRange: discovery.availableModels.length ? [Math.min(...discovery.availableModels.flatMap(({ availableYears }) => availableYears)), Math.max(...discovery.availableModels.flatMap(({ availableYears }) => availableYears))] : null,
      baseline: { ...BASELINE_PERIOD, method: 'model-specific mean of annual values, calculated before model comparison' },
      acquisition: 'Public NASA S3 catalog for exact object discovery; NASA THREDDS NCSS for spatially and temporally constrained NetCDF subsets.',
      caveat: 'Catalog metadata is not a climate projection value. A query result is available only after source retrieval and full time-series validation.',
    })
  } catch (error) { sendError(res, error) }
})

function projectionHandler(expectedVariable) {
  return async (req, res) => {
    try {
      const variable = queryString(req.query.variable, expectedVariable)
      const parsedYear = Number(req.query.year)
      const options = {
        scenario: queryString(req.query.scenario, 'ssp245'), variable, year: parsedYear,
        model: queryString(req.query.model, ''), bounds: getBounds(req.query),
      }
      const result = await pipeline.computePointProjection(options)
      res.json(result)
    } catch (error) { sendError(res, error) }
  }
}

router.get('/temperature', projectionHandler('tas'))
router.get('/precipitation', projectionHandler('pr'))
router.get('/sea-level', (_req, res) => res.status(501).json({ status: 'not_available', metadata: null, error: { code: 'PROJECTION_DATA_NOT_INTEGRATED', message: 'Sea-level projection data is not part of this NASA NEX-GDDP-CMIP6 integration.' } }))
router.get('/vegetation', (_req, res) => res.status(501).json({ status: 'not_available', metadata: null, error: { code: 'PROJECTION_DATA_NOT_INTEGRATED', message: 'Vegetation projections are not part of this NASA NEX-GDDP-CMIP6 integration.' } }))
router.get('/region/:id', (_req, res) => res.status(501).json({ status: 'not_available', metadata: null, error: { code: 'RASTER_OUTPUT_NOT_GENERATED', message: 'Region raster products are not generated in Phase 3. Query a point or compact bounding box through the temperature or precipitation endpoint.' } }))

module.exports = router
