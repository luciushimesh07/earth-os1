import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { CustomDataSource, Viewer } from 'cesium'
import dataset from '../../data/earth_explorer_historical_events_80.json'
import './historicalEarth.css'

type LayerId = 'weather' | 'air' | 'carbon' | 'earthquakes' | 'wildfires' | 'water' | 'vegetation'
type Classification = 'natural' | 'human' | 'mixed'
type HistoricalEvent = {
  id: string
  title: string
  year: number
  date_label: string
  classification: Classification
  classification_label: string
  era: string
  location: { label: string; latitude: number; longitude: number; coordinate_note: string }
  layers: string[]
  causal_explanation: { summary: string; human_contribution: string; causal_chain: string }
  impacts: { people: string; animals: string; environment: string; human_mortality: string }
  aftermath_and_lessons: string
  display: { globe_marker: boolean; timeline: boolean; suggested_visual: string; severity: string }
  evidence: { certainty: string; source_ids: string[] }
}
type HistoricalDataset = {
  metadata: {
    title: string
    sources: Record<string, { name: string; url: string; use: string }>
    editorial_note: string
  }
  events: HistoricalEvent[]
}

const historical = dataset as HistoricalDataset
const events = historical.events
const layerNames: Record<string, string> = {
  weather: 'Weather', 'air-quality': 'Air Quality', 'carbon-emissions': 'Carbon Emissions',
  earthquakes: 'Earthquakes', wildfire: 'Wildfires', fire: 'Wildfires', water: 'Water & Oceans',
  oceans: 'Water & Oceans', vegetation: 'Vegetation', geology: 'Geology', volcanism: 'Volcanism',
  climate: 'Climate', atmosphere: 'Atmosphere', agriculture: 'Agriculture', biodiversity: 'Biodiversity',
  health: 'Health', ice: 'Ice', industry: 'Industry', infrastructure: 'Infrastructure', landslides: 'Landslides',
  oil: 'Oil', radiation: 'Radiation', soil: 'Soil',
}
const existingLayerByTag: Partial<Record<string, LayerId>> = {
  weather: 'weather', 'air-quality': 'air', earthquakes: 'earthquakes', fire: 'wildfires', wildfire: 'wildfires',
  water: 'water', oceans: 'water', vegetation: 'vegetation',
}
const layerDisplay: Record<LayerId, string> = {
  weather: 'Weather', air: 'Air Quality', carbon: 'Carbon Emissions', earthquakes: 'Earthquakes',
  wildfires: 'Wildfires', water: 'Water & Oceans', vegetation: 'Vegetation',
}
const layerOrder: LayerId[] = ['weather', 'air', 'carbon', 'earthquakes', 'wildfires', 'water', 'vegetation']
const categoryMeta: Record<Classification, { label: string; color: string; shape: string }> = {
  natural: { label: 'Natural', color: '#315586', shape: 'square' },
  human: { label: 'Human-caused', color: '#762d49', shape: 'square' },
  mixed: { label: 'Mixed', color: '#654488', shape: 'square' },
}
const categoryList: Classification[] = ['natural', 'human', 'mixed']

function formatYear(year: number) {
  if (year < 0) return `${Math.abs(year).toLocaleString()} BCE`
  if (year === 0) return 'Year 0 · as supplied'
  return `${year.toLocaleString()} CE`
}
function formatDateLabel(event: HistoricalEvent) {
  return `${formatYear(event.year)} · source label ${event.date_label}`
}
/** First sentence of supplied text, trimmed. Used only to keep the cause sequence compact. */
function lead(text: string, max = 170) {
  const trimmed = (text ?? '').trim()
  const match = trimmed.match(/^.+?[.!?](\s|$)/)
  const sentence = match ? match[0].trim() : trimmed
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence
}

