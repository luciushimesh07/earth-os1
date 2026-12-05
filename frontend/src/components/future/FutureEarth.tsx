import { useEffect, useMemo, useState } from 'react'
import type { Viewer } from 'cesium'
import { getFutureScenarioCatalog } from './futureEarthService'
import type { FutureProjectionState, FutureScenarioCatalog } from './futureEarthTypes'
import { futureDisplayModes, futureProjectionYears, futureScenarioOptions, futureVariableOptions } from './futureEarthTypes'
import './futureEarth.css'

type RegionSelection = {
  name: string
  latitude: number
  longitude: number
} | null

type Props = {
  viewer: Viewer | null
  projectionState: FutureProjectionState
  selectedRegion: RegionSelection
  onProjectionStateChange: (update: Partial<FutureProjectionState>) => void
  onClose: () => void
}

const scenarioDescriptions = {
  ssp126: 'Lower emissions pathway',
  ssp245: 'Intermediate emissions pathway',
  ssp585: 'Very high emissions pathway',
} as const

const variableUnits: Record<string, string> = {
  temperature: 'Not available — dataset not integrated',
  precipitation: 'Not available — dataset not integrated',
  'sea-level': 'Not available — dataset not integrated',
  vegetation: 'Not available — dataset not integrated',
  'ecosystem-impacts': 'Not available — dataset not integrated',
}

const displayModeNotes = {
  global: 'Global context · no projection overlay is displayed.',
  regional: 'Regional context · click the globe to set a location for later analysis.',
  comparison: 'Present / future comparison · reference and projection datasets are not connected.',
} as const

