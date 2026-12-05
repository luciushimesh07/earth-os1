const DAY_SECONDS = 86_400
const BASELINE_PERIOD = Object.freeze({ startYear: 1995, endYear: 2014 })

const VARIABLE_SPECS = Object.freeze({
  tas: {
    family: 'temperature',
    label: 'Daily near-surface air temperature',
    sourceUnits: 'K',
    outputUnits: '°C',
    aggregation: 'calendar-year arithmetic mean of daily values',
  },
  tasmax: {
    family: 'temperature',
    label: 'Daily maximum near-surface air temperature',
    sourceUnits: 'K',
    outputUnits: '°C',
    aggregation: 'calendar-year arithmetic mean of daily maximum values',
  },
  tasmin: {
    family: 'temperature',
    label: 'Daily minimum near-surface air temperature',
    sourceUnits: 'K',
    outputUnits: '°C',
    aggregation: 'calendar-year arithmetic mean of daily minimum values',
  },
  pr: {
    family: 'precipitation',
    label: 'Mean daily precipitation rate',
    sourceUnits: 'kg m-2 s-1',
    outputUnits: 'mm/year',
    aggregation: 'daily flux converted to mm/day, then summed over the calendar year',
  },
})

function isMissing(value) {
  return value == null || !Number.isFinite(value) || Math.abs(value) >= 1e19
}

function convertDailyValue(variable, value) {
  if (isMissing(value)) return null
  const spec = VARIABLE_SPECS[variable]
  if (!spec) throw new Error(`Unsupported NASA climate variable: ${variable}`)
  if (spec.family === 'temperature') return value - 273.15
  if (spec.family === 'precipitation') {
    if (value < 0) throw new Error('NASA precipitation flux was negative; refusing to clamp source data.')
    return value * DAY_SECONDS
  }
  throw new Error(`Unsupported NASA climate variable: ${variable}`)
}

function expectedCalendarDays(year) {
  return new Date(Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_SECONDS / 1000
}

function aggregateAnnualGrid({ variable, year, values, timeSteps, rows, columns }) {
  const spec = VARIABLE_SPECS[variable]
  if (!spec) throw new Error(`Unsupported NASA climate variable: ${variable}`)
  if (!Number.isInteger(year) || year < 2015 || year > 2100) throw new Error('Projection year is outside the verified future period 2015–2100.')
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1) throw new Error('Raster dimensions are invalid.')
  if (timeSteps !== expectedCalendarDays(year)) {
    const error = new Error(`The source returned ${timeSteps} daily steps for ${year}; ${expectedCalendarDays(year)} are required for a complete Gregorian calendar year.`)
    error.code = 'INCOMPLETE_CALENDAR_YEAR'
    throw error
  }
  if (!Array.isArray(values) || values.length !== timeSteps * rows * columns) throw new Error('NetCDF value count does not match the declared time and grid dimensions.')

  const output = Array(rows * columns).fill(null)
  const validDays = Array(rows * columns).fill(0)
  const totals = Array(rows * columns).fill(0)
  for (let day = 0; day < timeSteps; day += 1) {
    const dayOffset = day * rows * columns
    for (let cell = 0; cell < rows * columns; cell += 1) {
      const converted = convertDailyValue(variable, values[dayOffset + cell])
      if (converted == null) continue
      totals[cell] += converted
      validDays[cell] += 1
    }
  }

  for (let cell = 0; cell < totals.length; cell += 1) {
    if (validDays[cell] !== timeSteps) continue
    output[cell] = spec.family === 'temperature' ? totals[cell] / timeSteps : totals[cell]
  }

  return {
    year,
    variable,
    units: spec.outputUnits,
    rows,
    columns,
    values: output,
    validDays,
    timeSteps,
    aggregation: spec.aggregation,
  }
}

function computeBaselineClimatology(annualGrids, { startYear = BASELINE_PERIOD.startYear, endYear = BASELINE_PERIOD.endYear } = {}) {
  const expectedYears = Array.from({ length: endYear - startYear + 1 }, (_unused, index) => startYear + index)
  if (annualGrids.length !== expectedYears.length) throw new Error(`Baseline requires every year from ${startYear} through ${endYear}.`)
  const ordered = [...annualGrids].sort((left, right) => left.year - right.year)
  const first = ordered[0]
  if (!first || ordered.some((grid, index) => grid.year !== expectedYears[index])) throw new Error(`Baseline years must include each calendar year from ${startYear} through ${endYear} exactly once.`)
  if (ordered.some((grid) => grid.variable !== first.variable || grid.units !== first.units || grid.rows !== first.rows || grid.columns !== first.columns)) {
    throw new Error('Baseline inputs have incompatible variable, units or grid dimensions.')
  }

  const values = Array(first.values.length).fill(null)
  for (let cell = 0; cell < values.length; cell += 1) {
    const annualValues = ordered.map((grid) => grid.values[cell])
    if (annualValues.some(isMissing)) continue
    values[cell] = annualValues.reduce((total, value) => total + value, 0) / annualValues.length
  }
  return {
    variable: first.variable,
    units: first.units,
    rows: first.rows,
    columns: first.columns,
    values,
    period: { startYear, endYear },
    method: first.variable === 'pr'
      ? 'mean of model-specific annual precipitation totals across the baseline years'
      : 'mean of model-specific daily calendar-year means across the baseline years',
  }
}

