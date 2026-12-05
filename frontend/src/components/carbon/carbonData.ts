export type CarbonYear = { year: number; cumulative_co2_tons: number; annual_co2_tons: number }
export type CarbonCountry = {
  entity: string
  code: string
  is_country: boolean
  historical_series: CarbonYear[]
}
export type CarbonDataset = { year: number; count: number; data: CarbonCountry[] }
export type CarbonMetric = 'per_capita' | 'share_of_world'
export type PopulationPoint = { code: string; year: number; population: number }

export type CarbonRecord = {
  code: string
  name: string
  emissions: number
  share: number
  perCapita: number | null
  previousEmissions: number | null
}

export type CarbonAnalyticsMeasure = 'annual' | 'cumulative' | 'share_of_world' | 'one_year_change' | 'per_capita'

export type CarbonAnalyticsRow = {
  year: number
  annual_co2_tons: number | null
  cumulative_co2_tons: number | null
}

export type CarbonAnalyticsEntity = {
  id: string
  code: string
  name: string
  isCountry: boolean
  rows: Map<number, CarbonAnalyticsRow>
  startYear: number
  endYear: number
  perCapitaTons2024: number | null
}

export type CarbonAnalyticsIndex = {
  referenceYear: number
  entities: CarbonAnalyticsEntity[]
  byId: Map<string, CarbonAnalyticsEntity>
  worldId: string | null
  dataCount: number
  excludedCount: number
  invalidEntityNames: string[]
  perCapitaUnavailableCount: number
}

let carbonArchivePromise: Promise<CarbonDataset> | null = null

