export type VegetationRow = {
  Entity: string
  Code: string
  Year: number
  total_deforestation: number
}

export type VegetationDataset = VegetationRow[]
export type VegetationMetric = 'hectares' | 'share'
export type VegetationAnalyticsMeasure = 'hectares' | 'share_of_world' | 'one_year_change'
export type VegetationAnalyticsEntity = {
  id: string
  code: string
  name: string
  isCountry: boolean
  rows: Map<number, number>
  startYear: number
  endYear: number
}
export type VegetationAnalyticsIndex = {
  entities: VegetationAnalyticsEntity[]
  byId: Map<string, VegetationAnalyticsEntity>
  worldId: string | null
  years: number[]
  dataCount: number
  excludedCount: number
  invalidEntityNames: string[]
}

export type VegetationRecord = {
  code: string
  name: string
  year: number
  hectares: number | null
  share: number | null
  previousHectares: number | null
  history: Array<{ year: number; hectares: number }>
}

let vegetationAnalyticsArchivePromise: Promise<VegetationDataset> | null = null

/** Reuses one validated JSON request across the Analytics Studio session. */
export function loadVegetationAnalyticsArchive() {
  if (!vegetationAnalyticsArchivePromise) {
    vegetationAnalyticsArchivePromise = fetch(`${import.meta.env.BASE_URL}data/vegetation/deforestation-agriculture-plantations.json`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Forest-change archive returned ${response.status}`)
        const dataset = await response.json() as unknown
        if (!Array.isArray(dataset)) throw new Error('The forest-change archive must contain a row array.')
        return dataset as VegetationDataset
      })
      .catch((error) => {
        vegetationAnalyticsArchivePromise = null
        throw error
      })
  }
  return vegetationAnalyticsArchivePromise
}

/** Keeps only unique coded entities and valid annual observations. Missing years remain absent. */
export function buildVegetationAnalyticsIndex(dataset: VegetationDataset): VegetationAnalyticsIndex {
  if (!Array.isArray(dataset) || !dataset.length) throw new Error('The forest-change archive is empty or invalid.')
  const grouped = new Map<string, { name: string; rows: Map<number, number>; invalid: boolean }>()
  const invalidEntityNames: string[] = []
  for (const row of dataset) {
    const code = typeof row.Code === 'string' ? row.Code.trim() : ''
    const validCode = /^(?:[A-Z]{3}|OWID_[A-Z0-9_]+)$/.test(code)
    const year = Number(row.Year)
    const value = Number(row.total_deforestation)
    if (!row.Entity?.trim() || !validCode || !Number.isInteger(year) || year < 1750 || year > 2100 || !Number.isFinite(value) || value < 0) {
      invalidEntityNames.push(row.Entity || 'Unnamed entity')
      continue
    }
    const entity = grouped.get(code) ?? { name: row.Entity, rows: new Map<number, number>(), invalid: false }
    if (entity.rows.has(year) || entity.name !== row.Entity) {
      entity.invalid = true
    } else {
      entity.rows.set(year, value)
    }
    grouped.set(code, entity)
  }
  const entities: VegetationAnalyticsEntity[] = []
  for (const [code, entity] of grouped) {
    if (entity.invalid || !entity.rows.size) {
      invalidEntityNames.push(entity.name)
      continue
    }
    const years = [...entity.rows.keys()].sort((a, b) => a - b)
    entities.push({ id: code, code, name: entity.name, isCountry: /^[A-Z]{3}$/.test(code), rows: entity.rows, startYear: years[0], endYear: years.at(-1)! })
  }
  const years = [...new Set(entities.flatMap((entity) => [...entity.rows.keys()]))].sort((a, b) => a - b)
  const byId = new Map(entities.map((entity) => [entity.id, entity]))
  return { entities, byId, worldId: entities.find((entity) => entity.code === 'OWID_WRL')?.id ?? null, years, dataCount: dataset.length, excludedCount: dataset.length - entities.reduce((count, entity) => count + entity.rows.size, 0), invalidEntityNames }
}

export function vegetationAnalyticsValue(index: VegetationAnalyticsIndex, entityId: string, year: number, measure: VegetationAnalyticsMeasure): number | null {
  const entity = index.byId.get(entityId)
  if (!entity) return null
  const value = entity.rows.get(year)
  if (value == null) return null
  if (measure === 'hectares') return value
  if (measure === 'share_of_world') {
    const world = index.worldId ? index.byId.get(index.worldId)?.rows.get(year) : null
    return world != null && world > 0 ? value / world * 100 : null
  }
  const previous = entity.rows.get(year - 1)
  return previous != null && previous > 0 ? (value / previous - 1) * 100 : null
}

export function selectVegetationComparisonSeries(index: VegetationAnalyticsIndex, entityIds: string[], startYear: number, endYear: number, measure: VegetationAnalyticsMeasure) {
  const years = Array.from({ length: Math.max(0, endYear - startYear + 1) }, (_unused, offset) => startYear + offset)
  return entityIds.flatMap((id) => {
    const entity = index.byId.get(id)
    return entity ? [{ id, name: entity.name, isCountry: entity.isCountry, startYear: entity.startYear, endYear: entity.endYear, values: years.map((year) => ({ year, value: vegetationAnalyticsValue(index, id, year, measure) })) }] : []
  })
}

export function selectVegetationComparisonTable(index: VegetationAnalyticsIndex, entityIds: string[], year: number) {
  return entityIds.flatMap((id) => {
    const entity = index.byId.get(id)
    return entity ? [{ id, code: entity.code, name: entity.name, year, hectares: vegetationAnalyticsValue(index, id, year, 'hectares'), share: vegetationAnalyticsValue(index, id, year, 'share_of_world'), change: vegetationAnalyticsValue(index, id, year, 'one_year_change') }] : []
  })
}

// Representative map points for ISO-3 entities omitted at Natural Earth's 1:110m scale.
// These are locator coordinates only; the measured values always come from the archive.
export const smallEntityLocatorPoints: Record<string, [number, number]> = {
  ATG: [-61.8, 17.1], BRB: [-59.55, 13.2], CPV: [-23.6, 15.1], COM: [43.35, -11.7],
  DMA: [-61.35, 15.42], GUF: [-53, 4], GRD: [-61.67, 12.12], GLP: [-61.55, 16.25],
  MDV: [73.5, 3.2], MLT: [14.4, 35.9], MTQ: [-61.02, 14.64], MUS: [57.55, -20.2],
  FSM: [158.2, 6.9], REU: [55.53, -21.1], KNA: [-62.75, 17.35], LCA: [-60.98, 13.9],
  VCT: [-61.2, 13.25], STP: [6.6, 0.2], SYC: [55.45, -4.6], SGP: [103.82, 1.35],
}

// Replace this local archive loader with a backend provider when the dataset updates.
export async function loadVegetationArchive(signal: AbortSignal): Promise<VegetationDataset> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/vegetation/deforestation-agriculture-plantations.json`, { signal })
  if (!response.ok) throw new Error(`Forest-change archive returned ${response.status}`)
  return await response.json() as VegetationDataset
}

export function vegetationYears(data: VegetationDataset) {
  return [...new Set(data.map((row) => Number(row.Year)).filter(Number.isFinite))].sort((a, b) => a - b)
}

export function vegetationRecords(data: VegetationDataset, year: number) {
  const world = data.find((row) => row.Code === 'OWID_WRL' && row.Year === year)?.total_deforestation ?? 0
  const byCountry = new Map<string, VegetationRow[]>()
  data.filter((row) => /^[A-Z]{3}$/.test(row.Code)).forEach((row) => {
    const rows = byCountry.get(row.Code) ?? []
    rows.push(row)
    byCountry.set(row.Code, rows)
  })
  return [...byCountry.entries()].flatMap(([code, rows]) => {
    const selected = rows.find((row) => row.Year === year)
    const previousHectares = rows.find((row) => row.Year === year - 1)?.total_deforestation ?? null
    return [{
      code,
      name: selected?.Entity ?? rows[0].Entity,
      year,
      hectares: selected?.total_deforestation ?? null,
      share: selected && world > 0 ? selected.total_deforestation / world * 100 : null,
      previousHectares,
      history: rows.map((row) => ({ year: row.Year, hectares: row.total_deforestation })).sort((a, b) => a.year - b.year),
    }]
  }).sort((a, b) => (b.hectares ?? -1) - (a.hectares ?? -1))
}

export function vegetationValue(record: VegetationRecord, metric: VegetationMetric) {
  return metric === 'share' ? record.share : record.hectares
}

export function vegetationThresholds(records: VegetationRecord[], metric: VegetationMetric) {
  const values = records.map((record) => vegetationValue(record, metric)).filter((value): value is number => value != null && Number.isFinite(value)).sort((a, b) => a - b)
  if (!values.length) return []
  return [1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6].map((fraction) => values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))])
}

export function vegetationColor(value: number | null | undefined, thresholds: number[]) {
  if (value == null || !Number.isFinite(value)) return '#4b5346'
  const palette = ['#214638', '#2c6747', '#58824d', '#a0a356', '#c9904c', '#bd5942']
  const band = thresholds.findIndex((threshold) => value <= threshold)
  return palette[band < 0 ? palette.length - 1 : band]
}

export function formatHectares(value: number) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value)
}
