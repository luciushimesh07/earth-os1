export const futureScenarioOptions = [
  { id: 'ssp126', label: 'SSP1-2.6' },
  { id: 'ssp245', label: 'SSP2-4.5' },
  { id: 'ssp585', label: 'SSP5-8.5' },
] as const

export const futureProjectionYears = [2030, 2040, 2050, 2060, 2070, 2080, 2090, 2100] as const

export const futureVariableOptions = [
  { id: 'temperature', label: 'Temperature' },
  { id: 'precipitation', label: 'Precipitation' },
  { id: 'sea-level', label: 'Sea level' },
  { id: 'vegetation', label: 'Vegetation' },
  { id: 'ecosystem-impacts', label: 'Ecosystem impacts' },
] as const

export const futureDisplayModes = [
  { id: 'global', label: 'Global exploration' },
  { id: 'regional', label: 'Regional inspection' },
  { id: 'comparison', label: 'Present vs future' },
] as const

export type FutureScenarioId = (typeof futureScenarioOptions)[number]['id']
export type FutureProjectionYear = (typeof futureProjectionYears)[number]
export type FutureVariableId = (typeof futureVariableOptions)[number]['id']
export type FutureDisplayMode = (typeof futureDisplayModes)[number]['id']
export type FutureModelSelection =
  | { kind: 'ensemble' }
  | { kind: 'individual'; id: string }

export type FutureProjectionState = {
  scenario: FutureScenarioId
  year: FutureProjectionYear
  variable: FutureVariableId
  model: FutureModelSelection
  displayMode: FutureDisplayMode
}

export function createInitialFutureProjectionState(): FutureProjectionState {
  return {
    scenario: 'ssp245',
    year: 2050,
    variable: 'temperature',
    model: { kind: 'ensemble' },
    displayMode: 'global',
  }
}

export type FutureScenarioCatalog = {
  status: 'source_catalog'
  dataset: { id: string; title: string; source: string; version: string }
  scenarios: Array<{ id: FutureScenarioId; label: string; dataAvailability: 'verified_for_representative_model' | 'not_verified_for_representative_model' }>
  projectionYears: FutureProjectionYear[]
  variables: Array<{ id: string; label: string; units: string; outputUnits: string; temporalResolution: string; temporalAggregation: string }>
  models: { discovery: string; representativeModel: string; modelCount: number; individualModelsAvailable: true; ensembleAvailable: false }
  historicalBaseline: { startYear: number; endYear: number }
  sourceLimitations: string[]
}

export type FutureDatasetMetadata = {
  dataset: string
  sourceInstitution: string
  scenario: FutureScenarioId
  model: string
  projectionYear: FutureProjectionYear
  variable: FutureVariableId
  units: string
  baselinePeriod: { startYear: number; endYear: number } | null
  spatialResolution: string
  uncertainty: { description: string; range: [number, number] | null } | null
  dataAvailability: 'available' | 'not_integrated'
}

export type FutureProjectionResponse<TValues = unknown> = {
  status: 'available' | 'not_available'
  metadata: FutureDatasetMetadata | null
  values?: TValues
  error?: { code: string; message: string }
}