export default function FutureEarth({ viewer, projectionState, selectedRegion, onProjectionStateChange, onClose }: Props) {
  const [catalog, setCatalog] = useState<FutureScenarioCatalog | null>(null)
  const [catalogError, setCatalogError] = useState('')
  const [catalogRetry, setCatalogRetry] = useState(0)
  const scenario = futureScenarioOptions.find((option) => option.id === projectionState.scenario)
  const variable = futureVariableOptions.find((option) => option.id === projectionState.variable)
  const globeConnected = Boolean(viewer && !viewer.isDestroyed())

  useEffect(() => {
    const controller = new AbortController()
    setCatalogError('')
    getFutureScenarioCatalog(controller.signal)
      .then((result) => {
        setCatalog(result)
        setCatalogError('')
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name !== 'AbortError') setCatalogError(error.message)
      })
    return () => controller.abort()
  }, [catalogRetry])

  const catalogSupportsSelection = useMemo(() => {
    if (!catalog) return true
    return catalog.scenarios.some(({ id }) => id === projectionState.scenario)
      && catalog.projectionYears.includes(projectionState.year)
      && catalog.variables.some(({ id }) => id === projectionState.variable)
  }, [catalog, projectionState.scenario, projectionState.year, projectionState.variable])

  const setYear = (year: number) => {
    if (futureProjectionYears.includes(year as (typeof futureProjectionYears)[number])) {
      onProjectionStateChange({ year: year as FutureProjectionState['year'] })
    }
  }

  return (
    <section className="future-earth" aria-label="Future Earth projection workspace">
      <header className="future-earth-header">
        <button type="button" className="future-earth-exit" onClick={onClose}>← EARTH EXPLORER</button>
        <div className="future-earth-brand">
          <span className="future-earth-title">FUTURE EARTH <i>/</i> CLIMATE OUTLOOK</span>
          <span className="future-earth-description">Scientific pathways for a changing planet</span>
        </div>
        <div className="future-earth-header-context" aria-live="polite">
          <span><b className="future-earth-status-led" />{catalogError ? 'CATALOG ERROR' : catalog ? 'PROJECTION DATA UNAVAILABLE' : 'LOADING CATALOG'}</span>
          <strong>{scenario?.label ?? projectionState.scenario}<i>·</i>{projectionState.year}</strong>
        </div>
      </header>

      <div className="future-earth-workspace">
        <section className="future-earth-scenarios" aria-labelledby="future-earth-scenario-title">
          <div className="future-earth-section-head">
            <span className="future-earth-index">01</span>
            <div><p>EMISSIONS PATHWAY</p><h2 id="future-earth-scenario-title">Select a scenario</h2></div>
          </div>
          <div className="future-earth-scenario-list" role="group" aria-label="Climate scenario">
            {futureScenarioOptions.map((option, index) => (
              <button
                type="button"
                key={option.id}
                className={`future-earth-scenario ${projectionState.scenario === option.id ? 'is-selected' : ''}`}
                aria-pressed={projectionState.scenario === option.id}
                onClick={() => onProjectionStateChange({ scenario: option.id })}
              >
                <span className="future-earth-scenario-code">0{index + 1}<i />{option.label}</span>
                <span className="future-earth-scenario-description">{scenarioDescriptions[option.id]}</span>
                <span className="future-earth-scenario-state">{projectionState.scenario === option.id ? 'SELECTED' : 'PATHWAY'}</span>
              </button>
            ))}
          </div>
          <p className="future-earth-data-note"><span>UNAVAILABLE</span> Pathway controls set context only; no projected values are displayed.</p>
        </section>

        <aside className="future-earth-region" aria-label="Regional projection context" aria-live="polite">
          <div className="future-earth-region-head">
            <div><p>REGIONAL CONTEXT</p><h2>{selectedRegion?.name ?? 'No region selected'}</h2></div>
            <span className="future-earth-index">02</span>
          </div>
          {selectedRegion ? (
            <p className="future-earth-coordinates">{selectedRegion.latitude.toFixed(3)}° · {selectedRegion.longitude.toFixed(3)}°</p>
          ) : (
            <p className="future-earth-region-hint">Click the globe to set a location for this projection context.</p>
          )}
          <div className="future-earth-region-state"><span className="future-earth-badge">UNAVAILABLE</span><strong>Projection dataset not yet integrated.</strong></div>
          <dl className="future-earth-metadata">
            <div><dt>SCENARIO / YEAR</dt><dd>{scenario?.label} · {projectionState.year}</dd></div>
            <div><dt>VARIABLE</dt><dd>{variable?.label ?? projectionState.variable}</dd></div>
            <div><dt>MODEL</dt><dd>{projectionState.model.kind === 'ensemble' ? 'Ensemble — model data unavailable' : `${projectionState.model.id} — unavailable`}</dd></div>
            <div><dt>UNITS</dt><dd>{variableUnits[projectionState.variable]}</dd></div>
            <div><dt>DATA SOURCE</dt><dd>Not connected</dd></div>
            <div><dt>UNCERTAINTY</dt><dd>Not available</dd></div>
          </dl>
          <dl className="future-earth-status-key" aria-label="Scientific information status key">
            <div><dt><span className="future-earth-key-observed">OBSERVED</span></dt><dd>Measured reference data</dd></div>
            <div><dt><span className="future-earth-key-projected">PROJECTED</span></dt><dd>Climate model output</dd></div>
            <div><dt><span className="future-earth-key-unavailable">UNAVAILABLE</span></dt><dd>Dataset not connected</dd></div>
            <div><dt><span className="future-earth-key-uncertainty">UNCERTAINTY</span></dt><dd>Projection range</dd></div>
          </dl>
        </aside>

        <section className="future-earth-variables" aria-labelledby="future-earth-variable-title">
          <div className="future-earth-section-head">
            <span className="future-earth-index">03</span>
            <div><p>CLIMATE SIGNAL</p><h2 id="future-earth-variable-title">Choose a variable</h2></div>
          </div>
          <div className="future-earth-variable-list" role="group" aria-label="Climate variable">
            {futureVariableOptions.map((option, index) => (
              <button
                type="button"
                key={option.id}
                className={`future-earth-variable ${projectionState.variable === option.id ? 'is-selected' : ''}`}
                aria-pressed={projectionState.variable === option.id}
                onClick={() => onProjectionStateChange({ variable: option.id })}
              >
                <span className="future-earth-variable-index">0{index + 1}</span>
                <span>{option.label}</span>
                <i aria-hidden="true">↗</i>
              </button>
            ))}
          </div>
          <div className="future-earth-unavailable" role="status">
            <span className="future-earth-badge">UNAVAILABLE</span>
            <p>{catalogError ? `Scenario metadata could not be loaded: ${catalogError}` : catalog && !catalogSupportsSelection ? 'This scenario, year or variable is not listed in the available metadata.' : `${variable?.label ?? 'Selected variable'} projection data is not integrated. The globe is not showing a synthetic layer.`}</p>
          </div>
          {catalogError && <button type="button" className="future-earth-retry" onClick={() => setCatalogRetry((attempt) => attempt + 1)}>RETRY SCENARIO METADATA ↻</button>}
        </section>
      </div>

      <section className="future-earth-timeline" aria-label="Projection timeline">
        <div className="future-earth-timeline-head">
          <div><span className="future-earth-index">04</span><div><p>PROJECTION HORIZON</p><strong>{projectionState.year}</strong></div></div>
          <span className="future-earth-timeline-caption">SELECT A DECADE <i>—</i> 2030 TO 2100</span>
        </div>
        <div className="future-earth-years" role="group" aria-label="Projection year">
          {futureProjectionYears.map((year, index) => (
            <button
              type="button"
              key={year}
              className={`future-earth-year ${projectionState.year === year ? 'is-selected' : ''}`}
              aria-pressed={projectionState.year === year}
              onClick={() => setYear(year)}
            >
              <span className="future-earth-year-tick" />
              <span className="future-earth-year-label">{year}</span>
              {index < futureProjectionYears.length - 1 && <span className="future-earth-year-rail" aria-hidden="true" />}
            </button>
          ))}
        </div>
      </section>

      <footer className="future-earth-footer">
        <div className="future-earth-display">
          <span className="future-earth-footer-label">DISPLAY MODE</span>
          <div role="group" aria-label="Display mode">
            {futureDisplayModes.map((option) => (
              <button type="button" key={option.id} className={projectionState.displayMode === option.id ? 'is-selected' : ''} aria-pressed={projectionState.displayMode === option.id} onClick={() => onProjectionStateChange({ displayMode: option.id })}>
                {option.id === 'global' ? 'GLOBAL' : option.id === 'regional' ? 'REGIONAL' : 'PRESENT / FUTURE'}
              </button>
            ))}
          </div>
          <p className="future-earth-mode-note" aria-live="polite">
            {projectionState.displayMode === 'regional' && selectedRegion
              ? `Regional context · ${selectedRegion.name} selected; projection data unavailable.`
              : displayModeNotes[projectionState.displayMode]}
          </p>
        </div>
        <div className="future-earth-footer-status">
          <span className="future-earth-globe-status"><i className={globeConnected ? 'is-connected' : ''} />{globeConnected ? 'SHARED CESIUM GLOBE LINKED' : 'WAITING FOR CESIUM GLOBE'}</span>
          <span className="future-earth-feed-status"><i />{catalogError ? 'API ERROR' : catalog ? 'CATALOG READY · DATA NOT INTEGRATED' : 'LOADING PROJECTION METADATA'}</span>
        </div>
      </footer>
    </section>
  )
}