function calculateAnomaly(projection, baseline) {
  if (projection.variable !== baseline.variable || projection.units !== baseline.units || projection.rows !== baseline.rows || projection.columns !== baseline.columns) {
    throw new Error('Projection and baseline do not share the same variable, units and grid.')
  }
  return {
    ...projection,
    values: projection.values.map((value, index) => isMissing(value) || isMissing(baseline.values[index]) ? null : value - baseline.values[index]),
    units: projection.units,
    baselinePeriod: baseline.period,
  }
}

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function aggregateEnsemble(modelResults, { minimumModels = 3, expectedModels = [] } = {}) {
  if (modelResults.length < minimumModels) {
    const error = new Error(`An ensemble requires at least ${minimumModels} compatible models; ${modelResults.length} are available.`)
    error.code = 'INSUFFICIENT_ENSEMBLE_MODELS'
    throw error
  }
  const first = modelResults[0]
  for (const result of modelResults) {
    if (result.projection.variable !== first.projection.variable
      || result.projection.units !== first.projection.units
      || result.projection.year !== first.projection.year
      || result.projection.rows !== first.projection.rows
      || result.projection.columns !== first.projection.columns
      || result.baseline.period.startYear !== first.baseline.period.startYear
      || result.baseline.period.endYear !== first.baseline.period.endYear) {
      throw new Error('Ensemble inputs have incompatible variable, units, year, grid or baseline.')
    }
  }

  const cells = first.projection.values.length
  const projectionValues = Array(cells).fill(null)
  const anomalyValues = Array(cells).fill(null)
  const spread = Array.from({ length: cells }, () => null)
  for (let cell = 0; cell < cells; cell += 1) {
    const projected = modelResults.map(({ projection }) => projection.values[cell]).filter((value) => !isMissing(value))
    const anomalies = modelResults.map(({ anomaly }) => anomaly.values[cell]).filter((value) => !isMissing(value))
    if (projected.length >= minimumModels) {
      projectionValues[cell] = median(projected)
      spread[cell] = { minimum: Math.min(...projected), maximum: Math.max(...projected), modelCount: projected.length }
    }
    if (anomalies.length >= minimumModels) anomalyValues[cell] = median(anomalies)
  }

  return {
    projection: { ...first.projection, values: projectionValues },
    anomaly: { ...first.projection, values: anomalyValues, baselinePeriod: first.baseline.period },
    modelCount: modelResults.length,
    models: modelResults.map(({ model }) => model),
    missingModels: expectedModels.filter((model) => !modelResults.some((result) => result.model === model)),
    requestedModelCount: expectedModels.length || modelResults.length,
    method: `cell-wise median of ${modelResults.length} model values after unit conversion and common-period processing`,
    spread: { type: 'inter-model min/max range; not a confidence interval', cells: spread },
  }
}

function parseNcdumpSubset(dump, variable) {
  const dimension = (name) => {
    const match = dump.match(new RegExp(`\\b${name}\\s*=\\s*(\\d+)\\s*;`))
    return match ? Number(match[1]) : null
  }
  const values = (name) => {
    const matches = [...dump.matchAll(new RegExp(`(?:^|\\n)\\s*${name}\\s*=\\s*([\\s\\S]*?);`, 'gm'))]
    const match = matches.at(-1)
    if (!match) throw new Error(`NetCDF variable ${name} was not present in the subset.`)
    return match[1].split(/[\s,]+/).filter(Boolean).map((token) => token === '_' ? null : Number(token))
  }
  const timeSteps = dimension('time')
  const rows = dimension('lat')
  const columns = dimension('lon')
  if (![timeSteps, rows, columns].every(Number.isInteger)) throw new Error('NetCDF subset lacks expected time/lat/lon dimensions.')
  const data = values(variable)
  if (data.length !== timeSteps * rows * columns) throw new Error('NetCDF subset values do not match its dimensions.')
  const spec = VARIABLE_SPECS[variable]
  const unitMatch = dump.match(new RegExp(`\\b${variable}:units\\s*=\\s*"([^"]+)"`))
  const scenarioMatch = dump.match(/:scenario\s*=\s*"([^"]+)"/)
  const modelMatch = dump.match(/:cmip6_source_id\s*=\s*"([^"]+)"/)
  const versionMatch = dump.match(/:version\s*=\s*"([^"]+)"/)
  const longitude = values('lon')
  const latitude = values('lat')
  if (unitMatch?.[1] !== spec.sourceUnits) throw new Error(`NASA variable ${variable} had unexpected source units: ${unitMatch?.[1] ?? 'missing'}.`)
  return {
    variable,
    timeSteps,
    rows,
    columns,
    values: data.map((value) => isMissing(value) ? null : value),
    longitude,
    latitude,
    sourceUnits: unitMatch[1],
    sourceScenario: scenarioMatch?.[1] ?? null,
    sourceModel: modelMatch?.[1] ?? null,
    sourceVersion: versionMatch?.[1] ?? null,
  }
}

module.exports = {
  BASELINE_PERIOD,
  DAY_SECONDS,
  VARIABLE_SPECS,
  aggregateAnnualGrid,
  aggregateEnsemble,
  calculateAnomaly,
  computeBaselineClimatology,
  convertDailyValue,
  expectedCalendarDays,
  isMissing,
  parseNcdumpSubset,
}
