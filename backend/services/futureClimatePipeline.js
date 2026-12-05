const fs = require('node:fs/promises')
const path = require('node:path')
const { promisify } = require('node:util')
const { execFile } = require('node:child_process')
const execFileAsync = promisify(execFile)
const source = require('./futureClimateSource')
const processing = require('./futureClimateProcessing')

const DATA_ROOT = path.resolve(process.env.FUTURE_CLIMATE_DATA_DIR || path.join(__dirname, '../../data/raw/future/nex-gddp-cmip6'))
const MAX_BBOX_DEGREES = 1
const NCSS_TIMEOUT_MS = 120_000
const fileDownloadsInFlight = new Map()

function validateBounds(bounds) {
  if (!bounds || !['north', 'south', 'east', 'west'].every((key) => Number.isFinite(bounds[key]))) {
    const error = new Error('Provide north, south, east and west numeric bounds.')
    error.code = 'INVALID_REGION'
    throw error
  }
  if (bounds.north > 90 || bounds.south < -90 || bounds.west < -180 || bounds.east > 180 || bounds.north <= bounds.south || bounds.east <= bounds.west) {
    const error = new Error('Region bounds are outside valid WGS84 coordinates or are inverted.')
    error.code = 'INVALID_REGION'
    throw error
  }
  if (bounds.north - bounds.south > MAX_BBOX_DEGREES || bounds.east - bounds.west > MAX_BBOX_DEGREES) {
    const error = new Error(`Climate point queries are limited to ${MAX_BBOX_DEGREES}° per side to keep requests selective.`)
    error.code = 'REGION_TOO_LARGE'
    throw error
  }
  return bounds
}

function validateChoice({ scenario, variable, year, model }) {
  if (!Object.hasOwn(source.SCENARIOS, scenario)) throw Object.assign(new Error('Unsupported SSP scenario.'), { code: 'INVALID_SCENARIO' })
  if (!Object.hasOwn(source.SOURCE_VARIABLES, variable)) throw Object.assign(new Error('Unsupported NASA NEX-GDDP-CMIP6 variable.'), { code: 'INVALID_VARIABLE' })
  if (!Number.isInteger(year) || year < source.FUTURE_START_YEAR || year > source.FUTURE_END_YEAR) throw Object.assign(new Error('Projection year must be an integer from 2015 through 2100.'), { code: 'INVALID_YEAR' })
  if (typeof model !== 'string' || !model.trim()) throw Object.assign(new Error('Select a specific model. Ensemble selection is available only after compatible source periods are verified.'), { code: 'INVALID_MODEL' })
}