/** Shares one JSON request and parse between the globe carbon layer and Studio. */
export function loadCarbonArchive() {
  if (!carbonArchivePromise) {
    carbonArchivePromise = fetch(`${import.meta.env.BASE_URL}data/carbon/co2-emissions-2024-full.json`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Emissions archive returned ${response.status}`)
        return await response.json() as CarbonDataset
      })
      .catch((error) => {
        carbonArchivePromise = null
        throw error
      })
  }
  return carbonArchivePromise
}

/** Validates archive identity, stable codes and yearly observations once per dataset. */
export function buildCarbonAnalyticsIndex(dataset: CarbonDataset): CarbonAnalyticsIndex {
  if (!dataset || dataset.year !== 2024 || !Array.isArray(dataset.data) || !Number.isInteger(dataset.count) || dataset.count !== dataset.data.length) {
    throw new Error('The CO₂ archive does not match its declared 2024 reference year and entity count.')
  }

  const codeCounts = new Map<string, number>()
  for (const entity of dataset.data) {
    if (typeof entity.code === 'string' && entity.code.trim()) codeCounts.set(entity.code.trim(), (codeCounts.get(entity.code.trim()) ?? 0) + 1)
  }

  const entities: CarbonAnalyticsEntity[] = []
  const invalidEntityNames: string[] = []
  for (const raw of dataset.data) {
    const code = typeof raw.code === 'string' ? raw.code.trim() : ''
    const validCode = /^(?:[A-Z]{3}|OWID_[A-Z0-9_]+)$/.test(code)
    if (!raw.entity?.trim() || !validCode || codeCounts.get(code) !== 1 || !Array.isArray(raw.historical_series)) {
      invalidEntityNames.push(raw.entity || 'Unnamed entity')
      continue
    }
    const rows = new Map<number, CarbonAnalyticsRow>()
    let invalidRows = false
    for (const item of raw.historical_series) {
      if (!Number.isInteger(item.year) || item.year < 1750 || item.year > 2100 || rows.has(item.year)) {
        invalidRows = true
        break
      }
      const validValue = (value: unknown) => value == null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)
      if (!validValue(item.annual_co2_tons) || !validValue(item.cumulative_co2_tons)) {
        invalidRows = true
        break
      }
      rows.set(item.year, { year: item.year, annual_co2_tons: item.annual_co2_tons, cumulative_co2_tons: item.cumulative_co2_tons })
    }
    if (invalidRows || !rows.size) {
      invalidEntityNames.push(raw.entity)
      continue
    }
    const years = [...rows.keys()].sort((a, b) => a - b)
    const perCapita = (raw as CarbonCountry & { per_capita_tons?: number | null }).per_capita_tons
    entities.push({
      id: code,
      code,
      name: raw.entity,
      isCountry: raw.is_country === true,
      rows,
      startYear: years[0],
      endYear: years.at(-1)!,
      perCapitaTons2024: typeof perCapita === 'number' && Number.isFinite(perCapita) && perCapita > 0 ? perCapita : null,
    })
  }
  const byId = new Map(entities.map((entity) => [entity.id, entity]))
  return {
    referenceYear: dataset.year,
    entities,
    byId,
    worldId: entities.find((entity) => entity.code === 'OWID_WRL')?.id ?? null,
    dataCount: dataset.data.length,
    excludedCount: dataset.data.length - entities.length,
    invalidEntityNames,
    perCapitaUnavailableCount: dataset.data.filter((entity) => {
      const value = (entity as CarbonCountry & { per_capita_tons?: number | null }).per_capita_tons
      return typeof value !== 'number' || !Number.isFinite(value) || value <= 0
    }).length,
  }
}

export function getCarbonMeasureLabel(measure: CarbonAnalyticsMeasure) {
  return ({
    annual: 'Annual CO₂ emissions',
    cumulative: 'Cumulative CO₂ emissions',
    share_of_world: 'Share of world emissions',
    one_year_change: 'One-year change',
    per_capita: 'Per-capita emissions',
  } as const)[measure]
}

export function getCarbonMeasureUnit(measure: CarbonAnalyticsMeasure) {
  return ({ annual: 'tonnes CO₂ / year', cumulative: 'tonnes CO₂', share_of_world: '% of world annual total', one_year_change: '% year over year', per_capita: 'tonnes CO₂ / person' } as const)[measure]
}

export function carbonAnalyticsValue(index: CarbonAnalyticsIndex, entityId: string, year: number, measure: CarbonAnalyticsMeasure): number | null {
  const entity = index.byId.get(entityId)
  if (!entity) return null
  if (measure === 'per_capita') return year === 2024 ? entity.perCapitaTons2024 : null
  const row = entity.rows.get(year)
  if (!row) return null
  if (measure === 'annual') return row.annual_co2_tons
  if (measure === 'cumulative') return row.cumulative_co2_tons
  if (measure === 'share_of_world') {
    const world = index.worldId ? index.byId.get(index.worldId)?.rows.get(year)?.annual_co2_tons : null
    return row.annual_co2_tons != null && world != null && world > 0 ? row.annual_co2_tons / world * 100 : null
  }
  const previous = entity.rows.get(year - 1)?.annual_co2_tons
  return row.annual_co2_tons != null && previous != null && previous > 0
    ? (row.annual_co2_tons / previous - 1) * 100
    : null
}

export function selectCarbonComparisonSeries(index: CarbonAnalyticsIndex, entityIds: string[], startYear: number, endYear: number, measure: CarbonAnalyticsMeasure) {
  const years = Array.from({ length: Math.max(0, endYear - startYear + 1) }, (_unused, offset) => startYear + offset)
  return entityIds.flatMap((id) => {
    const entity = index.byId.get(id)
    return entity ? [{ id, name: entity.name, isCountry: entity.isCountry, startYear: entity.startYear, endYear: entity.endYear, values: years.map((year) => ({ year, value: carbonAnalyticsValue(index, id, year, measure) })) }] : []
  })
}

export function selectCarbonComparisonTable(index: CarbonAnalyticsIndex, entityIds: string[], year: number) {
  return entityIds.flatMap((id) => {
    const entity = index.byId.get(id)
    return entity ? [{ id, code: entity.code, name: entity.name, isCountry: entity.isCountry, year,
      annual: carbonAnalyticsValue(index, id, year, 'annual'), cumulative: carbonAnalyticsValue(index, id, year, 'cumulative'),
      share: carbonAnalyticsValue(index, id, year, 'share_of_world'), change: carbonAnalyticsValue(index, id, year, 'one_year_change'),
      perCapita: carbonAnalyticsValue(index, id, year, 'per_capita') }] : []
  })
}

// Keep the supplied emissions archive in public/data/carbon. Years are derived
// from its World series so replacing the archive automatically moves the window.
export function getCarbonYears(dataset: CarbonDataset) {
  const world = dataset.data.find((item) => item.code === 'OWID_WRL')
  return (world?.historical_series.map((row) => row.year) ?? [])
    .filter(Number.isFinite).sort((a, b) => a - b).slice(-5)
}

export function getCarbonRecords(dataset: CarbonDataset, year: number, population: PopulationPoint[]) {
  const world = dataset.data.find((item) => item.code === 'OWID_WRL')
  const worldTotal = world?.historical_series.find((row) => row.year === year)?.annual_co2_tons ?? 0
  const pop = new Map(population.filter((item) => item.year === year).map((item) => [item.code, item.population]))
  return dataset.data.filter((item) => item.is_country).flatMap((country) => {
    const row = country.historical_series.find((item) => item.year === year)
    if (!row || row.annual_co2_tons <= 0) return []
    const previousEmissions = country.historical_series.find((item) => item.year === year - 1)?.annual_co2_tons ?? null
    const count = pop.get(country.code) ?? null
    return [{ code: country.code, name: country.entity, emissions: row.annual_co2_tons,
      share: worldTotal ? row.annual_co2_tons / worldTotal * 100 : 0,
      perCapita: count ? row.annual_co2_tons / count : null, previousEmissions }]
  }).sort((a, b) => b.emissions - a.emissions)
}

export function carbonValue(record: CarbonRecord, metric: CarbonMetric) {
  return metric === 'share_of_world' ? record.share : record.perCapita
}

export function carbonColor(value: number | null, thresholds: number[], selected = false, hovered = false) {
  if (selected) return '#ffb45c'
  if (hovered) return '#f0dfb4'
  if (value == null) return '#667084'
  const palette = ['#56534b', '#746746', '#967344', '#b67b40', '#d7653d', '#e8443e']
  const band = thresholds.findIndex((threshold) => value <= threshold)
  return palette[Math.max(0, band < 0 ? palette.length - 1 : band)]
}

export function carbonThresholds(records: CarbonRecord[], metric: CarbonMetric) {
  const values = records.map((record) => carbonValue(record, metric)).filter((value): value is number => value != null && Number.isFinite(value)).sort((a, b) => a - b)
  if (!values.length) return []
  return [1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6].map((fraction) => values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))])
}