function markerSvg(kind: Classification, selected: boolean) {
  const meta = categoryMeta[kind]
  const brackets = selected
    ? `<path d="M3 11V3h8M21 3h8v8M29 21v8h-8M11 29H3v-8" fill="none" stroke="#d7deeb" stroke-width="1.25"/>`
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 32 32"><defs><linearGradient id="frame" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f1f5fc" stop-opacity=".92"/><stop offset=".42" stop-color="#71809a"/><stop offset="1" stop-color="#202735"/></linearGradient><linearGradient id="face" x1="0" y1="0" x2=".2" y2="1"><stop stop-color="#fff" stop-opacity=".34"/><stop offset=".18" stop-color="${meta.color}"/><stop offset="1" stop-color="#080b12"/></linearGradient></defs>${brackets}<rect x="7" y="7" width="18" height="18" fill="#080b12" stroke="url(#frame)" stroke-width="1.4"/><rect x="9.2" y="9.2" width="13.6" height="13.6" fill="url(#face)" stroke="${meta.color}" stroke-width="1.1"/><path d="M10.7 10.8h10.6" stroke="#fff" stroke-opacity=".62" stroke-width=".8"/><path d="M10.7 21.2h10.6" stroke="#03060b" stroke-opacity=".8" stroke-width=".8"/><rect x="13.3" y="13.3" width="5.4" height="5.4" fill="${meta.color}" stroke="#e6ebf5" stroke-opacity=".7" stroke-width=".7"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/* ---- Cause sequence, built only from the event's own fields -------------
   The dataset's generic `causal_chain` string is deliberately not used. */
type FlowStep = { label: string; text: string; tone: 'natural' | 'human' | 'effect' }
function Node({ step }: { step: FlowStep }) {
  return <li className={`hx-node is-${step.tone}`}><span className="hx-node-label">{step.label}</span><p>{step.text}</p></li>
}
function CausalSequence({ event }: { event: HistoricalEvent }) {
  const { summary, human_contribution } = event.causal_explanation
  const consequences: FlowStep[] = [
    { label: 'Environmental consequences', text: lead(event.impacts.environment), tone: 'effect' },
    { label: 'Long-term aftermath', text: lead(event.aftermath_and_lessons), tone: 'effect' },
  ]
  let head: ReactNode
  if (event.classification === 'mixed') {
    head = (
      <li className="hx-fork">
        <div className="is-natural"><span className="hx-node-label" style={{ color: 'var(--hx-natural)' }}>Natural trigger</span><p>{lead(summary, 130)}</p></div>
        <div className="is-human"><span className="hx-node-label" style={{ color: 'var(--hx-human)' }}>Human contribution</span><p>{lead(human_contribution, 130)}</p></div>
      </li>
    )
  } else if (event.classification === 'human') {
    head = <>
      <Node step={{ label: 'Human activity', text: lead(human_contribution), tone: 'human' }} />
      <Node step={{ label: 'What happened', text: lead(summary), tone: 'effect' }} />
    </>
  } else {
    head = <Node step={{ label: 'Natural mechanism', text: lead(summary), tone: 'natural' }} />
  }
  return (
    <section className="hx-block">
      <h4>How it unfolded</h4>
      <ol className="hx-flow">{head}{consequences.map((step) => <Node key={step.label} step={step} />)}</ol>
      {event.classification === 'natural' && human_contribution && <p className="hx-flow-note">Human contribution, as supplied: {lead(human_contribution, 200)}</p>}
    </section>
  )
}

function Disclosure({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  return <details className="hx-disc" open={open}><summary>{title}</summary><div className="hx-disc-body">{children}</div></details>
}

type Props = {
  viewer: Viewer | null
  cesium: typeof import('cesium') | null
  selectedEventId: string | null
  onSelectedEventChange: (id: string | null) => void
  onMapEventPickRef: { current: (id: string) => void }
  onOpenLayer: (layer: LayerId) => void
  onClose: () => void
}

export default function HistoricalEarth({ viewer, cesium, selectedEventId, onSelectedEventChange, onMapEventPickRef, onOpenLayer, onClose }: Props) {
  const [search, setSearch] = useState('')
  const [indexOpen, setIndexOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [selectedCategories, setSelectedCategories] = useState<Set<Classification>>(() => new Set(categoryList))
  const dataSourceRef = useRef<CustomDataSource | null>(null)
  const filteredEvents = useMemo(() => events.filter((event) => {
    if (!selectedCategories.has(event.classification)) return false
    const query = search.trim().toLowerCase()
    return !query || `${event.title} ${event.location.label} ${event.classification_label} ${event.layers.join(' ')}`.toLowerCase().includes(query)
  }), [selectedCategories, search])
  const selectedEvent = events.find((event) => event.id === selectedEventId) ?? null
  const visibleEventIds = useMemo(() => new Set(filteredEvents.map((event) => event.id)), [filteredEvents])

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return
    const layers = viewer.imageryLayers
    const scene = viewer.scene
    const original = new Map<import('cesium').ImageryLayer, { saturation: number; brightness: number; contrast: number; gamma: number }>()
    const desaturate = (layer: import('cesium').ImageryLayer) => {
      if (!original.has(layer)) {
        original.set(layer, { saturation: layer.saturation, brightness: layer.brightness, contrast: layer.contrast, gamma: layer.gamma })
      }
      layer.saturation = 0
      layer.brightness = 0.9
      layer.contrast = 1.08
    }
    for (let index = 0; index < layers.length; index++) desaturate(layers.get(index))
    const removeAddedListener = layers.layerAdded.addEventListener(desaturate)
    scene.requestRender()
    return () => {
      removeAddedListener()
      if (!viewer.isDestroyed()) {
        for (const [layer, values] of original) {
          layer.saturation = values.saturation
          layer.brightness = values.brightness
          layer.contrast = values.contrast
          layer.gamma = values.gamma
        }
        scene.requestRender()
      }
    }
  }, [viewer])

  const chooseEvent = useCallback((event: HistoricalEvent, fly = true) => {
    onSelectedEventChange(event.id)
    setDetailsOpen(true)
    setIndexOpen(false)
    if (fly && viewer && cesium && !viewer.isDestroyed()) {
      viewer.camera.flyTo({
        destination: cesium.Cartesian3.fromDegrees(event.location.longitude, event.location.latitude, 3600000),
        duration: 1.25,
      })
    }
  }, [onSelectedEventChange, viewer, cesium])

  /* Markers: same shared viewer. Additions: distance-scaled billboards and
     callout labels that show on selection, or automatically when zoomed in. */
  useEffect(() => {
    if (!viewer || !cesium || viewer.isDestroyed()) return
    const source = new cesium.CustomDataSource('historical-events')
    for (const event of events) {
      if (!event.display.globe_marker || !Number.isFinite(event.location.latitude) || !Number.isFinite(event.location.longitude)) continue
      const meta = categoryMeta[event.classification]
      source.entities.add({
        id: `historical-event-${event.id}`,
        name: event.title,
        position: cesium.Cartesian3.fromDegrees(event.location.longitude, event.location.latitude, 250),
        billboard: {
          image: markerSvg(event.classification, false),
          width: 25,
          height: 25,
          scale: 1,
          color: cesium.Color.WHITE,
          verticalOrigin: cesium.VerticalOrigin.CENTER,
          heightReference: cesium.HeightReference.NONE,
          disableDepthTestDistance: 0,
          scaleByDistance: new cesium.NearFarScalar(1.5e6, 1, 2.5e7, 0.62),
        },
        label: {
          text: event.title,
          font: '500 13px Inter, system-ui, sans-serif',
          fillColor: cesium.Color.fromCssColorString('#e9ecf1'),
          outlineColor: cesium.Color.fromCssColorString('#0c0e12'),
          outlineWidth: 3,
          style: cesium.LabelStyle.FILL_AND_OUTLINE,
          horizontalOrigin: cesium.HorizontalOrigin.LEFT,
          verticalOrigin: cesium.VerticalOrigin.CENTER,
          pixelOffset: new cesium.Cartesian2(18, 0),
          distanceDisplayCondition: new cesium.DistanceDisplayCondition(0, 2.2e6),
          disableDepthTestDistance: 0,
        },
        properties: { historicalEventId: event.id, classification: event.classification, color: meta.color },
      })
    }
    dataSourceRef.current = source
    void viewer.dataSources.add(source)
    return () => {
      if (!viewer.isDestroyed()) void viewer.dataSources.remove(source, true)
      dataSourceRef.current = null
    }
  }, [viewer, cesium])

  useEffect(() => {
    onMapEventPickRef.current = (id) => {
      const event = events.find((item) => item.id === id)
      if (event) chooseEvent(event, true)
    }
    return () => { onMapEventPickRef.current = () => {} }
  }, [chooseEvent, onMapEventPickRef])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  useEffect(() => {
    const source = dataSourceRef.current
    if (!source || !cesium) return
    for (const event of events) {
      const entity = source.entities.getById(`historical-event-${event.id}`)
      if (!entity || !entity.billboard) continue
      const isSelected = selectedEventId === event.id
      entity.show = visibleEventIds.has(event.id)
      const nextImage = markerSvg(event.classification, isSelected)
      if (entity.billboard.image instanceof cesium.ConstantProperty) entity.billboard.image.setValue(nextImage)
      else entity.billboard.image = new cesium.ConstantProperty(nextImage)
      if (entity.billboard.width instanceof cesium.ConstantProperty) entity.billboard.width.setValue(isSelected ? 33 : 25)
      else entity.billboard.width = new cesium.ConstantProperty(isSelected ? 33 : 25)
      if (entity.billboard.height instanceof cesium.ConstantProperty) entity.billboard.height.setValue(isSelected ? 33 : 25)
      else entity.billboard.height = new cesium.ConstantProperty(isSelected ? 33 : 25)
      if (entity.label) {
        // selected: label visible from any distance; others: only when zoomed in
        entity.label.distanceDisplayCondition = new cesium.ConstantProperty(
          new cesium.DistanceDisplayCondition(0, isSelected ? 5e7 : 2.2e6),
        )
      }
    }
    viewer?.scene.requestRender()
  }, [visibleEventIds, selectedEventId, cesium, viewer])

  useEffect(() => {
    if (selectedEventId && !visibleEventIds.has(selectedEventId)) onSelectedEventChange(null)
  }, [visibleEventIds, selectedEventId, onSelectedEventChange])

  const toggleCategory = (category: Classification) => {
    setSelectedCategories((current) => {
      const next = new Set(current)
      if (next.has(category)) next.delete(category)
      else next.add(category)
      return next
    })
  }
  const stepEvent = (direction: -1 | 1) => {
    if (!filteredEvents.length) return
    const current = filteredEvents.findIndex((event) => event.id === selectedEventId)
    const next = current < 0
      ? (direction === 1 ? 0 : filteredEvents.length - 1)
      : (current + direction + filteredEvents.length) % filteredEvents.length
    chooseEvent(filteredEvents[next])
  }

  const mappedLayers = new Set<LayerId>(selectedEvent
    ? selectedEvent.layers.map((tag) => existingLayerByTag[tag]).filter((layer): layer is LayerId => Boolean(layer))
    : [])
  const otherTags = selectedEvent ? selectedEvent.layers.filter((tag) => !existingLayerByTag[tag]) : []
  const accent = (kind: Classification) => ({ '--event-color': categoryMeta[kind].color }) as CSSProperties

  return (
    <section className="historical-experience" aria-label="Historical Earth environmental atlas">
      <header className="hx-bar">
        <div className="hx-identity">
          <button className="hx-exit" onClick={onClose}>← Explorer</button>
          <h2 className="hx-title">Historical Earth <span>10,000 years of environmental change</span></h2>
        </div>
        <span className="hx-count">{filteredEvents.length} events in view</span>
        <div className="hx-tools">
          <label className="hx-search"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find event or place" aria-label="Search historical events and places" /></label>
          <div className="hx-categories" role="group" aria-label="Filter event classifications">
            {categoryList.map((category) => {
              const meta = categoryMeta[category]
              return <button key={category} className={`hx-filter ${selectedCategories.has(category) ? 'is-active' : ''}`} style={accent(category)} onClick={() => toggleCategory(category)} aria-pressed={selectedCategories.has(category)}><span className={`event-symbol event-symbol-${meta.shape}`} />{meta.label}</button>
            })}
          </div>
          <button className={`hx-index-toggle ${indexOpen ? 'is-active' : ''}`} onClick={() => setIndexOpen((open) => !open)} aria-expanded={indexOpen}>Event index <b>{filteredEvents.length.toString().padStart(2, '0')}</b></button>
        </div>
      </header>

      {!selectedEvent && !indexOpen && <div className="hx-caption"><i /><span>Select a marker to open its record.<small>Markers are point anchors, not impact footprints.</small></span></div>}

      {indexOpen && <aside className="hx-index" aria-label="Historical event index">
        <div className="hx-panel-head"><span>{filteredEvents.length} events · newest first</span><button className="hx-icon-btn" onClick={() => setIndexOpen(false)} aria-label="Close event index">×</button></div>
        <div className="hx-index-list">{filteredEvents.slice().sort((a, b) => b.year - a.year).map((event) => <button key={event.id} className={event.id === selectedEventId ? 'is-selected' : ''} onClick={() => chooseEvent(event)}><span className={`event-symbol event-symbol-${categoryMeta[event.classification].shape}`} style={accent(event.classification)} /><span><strong>{event.title}</strong><small>{formatYear(event.year)} · {event.location.label}</small></span><b>↗</b></button>)}</div>
      </aside>}

      {selectedEvent && detailsOpen && <article key={selectedEvent.id} className="hx-detail" style={accent(selectedEvent.classification)} aria-label={`${selectedEvent.title} details`}>
        <div className="hx-panel-head">
          <span><i className="hx-lock-led" /> Anchor lock · {selectedEvent.id}</span>
          <div>
            <button className="hx-icon-btn" onClick={() => stepEvent(-1)} aria-label="Previous event">‹</button>
            <button className="hx-icon-btn" onClick={() => stepEvent(1)} aria-label="Next event">›</button>
            <button className="hx-icon-btn" onClick={() => { setDetailsOpen(false); onSelectedEventChange(null) }} aria-label="Close event details">×</button>
          </div>
        </div>
        <div className="hx-scroll" key={selectedEvent.id}>
          <span className="hx-kind"><i className={`event-symbol event-symbol-${categoryMeta[selectedEvent.classification].shape}`} />{selectedEvent.classification_label}</span>
          <h3>{selectedEvent.title}</h3>
          <dl className="hx-facts">
            <dt>Date</dt><dd>{formatDateLabel(selectedEvent)}</dd>
            <dt>Place</dt><dd>{selectedEvent.location.label} · {selectedEvent.location.latitude.toFixed(2)}°, {selectedEvent.location.longitude.toFixed(2)}°</dd>
          </dl>

          <div className="hx-layers" aria-label="Earth layers linked to this event">
            {layerOrder.filter((layer) => mappedLayers.has(layer)).map((layer) => <button key={layer} className="hx-layer" onClick={() => onOpenLayer(layer)} title={`Open ${layerDisplay[layer]} layer`}>{layerDisplay[layer]} ↗</button>)}
          </div>
          {mappedLayers.size === 0 && <p className="hx-layer-note">No direct mapping to an existing Earth OS layer.</p>}
          {otherTags.length > 0 && <p className="hx-tags">Also tagged: {Array.from(new Set(otherTags.map((tag) => layerNames[tag] ?? tag))).join(', ')}</p>}

          <section className="hx-block"><h4>What happened</h4><p>{selectedEvent.causal_explanation.summary}</p></section>

          <CausalSequence event={selectedEvent} />

          <Disclosure title="Full human contribution, as supplied">
            <p>{selectedEvent.causal_explanation.human_contribution}</p>
          </Disclosure>

          <Disclosure title="Consequences" open>
            <div className="hx-impact"><h5>People</h5><p>{selectedEvent.impacts.people}</p>
              <div className="hx-record"><span>Mortality record, as supplied</span><p>{selectedEvent.impacts.human_mortality}</p></div></div>
            <div className="hx-impact"><h5>Animals and wildlife</h5><p>{selectedEvent.impacts.animals}</p></div>
            <div className="hx-impact"><h5>Environment</h5><p>{selectedEvent.impacts.environment}</p></div>
          </Disclosure>

          <Disclosure title="Aftermath and lessons" open>
            <p>{selectedEvent.aftermath_and_lessons}</p>
          </Disclosure>

          <Disclosure title="Evidence and uncertainty">
            <span className="hx-uncertain">Certainty: {selectedEvent.evidence.certainty}</span>
            <p className="hx-coord-note">{selectedEvent.location.coordinate_note}</p>
            <div className="hx-sources"><small>Dataset references: general context, not event-specific citations.</small>
              {Array.from(new Set(selectedEvent.evidence.source_ids)).map((id) => { const source = historical.metadata.sources[id]; return source ? <a key={id} href={source.url} target="_blank" rel="noreferrer">{source.name}<span>↗</span></a> : null })}
            </div>
          </Disclosure>
        </div>
      </article>}

    </section>
  )
}