function ncssUrl(file, bounds, start, end) {
  const relativePath = file.threddsPath.replace(/^AMES\/NEX\/GDDP-CMIP6\//, '')
  const url = new URL(relativePath, source.THREDDS_GRID_URL)
  url.searchParams.set('var', file.variable)
  url.searchParams.set('north', String(bounds.north))
  url.searchParams.set('south', String(bounds.south))
  url.searchParams.set('east', String(bounds.east))
  url.searchParams.set('west', String(bounds.west))
  url.searchParams.set('time_start', `${start}-01-01T00:00:00Z`)
  url.searchParams.set('time_end', `${end}-12-31T23:59:59Z`)
  url.searchParams.set('accept', 'netcdf4')
  return url
}

async function readNcDump(filePath, variable) {
  const { stdout } = await execFileAsync('ncdump', ['-v', `lon,lat,time,${variable}`, filePath], { maxBuffer: 256 * 1024 * 1024, timeout: 60_000 })
  return processing.parseNcdumpSubset(stdout, variable)
}

async function fetchAnnualGrid({ model, scenario, variable, year, bounds, signal }) {
  const file = await source.getModelFile({ model, scenario, variable, year, signal })
  if (file.status !== 'available') {
    const error = new Error(`Requested NASA source combination is unavailable: ${file.status}.`)
    error.code = 'SOURCE_COMBINATION_UNAVAILABLE'
    error.details = file
    throw error
  }
  const folder = path.join(DATA_ROOT, 'ncss', model, scenario, variable)
  await fs.mkdir(folder, { recursive: true })
  const boundsKey = [bounds.north, bounds.south, bounds.east, bounds.west].map((value) => Number(value).toFixed(3)).join('_')
  const filePath = path.join(folder, `${year}_${boundsKey}_v2.0.nc`)
  if (!fileDownloadsInFlight.has(filePath)) {
    const download = (async () => {
      try { await fs.access(filePath); return }
      catch { /* Download only when the validated cache entry is absent. */ }
      const response = await fetch(ncssUrl(file, bounds, year, year), { signal: signal ?? AbortSignal.timeout(NCSS_TIMEOUT_MS) })
      if (!response.ok) {
        const body = (await response.text()).slice(0, 600)
        const error = new Error(`NASA THREDDS NCSS returned HTTP ${response.status}.`)
        error.code = 'NASA_DATA_UNAVAILABLE'
        error.httpStatus = response.status
        error.providerDetails = body
        throw error
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length < 512 || bytes.subarray(0, 8).toString('hex') !== '894844460d0a1a0a') {
        throw Object.assign(new Error('NASA NCSS response was not a valid NetCDF4/HDF5 file.'), { code: 'INVALID_NETCDF_RESPONSE' })
      }
      const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`
      await fs.writeFile(temporary, bytes, { flag: 'wx' })
      await fs.rename(temporary, filePath)
    })().finally(() => fileDownloadsInFlight.delete(filePath))
    fileDownloadsInFlight.set(filePath, download)
  }
  await fileDownloadsInFlight.get(filePath)
  const parsed = await readNcDump(filePath, variable)
  if (parsed.sourceScenario !== scenario || parsed.sourceModel !== model || parsed.sourceVersion !== '2.0') {
    throw Object.assign(new Error('Downloaded NetCDF metadata does not match the requested model, scenario and dataset version.'), { code: 'SOURCE_IDENTITY_MISMATCH' })
  }
  const grid = processing.aggregateAnnualGrid({ variable, year, values: parsed.values, timeSteps: parsed.timeSteps, rows: parsed.rows, columns: parsed.columns })
  return { grid, longitude: parsed.longitude, latitude: parsed.latitude, sourceFile: file, cachePath: filePath }
}

async function computePointProjection(options) {
  const { scenario, variable, year, model, bounds, signal } = options
  validateChoice({ scenario, variable, year, model })
  validateBounds(bounds)
  const future = await fetchAnnualGrid({ model, scenario, variable, year, bounds, signal })
  const baselineGrids = []
  for (let baselineYear = processing.BASELINE_PERIOD.startYear; baselineYear <= processing.BASELINE_PERIOD.endYear; baselineYear += 1) {
    baselineGrids.push((await fetchAnnualGrid({ model, scenario: 'historical', variable, year: baselineYear, bounds, signal })).grid)
  }
  const baseline = processing.computeBaselineClimatology(baselineGrids)
  const anomaly = processing.calculateAnomaly(future.grid, baseline)
  const nearest = (coordinates, value) => coordinates.reduce((best, current, index) => Math.abs(current - value) < Math.abs(coordinates[best] - value) ? index : best, 0)
  const row = nearest(future.latitude, (bounds.north + bounds.south) / 2)
  const column = nearest(future.longitude, (bounds.east + bounds.west) / 2)
  const index = row * future.grid.columns + column
  if (future.grid.values[index] == null || anomaly.values[index] == null) throw Object.assign(new Error('The selected grid cell contains missing source data for the requested year or baseline.'), { code: 'SOURCE_CELL_MISSING' })
  return {
    status: 'available',
    dataset: { id: source.DATASET_ID, title: source.DATASET_TITLE, source: source.SOURCE_URL, version: '2.0', accessMethod: 'NASA THREDDS NCSS spatial and temporal subset' },
    scenario: { id: scenario, label: source.SCENARIOS[scenario].label },
    model: { id: model, ensembleMember: future.sourceFile.ensembleMember },
    variable: { id: variable, label: source.SOURCE_VARIABLES[variable].label },
    projectionPeriod: { type: 'single calendar year', start: `${year}-01-01`, end: `${year}-12-31`, year },
    value: future.grid.values[index],
    units: future.grid.units,
    anomaly: { value: anomaly.values[index], units: future.grid.units, baselinePeriod: baseline.period },
    cell: { latitude: future.latitude[row], longitude: future.longitude[column], selection: 'nearest native grid cell to requested bounds center' },
    spatialResolution: '0.25° native grid',
    uncertainty: null,
    contributingModelCount: 1,
    ensembleMethod: null,
    dataAvailability: 'source_accessed_and_validated',
    raster: null,
    provenance: { sourceObjectKey: future.sourceFile.sourceObjectKey, sourceETag: future.sourceFile.sourceETag, cachedNetCDF: path.relative(DATA_ROOT, future.cachePath), dailyAggregation: future.grid.aggregation },
  }
}

module.exports = { DATA_ROOT, computePointProjection, fetchAnnualGrid, ncssUrl, validateBounds, validateChoice }
