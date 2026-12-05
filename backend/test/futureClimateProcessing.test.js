const test = require('node:test')
const assert = require('node:assert/strict')
const {
  aggregateAnnualGrid,
  aggregateEnsemble,
  calculateAnomaly,
  computeBaselineClimatology,
  convertDailyValue,
  expectedCalendarDays,
  parseNcdumpSubset,
} = require('../services/futureClimateProcessing')

const dailyGrid = (year, variable, value, units = variable === 'pr' ? 'mm/year' : '°C') => ({
  year,
  variable,
  units,
  rows: 1,
  columns: 1,
  values: [value],
})

test('NASA temperature and precipitation conversions preserve physical units', () => {
  assert.equal(convertDailyValue('tas', 273.15), 0)
  assert.equal(convertDailyValue('tasmax', 300), 26.850000000000023)
  assert.equal(convertDailyValue('tasmin', null), null)
  assert.equal(convertDailyValue('pr', 1 / 86_400), 1)
  assert.throws(() => convertDailyValue('pr', -1e-6), /refusing to clamp/)
})

test('calendar year length includes leap days', () => {
  assert.equal(expectedCalendarDays(2020), 366)
  assert.equal(expectedCalendarDays(2021), 365)
})

test('annual temperature is a daily mean in Celsius and rejects incomplete years', () => {
  const values = Array(365).fill(273.15)
  values[0] = 274.15
  const result = aggregateAnnualGrid({ variable: 'tas', year: 2021, values, timeSteps: 365, rows: 1, columns: 1 })
  assert.equal(result.units, '°C')
  assert.equal(result.values[0], 1 / 365)
  assert.equal(result.validDays[0], 365)
  assert.throws(() => aggregateAnnualGrid({ variable: 'tas', year: 2021, values: [273.15], timeSteps: 1, rows: 1, columns: 1 }), { code: 'INCOMPLETE_CALENDAR_YEAR' })
})

test('annual precipitation converts flux to mm/day before totaling', () => {
  const values = Array(365).fill(1 / 86_400)
  const result = aggregateAnnualGrid({ variable: 'pr', year: 2021, values, timeSteps: 365, rows: 1, columns: 1 })
  assert.equal(result.units, 'mm/year')
  assert.equal(result.values[0], 365)
})

test('missing daily source values yield a no-data cell instead of a partial annual value', () => {
  const values = Array(365).fill(273.15)
  values[35] = 1e20
  const result = aggregateAnnualGrid({ variable: 'tas', year: 2021, values, timeSteps: 365, rows: 1, columns: 1 })
  assert.equal(result.values[0], null)
  assert.equal(result.validDays[0], 364)
})

test('baseline requires the complete common period and anomalies use the same units', () => {
  const years = Array.from({ length: 20 }, (_unused, index) => dailyGrid(1995 + index, 'tas', 10))
  const baseline = computeBaselineClimatology(years)
  assert.deepEqual(baseline.period, { startYear: 1995, endYear: 2014 })
  assert.equal(baseline.values[0], 10)
  assert.equal(calculateAnomaly(dailyGrid(2050, 'tas', 12), baseline).values[0], 2)
  assert.throws(() => computeBaselineClimatology(years.slice(1)), /requires every year/)
  assert.throws(() => calculateAnomaly(dailyGrid(2050, 'pr', 50), baseline), /do not share/)
})

test('ensemble median and range are distinct from a confidence interval', () => {
  const modelResults = [
    { model: 'model-a', projection: dailyGrid(2050, 'tas', 2), baseline: { period: { startYear: 1995, endYear: 2014 } }, anomaly: dailyGrid(2050, 'tas', 1) },
    { model: 'model-b', projection: dailyGrid(2050, 'tas', 4), baseline: { period: { startYear: 1995, endYear: 2014 } }, anomaly: dailyGrid(2050, 'tas', 3) },
    { model: 'model-c', projection: dailyGrid(2050, 'tas', 3), baseline: { period: { startYear: 1995, endYear: 2014 } }, anomaly: dailyGrid(2050, 'tas', 2) },
  ]
  const result = aggregateEnsemble(modelResults, { expectedModels: ['model-a', 'model-b', 'model-c', 'model-d'] })
  assert.equal(result.projection.values[0], 3)
  assert.equal(result.anomaly.values[0], 2)
  assert.deepEqual(result.spread.cells[0], { minimum: 2, maximum: 4, modelCount: 3 })
  assert.match(result.spread.type, /not a confidence interval/)
  assert.deepEqual(result.missingModels, ['model-d'])
  assert.throws(() => aggregateEnsemble(modelResults.slice(0, 2)), { code: 'INSUFFICIENT_ENSEMBLE_MODELS' })
})

test('NetCDF dump parser extracts grid dimensions, units and source identity', () => {
  const dump = `netcdf subset {\ndimensions:\n lon = 2 ;\n time = 1 ;\n lat = 2 ;\nvariables:\n double lon(lon) ;\n double time(time) ;\n double lat(lat) ;\n float tas(time, lat, lon) ;\n  tas:units = "K" ;\n// global attributes:\n :scenario = "ssp245" ;\n :cmip6_source_id = "ACCESS-CM2" ;\n :version = "2.0" ;\ndata:\n lon = 74.125, 74.375 ;\n time = 73049.5 ;\n lat = 15.375, 15.125 ;\n tas =\n  299.944, 297.2106,\n  300.6873, 297.5355 ;\n}`
  const parsed = parseNcdumpSubset(dump, 'tas')
  assert.equal(parsed.timeSteps, 1)
  assert.equal(parsed.rows, 2)
  assert.equal(parsed.columns, 2)
  assert.deepEqual(parsed.longitude, [74.125, 74.375])
  assert.deepEqual(parsed.latitude, [15.375, 15.125])
  assert.deepEqual(parsed.values, [299.944, 297.2106, 300.6873, 297.5355])
  assert.equal(parsed.sourceUnits, 'K')
  assert.equal(parsed.sourceScenario, 'ssp245')
  assert.equal(parsed.sourceModel, 'ACCESS-CM2')
  assert.equal(parsed.sourceVersion, '2.0')
})
