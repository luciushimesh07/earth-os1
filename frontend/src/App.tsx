import booleanPointInPolygon from '@turf/boolean-point-in-polygon'
import { point } from '@turf/helpers'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { apiUrl } from './api'
import type {
  Color as CesiumColor,
  Entity as CesiumEntity,
  GeoJsonDataSource as CesiumGeoJsonDataSource,
  ImageryLayer as CesiumImageryLayer,
  PointPrimitiveCollection as CesiumPointPrimitiveCollection,
  Viewer as CesiumViewer,
} from 'cesium'

import 'cesium/Build/Cesium/Widgets/widgets.css'
import './App.css'
import RainfallPanel from './components/water/RainfallPanel'
import FloodLayer from './components/water/FloodLayer'
import MarinePanel from './components/water/MarinePanel'
import NearbyWaterwaysPanel from './components/water/NearbyWaterwaysPanel'
import WeatherOutlook from './components/weather/WeatherOutlook'
import CarbonPanel from './components/carbon/CarbonPanel'
import AirQualityPanel from './components/air/AirQualityPanel'
import { carbonColor, carbonThresholds, getCarbonRecords, getCarbonYears, loadCarbonArchive } from './components/carbon/carbonData'
import type { CarbonDataset, CarbonMetric, CarbonRecord, PopulationPoint } from './components/carbon/carbonData'
import VegetationPanel from './components/vegetation/VegetationPanel'
import { loadVegetationArchive, smallEntityLocatorPoints, vegetationColor, vegetationRecords, vegetationThresholds, vegetationValue, vegetationYears } from './components/vegetation/vegetationData'
import type { VegetationDataset, VegetationMetric } from './components/vegetation/vegetationData'
import { createInitialFutureProjectionState } from './components/future/futureEarthTypes'
import type { FutureProjectionState } from './components/future/futureEarthTypes'

declare const CESIUM_BASE_URL: string

const HistoricalEarth = lazy(() => import('./components/historical/HistoricalEarth'))
const FutureEarth = lazy(() => import('./components/future/FutureEarth'))
const CarbonAnalyticsStudio = lazy(() => import('./components/carbon/CarbonAnalyticsStudio'))

type SelectedLocation = {
  latitude: number
  longitude: number
  height: number
  name: string | null
  nameResolved: boolean
}

const selectedLocationLabel = (location: SelectedLocation) => {
  if (location.name) return location.name
  if (!location.nameResolved) return 'Identifying place…'
  const latitude = `${Math.abs(location.latitude).toFixed(3)}° ${location.latitude < 0 ? 'S' : 'N'}`
  const longitude = `${Math.abs(location.longitude).toFixed(3)}° ${location.longitude < 0 ? 'W' : 'E'}`
  return `Point at ${latitude}, ${longitude}`
}

type SelectedRiver = {
  name: string | null
  riverNumber: number | null
  scaleRank: number | null
  featureId: number | null
}
type WeatherData = {
  temperature_2m: number
  relative_humidity_2m: number
  apparent_temperature: number
  precipitation: number
  weather_code: number
  wind_speed_10m: number
  wind_direction_10m: number
}

type WeatherResponse = {
  current: WeatherData & { time?: string }
  current_units: Record<string, string>
  timezone: string
  hourly?: {
    time: string[]
    temperature_2m?: (number | null)[]
    precipitation_probability?: (number | null)[]
    precipitation?: (number | null)[]
    wind_speed_10m?: (number | null)[]
    wind_gusts_10m?: (number | null)[]
    wind_direction_10m?: (number | null)[]
    weather_code?: (number | null)[]
  }
  daily?: {
    time: string[]
    temperature_2m_max?: (number | null)[]
    temperature_2m_min?: (number | null)[]
    precipitation_probability_max?: (number | null)[]
    precipitation_sum?: (number | null)[]
    wind_gusts_10m_max?: (number | null)[]
    weather_code?: (number | null)[]
  }
}

type AirQualityData = {
  european_aqi: number
  us_aqi: number
  pm2_5: number
  pm10: number
  carbon_monoxide: number
  nitrogen_dioxide: number
  sulphur_dioxide: number
  ozone: number
}

type AirQualityResponse = {
  current: AirQualityData & { time?: string }
  current_units: Record<string, string>
  timezone: string
  source?: string
  model?: string
  retrievedAt?: string
  cached?: boolean
  hourly?: {
    time: string[]
    us_aqi?: (number | null)[]
    european_aqi?: (number | null)[]
    pm2_5?: (number | null)[]
    pm10?: (number | null)[]
    ozone?: (number | null)[]
    nitrogen_dioxide?: (number | null)[]
    sulphur_dioxide?: (number | null)[]
    carbon_monoxide?: (number | null)[]
  }
}

type Earthquake = {
  id: string
  magnitude: number
  place: string
  time: number
  url: string
  longitude: number
  latitude: number
  depth: number
  felt: number | null
  alert: string | null
  tsunami: number
}

type UsgsResponse = {
  features: Array<{
    id: string
    properties: {
      mag: number | null
      place: string
      time: number
      url: string
      felt: number | null
      alert: string | null
      tsunami: number
    }
    geometry: {
      coordinates: [number, number, number]
    }
  }>
}

type Wildfire = {
  latitude: number
  longitude: number
  brightness: number
  confidence: string
  frp: number
  acquisitionDate: string
  acquisitionTime: string
  satellite: string
  instrument: string
  daynight: string
}

type CountryFeature = {
  properties: {
    CONTINENT?: string
    ADMIN?: string
    NAME?: string
    NAME_EN?: string
  }
  geometry: {
    type: 'Polygon' | 'MultiPolygon'
    coordinates: any
  }
}

type CountryGeoJSON = {
  features: CountryFeature[]
}

type ContinentStats = {
  continent: string
  detections: number
  totalFRP: number
  percentage: number
}

type FeatureBounds = [west: number, south: number, east: number, north: number]
const countryBoundsCache = new WeakMap<CountryFeature, FeatureBounds>()
type CountrySpatialIndex = Map<string, CountryFeature[]>
const COUNTRY_GRID_DEGREES = 5

function countryGridKey(latitude: number, longitude: number) {
  const latitudeCell = Math.min(35, Math.max(0, Math.floor((latitude + 90) / COUNTRY_GRID_DEGREES)))
  const longitudeCell = Math.min(71, Math.max(0, Math.floor((longitude + 180) / COUNTRY_GRID_DEGREES)))
  return `${latitudeCell}:${longitudeCell}`
}

function buildCountrySpatialIndex(features: CountryFeature[]): CountrySpatialIndex {
  const index: CountrySpatialIndex = new Map()
  const supportedContinents = new Set(['Asia', 'Africa', 'Europe', 'North America', 'South America', 'Oceania'])

  for (const feature of features) {
    if (!supportedContinents.has(feature.properties.CONTINENT || '')) continue
    const [west, south, east, north] = getCountryFeatureBounds(feature)
    if (![west, south, east, north].every(Number.isFinite)) continue
    const minLat = Math.min(35, Math.max(0, Math.floor((south + 90) / COUNTRY_GRID_DEGREES)))
    const maxLat = Math.min(35, Math.max(0, Math.floor((north + 90) / COUNTRY_GRID_DEGREES)))
    const minLon = Math.min(71, Math.max(0, Math.floor((west + 180) / COUNTRY_GRID_DEGREES)))
    const maxLon = Math.min(71, Math.max(0, Math.floor((east + 180) / COUNTRY_GRID_DEGREES)))

    for (let latCell = minLat; latCell <= maxLat; latCell += 1) {
      for (let lonCell = minLon; lonCell <= maxLon; lonCell += 1) {
        const key = `${latCell}:${lonCell}`
        const candidates = index.get(key)
        if (candidates) candidates.push(feature)
        else index.set(key, [feature])
      }
    }
  }

  return index
}

function getCountryNameAt(latitude: number, longitude: number, features: CountryFeature[]): string | null {
  const clickedPoint = point([longitude, latitude])
  const feature = features.find((candidate) => {
    const [west, south, east, north] = getCountryFeatureBounds(candidate)
    if (longitude < west || longitude > east || latitude < south || latitude > north) return false
    const geoFeature = { type: 'Feature', properties: candidate.properties, geometry: candidate.geometry }
    return booleanPointInPolygon(clickedPoint, geoFeature as Parameters<typeof booleanPointInPolygon>[1])
  })
  const name = feature?.properties.ADMIN ?? feature?.properties.NAME_EN ?? feature?.properties.NAME
  return name?.trim() || null
}

function getCountryFeatureBounds(feature: CountryFeature): FeatureBounds {
  const cached = countryBoundsCache.get(feature)
  if (cached) return cached
  const bounds: FeatureBounds = [Infinity, Infinity, -Infinity, -Infinity]
  const visit = (coordinates: unknown) => {
    if (!Array.isArray(coordinates)) return
    if (typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
      bounds[0] = Math.min(bounds[0], coordinates[0])
      bounds[1] = Math.min(bounds[1], coordinates[1])
      bounds[2] = Math.max(bounds[2], coordinates[0])
      bounds[3] = Math.max(bounds[3], coordinates[1])
      return
    }
    coordinates.forEach(visit)
  }
  visit(feature.geometry.coordinates)
  countryBoundsCache.set(feature, bounds)
  return bounds
}

type WildfireResponse = {
  source: string
  area: string
  dayRange: number
  totalDetections: number
  retrievedAt: string
  cached: boolean
  fires: Wildfire[]
}

const destinations = [
  { name: 'Lucknow', country: 'India', lat: 26.8467, lon: 80.9462 },
  { name: 'New Delhi', country: 'India', lat: 28.6139, lon: 77.2090 },
  { name: 'London', country: 'United Kingdom', lat: 51.5072, lon: -0.1276 },
  { name: 'New York', country: 'United States', lat: 40.7128, lon: -74.0060 },
  { name: 'Tokyo', country: 'Japan', lat: 35.6762, lon: 139.6503 },
  { name: 'Sydney', country: 'Australia', lat: -33.8688, lon: 151.2093 },
]

type LayerId =
  | 'weather'
  | 'air'
  | 'carbon'
  | 'earthquakes'
  | 'wildfires'
  | 'water'
  | 'vegetation'

const layers: { id: LayerId; name: string; icon: string; description: string }[] = [
  { id: 'weather', name: 'Weather', icon: '☁', description: 'Forecast, wind & air trends' },
  { id: 'air', name: 'Air Quality', icon: '◉', description: 'Atmospheric pollution' },
  { id: 'carbon', name: 'Carbon Emissions', icon: '♧', description: 'Greenhouse gases' },
  { id: 'earthquakes', name: 'Earthquakes', icon: '⌁', description: 'Seismic activity' },
  { id: 'wildfires', name: 'Wildfires', icon: '♨', description: 'Active fire locations' },
  { id: 'water', name: 'Water & Oceans', icon: '≈', description: 'Hydrology and oceans' },
  { id: 'vegetation', name: 'Vegetation', icon: '♣', description: 'Historical forest change' },
]

function getAqiCategory(aqi: number) {
  if (aqi <= 50) return 'Good'
  if (aqi <= 100) return 'Moderate'
  if (aqi <= 150) return 'Unhealthy for sensitive groups'
  if (aqi <= 200) return 'Unhealthy'
  if (aqi <= 300) return 'Very unhealthy'
  return 'Hazardous'
}

function animateRiver(
  cesium: typeof import('cesium'),
  entity: CesiumEntity,
  fromColor: CesiumColor,
  toColor: CesiumColor,
  fromWidth: number,
  toWidth: number,
  requestRender: () => void
) {
  if (!entity.polyline) return

  const startTime = performance.now()
  const duration = 400

  const getProgress = () => {
    const elapsed = performance.now() - startTime
    const t = Math.min(elapsed / duration, 1)

    return t * t * (3 - 2 * t)
  }

  entity.polyline.material = new cesium.PolylineGlowMaterialProperty({
    color: new cesium.CallbackProperty(() => {
      return cesium.Color.lerp(
        fromColor,
        toColor,
        getProgress(),
        new cesium.Color()
      )
    }, false),
    glowPower: 0.25,
    taperPower: 0.3,
  })

  entity.polyline.width = new cesium.CallbackProperty(() => {
    const progress = getProgress()

    return fromWidth + (toWidth - fromWidth) * progress
  }, false)

  // CallbackProperty is evaluated only when Cesium renders. Schedule frames
  // for this short transition instead of keeping the whole globe in a redraw loop.
  const renderTransition = (now: number) => {
    requestRender()
    if (now - startTime < duration) window.requestAnimationFrame(renderTransition)
  }
  window.requestAnimationFrame(renderTransition)
}

/* ---------------------------------------------------------------------------
   UI-only helper: animated expandable section (presentation only)
--------------------------------------------------------------------------- */
function Disclosure({
  title,
  meta,
  defaultOpen = true,
  children,
}: {
  title: string
  meta?: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <section className={`disclosure ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="disclosure-head"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className="section-heading">{title}</span>
        {meta && <span className="disclosure-meta">{meta}</span>}
        <span className="disclosure-toggle" aria-hidden="true" />
      </button>
      <div className="disclosure-body">
        <div className="disclosure-inner">{children}</div>
      </div>
    </section>
  )
}

type SheetTab = 'layer' | 'location' | 'system'
type CesiumModule = typeof import('cesium')

function App() {
  const [cesiumModule, setCesiumModule] = useState<CesiumModule | null>(null)
  const [cesiumLoadError, setCesiumLoadError] = useState(false)
  const {
    Viewer,
    JulianDate,
    Cartesian2,
    Cartesian3,
    Cartographic,
    UrlTemplateImageryProvider,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    Math: CesiumMath,
    Color,
    ColorMaterialProperty,
    ConstantProperty,
    HeightReference,
    WebMercatorTilingScheme,
    LabelStyle,
    NearFarScalar,
    PointPrimitiveCollection,
    GeoJsonDataSource,
    CallbackProperty,
  } = cesiumModule ?? ({} as CesiumModule)

  const [cesiumRetryKey, setCesiumRetryKey] = useState(0)
  useEffect(() => {
    let cancelled = false
    setCesiumLoadError(false)
    void import('cesium')
      .then((module) => {
        if (!cancelled) setCesiumModule(module)
      })
      .catch((error) => {
        if (!cancelled) {
          setCesiumLoadError(true)
          console.error('Cesium engine failed to load:', error)
        }
      })
    return () => { cancelled = true }
  }, [cesiumRetryKey])

  const globeContainer = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<CesiumViewer | null>(null)
  const historicalMapPickRef = useRef<(id: string) => void>(() => {})
  const historicalSelectRef = useRef<(id: string) => void>(() => {})
  const satelliteImageryLayerRef = useRef<CesiumImageryLayer | null>(null)
  const ndviImageryLayerRef = useRef<CesiumImageryLayer | null>(null)
  const ndviImageryLayersRef = useRef<Set<CesiumImageryLayer>>(new Set())

  const riverDataSourceRef =
  useRef<CesiumGeoJsonDataSource | null>(null)
  const wildfirePointsRef = useRef<CesiumPointPrimitiveCollection | null>(null)
  const carbonDataSourceRef = useRef<CesiumGeoJsonDataSource | null>(null)
  const vegetationDataSourceRef = useRef<CesiumGeoJsonDataSource | null>(null)

  const selectedRiverEntityRef = useRef<CesiumEntity | null>(null)
  const pendingFlyToRef = useRef<[latitude: number, longitude: number] | null>(null)

  const [selectedLocation, setSelectedLocation] =
    useState<SelectedLocation | null>(null)


const [selectedRiver, setSelectedRiver] =
  useState<SelectedRiver | null>(null)
const [riverLayerState, setRiverLayerState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
const [riverRetryKey, setRiverRetryKey] = useState(0)

const [activeLayer, setActiveLayer] = useState<LayerId>('weather')
const [historicalOpen, setHistoricalOpen] = useState(false)
const [futureOpen, setFutureOpen] = useState(false)
const [analyticsOpen, setAnalyticsOpen] = useState(false)
const [futureProjectionState, setFutureProjectionState] = useState<FutureProjectionState>(createInitialFutureProjectionState)
const updateFutureProjectionState = useCallback((update: Partial<FutureProjectionState>) => {
  setFutureProjectionState((current) => ({ ...current, ...update }))
}, [])
const [selectedHistoricalEventId, setSelectedHistoricalEventId] = useState<string | null>(null)
const closeHistoricalEarth = useCallback(() => {
  const viewer = viewerRef.current
  if (viewer && !viewer.isDestroyed()) {
    for (const source of viewer.dataSources.getByName('historical-events')) {
      void viewer.dataSources.remove(source, true)
    }
  }
  setHistoricalOpen(false)
  setSelectedHistoricalEventId(null)
  historicalMapPickRef.current = () => {}
}, [setSelectedHistoricalEventId])
const returnToExplorer = useCallback(() => {
  closeHistoricalEarth()
  setFutureOpen(false)
}, [closeHistoricalEarth])
const openHistoricalEarth = useCallback(() => {
  setFutureOpen(false)
  setHistoricalOpen(true)
}, [])
const openFutureEarth = useCallback(() => {
  closeHistoricalEarth()
  setFutureOpen(true)
}, [closeHistoricalEarth])
useEffect(() => {
  historicalSelectRef.current = (id) => {
    historicalMapPickRef.current(id)
    setSelectedHistoricalEventId(id)
    setFutureOpen(false)
    setHistoricalOpen(true)
  }
  return () => { historicalSelectRef.current = () => {} }
}, [setHistoricalOpen, setSelectedHistoricalEventId, setFutureOpen])
const [stackMode, setStackMode] = useState(false)
const [stackLayers, setStackLayers] = useState<Set<LayerId>>(() => new Set(['weather']))
  const [satelliteView, setSatelliteView] = useState(false)
  const [showNdviImagery, setShowNdviImagery] = useState(true)
  const activeLayerRef = useRef<LayerId>('weather')
  activeLayerRef.current = activeLayer
  const visibleLayerIds = useMemo(
    () => historicalOpen || futureOpen ? new Set<LayerId>() : stackMode ? new Set(stackLayers) : new Set<LayerId>([activeLayer]),
    [historicalOpen, futureOpen, stackMode, stackLayers, activeLayer]
  )
  const visibleLayerIdsRef = useRef<Set<LayerId>>(visibleLayerIds)
  visibleLayerIdsRef.current = visibleLayerIds
  const isLayerEnabled = (id: LayerId) => visibleLayerIds.has(id)
  const isLayerPanelVisible = (id: LayerId) => isLayerEnabled(id) && (!stackMode || activeLayer === id)
  const weatherLayerEnabled = visibleLayerIds.has('weather')
  const carbonLayerEnabled = visibleLayerIds.has('carbon')
  const vegetationLayerEnabled = visibleLayerIds.has('vegetation')
  const earthquakeLayerEnabled = visibleLayerIds.has('earthquakes')
  const wildfireLayerEnabled = visibleLayerIds.has('wildfires')
  const waterLayerEnabled = visibleLayerIds.has('water')
  const [carbonDataset, setCarbonDataset] = useState<CarbonDataset | null>(null)
  const [carbonYear, setCarbonYear] = useState(2025)
  const [carbonMetric, setCarbonMetric] = useState<CarbonMetric>('share_of_world')
  const [carbonPopulation, setCarbonPopulation] = useState<PopulationPoint[]>([])
  const [carbonLoading, setCarbonLoading] = useState(false)
  const [carbonArchiveError, setCarbonArchiveError] = useState('')
  const [carbonMapReady, setCarbonMapReady] = useState(false)
  const [carbonPopulationError, setCarbonPopulationError] = useState('')
  const [carbonSelectedCode, setCarbonSelectedCode] = useState<string | null>(null)
  const [carbonHoveredCode, setCarbonHoveredCode] = useState<string | null>(null)
  const [vegetationDataset, setVegetationDataset] = useState<VegetationDataset | null>(null)
  const [vegetationYear, setVegetationYear] = useState(2023)
  const [vegetationMetric, setVegetationMetric] = useState<VegetationMetric>('hectares')
  const [vegetationSelectedCode, setVegetationSelectedCode] = useState<string | null>(null)
  const [vegetationHoveredCode, setVegetationHoveredCode] = useState<string | null>(null)
  const [vegetationLoading, setVegetationLoading] = useState(false)
  const [vegetationError, setVegetationError] = useState('')
  const [vegetationMapReady, setVegetationMapReady] = useState(false)
  const [vegetationShowFill, setVegetationShowFill] = useState(true)
  const [vegetationShowMarks, setVegetationShowMarks] = useState(true)
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [globeReady, setGlobeReady] = useState(false)
  const [weather, setWeather] = useState<WeatherResponse | null>(null)
const [weatherLoading, setWeatherLoading] = useState(false)
const [weatherError, setWeatherError] = useState('')
const [airQuality, setAirQuality] =
  useState<AirQualityResponse | null>(null)

const [airLoading, setAirLoading] = useState(false)
const [airError, setAirError] = useState('')
const [airRefreshKey, setAirRefreshKey] = useState(0)
const [earthquakes, setEarthquakes] = useState<Earthquake[]>([])
const [earthquakeLoading, setEarthquakeLoading] = useState(false)
const [earthquakeError, setEarthquakeError] = useState('')
const [selectedEarthquake, setSelectedEarthquake] =
  useState<Earthquake | null>(null)

const earthquakeRef = useRef<Earthquake[]>([])


const [wildfires, setWildfires] = useState<Wildfire[]>([])
const [wildfireMetadata, setWildfireMetadata] =
  useState<WildfireResponse | null>(null)
const [wildfireLoading, setWildfireLoading] = useState(false)
const [wildfireRefreshKey, setWildfireRefreshKey] = useState(0)
const [wildfireError, setWildfireError] = useState('')
const [selectedWildfire, setSelectedWildfire] =
  useState<Wildfire | null>(null)

const wildfireRef = useRef<Wildfire[]>([])

const [confidenceFilter, setConfidenceFilter] =
  useState<'all' | 'h' | 'n' | 'other'>('all')

const [periodFilter, setPeriodFilter] =
  useState<'all' | 'D' | 'N'>('all')

const wildfireAnalytics = useMemo(() => ({
  highConfidence: wildfires.filter(
    (fire) => fire.confidence === 'h'
  ).length,

  nominalConfidence: wildfires.filter(
    (fire) => fire.confidence === 'n'
  ).length,

  daytime: wildfires.filter(
    (fire) => fire.daynight === 'D'
  ).length,

  nighttime: wildfires.filter(
    (fire) => fire.daynight === 'N'
  ).length,

  totalFRP: wildfires.reduce(
    (total, fire) => total + fire.frp,
    0
  ),
}), [wildfires])

const [countryFeatures, setCountryFeatures] =
  useState<CountryFeature[]>([])
const countryFeaturesRef = useRef<CountryFeature[]>([])
useEffect(() => { countryFeaturesRef.current = countryFeatures }, [countryFeatures])
const countrySpatialIndex = useMemo(() => buildCountrySpatialIndex(countryFeatures), [countryFeatures])

const carbonYears = useMemo(() => carbonDataset ? getCarbonYears(carbonDataset) : [], [carbonDataset])
const carbonRecords = useMemo(() => carbonDataset ? getCarbonRecords(carbonDataset, carbonYear, carbonPopulation) : [], [carbonDataset, carbonYear, carbonPopulation])
const carbonAllCountries = useMemo(() => carbonDataset ? carbonDataset.data.filter((country) => country.is_country).flatMap((country): CarbonRecord[] => {
  const row = country.historical_series.find((item) => item.year === carbonYear)
  const population = carbonPopulation.find((item) => item.code === country.code && item.year === carbonYear)?.population
  const world = carbonDataset.data.find((item) => item.code === 'OWID_WRL')?.historical_series.find((item) => item.year === carbonYear)?.annual_co2_tons ?? 0
  const emissions = row?.annual_co2_tons ?? 0
  return [{ code: country.code, name: country.entity, emissions, share: world ? emissions / world * 100 : 0, perCapita: population && row ? emissions / population : null, previousEmissions: country.historical_series.find((item) => item.year === carbonYear - 1)?.annual_co2_tons ?? null }]
}) : [], [carbonDataset, carbonYear, carbonPopulation])
const carbonSimulationTarget = useMemo(() => carbonDataset?.data.find((item) => item.code === carbonSelectedCode)
  ?? carbonDataset?.data.find((item) => item.code === 'OWID_WRL'), [carbonDataset, carbonSelectedCode])
const carbonSimulationSeries = useMemo(() => carbonSimulationTarget?.historical_series
  .filter((item) => Number.isFinite(item.year) && Number.isFinite(item.annual_co2_tons) && item.annual_co2_tons > 0)
  .map((item) => ({ year: item.year, emissions: item.annual_co2_tons })) ?? [], [carbonSimulationTarget])
const carbonSimulationName = carbonSimulationTarget?.entity ?? 'Global total'
const vegetationYearOptions = useMemo(() => vegetationDataset ? vegetationYears(vegetationDataset) : [], [vegetationDataset])
const vegetationYearRecords = useMemo(() => vegetationDataset ? vegetationRecords(vegetationDataset, vegetationYear) : [], [vegetationDataset, vegetationYear])
const vegetationGlobalTotal = vegetationDataset?.find((row) => row.Code === 'OWID_WRL' && row.Year === vegetationYear)?.total_deforestation ?? 0

const [continentAnalytics, setContinentAnalytics] =
  useState<ContinentStats[]>([])

const highestActivityContinent = useMemo(() => [...continentAnalytics]
  .sort((a, b) => b.detections - a.detections)[0], [continentAnalytics])

const classifiedDetections = continentAnalytics.reduce(
  (total, item) => total + item.detections,
  0
)

const classifiedFRP = continentAnalytics.reduce(
  (total, item) => total + item.totalFRP,
  0
)

const unassignedAnalytics = useMemo(() => ({
  detections: Math.max(0, wildfires.length - classifiedDetections),

  percentage:
    wildfires.length > 0
      ? (Math.max(0, wildfires.length - classifiedDetections) /
          wildfires.length) * 100
      : 0,

  totalFRP: Math.max(0, wildfireAnalytics.totalFRP - classifiedFRP),
}), [wildfires.length, classifiedDetections, classifiedFRP, wildfireAnalytics.totalFRP])


const detectionChartData = useMemo(() => [...continentAnalytics].sort(
  (a, b) => b.detections - a.detections
), [continentAnalytics])

const frpChartData = useMemo(() => [...continentAnalytics].sort(
  (a, b) => b.totalFRP - a.totalFRP
), [continentAnalytics])

const maxDetections = Math.max(
  ...continentAnalytics.map((item) => item.detections),
  1
)

const maxFRP = Math.max(
  ...continentAnalytics.map((item) => item.totalFRP),
  1
)


const calculateContinentAnalytics = (
  fires: Wildfire[],
  spatialIndex: CountrySpatialIndex
): ContinentStats[] => {
  const continents = [
    'Asia',
    'Africa',
    'Europe',
    'North America',
    'South America',
    'Oceania',
  ]

  const stats = new Map<string, ContinentStats>()

  continents.forEach((continent) => {
    stats.set(continent, {
      continent,
      detections: 0,
      totalFRP: 0,
      percentage: 0,
    })
  })

  fires.forEach((fire) => {
    const wildfirePoint = point([fire.longitude, fire.latitude])
    for (const feature of spatialIndex.get(countryGridKey(fire.latitude, fire.longitude)) || []) {
      const continent = feature.properties.CONTINENT
      if (!continent) continue
      const [west, south, east, north] = getCountryFeatureBounds(feature)
      if (fire.longitude < west || fire.longitude > east || fire.latitude < south || fire.latitude > north) continue

      const inside = booleanPointInPolygon(
        wildfirePoint,
        feature as any
      )

      if (inside) {
        const current = stats.get(continent)
        if (!current) continue

        current.detections += 1
        current.totalFRP += fire.frp

        break
      }
    }
  })

  // Calculate percentage of global detections
  const totalDetections = fires.length

  stats.forEach((item) => {
    item.percentage =
      totalDetections > 0
        ? (item.detections / totalDetections) * 100
        : 0
  })

  return Array.from(stats.values())
}


const [minFrp, setMinFrp] = useState(0)

const visibleWildfires = useMemo(() => wildfires
  .map((fire, index) => ({ fire, index }))
  .filter(({ fire }) => {
    const matchesConfidence =
      confidenceFilter === 'all' ||
      (confidenceFilter === 'other'
        ? fire.confidence !== 'h' && fire.confidence !== 'n'
        : fire.confidence === confidenceFilter)

    const matchesPeriod =
      periodFilter === 'all' ||
      fire.daynight === periodFilter

    const matchesFrp = fire.frp >= minFrp

    return matchesConfidence && matchesPeriod && matchesFrp
  }), [wildfires, confidenceFilter, periodFilter, minFrp])
const visibleWildfireIndices = useMemo(
  () => new Set(visibleWildfires.map(({ index }) => index)),
  [visibleWildfires]
)
const visibleWildfireIndicesRef = useRef(visibleWildfireIndices)
visibleWildfireIndicesRef.current = visibleWildfireIndices

  /* ---- UI state (presentation only) ---- */
  const [sheetOpen, setSheetOpen] = useState(true)
  const [sheetTab, setSheetTab] = useState<SheetTab>('layer')
  const [atlasOpen, setAtlasOpen] = useState(false)
  const dockItemRefs = useRef<(HTMLButtonElement | null)[]>([])

  const activeLayerIndex = layers.findIndex((layer) => layer.id === activeLayer)
  const activeLayerMeta = layers[activeLayerIndex]
  const sheetTabs: { id: SheetTab; label: string }[] = [
    { id: 'layer', label: 'Layer' },
    { id: 'location', label: 'Location' },
    { id: 'system', label: 'System' },
  ]
  const sheetTabIndex = sheetTabs.findIndex((tab) => tab.id === sheetTab)

  const selectLayer = (id: LayerId) => {
    setActiveLayer(id)
    setStackLayers((current) => stackMode ? new Set([...current, id]) : new Set([id]))
    setSheetTab('layer')
    setSheetOpen(true)
    setAtlasOpen(false)
  }

  const toggleStackMode = () => {
    if (!stackMode) setStackLayers(new Set([activeLayer]))
    setStackMode((enabled) => !enabled)
    setSheetTab('layer')
    setSheetOpen(true)
  }

  const toggleStackLayer = (id: LayerId) => {
    if (!stackMode) {
      selectLayer(id)
      return
    }
    const next = new Set(stackLayers)
    if (next.has(id)) {
      if (next.size === 1) return
      next.delete(id)
      setStackLayers(next)
      if (activeLayer === id) setActiveLayer(next.values().next().value as LayerId)
    } else {
      next.add(id)
      setStackLayers(next)
      setActiveLayer(id)
    }
    setSheetTab('layer')
    setSheetOpen(true)
    setAtlasOpen(false)
  }

  const focusStackLayer = (id: LayerId) => {
    setActiveLayer(id)
    setSheetTab('layer')
    setSheetOpen(true)
  }


  useEffect(() => {
    if (!carbonLayerEnabled || carbonDataset) return
    let cancelled = false
    const loadCarbon = async () => {
      setCarbonLoading(true)
      setCarbonArchiveError('')
      try {
        const dataset = await loadCarbonArchive()
        if (cancelled) return
        setCarbonDataset(dataset)
        const years = getCarbonYears(dataset)
        if (years.length) setCarbonYear(years.at(-1)!)
      } catch (error) {
        if (!cancelled) {
          setCarbonArchiveError('The supplied emissions archive could not be loaded.')
          console.error('Carbon archive unavailable:', error)
        }
      } finally {
        if (!cancelled) setCarbonLoading(false)
      }
    }
    loadCarbon()
    return () => { cancelled = true }
  }, [carbonLayerEnabled, carbonDataset])

  useEffect(() => {
    if (!carbonLayerEnabled || !carbonDataset) return
    const years = getCarbonYears(carbonDataset)
    if (!years.length) return
    const controller = new AbortController()
    const loadPopulation = async () => {
      setCarbonPopulationError('')
      try {
        const response = await fetch(`https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?date=${years[0]}:${years.at(-1)}&format=json&per_page=20000`, { signal: controller.signal })
        if (!response.ok) throw new Error(`World Bank returned ${response.status}`)
        const payload = await response.json()
        if (!Array.isArray(payload?.[1])) throw new Error('Population response has no observations')
        const points = (payload[1] as Array<{ countryiso3code?: string; date?: string; value?: number | null }>)
          .filter((item) => item.countryiso3code && item.date && item.value && Number(item.value) > 0)
          .map((item) => ({ code: item.countryiso3code!, year: Number(item.date), population: Number(item.value) }))
        setCarbonPopulation(points)
        if (!points.length) setCarbonPopulationError('No population observations were returned; per-capita values are unavailable.')
      } catch (error) {
        if (!controller.signal.aborted) {
          setCarbonPopulation([])
          setCarbonPopulationError('Population data unavailable. Per-capita values are withheld until the World Bank API responds.')
        }
      }
    }
    loadPopulation()
    return () => controller.abort()
  }, [carbonLayerEnabled, carbonDataset])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !globeReady || !carbonLayerEnabled || !carbonDataset) return
    setCarbonArchiveError('')
    let cancelled = false
    const controller = new AbortController()
    let source: CesiumGeoJsonDataSource | null = null
    const addCarbonMap = async () => {
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}data/countries.geojson`, { signal: controller.signal })
        if (!response.ok) throw new Error('Country boundaries could not be loaded')
        const geojson = await response.json()
        // The Natural Earth Antarctica ring contains a 360° segment at latitude -90.
        // Cesium's ground-clamped rhumb-line tessellator cannot subdivide that pole edge.
        // Antarctica has no country-emissions observation in this layer, so omit that ring.
        geojson.features = geojson.features.filter((feature: { properties: Record<string, unknown> }) =>
          String(feature.properties.ADMIN ?? feature.properties.NAME ?? '') !== 'Antarctica'
        ).map((feature: { properties: Record<string, unknown>; id?: string }) => {
          const code = String(feature.properties.ADM0_A3 ?? feature.properties.ISO_A3 ?? '')
          return { ...feature, id: `carbon-${code}` }
        })
        const dataSource = await GeoJsonDataSource.load(geojson, { clampToGround: true })
        if (cancelled) return
        // Keep Cesium's default polygon material from flashing over the globe
        // while this year's emissions values are being applied.
        dataSource.show = false
        // Natural Earth label coordinates provide stable map marks at every camera scale.
        // Marker IDs share the country code so clicking a dot and its polygon selects the same target.
        geojson.features.forEach((feature: { properties: Record<string, unknown> }) => {
          const code = String(feature.properties.ADM0_A3 ?? feature.properties.ISO_A3 ?? '')
          const longitude = Number(feature.properties.LABEL_X)
          const latitude = Number(feature.properties.LABEL_Y)
          if (!code || !Number.isFinite(longitude) || !Number.isFinite(latitude)) return
          dataSource.entities.add({
            id: `carbon-marker-${code}`,
            name: String(feature.properties.ADMIN ?? feature.properties.NAME ?? code),
            position: Cartesian3.fromDegrees(longitude, latitude, 5000),
            point: {
              pixelSize: 8,
              color: Color.fromCssColorString('#ee7f40'),
              outlineColor: Color.fromCssColorString('#101820'),
              outlineWidth: 2,
              heightReference: HeightReference.RELATIVE_TO_GROUND,
              scaleByDistance: new NearFarScalar(1000000, 1.4, 22000000, 0.72),
            },
            label: {
              text: String(feature.properties.ADMIN ?? feature.properties.NAME ?? code),
              font: '11px DM Mono, monospace',
              show: false,
              fillColor: Color.WHITE,
              outlineColor: Color.fromCssColorString('#081018'),
              outlineWidth: 3,
              style: LabelStyle.FILL_AND_OUTLINE,
              pixelOffset: new Cartesian2(0, -16),
              disableDepthTestDistance: 0,
            },
          })
        })
        Object.entries(smallEntityLocatorPoints).forEach(([code, [longitude, latitude]]) => {
          if (dataSource.entities.getById(`carbon-marker-${code}`)) return
          const name = carbonDataset.data.find((item) => item.code === code && item.is_country)?.entity ?? code
          dataSource.entities.add({
            id: `carbon-marker-${code}`,
            name,
            position: Cartesian3.fromDegrees(longitude, latitude, 5000),
            point: {
              pixelSize: 8,
              color: Color.fromCssColorString('#ee7f40'),
              outlineColor: Color.fromCssColorString('#101820'),
              outlineWidth: 2,
              heightReference: HeightReference.RELATIVE_TO_GROUND,
              scaleByDistance: new NearFarScalar(1000000, 1.4, 22000000, 0.72),
            },
            label: {
              text: name,
              font: '11px DM Mono, monospace',
              show: false,
              fillColor: Color.WHITE,
              outlineColor: Color.fromCssColorString('#081018'),
              outlineWidth: 3,
              style: LabelStyle.FILL_AND_OUTLINE,
              pixelOffset: new Cartesian2(0, -16),
            },
          })
        })
        source = dataSource
        await viewer.dataSources.add(dataSource)
        if (cancelled || controller.signal.aborted || viewer.isDestroyed()) {
          if (!viewer.isDestroyed()) viewer.dataSources.remove(dataSource, true)
          return
        }
        carbonDataSourceRef.current = dataSource
        setCarbonMapReady(true)
      } catch (error) {
        if (!cancelled && !controller.signal.aborted) {
          setCarbonArchiveError('Country boundaries could not be loaded for the carbon map.')
          console.error('Carbon map unavailable:', error)
        }
      }
    }
    void addCarbonMap()
    return () => {
      cancelled = true
      controller.abort()
      if (source) viewer.dataSources.remove(source, true)
      if (carbonDataSourceRef.current === source) carbonDataSourceRef.current = null
      setCarbonMapReady(false)
    }
  }, [carbonLayerEnabled, carbonDataset, globeReady])

  // The supplied OWID archive is the authoritative historical baseline for this layer.
  useEffect(() => {
    if (!vegetationLayerEnabled || vegetationDataset) return
    const controller = new AbortController()
    const loadVegetation = async () => {
      setVegetationLoading(true)
      setVegetationError('')
      try {
        const data = await loadVegetationArchive(controller.signal)
        setVegetationDataset(data)
        const years = vegetationYears(data)
        if (years.length) setVegetationYear(years.at(-1)!)
      } catch (error) {
        if (!controller.signal.aborted) {
          setVegetationError('Unable to load the supplied historical forest-change archive.')
          console.error('Vegetation archive unavailable:', error)
        }
      } finally {
        if (!controller.signal.aborted) setVegetationLoading(false)
      }
    }
    void loadVegetation()
    return () => controller.abort()
  }, [vegetationLayerEnabled, vegetationDataset])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !globeReady || !vegetationLayerEnabled || !vegetationDataset) return
    let cancelled = false
    const controller = new AbortController()
    let source: CesiumGeoJsonDataSource | null = null
    const loadVegetationBoundaries = async () => {
      setVegetationError('')
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}data/countries.geojson`, { signal: controller.signal })
        if (!response.ok) throw new Error(`Country boundaries returned ${response.status}`)
        const geojson = await response.json()
        geojson.features = geojson.features.map((feature: { properties: Record<string, unknown>; id?: string }) => ({
          ...feature,
          id: `vegetation-${String(feature.properties.ADM0_A3 ?? feature.properties.ISO_A3 ?? '')}`,
        }))
        const dataSource = await GeoJsonDataSource.load(geojson, { clampToGround: true })
        if (cancelled) return
        geojson.features.forEach((feature: { properties: Record<string, unknown> }) => {
          const code = String(feature.properties.ADM0_A3 ?? feature.properties.ISO_A3 ?? '')
          const longitude = Number(feature.properties.LABEL_X)
          const latitude = Number(feature.properties.LABEL_Y)
          if (!code || !Number.isFinite(longitude) || !Number.isFinite(latitude)) return
          dataSource.entities.add({
            id: `vegetation-marker-${code}`,
            name: String(feature.properties.ADMIN ?? feature.properties.NAME ?? code),
            position: Cartesian3.fromDegrees(longitude, latitude, 4000),
            point: {
              pixelSize: 7,
              color: Color.fromCssColorString('#8fa65a'),
              outlineColor: Color.fromCssColorString('#10170f'),
              outlineWidth: 2,
              heightReference: HeightReference.RELATIVE_TO_GROUND,
              scaleByDistance: new NearFarScalar(1000000, 1.45, 22000000, 0.75),
            },
            label: {
              text: String(feature.properties.ADMIN ?? feature.properties.NAME ?? code),
              font: '11px DM Mono, monospace',
              show: false,
              fillColor: Color.WHITE,
              outlineColor: Color.fromCssColorString('#081008'),
              outlineWidth: 3,
              style: LabelStyle.FILL_AND_OUTLINE,
              pixelOffset: new Cartesian2(0, -16),
            },
          })
        })
        Object.entries(smallEntityLocatorPoints).forEach(([code, [longitude, latitude]]) => {
          if (dataSource.entities.getById(`vegetation-marker-${code}`)) return
          const name = vegetationDataset.find((row) => row.Code === code)?.Entity ?? code
          dataSource.entities.add({
            id: `vegetation-marker-${code}`,
            name,
            position: Cartesian3.fromDegrees(longitude, latitude, 4000),
            point: {
              pixelSize: 7,
              color: Color.fromCssColorString('#8fa65a'),
              outlineColor: Color.fromCssColorString('#10170f'),
              outlineWidth: 2,
              heightReference: HeightReference.RELATIVE_TO_GROUND,
              scaleByDistance: new NearFarScalar(1000000, 1.45, 22000000, 0.75),
            },
            label: {
              text: name,
              font: '11px DM Mono, monospace',
              show: false,
              fillColor: Color.WHITE,
              outlineColor: Color.fromCssColorString('#081008'),
              outlineWidth: 3,
              style: LabelStyle.FILL_AND_OUTLINE,
              pixelOffset: new Cartesian2(0, -16),
            },
          })
        })
        source = dataSource
        await viewer.dataSources.add(dataSource)
        if (cancelled || controller.signal.aborted || viewer.isDestroyed()) {
          if (!viewer.isDestroyed()) viewer.dataSources.remove(dataSource, true)
          return
        }
        vegetationDataSourceRef.current = dataSource
        setVegetationMapReady(true)
      } catch (error) {
        if (!cancelled && !controller.signal.aborted) {
          setVegetationError('Vegetation boundaries could not be loaded; historical records remain available in the inspector.')
          console.error('Vegetation map unavailable:', error)
        }
      }
    }
    void loadVegetationBoundaries()
    return () => {
      cancelled = true
      controller.abort()
      if (source) viewer.dataSources.remove(source, true)
      if (vegetationDataSourceRef.current === source) vegetationDataSourceRef.current = null
      setVegetationMapReady(false)
    }
  }, [vegetationLayerEnabled, vegetationDataset, globeReady])

  useEffect(() => {
    const source = vegetationDataSourceRef.current
    if (!source) return
    const values = new Map(vegetationYearRecords.map((record) => [record.code, vegetationValue(record, vegetationMetric)]))
    const thresholds = vegetationThresholds(vegetationYearRecords, vegetationMetric)
    const ranked = [...vegetationYearRecords]
      .filter((record) => vegetationValue(record, vegetationMetric) != null)
      .sort((a, b) => (vegetationValue(b, vegetationMetric) ?? 0) - (vegetationValue(a, vegetationMetric) ?? 0))
    const rank = new Map(ranked.map((record, index) => [record.code, index]))
    source.entities.values.forEach((entity) => {
      const isMarker = entity.id.startsWith('vegetation-marker-')
      const code = entity.id.replace(isMarker ? 'vegetation-marker-' : 'vegetation-', '')
      const value = values.get(code)
      const active = code === vegetationSelectedCode
      const hovered = code === vegetationHoveredCode
      const color = Color.fromCssColorString(active ? '#dfbd72' : hovered ? '#d4df9d' : vegetationColor(value, thresholds))
      color.alpha = isMarker ? 0.98 : value == null ? 0.3 : 0.56
      if (entity.polygon) {
        entity.polygon.show = new ConstantProperty(vegetationShowFill)
        entity.polygon.material = new ColorMaterialProperty(color)
        entity.polygon.outline = new ConstantProperty(true)
        entity.polygon.outlineColor = new ConstantProperty(Color.fromCssColorString(active ? '#f2d18a' : hovered ? '#e1e8b6' : '#aabd9a').withAlpha(active || hovered ? 1 : 0.8))
      }
      if (entity.point) {
        const percentile = rank.has(code) && ranked.length > 1 ? 1 - rank.get(code)! / (ranked.length - 1) : 0
        entity.point.show = new ConstantProperty(vegetationShowMarks && value != null)
        entity.point.pixelSize = new ConstantProperty((rank.has(code) ? 7 + Math.round(percentile * 12) : 6) + (active ? 4 : hovered ? 2 : 0))
        entity.point.color = new ConstantProperty(color)
        entity.point.outlineColor = new ConstantProperty(Color.fromCssColorString(active ? '#ffdf91' : hovered ? '#edf5bd' : '#e8e2ca'))
        entity.point.outlineWidth = new ConstantProperty(active ? 3 : hovered ? 2.5 : 1.5)
        if (entity.label) entity.label.show = new ConstantProperty(vegetationShowMarks && (active || hovered))
      }
    })
  }, [vegetationYearRecords, vegetationMetric, vegetationSelectedCode, vegetationHoveredCode, vegetationShowFill, vegetationShowMarks, vegetationMapReady])

  useEffect(() => {
    const viewer = viewerRef.current
    const source = vegetationDataSourceRef.current
    if (!viewer || !source || !vegetationSelectedCode) return
    const entity = source.entities.getById(`vegetation-${vegetationSelectedCode}`) ?? source.entities.getById(`vegetation-marker-${vegetationSelectedCode}`)
    if (entity) void viewer.flyTo(entity, { duration: 1.4 })
  }, [vegetationSelectedCode, vegetationMapReady])

  useEffect(() => {
    const source = carbonDataSourceRef.current
    if (!source) return
    const values = new Map(carbonRecords.map((record) => [record.code, carbonMetric === 'share_of_world' ? record.share : record.perCapita]))
    const thresholds = carbonThresholds(carbonRecords, carbonMetric)
    const ranked = [...carbonRecords]
      .filter((record) => values.get(record.code) != null)
      .sort((a, b) => (values.get(b.code) ?? 0) - (values.get(a.code) ?? 0))
    const rank = new Map(ranked.map((record, index) => [record.code, index]))
    source.entities.values.forEach((entity) => {
      const isMarker = entity.id.startsWith('carbon-marker-')
      const code = entity.id.replace(isMarker ? 'carbon-marker-' : 'carbon-', '')
      const value = values.get(code) ?? null
      const fill = Color.fromCssColorString(carbonColor(value, thresholds, code === carbonSelectedCode, code === carbonHoveredCode))
      fill.alpha = isMarker ? 0.96 : 0.9
      if (entity.polygon) {
        entity.polygon.material = new ColorMaterialProperty(fill)
        entity.polygon.show = new ConstantProperty(value !== null)
        entity.polygon.outline = new ConstantProperty(true)
        entity.polygon.outlineColor = new ConstantProperty(Color.fromCssColorString(code === carbonSelectedCode ? '#ffe0ad' : code === carbonHoveredCode ? '#fff1d1' : '#c1d0db').withAlpha(code === carbonSelectedCode || code === carbonHoveredCode ? 1 : 0.82))
      }
      if (entity.point) {
        entity.point.show = new ConstantProperty(value !== null)
        const percentile = rank.has(code) && ranked.length > 1 ? 1 - (rank.get(code)! / (ranked.length - 1)) : 0
        const markerSize = rank.has(code) ? 7 + Math.round(percentile * 11) : 6
        entity.point.pixelSize = new ConstantProperty(markerSize + (code === carbonSelectedCode ? 4 : 0) + (code === carbonHoveredCode ? 2 : 0))
        entity.point.color = new ConstantProperty(fill)
        entity.point.outlineColor = new ConstantProperty(Color.fromCssColorString(code === carbonSelectedCode ? '#ffe0ad' : code === carbonHoveredCode ? '#fff1d1' : '#101820'))
        entity.point.outlineWidth = new ConstantProperty(code === carbonSelectedCode ? 3 : code === carbonHoveredCode ? 2.5 : 1.5)
        if (entity.label) entity.label.show = new ConstantProperty(code === carbonSelectedCode || code === carbonHoveredCode)
      }
    })
    source.show = true
    viewerRef.current?.scene.requestRender()
  }, [carbonRecords, carbonMetric, carbonSelectedCode, carbonHoveredCode, carbonMapReady])

  useEffect(() => {
    const viewer = viewerRef.current
    const source = carbonDataSourceRef.current
    if (!viewer || !source || !carbonSelectedCode) return
    const entity = source.entities.getById(`carbon-${carbonSelectedCode}`) ?? source.entities.getById(`carbon-marker-${carbonSelectedCode}`)
    if (entity) void viewer.flyTo(entity, { duration: 1.4 })
  }, [carbonSelectedCode, carbonMapReady])

  const selectCarbonCountry = (code: string) => {
    setCarbonSelectedCode(code)
    setCarbonHoveredCode(null)
    setSheetOpen(true)
    setSheetTab('layer')
  }

  const selectVegetationCountry = (code: string) => {
    setVegetationSelectedCode(code)
    setVegetationHoveredCode(null)
    setSheetOpen(true)
    setSheetTab('layer')
  }

  useEffect(() => {
    if (!cesiumModule || !globeContainer.current) return

    const viewer = new Viewer(globeContainer.current, {
      animation: false,
      timeline: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      baseLayerPicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      baseLayer: false,
      scene3DOnly: true,
      requestRenderMode: true,
      // Render on demand while idle; animated layers enable timed redraws only
      // for the time they are visible.
      maximumRenderTimeChange: Number.POSITIVE_INFINITY,
    })

    viewerRef.current = viewer

    const imageryProvider = new UrlTemplateImageryProvider({
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      credit: '© OpenStreetMap contributors',
      maximumLevel: 19,
    })

    

const imageryLayer = viewer.imageryLayers.addImageryProvider(imageryProvider)

viewer.scene.globe.enableLighting = true
viewer.scene.globe.showGroundAtmosphere = true

/* ---- Earth presentation (rendering only; data layers untouched) ---- */
// Muted, deeper imagery so overlays and the atmosphere read clearly
imageryLayer.brightness = 0.8
imageryLayer.contrast = 1.14
imageryLayer.saturation = 0.72
imageryLayer.gamma = 1.05

viewer.scene.backgroundColor = Color.fromCssColorString('#02040b')
viewer.scene.globe.baseColor = Color.fromCssColorString('#0a1530')
viewer.scene.globe.atmosphereLightIntensity = 14
viewer.scene.globe.atmosphereHueShift = 0
viewer.scene.globe.atmosphereSaturationShift = 0.1
viewer.scene.globe.atmosphereBrightnessShift = -0.02
viewer.scene.globe.dynamicAtmosphereLighting = true
viewer.scene.globe.dynamicAtmosphereLightingFromSun = false

if (viewer.scene.skyAtmosphere) {
  viewer.scene.skyAtmosphere.show = true
  viewer.scene.skyAtmosphere.hueShift = 0
  viewer.scene.skyAtmosphere.saturationShift = 0.18
  viewer.scene.skyAtmosphere.brightnessShift = 0.06
}

viewer.scene.postProcessStages.fxaa.enabled = true

const prefersReducedMotion = window.matchMedia(
  '(prefers-reduced-motion: reduce)'
).matches

if (prefersReducedMotion) {
  viewer.camera.setView({
    destination: Cartesian3.fromDegrees(75, 22, 20000000),
  })
} else {
  // Slow cinematic approach to the original home view
  viewer.camera.setView({
    destination: Cartesian3.fromDegrees(75, 22, 34000000),
  })
  viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(75, 22, 20000000),
    duration: 3.6,
  })
}

    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas)

   handler.setInputAction((event: { position: import('cesium').Cartesian2 }) => {
  if (!cesiumModule) return
  const pickedObject = viewer.scene.pick(event.position)
  const pickedId = pickedObject?.id


// Detect clicks on the global river network
const riverDataSource = riverDataSourceRef.current

const isRiver =
  !!riverDataSource &&
  !!pickedId &&
  typeof pickedId === 'object' &&
  riverDataSource.entities.contains(pickedId)

// Restore previous river only when selecting a different object
if (isRiver) {
  setActiveLayer('water')
  const riverEntity = pickedId as CesiumEntity

  if (selectedRiverEntityRef.current !== riverEntity) {
    const previousRiver = selectedRiverEntityRef.current

    if (previousRiver?.polyline) {
      animateRiver(
        cesiumModule,
        previousRiver,
        Color.fromCssColorString('#00f5ff'),
        Color.fromCssColorString('#36b9e8'),
        5,
        2,
        () => viewer.scene.requestRender()
      )
    }

    if (riverEntity.polyline) {
      animateRiver(
        cesiumModule,
        riverEntity,
        Color.fromCssColorString('#36b9e8'),
        Color.fromCssColorString('#00f5ff'),
        2,
        5,
        () => viewer.scene.requestRender()
      )

      selectedRiverEntityRef.current = riverEntity
    }
  }

  const properties = riverEntity.properties

  const getProperty = (key: string) =>
    properties?.getValue(JulianDate.now())?.[key] ?? null

  setSelectedRiver({
    name: getProperty('name'),
    riverNumber: getProperty('rivernum'),
    scaleRank: getProperty('scalerank'),
    featureId: getProperty('ne_id'),
  })

  setSelectedEarthquake(null)
  setSelectedWildfire(null)
} else {
  const previousRiver = selectedRiverEntityRef.current

  if (previousRiver?.polyline) {
    animateRiver(
      cesiumModule,
      previousRiver,
      Color.fromCssColorString('#00f5ff'),
      Color.fromCssColorString('#36b9e8'),
      5,
      2,
      () => viewer.scene.requestRender()
    )
  }

  selectedRiverEntityRef.current = null
  setSelectedRiver(null)
}


  

  const entityId =
    typeof pickedId === 'string'
      ? pickedId
      : pickedId?.id

if (typeof entityId === 'string' && entityId.startsWith('historical-event-')) {
  historicalSelectRef.current(entityId.slice('historical-event-'.length))
  return
}

if (typeof entityId === 'string' && entityId.startsWith('carbon-')) {
  setActiveLayer('carbon')
  setCarbonSelectedCode(entityId.startsWith('carbon-marker-') ? entityId.slice('carbon-marker-'.length) : entityId.slice('carbon-'.length))
  setCarbonHoveredCode(null)
  setSheetOpen(true)
  setSheetTab('layer')
}

if (typeof entityId === 'string' && entityId.startsWith('vegetation-')) {
  setActiveLayer('vegetation')
  setVegetationSelectedCode(entityId.startsWith('vegetation-marker-') ? entityId.slice('vegetation-marker-'.length) : entityId.slice('vegetation-'.length))
  setVegetationHoveredCode(null)
  setSheetOpen(true)
  setSheetTab('layer')
}


if (
  typeof entityId === 'string' &&
  entityId.startsWith('wildfire-')
) {
  const fireIndex = Number(
    entityId.replace('wildfire-', '')
  )

  const fire = wildfireRef.current[fireIndex]

  if (fire) {
    setActiveLayer('wildfires')
    setSelectedWildfire(fire)
    setSelectedEarthquake(null)
    return
  }
}

setSelectedWildfire(null)


  if (
    typeof entityId === 'string' &&
    entityId.startsWith('earthquake-')
  ) {
    const quakeId = entityId.replace('earthquake-', '')

    const quake = earthquakeRef.current.find(
      (item) => item.id === quakeId
    )

    if (quake) {
      setActiveLayer('earthquakes')
      setSelectedEarthquake(quake)
      return
    }
  }

  setSelectedEarthquake(null)

  const ray = viewer.camera.getPickRay(event.position)

      if (!ray) return

      const cartesian = viewer.scene.globe.pick(ray, viewer.scene)

      if (!cartesian) return

      const cartographic = Cartographic.fromCartesian(cartesian)

      const latitude = CesiumMath.toDegrees(cartographic.latitude)
      const longitude = CesiumMath.toDegrees(cartographic.longitude)
      setSelectedLocation({
        latitude,
        longitude,
        height: cartographic.height,
        name: getCountryNameAt(latitude, longitude, countryFeaturesRef.current),
        nameResolved: false,
      })
    }, ScreenSpaceEventType.LEFT_CLICK)

    let hoverPickFrame = 0
    let latestHoverPosition: import('cesium').Cartesian2 | null = null
    handler.setInputAction((event: { endPosition: import('cesium').Cartesian2 }) => {
      const visibleLayers = visibleLayerIdsRef.current
      const canHover = visibleLayers.has('vegetation') || visibleLayers.has('carbon')
      if (!canHover) {
        setVegetationHoveredCode(null)
        setCarbonHoveredCode(null)
        return
      }

      latestHoverPosition = event.endPosition
      if (hoverPickFrame) return
      hoverPickFrame = window.requestAnimationFrame(() => {
        hoverPickFrame = 0
        if (!latestHoverPosition || viewer.isDestroyed()) return
        const picked = viewer.scene.pick(latestHoverPosition)?.id
        const id = typeof picked === 'string' ? picked : picked?.id
        const isVegetation = typeof id === 'string' && (id.startsWith('vegetation-marker-') || id.startsWith('vegetation-'))
        const isCarbon = typeof id === 'string' && (id.startsWith('carbon-marker-') || id.startsWith('carbon-'))
        setVegetationHoveredCode(visibleLayerIdsRef.current.has('vegetation') && isVegetation
          ? id!.replace(/^vegetation-(?:marker-)?/, '') : null)
        setCarbonHoveredCode(visibleLayerIdsRef.current.has('carbon') && isCarbon
          ? id!.replace(/^carbon-(?:marker-)?/, '') : null)
      })
    }, ScreenSpaceEventType.MOUSE_MOVE)

    setGlobeReady(true)

    return () => {
      if (hoverPickFrame) window.cancelAnimationFrame(hoverPickFrame)
      handler.destroy()
      viewer.destroy()
      viewerRef.current = null
    }
  }, [cesiumModule])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    viewer.scene.maximumRenderTimeChange = earthquakeLayerEnabled ? 0.5 : Number.POSITIVE_INFINITY
    viewer.scene.requestRender()
  }, [earthquakeLayerEnabled, globeReady])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed() || !globeReady) return

    if (!satelliteView || !weatherLayerEnabled) {
      const existingLayer = satelliteImageryLayerRef.current
      if (existingLayer) {
        viewer.imageryLayers.remove(existingLayer, true)
        satelliteImageryLayerRef.current = null
      }
      return
    }

    if (satelliteImageryLayerRef.current) return

    const provider = new UrlTemplateImageryProvider({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      credit: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      tilingScheme: new WebMercatorTilingScheme(),
      maximumLevel: 19,
    })
    const layer = viewer.imageryLayers.addImageryProvider(provider)
    layer.alpha = 1
    satelliteImageryLayerRef.current = layer
    viewer.scene.requestRender()

    return () => {
      if (!viewer.isDestroyed() && satelliteImageryLayerRef.current === layer) {
        viewer.imageryLayers.remove(layer, true)
        satelliteImageryLayerRef.current = null
        viewer.scene.requestRender()
      }
    }
  }, [weatherLayerEnabled, globeReady, satelliteView])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    const basemap = viewer.imageryLayers.get(0)
    if (basemap) basemap.show = true
    const ndvi = ndviImageryLayerRef.current
    if (ndvi) ndvi.show = showNdviImagery && vegetationLayerEnabled
    viewer.scene.globe.baseColor = Color.fromCssColorString('#0a1530')
    viewer.scene.globe.enableLighting = true
    viewer.scene.requestRender()
  }, [vegetationLayerEnabled, globeReady, showNdviImagery])

  // NDVI follows the selected archive year using that year's December MODIS
  // monthly composite. Keep the prior layer during a short cross-fade so the
  // timeline never blanks the globe while the next set of tiles is requested.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed() || !globeReady) return
    const previousLayer = ndviImageryLayerRef.current
    if (!vegetationLayerEnabled || !showNdviImagery) {
      for (const layer of ndviImageryLayersRef.current) {
        viewer.imageryLayers.remove(layer, true)
      }
      ndviImageryLayersRef.current.clear()
      ndviImageryLayerRef.current = null
      viewer.scene.requestRender()
      return
    }
    for (const layer of ndviImageryLayersRef.current) {
      if (layer !== previousLayer) {
        viewer.imageryLayers.remove(layer, true)
        ndviImageryLayersRef.current.delete(layer)
      }
    }

    const provider = new UrlTemplateImageryProvider({
      url: `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_L3_NDVI_Monthly/default/${vegetationYear}-12-01/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png`,
      credit: 'NASA GIBS · MODIS Terra monthly NDVI',
      maximumLevel: 7,
    })
    const nextLayer = viewer.imageryLayers.addImageryProvider(provider)
    const shouldShow = true
    nextLayer.show = true
    nextLayer.alpha = previousLayer?.show ? 0 : 0.82
    ndviImageryLayerRef.current = nextLayer
    ndviImageryLayersRef.current.add(nextLayer)

    let cancelled = false
    let frame = 0
    let fadeTimer = 0
    const finishSwap = () => {
      if (cancelled || viewer.isDestroyed()) return
      if (!shouldShow || !previousLayer || !previousLayer.show) {
        nextLayer.alpha = 0.82
        if (previousLayer) {
          viewer.imageryLayers.remove(previousLayer, true)
          ndviImageryLayersRef.current.delete(previousLayer)
        }
        viewer.scene.requestRender()
        return
      }
      const startedAt = performance.now()
      const startAlpha = previousLayer.alpha
      const fade = (now: number) => {
        if (cancelled || viewer.isDestroyed()) return
        const progress = Math.min(1, (now - startedAt) / 420)
        nextLayer.alpha = 0.82 * progress
        previousLayer.alpha = startAlpha * (1 - progress)
        viewer.scene.requestRender()
        if (progress < 1) frame = window.requestAnimationFrame(fade)
        else {
          viewer.imageryLayers.remove(previousLayer, true)
          ndviImageryLayersRef.current.delete(previousLayer)
        }
      }
      frame = window.requestAnimationFrame(fade)
    }
    // Let Cesium schedule the new year's first imagery requests before fading.
    fadeTimer = window.setTimeout(finishSwap, 180)

    return () => {
      cancelled = true
      window.clearTimeout(fadeTimer)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [vegetationYear, globeReady, vegetationLayerEnabled, showNdviImagery])

    useEffect(() => {
    if (!selectedLocation) {
      setWeather(null)
      setWeatherError('')
      setWeatherLoading(false)
      return
    }

    const controller = new AbortController()

    const fetchWeather = async () => {
      setWeatherLoading(true)
      setWeatherError('')
      setWeather(null)

      try {
        const params = new URLSearchParams({
          latitude: selectedLocation.latitude.toString(),
          longitude: selectedLocation.longitude.toString(),
          current: [
            'temperature_2m',
            'relative_humidity_2m',
            'apparent_temperature',
            'precipitation',
            'weather_code',
            'wind_speed_10m',
            'wind_direction_10m',
          ].join(','),
          hourly: [
            'temperature_2m',
            'precipitation_probability',
            'precipitation',
            'wind_speed_10m',
            'wind_gusts_10m',
            'wind_direction_10m',
            'weather_code',
          ].join(','),
          daily: [
            'temperature_2m_max',
            'temperature_2m_min',
            'precipitation_probability_max',
            'precipitation_sum',
            'wind_gusts_10m_max',
            'weather_code',
          ].join(','),
          forecast_days: '5',
          timezone: 'auto',
        })

        const response = await fetch(
          `https://api.open-meteo.com/v1/forecast?${params.toString()}`,
          { signal: controller.signal }
        )

        if (!response.ok) {
          throw new Error(`Weather API error: ${response.status}`)
        }

        const data: WeatherResponse = await response.json()
        setWeather(data)
      } catch (error) {
        if (error instanceof Error && error.name !== 'AbortError') {
          setWeatherError('Unable to load weather data. Please try again.')
          console.error('Weather fetch failed:', error)
        }
      } finally {
        if (!controller.signal.aborted) {
          setWeatherLoading(false)
        }
      }
    }

    fetchWeather()

    return () => controller.abort()
  }, [selectedLocation?.latitude, selectedLocation?.longitude])

  useEffect(() => {
  if (!selectedLocation) {
    setAirQuality(null)
    setAirError('')
    setAirLoading(false)
    return
  }

  const controller = new AbortController()

  const fetchAirQuality = async () => {
    setAirLoading(true)
    setAirError('')
    setAirQuality(null)

    try {
      const params = new URLSearchParams({
        latitude: selectedLocation.latitude.toString(),
        longitude: selectedLocation.longitude.toString(),
      })

      const response = await fetch(apiUrl(`/api/air-quality?${params.toString()}`), { signal: controller.signal })

      if (!response.ok) {
        throw new Error(`Air quality API error: ${response.status}`)
      }

      const data: AirQualityResponse = await response.json()
      setAirQuality(data)
    } catch (error) {
      if (error instanceof Error && error.name !== 'AbortError') {
        setAirError('Unable to load air quality forecast. Check the connection and retry.')
        console.error('Air quality fetch failed:', error)
      }
    } finally {
      if (!controller.signal.aborted) {
        setAirLoading(false)
      }
    }
  }

  fetchAirQuality()

  return () => controller.abort()
}, [selectedLocation?.latitude, selectedLocation?.longitude, airRefreshKey])

useEffect(() => {
  if (!earthquakeLayerEnabled) return

  const controller = new AbortController()

  const fetchEarthquakes = async () => {
    setEarthquakeLoading(true)
    setEarthquakeError('')

    try {
      const response = await fetch(
        'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson',
        { signal: controller.signal }
      )

      if (!response.ok) {
        throw new Error(`USGS API error: ${response.status}`)
      }

      const data: UsgsResponse = await response.json()

      const parsed: Earthquake[] = data.features
        .filter((feature) => feature.properties.mag !== null)
        .map((feature) => ({
          id: feature.id,
          magnitude: feature.properties.mag as number,
          place: feature.properties.place ?? 'Unknown location',
          time: feature.properties.time,
          url: feature.properties.url,
          felt: feature.properties.felt,
          alert: feature.properties.alert,
          tsunami: feature.properties.tsunami,
          longitude: feature.geometry.coordinates[0],
          latitude: feature.geometry.coordinates[1],
          depth: feature.geometry.coordinates[2],
        }))

      earthquakeRef.current = parsed
      setEarthquakes(parsed)
    } catch (error) {
      if (error instanceof Error && error.name !== 'AbortError') {
        setEarthquakeError('Unable to retrieve earthquake data.')
        console.error('USGS earthquake fetch failed:', error)
      }
    } finally {
      if (!controller.signal.aborted) {
        setEarthquakeLoading(false)
      }
    }
  }

  fetchEarthquakes()

  const interval = window.setInterval(fetchEarthquakes, 60_000)

  return () => {
    controller.abort()
    window.clearInterval(interval)
  }
}, [earthquakeLayerEnabled])

useEffect(() => {
  if (!wildfireLayerEnabled) return

  const controller = new AbortController()

  const fetchWildfires = async () => {
    setWildfireLoading(true)
    setWildfireError('')

    try {
      const response = await fetch(apiUrl('/api/wildfires'), {
        signal: controller.signal,
      })
      const payload = await response.json()

      if (!response.ok) {
        throw new Error(payload.details || payload.error || `Wildfire API error: ${response.status}`)
      }

      const data = payload as WildfireResponse

wildfireRef.current = data.fires
setWildfires(data.fires)
setWildfireMetadata(data)
    } catch (error) {
      if (error instanceof Error && error.name !== 'AbortError') {
        setWildfireError(error.message || 'Unable to retrieve wildfire data.')
        console.error('Wildfire fetch failed:', error)
      }
    } finally {
      if (!controller.signal.aborted) {
        setWildfireLoading(false)
      }
    }
  }

  fetchWildfires()

  const interval = window.setInterval(fetchWildfires, 5 * 60 * 1000)

  return () => {
    controller.abort()
    window.clearInterval(interval)
  }
}, [wildfireLayerEnabled, wildfireRefreshKey])

useEffect(() => {
  const viewer = viewerRef.current

  if (!viewer || !earthquakeLayerEnabled) return

  const addedEntities = earthquakes.map((quake) => {
    const markerColor = Color.fromCssColorString(
      quake.magnitude >= 5
        ? '#b31224'
        : quake.magnitude >= 3
          ? '#e64552'
          : '#ff9a9e'
    )
    const markerSize = Math.max(
      10,
      Math.min(24, 8 + quake.magnitude * 2)
    )
    const markerPosition = Cartesian3.fromDegrees(
      quake.longitude,
      quake.latitude,
      10000
    )

    return viewer.entities.add({
      id: `earthquake-${quake.id}`,
      name: `Magnitude ${quake.magnitude}`,
      position: markerPosition,
      point: {
        pixelSize: markerSize,
        color: new CallbackProperty(
          () => markerColor.withAlpha(0.78 + 0.22 * (0.5 + 0.5 * Math.sin(Date.now() / 1100))),
          false
        ),
        outlineColor: Color.WHITE,
        outlineWidth: 2,
        heightReference: HeightReference.NONE,
      },
    })
  })



  return () => {
    addedEntities.forEach((entity) => {
      viewer.entities.remove(entity)
    })
  }
}, [earthquakes, earthquakeLayerEnabled, globeReady])

useEffect(() => {
  const viewer = viewerRef.current
  if (!viewer || viewer.isDestroyed() || !globeReady) return

  const points = new PointPrimitiveCollection()
  wildfirePointsRef.current = points
  viewer.scene.primitives.add(points)

  wildfires.forEach((fire, index) => {
    const markerColor =
      fire.confidence === 'h'
        ? Color.RED
        : fire.confidence === 'n'
          ? Color.ORANGE
          : Color.YELLOW
    const frp = Number.isFinite(fire.frp) ? Math.max(0, fire.frp) : 0

    const markerSize = Math.max(
      4,
      Math.min(12, 4 + frp / 100)
    )

    points.add({
      id: `wildfire-${index}`,
      show: visibleLayerIdsRef.current.has('wildfires') && visibleWildfireIndicesRef.current.has(index),
      position: Cartesian3.fromDegrees(
        fire.longitude,
        fire.latitude,
        1000
      ),
      pixelSize: markerSize,
      color: markerColor,
      outlineColor: Color.WHITE,
      outlineWidth: 1,
      // Keep each FIRMS hotspot fixed to its geographic coordinate and let
      // the globe occlude detections on the far hemisphere.
      disableDepthTestDistance: 0,
    })
  })

  viewer.scene.requestRender()

  return () => {
    if (wildfirePointsRef.current === points) wildfirePointsRef.current = null
    if (viewer.isDestroyed()) return
    viewer.scene.primitives.remove(points)
    viewer.scene.requestRender()
  }
}, [wildfires, globeReady])

useEffect(() => {
  const viewer = viewerRef.current
  const points = wildfirePointsRef.current
  if (!viewer || viewer.isDestroyed() || !points) return

  const visible = visibleWildfireIndicesRef.current
  for (let index = 0; index < wildfires.length; index += 1) {
    const point = points.get(index)
    if (point) point.show = wildfireLayerEnabled && visible.has(index)
  }
  viewer.scene.requestRender()
}, [visibleWildfireIndices, wildfireLayerEnabled, globeReady, wildfires.length])



useEffect(() => {
  const viewer = viewerRef.current
  if (!viewer || !globeReady || !waterLayerEnabled || riverDataSourceRef.current) return
  let cancelled = false
  const controller = new AbortController()
  setRiverLayerState('loading')

  const loadRivers = async () => {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}data/rivers/rivers-generalized.geojson`, { signal: controller.signal })
      if (!response.ok) throw new Error(`River network returned ${response.status}`)
      const geojson = await response.json()
      if (cancelled || controller.signal.aborted) return
      const dataSource = await GeoJsonDataSource.load(geojson, {
        stroke: Color.fromCssColorString('#36b9e8'),
        strokeWidth: 2,
        clampToGround: true,
      })
      if (cancelled || controller.signal.aborted || viewer.isDestroyed()) return
      await viewer.dataSources.add(dataSource)
      if (cancelled || controller.signal.aborted || viewer.isDestroyed()) {
        if (!viewer.isDestroyed()) viewer.dataSources.remove(dataSource, true)
        return
      }
      riverDataSourceRef.current = dataSource
      dataSource.show = visibleLayerIdsRef.current.has('water')
      let currentMaxScaleRank: number | null = null
      const updateRiverDetailByCamera = () => {
        if (viewer.isDestroyed()) return
        const height = viewer.camera.positionCartographic.height
        const maxScaleRank = height > 22_000_000 ? 3 : height > 15_000_000 ? 5 : height > 8_000_000 ? 7 : Number.POSITIVE_INFINITY
        if (maxScaleRank === currentMaxScaleRank) return
        currentMaxScaleRank = maxScaleRank
        const now = JulianDate.now()
        dataSource.entities.values.forEach((entity) => {
          const rank = Number(entity.properties?.getValue(now)?.scalerank)
          entity.show = !Number.isFinite(rank) || rank <= maxScaleRank
        })
        viewer.scene.requestRender()
      }
      updateRiverDetailByCamera()
      viewer.camera.changed.addEventListener(updateRiverDetailByCamera)
      setRiverLayerState('ready')
    } catch (error) {
      if (!cancelled && !controller.signal.aborted) {
        setRiverLayerState('error')
        console.error('River network loading failed:', error)
      }
    }
  }

  void loadRivers()
  return () => {
    cancelled = true
    controller.abort()
  }
}, [globeReady, waterLayerEnabled, riverRetryKey])

useEffect(() => {
  const source = riverDataSourceRef.current
  if (source) source.show = waterLayerEnabled
}, [waterLayerEnabled, riverLayerState, globeReady])

useEffect(() => {
  if (countryFeatures.length) return
  const controller = new AbortController()
  const loadCountryBoundaries = async () => {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}data/countries.geojson`, { signal: controller.signal })

      if (!response.ok) {
        throw new Error('Unable to load country boundaries')
      }

      const data: CountryGeoJSON = await response.json()

      setCountryFeatures(data.features)
    } catch (error) {
      if (!controller.signal.aborted) console.error('Boundary loading failed:', error)
    }
  }

  void loadCountryBoundaries()
  return () => controller.abort()
}, [countryFeatures.length])

useEffect(() => {
  if (wildfires.length === 0 || countryFeatures.length === 0) {
    setContinentAnalytics([])
    return
  }

  const results = calculateContinentAnalytics(
    wildfires,
    countrySpatialIndex
  )

  setContinentAnalytics(results)
}, [wildfires, countrySpatialIndex])

  const flyToLocation = (lat: number, lon: number, name?: string) => {
    const viewer = viewerRef.current
    if (viewer && cesiumModule) {
      viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(lon, lat, 2500000),
        duration: 2,
      })
    } else {
      pendingFlyToRef.current = [lat, lon]
    }

    setSelectedLocation({
      latitude: lat,
      longitude: lon,
      height: 0,
      name: name || null,
      nameResolved: Boolean(name),
    })

    setSearchOpen(false)
    setSearch('')
  }

  useEffect(() => {
    const pending = pendingFlyToRef.current
    const viewer = viewerRef.current
    if (!globeReady || !pending || !viewer || !cesiumModule) return
    pendingFlyToRef.current = null
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(pending[1], pending[0], 2500000),
      duration: 2,
    })
  }, [globeReady])

  const filteredDestinations = destinations.filter((place) =>
    `${place.name} ${place.country}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  )

  useEffect(() => {
    if (!selectedLocation || selectedLocation.nameResolved) return

    const controller = new AbortController()
    const params = new URLSearchParams({
      latitude: String(selectedLocation.latitude),
      longitude: String(selectedLocation.longitude),
    })

    const timer = window.setTimeout(async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const response = await fetch(apiUrl(`/api/location/reverse?${params}`), {
            signal: controller.signal,
          })
          const result: { name?: string | null; error?: string } = await response.json()
          if (!response.ok) throw new Error(result.error || 'Place-name lookup failed.')

          setSelectedLocation((current) =>
            current &&
            current.latitude === selectedLocation.latitude &&
            current.longitude === selectedLocation.longitude
              ? { ...current, name: result.name || current.name, nameResolved: true }
              : current
          )
          return
        } catch (error) {
          if (!(error instanceof Error) || error.name === 'AbortError') return
          if (attempt < 2) {
            await new Promise((resolve) => window.setTimeout(resolve, 500 * (attempt + 1)))
            if (controller.signal.aborted) return
            continue
          }
          setSelectedLocation((current) =>
            current &&
            current.latitude === selectedLocation.latitude &&
            current.longitude === selectedLocation.longitude
              ? { ...current, name: current.name, nameResolved: true }
              : current
          )
        }
      }
    }, 450)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [selectedLocation?.latitude, selectedLocation?.longitude, selectedLocation?.nameResolved])

  /* ---- UI effects (presentation only) ---- */

  // A new map click opens the sheet: Water keeps the layer tab (rainfall for
  // the point); every other layer shows the location tab.
  useEffect(() => {
    if (!selectedLocation) return
    setSheetOpen(true)
      setSheetTab(
      stackMode || activeLayerRef.current === 'water' || activeLayerRef.current === 'carbon' || activeLayerRef.current === 'vegetation' ? 'layer' : 'location'
    )
  }, [selectedLocation?.latitude, selectedLocation?.longitude, stackMode])

  // Selecting a quake, hotspot or river reveals its details
  useEffect(() => {
    if (selectedEarthquake || selectedWildfire || selectedRiver) {
      setSheetOpen(true)
      setSheetTab('layer')
    }
  }, [selectedEarthquake, selectedWildfire, selectedRiver])

  // Keep the active layer centred in the dock
  useEffect(() => {
    dockItemRefs.current[activeLayerIndex]?.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: 'smooth',
    })
  }, [activeLayerIndex])

  // Escape closes the layer atlas
  useEffect(() => {
    if (!atlasOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAtlasOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [atlasOpen])

  /* ---------------------------------------------------------------------
     SHEET PANES
  --------------------------------------------------------------------- */

  const layerPane = (
    <>
      {selectedLocation && (
        <div className="selected-location-context" aria-live="polite">
          <div className="selected-location-context-copy">
            <span>DATA FOR SELECTED LOCATION</span>
            <strong>
              {selectedLocationLabel(selectedLocation)}
            </strong>
            <small>
              {selectedLocation.latitude.toFixed(3)}°, {selectedLocation.longitude.toFixed(3)}°
            </small>
          </div>
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OSM PLACE DATA
          </a>
        </div>
      )}
      {stackMode && (
        <section className="layer-stack-summary" aria-label="Selected layer stack">
          <div className="layer-stack-heading">
            <div>
              <p className="section-heading">LAYER STACK / {stackLayers.size} ACTIVE</p>
              <p>Combined view · select a layer card to focus its details</p>
            </div>
            <span className="stack-live-indicator"><i /> STACK LIVE</span>
          </div>
          <div className="layer-stack-grid">
            {layers.filter((layer) => stackLayers.has(layer.id)).map((layer) => {
              let reading = 'Layer is active'
              let status = 'ACTIVE'
              if (layer.id === 'weather') {
                reading = weather ? `${Math.round(weather.current.temperature_2m)}° · wind ${Math.round(weather.current.wind_speed_10m)} km/h` : 'Waiting for a selected location'
                status = weatherLoading ? 'LOADING' : weather ? 'LIVE' : 'READY'
              } else if (layer.id === 'air') {
                reading = airQuality ? `US AQI ${airQuality.current.us_aqi} · PM2.5 ${airQuality.current.pm2_5} µg/m³` : 'Waiting for a selected location'
                status = airLoading ? 'LOADING' : airQuality ? 'LIVE' : 'READY'
              } else if (layer.id === 'carbon') {
                const latest = carbonSimulationSeries[carbonSimulationSeries.length - 1]
                reading = latest ? `${latest.emissions.toExponential(2)} tonnes/year · ${latest.year}` : `${carbonRecords.length} country records · ${carbonYear}`
                status = carbonLoading ? 'LOADING' : carbonArchiveError ? 'DEGRADED' : 'ARCHIVE'
              } else if (layer.id === 'earthquakes') {
                reading = `${earthquakes.length.toLocaleString()} events · past 24 hours`
                status = earthquakeLoading ? 'LOADING' : earthquakeError ? 'DEGRADED' : 'LIVE'
              } else if (layer.id === 'wildfires') {
                reading = `${visibleWildfires.length.toLocaleString()} visible hotspots`
                status = wildfireLoading ? 'LOADING' : wildfireError ? 'DEGRADED' : 'LIVE'
              } else if (layer.id === 'water') {
                reading = selectedLocation ? 'Rainfall, flood, marine & waterways' : 'Select a location for hydrology signals'
                status = selectedLocation ? 'LOCATION' : 'READY'
              } else if (layer.id === 'vegetation') {
                reading = `${vegetationYearRecords.length.toLocaleString()} records · ${vegetationYear}`
                status = vegetationLoading ? 'LOADING' : vegetationError ? 'DEGRADED' : 'ARCHIVE'
              }
              return (
                <button
                  className={`layer-stack-card ${activeLayer === layer.id ? 'is-focused' : ''}`}
                  key={layer.id}
                  onClick={() => focusStackLayer(layer.id)}
                  aria-pressed={activeLayer === layer.id}
                >
                  <span className="layer-stack-card-top"><span>{layer.icon} {layer.name}</span><small>{status}</small></span>
                  <strong>{reading}</strong>
                  <span className="layer-stack-focus">{activeLayer === layer.id ? 'FOCUSED' : 'FOCUS LAYER'} <b>↗</b></span>
                </button>
              )
            })}
          </div>
          <small className="layer-stack-note">At least one layer stays selected. Use the layer dock or atlas to add and remove layers.</small>
        </section>
      )}
      {isLayerPanelVisible('weather') && (
        <WeatherOutlook
          weather={weather}
          air={airQuality}
          weatherLoading={weatherLoading}
          airLoading={airLoading}
          weatherError={weatherError}
          airError={airError}
          satelliteView={satelliteView}
          onToggleSatellite={() => setSatelliteView((previous) => !previous)}
          onOpenWater={() => selectLayer('water')}
        />
      )}
      {isLayerPanelVisible('air') && (
        <AirQualityPanel
          data={airQuality}
          loading={airLoading}
          error={airError}
          locationName={selectedLocation ? (selectedLocation.nameResolved ? (selectedLocation.name || 'Selected location') : 'Selected point') : ''}
          onRetry={() => setAirRefreshKey((key) => key + 1)}
        />
      )}
      {isLayerPanelVisible('vegetation') && (
        <VegetationPanel
          years={vegetationYearOptions}
          year={vegetationYear}
          metric={vegetationMetric}
          records={vegetationYearRecords}
          selectedCode={vegetationSelectedCode}
          hoveredCode={vegetationHoveredCode}
          loading={vegetationLoading}
          error={vegetationError}
          globalTotal={vegetationGlobalTotal}
          showFill={vegetationShowFill}
          showMarks={vegetationShowMarks}
          showNdviImagery={showNdviImagery}
          onYear={setVegetationYear}
          onMetric={setVegetationMetric}
          onSelect={selectVegetationCountry}
          onHover={setVegetationHoveredCode}
          onShowFill={setVegetationShowFill}
          onShowMarks={setVegetationShowMarks}
          onShowNdviImagery={setShowNdviImagery}
        />
      )}
      {isLayerPanelVisible('carbon') && (
        <CarbonPanel
          years={carbonYears}
          year={carbonYear}
          metric={carbonMetric}
          records={carbonRecords}
          allCountries={carbonAllCountries}
          simulationSeries={carbonSimulationSeries}
          simulationName={carbonSimulationName}
          selectedCode={carbonSelectedCode}
          hoveredCode={carbonHoveredCode}
          loading={carbonLoading}
          archiveError={carbonArchiveError}
          populationError={carbonPopulationError}
          onYear={setCarbonYear}
          onMetric={setCarbonMetric}
          onSelect={selectCarbonCountry}
          onHover={setCarbonHoveredCode}
        />
      )}
      {isLayerPanelVisible('earthquakes') && (
        <div className="earthquake-card">
          <div className="earthquake-header">
            <span className="location-tag">GLOBAL SEISMIC ACTIVITY</span>
            <span className="earthquake-live">● LIVE FEED</span>
          </div>

          <h3 className="earthquake-count">
            {earthquakes.length}
          </h3>
          <p className="earthquake-subtitle">
            Earthquakes recorded in the past 24 hours
          </p>

          {earthquakeLoading && (
            <p className="weather-message">
              Loading earthquake events...
            </p>
          )}

          {earthquakeError && (
            <p className="weather-error">{earthquakeError}</p>
          )}

          {selectedEarthquake && (
            <div className="earthquake-selected">
              <p className="section-heading">SELECTED EARTHQUAKE</p>

              <h3>Magnitude {selectedEarthquake.magnitude}</h3>

              <p>{selectedEarthquake.place}</p>

              <div className="weather-grid">
                <div className="weather-metric">
                  <span>DEPTH</span>
                  <strong>{selectedEarthquake.depth} km</strong>
                </div>

                <div className="weather-metric">
                  <span>MAGNITUDE</span>
                  <strong>{selectedEarthquake.magnitude}</strong>
                </div>

                <div className="weather-metric">
                  <span>LATITUDE</span>
                  <strong>{selectedEarthquake.latitude.toFixed(3)}°</strong>
                </div>

                <div className="weather-metric">
                  <span>LONGITUDE</span>
                  <strong>{selectedEarthquake.longitude.toFixed(3)}°</strong>
                </div>

                <div className="weather-metric">
                  <span>FELT REPORTS</span>
                  <strong>{selectedEarthquake.felt ?? 'N/A'}</strong>
                </div>

                <div className="weather-metric">
                  <span>TSUNAMI FLAG</span>
                  <strong>{selectedEarthquake.tsunami ? 'Yes' : 'No'}</strong>
                </div>
              </div>

              <p className="earthquake-time">
                {new Date(selectedEarthquake.time).toLocaleString()}
              </p>

              <a
                className="earthquake-link"
                href={selectedEarthquake.url}
                target="_blank"
                rel="noreferrer"
              >
                View official USGS event details ↗
              </a>
            </div>
          )}

          {!selectedEarthquake && (
            <p className="earthquake-hint">
              Click a coloured earthquake marker on the globe to inspect its details.
            </p>
          )}

          <p className="weather-attribution">
            Source: <a
              href="https://earthquake.usgs.gov/earthquakes/feed/"
              target="_blank"
              rel="noreferrer"
            >
              USGS Earthquake Hazards Program
            </a>
          </p>
        </div>
      )}

      {isLayerPanelVisible('wildfires') && (
        <div className="earthquake-card wildfire-card">
          <div className="earthquake-header">
            <span className="location-tag">GLOBAL FIRE ACTIVITY</span>
            <span className="earthquake-live">● LIVE FEED</span>
          </div>

          <h3 className="earthquake-count">
            {wildfires.length.toLocaleString()}
          </h3>

          <p className="earthquake-subtitle">
            Satellite thermal anomaly detections
          </p>

          {wildfireLoading && (
            <p className="weather-message">
              Loading wildfire data...
            </p>
          )}

          {wildfireError && (
            <p className="weather-error">{wildfireError}</p>
          )}

          {selectedWildfire ? (
            <div className="earthquake-selected">
              <p className="section-heading">SELECTED HOTSPOT</p>

              <h3>
                {selectedWildfire.confidence === 'h'
                  ? 'High confidence'
                  : selectedWildfire.confidence === 'n'
                    ? 'Nominal confidence'
                    : 'Low confidence'}
              </h3>

              <div className="weather-grid">
                <div className="weather-metric">
                  <span>FIRE RADIATIVE POWER</span>
                  <strong>{selectedWildfire.frp.toFixed(2)} MW</strong>
                </div>

                <div className="weather-metric">
                  <span>BRIGHTNESS TEMPERATURE</span>
                  <strong>{selectedWildfire.brightness} K</strong>
                </div>

                <div className="weather-metric">
                  <span>LATITUDE</span>
                  <strong>{selectedWildfire.latitude.toFixed(4)}°</strong>
                </div>

                <div className="weather-metric">
                  <span>LONGITUDE</span>
                  <strong>{selectedWildfire.longitude.toFixed(4)}°</strong>
                </div>

                <div className="weather-metric">
                  <span>SATELLITE</span>
                  <strong>{selectedWildfire.satellite}</strong>
                </div>

                <div className="weather-metric">
                  <span>INSTRUMENT</span>
                  <strong>{selectedWildfire.instrument}</strong>
                </div>

                <div className="weather-metric">
                  <span>DATE</span>
                  <strong>{selectedWildfire.acquisitionDate}</strong>
                </div>

                <div className="weather-metric">
                  <span>TIME (UTC)</span>
                  <strong>{selectedWildfire.acquisitionTime}</strong>
                </div>

                <div className="weather-metric">
                  <span>DAY / NIGHT</span>
                  <strong>
                    {selectedWildfire.daynight === 'D' ? 'Day' : 'Night'}
                  </strong>
                </div>
              </div>

              <p className="earthquake-hint">
                Satellite thermal anomaly detection. Not every detection
                represents a confirmed wildfire.
              </p>
            </div>
          ) : (
            <p className="earthquake-hint">
              Click a coloured hotspot on the globe to inspect its
              satellite detection data.
            </p>
          )}

          <Disclosure title="DATA FEED STATUS" defaultOpen>
            <div className="wildfire-status-panel">
              <div className="status-panel-header">
                <span>DATA FEED STATUS</span>

                <span
                  className={`feed-status ${
                    wildfireError
                      ? 'status-error'
                      : wildfireLoading
                        ? 'status-loading'
                        : wildfireMetadata?.cached
                          ? 'status-cached'
                          : 'status-live'
                  }`}
                >
                  {wildfireError
                    ? 'ERROR'
                    : wildfireLoading
                      ? 'UPDATING'
                      : wildfireMetadata?.cached
                        ? 'CACHED'
                        : wildfireMetadata
                          ? 'CONNECTED'
                          : 'WAITING'}
                </span>
              </div>

              <div className="status-data-grid">
                <div className="status-data-item">
                  <span>DATA SOURCE</span>
                  <strong>
                    {wildfireMetadata?.source || 'NASA FIRMS'}
                  </strong>
                </div>

                <div className="status-data-item">
                  <span>SATELLITE FEED</span>
                  <strong>VIIRS NOAA-20</strong>
                </div>

                <div className="status-data-item">
                  <span>TOTAL DETECTIONS</span>
                  <strong>
                    {wildfireMetadata
                      ? wildfireMetadata.totalDetections.toLocaleString()
                      : '--'}
                  </strong>
                </div>

                <div className="status-data-item">
                  <span>LAST RETRIEVED</span>
                  <strong>
                    {wildfireMetadata?.retrievedAt
                      ? new Date(wildfireMetadata.retrievedAt).toLocaleTimeString()
                      : '--'}
                  </strong>
                </div>
              </div>

              {wildfireError && (
                <p className="status-error-message">
                  Unable to connect to the wildfire data feed.
                </p>
              )}

              <p className="status-source-note">
                Source: NASA Fire Information for Resource Management System
              </p>

              <div className="wildfire-refresh-controls">
                <button
                  className="wildfire-refresh-button"
                  onClick={() =>
                    setWildfireRefreshKey((previous) => previous + 1)
                  }
                  disabled={wildfireLoading}
                >
                  {wildfireLoading ? 'Updating...' : '↻ Refresh Data'}
                </button>

                <span className="auto-refresh-label">
                  <span className="refresh-indicator"></span>
                  AUTO-REFRESH · 5 MIN
                </span>
              </div>
            </div>
          </Disclosure>

          <Disclosure title="GLOBAL FIRE ANALYTICS" defaultOpen>
            <div className="wildfire-analytics">
              <div className="analytics-grid">

                <div className="analytics-card">
                  <span className="analytics-icon">🔥</span>
                  <span className="analytics-label">HIGH CONFIDENCE</span>
                  <strong>
                    {wildfireAnalytics.highConfidence.toLocaleString()}
                  </strong>
                  <small>High confidence detections</small>
                </div>

                <div className="analytics-card">
                  <span className="analytics-icon">⚡</span>
                  <span className="analytics-label">TOTAL FIRE POWER</span>
                  <strong>
                    {wildfireAnalytics.totalFRP.toLocaleString(
                      undefined,
                      { maximumFractionDigits: 1 }
                    )}
                  </strong>
                  <small>Megawatts (MW)</small>
                </div>

                <div className="analytics-card">
                  <span className="analytics-icon">☀️</span>
                  <span className="analytics-label">DAYTIME DETECTIONS</span>
                  <strong>
                    {wildfireAnalytics.daytime.toLocaleString()}
                  </strong>
                  <small>Day observations</small>
                </div>

                <div className="analytics-card">
                  <span className="analytics-icon">🌙</span>
                  <span className="analytics-label">NIGHTTIME DETECTIONS</span>
                  <strong>
                    {wildfireAnalytics.nighttime.toLocaleString()}
                  </strong>
                  <small>Night observations</small>
                </div>

              </div>

              <div className="analytics-confidence">
                <span>Nominal confidence detections</span>
                <strong>
                  {wildfireAnalytics.nominalConfidence.toLocaleString()}
                </strong>
              </div>
            </div>
          </Disclosure>

          <Disclosure title="CONTINENTAL FIRE BREAKDOWN" defaultOpen>
            <div className="continental-analytics">
              {highestActivityContinent && (
                <div className="top-continent-card">
                  <span>HIGHEST DETECTION ACTIVITY</span>
                  <strong>
                    {highestActivityContinent.continent}
                  </strong>
                  <small>
                    {highestActivityContinent.detections.toLocaleString()}
                    {' '}detections
                  </small>
                </div>
              )}

              <div className="continent-grid">
                {continentAnalytics.map((item) => (
                  <div
                    className="continent-card"
                    key={item.continent}
                  >
                    <span className="continent-name">
                      {item.continent}
                    </span>

                    <strong className="continent-detections">
                      {item.detections.toLocaleString()}
                    </strong>

                    <span className="continent-label">
                      DETECTIONS
                    </span>

                    <div className="continent-progress">
                      <div
                        className="continent-progress-fill"
                        style={{
                          width: `${Math.min(item.percentage, 100)}%`,
                        }}
                      />
                    </div>

                    <div className="continent-card-footer">
                      <span>
                        {item.percentage.toFixed(2)}%
                      </span>
                      <span>
                        {item.totalFRP.toLocaleString(
                          undefined,
                          { maximumFractionDigits: 1 }
                        )} MW
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="unassigned-card">
                <div>
                  <span className="unassigned-label">
                    UNASSIGNED / OFFSHORE
                  </span>

                  <strong>
                    {unassignedAnalytics.detections.toLocaleString()}
                  </strong>

                  <small>Unclassified detections</small>
                </div>

                <div className="unassigned-details">
                  <span>
                    {unassignedAnalytics.percentage.toFixed(2)}% of global detections
                  </span>

                  <span>
                    {unassignedAnalytics.totalFRP.toLocaleString(
                      undefined,
                      { maximumFractionDigits: 1 }
                    )} MW total FRP
                  </span>
                </div>

                <p>
                  These detections could be offshore or outside the
                  available geographical boundaries. They are not
                  automatically classified as confirmed offshore fires.
                </p>
              </div>
            </div>
          </Disclosure>

          <Disclosure title="CONTINENTAL COMPARISON" defaultOpen={false}>
            <div className="continental-charts">

              {/* Detection comparison */}
              <div className="comparison-chart-card">
                <h4>HOTSPOT DETECTIONS</h4>
                <p>Number of thermal anomaly detections</p>

                {detectionChartData.map((item) => (
                  <div className="chart-row" key={item.continent}>
                    <span className="chart-continent">
                      {item.continent}
                    </span>

                    <div className="chart-track">
                      <div
                        className="chart-bar detection-bar"
                        style={{
                          width: `${(item.detections / maxDetections) * 100}%`,
                        }}
                      />
                    </div>

                    <strong>
                      {item.detections.toLocaleString()}
                    </strong>
                  </div>
                ))}
              </div>

              {/* FRP comparison */}
              <div className="comparison-chart-card">
                <h4>FIRE RADIATIVE POWER</h4>
                <p>Combined radiative power in megawatts</p>

                {frpChartData.map((item) => (
                  <div className="chart-row" key={item.continent}>
                    <span className="chart-continent">
                      {item.continent}
                    </span>

                    <div className="chart-track">
                      <div
                        className="chart-bar frp-bar"
                        style={{
                          width: `${(item.totalFRP / maxFRP) * 100}%`,
                        }}
                      />
                    </div>

                    <strong>
                      {item.totalFRP.toLocaleString(
                        undefined,
                        { maximumFractionDigits: 1 }
                      )}
                    </strong>
                  </div>
                ))}
              </div>

            </div>
          </Disclosure>

          <Disclosure title="HOTSPOT LEGEND" defaultOpen={false}>
            <div className="wildfire-legend">
              <div className="wildfire-legend-row">
                <span className="wildfire-dot high" />
                <div>
                  <strong>High confidence</strong>
                  <p>NASA confidence code: H</p>
                </div>
              </div>

              <div className="wildfire-legend-row">
                <span className="wildfire-dot nominal" />
                <div>
                  <strong>Nominal confidence</strong>
                  <p>NASA confidence code: N</p>
                </div>
              </div>

              <div className="wildfire-legend-row">
                <span className="wildfire-dot low" />
                <div>
                  <strong>Other confidence</strong>
                  <p>Other reported confidence values</p>
                </div>
              </div>

              <div className="wildfire-size-guide">
                <p className="section-heading">MARKER SIZE</p>
                <div className="wildfire-size-circles">
                  <span className="small-fire" />
                  <span className="medium-fire" />
                  <span className="large-fire" />
                </div>
                <p>Larger marker = higher Fire Radiative Power (FRP)</p>
              </div>
            </div>
          </Disclosure>

          <Disclosure title="FILTER HOTSPOTS" defaultOpen>
            <div className="wildfire-filters">
              <label>CONFIDENCE LEVEL</label>
              <select
                value={confidenceFilter}
                onChange={(e) =>
                  setConfidenceFilter(e.target.value as
                    'all' | 'h' | 'n' | 'other')
                }
              >
                <option value="all">All confidence levels</option>
                <option value="h">High confidence</option>
                <option value="n">Nominal confidence</option>
                <option value="other">Other values</option>
              </select>

              <label>OBSERVATION PERIOD</label>
              <select
                value={periodFilter}
                onChange={(e) =>
                  setPeriodFilter(e.target.value as 'all' | 'D' | 'N')
                }
              >
                <option value="all">Day and Night</option>
                <option value="D">Daytime only</option>
                <option value="N">Nighttime only</option>
              </select>

              <label>MINIMUM FIRE RADIATIVE POWER</label>
              <div className="frp-input-row">
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={minFrp}
                  onChange={(e) =>
                    setMinFrp(Math.max(0, Number(e.target.value)))
                  }
                />
                <span>MW</span>
              </div>

              <p className="filter-result-count">
                Showing {visibleWildfires.length.toLocaleString()} of{' '}
                {wildfires.length.toLocaleString()} detections
              </p>

              <button
                className="clear-selection"
                onClick={() => {
                  setConfidenceFilter('all')
                  setPeriodFilter('all')
                  setMinFrp(0)
                  setSelectedWildfire(null)
                }}
              >
                Reset filters
              </button>
            </div>
          </Disclosure>

          <p className="weather-attribution">
            Source: NASA FIRMS — VIIRS satellite observations
          </p>
        </div>
      )}

      {isLayerPanelVisible('water') && (
        <div className="water-layer-panel">
          <p className="section-heading">
            WATER & HYDROLOGY
          </p>

          {!selectedLocation ? (
            <p className="earthquake-hint">
              Click a location on the globe to inspect rainfall, river discharge,
              marine conditions, and mapped nearby waterways.
            </p>
          ) : (
            <>
              <div className="location-coordinate">
                <span>MONITORING LOCATION</span>
                <strong>
                  {selectedLocationLabel(selectedLocation)}
                </strong>
                <small>
                  {selectedLocation.latitude.toFixed(3)}°, {selectedLocation.longitude.toFixed(3)}°
                </small>
              </div>

              <RainfallPanel
                latitude={selectedLocation.latitude}
                longitude={selectedLocation.longitude}
              />
              <div className="panel-divider" />

              <FloodLayer
                latitude={selectedLocation.latitude}
                longitude={selectedLocation.longitude}
              />
              <div className="panel-divider" />
              <MarinePanel
                latitude={selectedLocation.latitude}
                longitude={selectedLocation.longitude}
              />
              <div className="panel-divider" />
              <NearbyWaterwaysPanel
                latitude={selectedLocation.latitude}
                longitude={selectedLocation.longitude}
              />

              {/* Selected River Information */}
              {selectedRiver && (
                <>
                  <div className="panel-divider" />

                  <p className="section-heading">
                    SELECTED WATERWAY
                  </p>

                  <div className="river-info-card">
                    <div className="river-info-header">
                      <span className="river-status-dot" />
                      <span>RIVER FEATURE SELECTED</span>
                    </div>

                    <h3 className="river-name">
                      {selectedRiver.name || 'Unnamed Waterway'}
                    </h3>

                    <div className="river-metadata">
                      <div className="river-metadata-item">
                        <span>River Number</span>
                        <strong>
                          {selectedRiver.riverNumber ?? 'N/A'}
                        </strong>
                      </div>

                      <div className="river-metadata-item">
                        <span>Scale Rank</span>
                        <strong>
                          {selectedRiver.scaleRank ?? 'N/A'}
                        </strong>
                      </div>

                      <div className="river-metadata-item">
                        <span>Feature ID</span>
                        <strong>
                          {selectedRiver.featureId ?? 'N/A'}
                        </strong>
                      </div>
                    </div>

                    <p className="river-data-note">
                      Geographic feature metadata from the global river network dataset.
                      River names may be unavailable for some features.
                    </p>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      <div className="panel-divider" />

      <div className="active-layer-card">
        <p className="section-heading">{stackMode ? 'FOCUSED LAYER' : 'ACTIVE LAYER'}</p>
        <h3>
          {activeLayerMeta?.name}
        </h3>
        <p>
          {activeLayerMeta?.description}
        </p>
        {stackMode && <span className="coming-soon">{stackLayers.size} LAYERS IN COMBINED VIEW</span>}
        {activeLayer === 'weather' && <span className="coming-soon">OPEN-METEO FORECAST · ESRI SATELLITE MOSAIC</span>}
        {activeLayer === 'air' && <span className="coming-soon">OPEN-METEO AIR QUALITY · CAMS FORECAST</span>}
        {activeLayer === 'water' && <span className="coming-soon">SATELLITE / MODEL DATA ACTIVE</span>}
        {activeLayer === 'carbon' && <span className="coming-soon">HISTORICAL EMISSIONS ARCHIVE</span>}
        {activeLayer === 'vegetation' && <span className="coming-soon">HISTORICAL FOREST CHANGE · VECTOR MAP</span>}
        {!['weather', 'air', 'water', 'carbon', 'vegetation'].includes(activeLayer) && <span className="coming-soon">DATA INTEGRATION PENDING</span>}
      </div>
    </>
  )

  const locationPane = selectedLocation ? (
    <div className="location-details">

      <div className="location-card">
        <span className="location-tag">SELECTED LOCATION</span>

        <h3>
          {selectedLocationLabel(selectedLocation)}
        </h3>
        <p className="location-name-attribution">
          Place name from{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap
          </a>
        </p>

        <div className="location-coordinate">
          <span>LATITUDE</span>
          <strong>
            {selectedLocation.latitude.toFixed(5)}°
          </strong>
        </div>

        <div className="location-coordinate">
          <span>LONGITUDE</span>
          <strong>
            {selectedLocation.longitude.toFixed(5)}°
          </strong>
        </div>

        <div className="location-coordinate">
          <span>ELEVATION</span>
          <strong>
            {selectedLocation.height.toFixed(1)} m
          </strong>
        </div>
      </div>

      <div className="weather-card">
        <div className="weather-card-header">
          <span className="location-tag">LIVE WEATHER</span>
          <span className="weather-indicator">●</span>
        </div>

        {weatherLoading && (
          <p className="weather-message">Fetching weather data...</p>
        )}

        {weatherError && (
          <p className="weather-error">{weatherError}</p>
        )}

        {weather && !weatherLoading && (
          <>
            <div className="weather-temperature">
              {Math.round(weather.current.temperature_2m)}°
              <span>C</span>
            </div>

            <p className="weather-condition">
              {({
                0: 'Clear sky',
                1: 'Mainly clear',
                2: 'Partly cloudy',
                3: 'Overcast',
                45: 'Fog',
                48: 'Depositing rime fog',
                51: 'Light drizzle',
                53: 'Moderate drizzle',
                55: 'Dense drizzle',
                61: 'Slight rain',
                63: 'Moderate rain',
                65: 'Heavy rain',
                71: 'Slight snowfall',
                73: 'Moderate snowfall',
                75: 'Heavy snowfall',
                80: 'Rain showers',
                81: 'Moderate rain showers',
                82: 'Violent rain showers',
                95: 'Thunderstorm',
                96: 'Thunderstorm with hail',
                99: 'Heavy thunderstorm with hail',
              } as Record<number, string>)[weather.current.weather_code] ?? 'Weather condition unavailable'}
            </p>

            <div className="weather-grid">
              <div className="weather-metric">
                <span>FEELS LIKE</span>
                <strong>{weather.current.apparent_temperature}°C</strong>
              </div>

              <div className="weather-metric">
                <span>HUMIDITY</span>
                <strong>{weather.current.relative_humidity_2m}%</strong>
              </div>

              <div className="weather-metric">
                <span>WIND SPEED</span>
                <strong>{weather.current.wind_speed_10m} km/h</strong>
              </div>

              <div className="weather-metric">
                <span>PRECIPITATION</span>
                <strong>{weather.current.precipitation} mm</strong>
              </div>

              <div className="weather-metric">
                <span>WIND DIRECTION</span>
                <strong>{weather.current.wind_direction_10m}°</strong>
              </div>

              <div className="weather-metric">
                <span>LOCAL TIMEZONE</span>
                <strong>{weather.timezone}</strong>
              </div>
            </div>

            <p className="weather-attribution">
              Weather data by{' '}
              <a
                href="https://open-meteo.com/"
                target="_blank"
                rel="noreferrer"
              >
                Open-Meteo
              </a>
            </p>
          </>
        )}
      </div>

      <div className="air-card">
        <div className="air-card-header">
          <span className="location-tag">AIR QUALITY</span>
          <span className="weather-indicator">●</span>
        </div>

        {airLoading && (
          <p className="weather-message">
            Fetching air quality data...
          </p>
        )}

        {airError && (
          <p className="weather-error">{airError}</p>
        )}

        {airQuality && !airLoading && (
          <>
            <div className="aqi-main">
              <div>
                <span className="aqi-label">US AIR QUALITY INDEX</span>
                <div className="aqi-number">
                  {airQuality.current.us_aqi}
                </div>
                <strong className="aqi-category">
                  {getAqiCategory(airQuality.current.us_aqi)}
                </strong>
              </div>
            </div>

            <div className="aqi-secondary">
              <span>EUROPEAN AQI</span>
              <strong>{airQuality.current.european_aqi}</strong>
            </div>

            <div className="air-grid">
              <div className="weather-metric">
                <span>PM2.5</span>
                <strong>{airQuality.current.pm2_5} µg/m³</strong>
              </div>

              <div className="weather-metric">
                <span>PM10</span>
                <strong>{airQuality.current.pm10} µg/m³</strong>
              </div>

              <div className="weather-metric">
                <span>CARBON MONOXIDE</span>
                <strong>{airQuality.current.carbon_monoxide} µg/m³</strong>
              </div>

              <div className="weather-metric">
                <span>NITROGEN DIOXIDE</span>
                <strong>{airQuality.current.nitrogen_dioxide} µg/m³</strong>
              </div>

              <div className="weather-metric">
                <span>SULPHUR DIOXIDE</span>
                <strong>{airQuality.current.sulphur_dioxide} µg/m³</strong>
              </div>

              <div className="weather-metric">
                <span>OZONE</span>
                <strong>{airQuality.current.ozone} µg/m³</strong>
              </div>
            </div>

            <p className="weather-attribution">
              Air quality data by{' '}
              <a
                href="https://open-meteo.com/"
                target="_blank"
                rel="noreferrer"
              >
                Open-Meteo
              </a>
              {' '}· CAMS
            </p>
          </>
        )}
      </div>

      {activeLayer === 'weather' && selectedLocation && (
        <button className="wx-open-forecast" onClick={() => setSheetTab('layer')}>
          OPEN FORECAST & TRENDS <span>↗</span>
        </button>
      )}

      <button
        className="clear-selection"
        onClick={() => setSelectedLocation(null)}
      >
        Clear selection
      </button>

    </div>
  ) : (
    <div className="empty-location">
      <div className="empty-globe">◎</div>
      <h3>No location selected</h3>
      <p>
        Click anywhere on the 3D Earth to inspect its
        geographical coordinates.
      </p>
    </div>
  )

  const systemPane = (
    <>
      <div className="data-status">
        <p className="section-heading">DATA INFRASTRUCTURE</p>

        <div className="status-row">
          <span>Globe engine</span>
          <strong className="status-ready">READY</strong>
        </div>

        <div className="status-row">
          <span>Geographical selection</span>
          <strong className="status-ready">READY</strong>
        </div>

        <div className="status-row">
          <span>Environmental APIs</span>
          <strong className="status-pending">PENDING</strong>
        </div>

        <div className="status-row">
          <span>Historical database</span>
          <strong className="status-pending">PENDING</strong>
        </div>
      </div>

      <div className="sidebar-footer">
        <div className="system-indicator" />
        <div>
          <strong>EARTH OS CORE</strong>
          <p>Explorer v0.1.0</p>
        </div>
      </div>

      <div className="panel-footer">
        EARTH OS · BUILT FOR PLANETARY DISCOVERY
      </div>
    </>
  )

  return (
    <main
      className="earth-app"
      data-layer={activeLayer}
      data-sheet={sheetOpen ? 'open' : 'closed'}
      data-historical={historicalOpen ? 'active' : 'inactive'}
      data-future={futureOpen ? 'active' : 'inactive'}
    >

      {/* ============ GLOBE STAGE ============ */}
      <div className="globe-stage">
        <div ref={globeContainer} className="cesium-container" />
        <div className="stage-vignette" aria-hidden="true" />
      </div>

      {/* ============ TOP NAVIGATION ============ */}
      <header className="topnav">

        <div className="brand">
          <div className="brand-icon">◉</div>
          <div>
            <h1>EARTH<span>OS</span></h1>
            <p>PLANETARY INTELLIGENCE</p>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Platform">
          <button type="button" className={`nav-item ${historicalOpen || futureOpen ? '' : 'active'}`} aria-current={historicalOpen || futureOpen ? undefined : 'page'} onClick={returnToExplorer}>
            <span>◎</span> Earth Explorer
          </button>

          <button type="button" className={`nav-item historical-nav-item ${historicalOpen ? 'active' : ''}`} aria-pressed={historicalOpen} onClick={openHistoricalEarth}>
            <span>◷</span> Historical Earth
          </button>

          <button type="button" className={`nav-item future-earth-nav-item ${futureOpen ? 'active' : ''}`} aria-pressed={futureOpen} onClick={openFutureEarth}>
            <span>◈</span> Future Simulations
          </button>

          <button type="button" className={`nav-item analytics-nav-item ${analyticsOpen ? 'active' : ''}`} aria-pressed={analyticsOpen} onClick={() => { setHistoricalOpen(false); setFutureOpen(false); setAnalyticsOpen(true) }}>
            <span>▥</span> Analytics Studio
          </button>
        </nav>

        <div className="nav-right">

          <div className="nav-search">

            <span className="search-icon">⌕</span>

            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setSearchOpen(true)
              }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setSearchOpen(false)
              }}
              placeholder="Search a city or location..."
            />

            {searchOpen && search.trim() && (
              <div className="search-results">
                {filteredDestinations.length > 0 ? (
                  filteredDestinations.map((place) => (
                    <button
                      key={place.name}
                      onClick={() =>
                        flyToLocation(place.lat, place.lon, `${place.name}, ${place.country}`)
                      }
                    >
                      <strong>{place.name}</strong>
                      <span>{place.country}</span>
                    </button>
                  ))
                ) : (
                  <p>No matching preset locations</p>
                )}
              </div>
            )}

          </div>

          <div className="nav-status">
            <div className="live-status">
              <span />
              GLOBE ACTIVE
            </div>

            <div className="topbar-date">
              EARTH OBSERVATION
            </div>
          </div>

        </div>

      </header>

      {analyticsOpen && (
        <Suspense fallback={<div className="cas-loading-screen">OPENING ANALYTICS WORKSPACE</div>}>
          <CarbonAnalyticsStudio onClose={() => setAnalyticsOpen(false)} />
        </Suspense>
      )}

      {historicalOpen && (
        <Suspense fallback={<div className="historical-loading">LOADING HISTORICAL ATLAS</div>}>
          <HistoricalEarth
            viewer={viewerRef.current}
            cesium={cesiumModule}
            selectedEventId={selectedHistoricalEventId}
            onSelectedEventChange={setSelectedHistoricalEventId}
            onMapEventPickRef={historicalMapPickRef}
            onOpenLayer={selectLayer}
            onClose={closeHistoricalEarth}
          />
        </Suspense>
      )}

      {futureOpen && (
        <Suspense fallback={<div className="future-earth-loading">LINKING PROJECTION REGISTER</div>}>
          <FutureEarth
            viewer={viewerRef.current}
            projectionState={futureProjectionState}
            selectedRegion={selectedLocation ? {
              name: selectedLocation.name ?? `Point at ${Math.abs(selectedLocation.latitude).toFixed(3)}° ${selectedLocation.latitude < 0 ? 'S' : 'N'}, ${Math.abs(selectedLocation.longitude).toFixed(3)}° ${selectedLocation.longitude < 0 ? 'W' : 'E'}`,
              latitude: selectedLocation.latitude,
              longitude: selectedLocation.longitude,
            } : null}
            onProjectionStateChange={updateFutureProjectionState}
            onClose={() => setFutureOpen(false)}
          />
        </Suspense>
      )}

      {/* ============ EDITORIAL TITLE BLOCK ============ */}
      <section className="stage-title" aria-live="polite">
        <p className="breadcrumb">PLANETARY SYSTEM / EXPLORER</p>
        <h2 key={activeLayer}>
          <span className="stage-title-index">
            L—{String(activeLayerIndex + 1).padStart(2, '0')}
          </span>
          {activeLayerMeta?.name}
        </h2>
        <p className="stage-title-sub" key={`${activeLayer}-sub`}>
          {activeLayerMeta?.description}
        </p>

        <dl className="stage-meta">
          <div>
            <dt>CURRENT VIEW</dt>
            <dd>PLANET EARTH</dd>
          </div>
          <div>
            <dt>COORDINATE SYSTEM</dt>
            <dd>WGS 84</dd>
          </div>
          <div>
            <dt>RENDER ENGINE</dt>
            <dd>CESIUM 3D</dd>
          </div>
        </dl>
        <p className="stage-caption">Interactive 3D geographical explorer</p>
      </section>

      {/* ============ LOWER-LEFT NOTES ============ */}
      <div className="stage-notes">
        {activeLayer === 'water' && (
          <div className="river-map-legend">
            <span className="river-legend-line" />
            <span>{riverLayerState === 'loading' ? 'LOADING RIVER NETWORK' : riverLayerState === 'error' ? 'RIVER NETWORK UNAVAILABLE' : 'GLOBAL RIVER NETWORK'}</span>
            {riverLayerState === 'error' && <button className="river-map-retry" onClick={() => setRiverRetryKey((value) => value + 1)}>RETRY</button>}
          </div>
        )}

        <div className="globe-hint">
          <span>↖</span>
          DRAG TO ROTATE · SCROLL TO ZOOM · CLICK TO INSPECT
        </div>
      </div>

      {/* ============ INTELLIGENCE SHEET ============ */}
      <aside
        className="sheet"
        aria-label="Location intelligence"
        aria-hidden={!sheetOpen}
      >
        <div className="sheet-head">
          <div>
            <p className="section-heading">LOCATION INTELLIGENCE</p>
            <h2>Explorer Panel</h2>
          </div>
          <button
            className="sheet-close"
            onClick={() => setSheetOpen(false)}
            aria-label="Close panel"
            tabIndex={sheetOpen ? 0 : -1}
          >
            <span />
          </button>
        </div>

        <div
          className="sheet-tabs"
          role="tablist"
          style={{ '--t': sheetTabIndex } as CSSProperties}
        >
          <span className="sheet-tab-indicator" aria-hidden="true" />
          {sheetTabs.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={sheetTab === tab.id}
              className={sheetTab === tab.id ? 'is-active' : ''}
              onClick={() => setSheetTab(tab.id)}
              tabIndex={sheetOpen ? 0 : -1}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="sheet-body">
          <div className="sheet-pane" hidden={sheetTab !== 'layer'}>
            {layerPane}
          </div>
          <div className="sheet-pane" hidden={sheetTab !== 'location'}>
            {locationPane}
          </div>
          <div className="sheet-pane" hidden={sheetTab !== 'system'}>
            {systemPane}
          </div>
        </div>
      </aside>

      <button
        className="sheet-handle"
        onClick={() => setSheetOpen(true)}
        aria-label="Open explorer panel"
        tabIndex={sheetOpen ? -1 : 0}
      >
        <span>EXPLORER PANEL</span>
      </button>

      {/* ============ LAYER DOCK ============ */}
      <section className="dock" aria-label="Earth layers">
        <p className="section-heading dock-heading">EARTH LAYERS</p>

        <div className="dock-row">
          <button
            className="dock-atlas"
            onClick={() => setAtlasOpen(true)}
            aria-haspopup="dialog"
          >
            <span className="dock-atlas-glyph" aria-hidden="true" />
            <span className="dock-atlas-label">All layers</span>
          </button>

          <button
            className={`dock-atlas dock-stack-toggle ${stackMode ? 'is-active' : ''}`}
            onClick={toggleStackMode}
            aria-pressed={stackMode}
            aria-label={stackMode ? 'Exit multi-layer stack mode' : 'Enable multi-layer stack mode'}
            title={stackMode ? 'Exit layer stack mode' : 'Select multiple layers together'}
          >
            <span className="dock-stack-glyph" aria-hidden="true"><i /><i /><i /></span>
            <span className="dock-atlas-label">{stackMode ? 'Stack on' : 'Stack'}</span>
          </button>

          <div className="dock-track">
            <div
              className="dock-rail"
              style={{ '--i': activeLayerIndex, '--n': layers.length } as CSSProperties}
            >
              <span className="dock-indicator" aria-hidden="true" />

              {layers.map((layer, index) => (
                <button
                  key={layer.id}
                  ref={(element) => {
                    dockItemRefs.current[index] = element
                  }}
                  className={`dock-item layer-item ${
                    activeLayer === layer.id ? 'selected' : ''
                  } ${stackMode && stackLayers.has(layer.id) ? 'in-stack' : ''}`}
                  data-layer-id={layer.id}
                  aria-pressed={stackMode ? stackLayers.has(layer.id) : activeLayer === layer.id}
                  aria-label={stackMode
                    ? `${stackLayers.has(layer.id) ? 'Remove' : 'Add'} ${layer.name} ${stackLayers.has(layer.id) ? 'from' : 'to'} layer stack${activeLayer === layer.id ? ', focused' : ''}`
                    : `Open ${layer.name} layer`}
                  onClick={() => stackMode ? toggleStackLayer(layer.id) : selectLayer(layer.id)}
                >
                  <span className="dock-index">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="layer-dot" />
                  <span className="layer-icon">{layer.icon}</span>
                  <span className="dock-name">{layer.name}</span>
                </button>
              ))}
            </div>
            <div className="dock-ruler" aria-hidden="true" />
          </div>
        </div>
      </section>

      {/* ============ STATUS STRIP ============ */}
      <footer className="status-strip">
        <div>
          <span className="bottom-dot" />
          3D GLOBE RENDERING
        </div>

        <div>
          {isLayerEnabled('vegetation')
            ? showNdviImagery ? 'IMAGERY: NASA MODIS NDVI + OSM FALLBACK' : 'IMAGERY: OPENSTREETMAP'
            : 'IMAGERY: OPENSTREETMAP'}
        </div>

        <div>
          {selectedLocation
            ? 'LOCATION SELECTED'
            : 'SELECT A LOCATION TO INSPECT'}
        </div>
      </footer>

      {/* ============ LAYER ATLAS (full-screen selector) ============ */}
      <div
        className={`atlas ${atlasOpen ? 'is-open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Earth layers"
        aria-hidden={!atlasOpen}
      >
        <div className="atlas-inner">
          <div className="atlas-top">
            <div>
              <p className="section-heading">EARTH LAYERS</p>
              <h2>{stackMode ? 'Build a layer stack' : 'Choose a layer to explore'}</h2>
              {stackMode && <p className="atlas-stack-hint">Choose which signals to combine. Selected layers stay visible together.</p>}
            </div>
            <div className="atlas-header-actions">
              <button
                className={`atlas-stack-action ${stackMode ? 'is-active' : ''}`}
                onClick={toggleStackMode}
                aria-pressed={stackMode}
                tabIndex={atlasOpen ? 0 : -1}
              >
                <span className="dock-stack-glyph" aria-hidden="true"><i /><i /><i /></span>
                {stackMode ? `STACK MODE · ${stackLayers.size}` : 'SELECT MULTIPLE'}
              </button>
              <button
                className="atlas-close"
                onClick={() => setAtlasOpen(false)}
                aria-label="Close layer atlas"
                tabIndex={atlasOpen ? 0 : -1}
              >
                <span />
              </button>
            </div>
          </div>

          <ol className="atlas-list">
            {layers.map((layer, index) => (
              <li
                key={layer.id}
                style={{ '--d': index } as CSSProperties}
              >
                <button
                  className={`atlas-item ${
                    activeLayer === layer.id ? 'is-active' : ''
                  } ${stackMode && stackLayers.has(layer.id) ? 'in-stack' : ''}`}
                  data-layer-id={layer.id}
                  aria-pressed={stackMode ? stackLayers.has(layer.id) : activeLayer === layer.id}
                  onClick={() => stackMode ? toggleStackLayer(layer.id) : selectLayer(layer.id)}
                  tabIndex={atlasOpen ? 0 : -1}
                >
                  <span className="atlas-num">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="atlas-icon">{layer.icon}</span>
                  <span className="atlas-text">
                    <strong>{layer.name}</strong>
                    <small>{layer.description}</small>
                  </span>
                  <span className="atlas-state">
                    {stackMode
                      ? activeLayer === layer.id ? 'FOCUSED' : stackLayers.has(layer.id) ? 'IN STACK' : 'ADD'
                      : activeLayer === layer.id ? 'ACTIVE' : 'OPEN'}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* ============ LOADING ============ */}
      {!globeReady && (
        <div className="loading-screen">
          {!cesiumLoadError && <div className="loading-ring" />}
          {cesiumLoadError ? (
            <>
              EARTH ENGINE COULD NOT START
              <button className="engine-retry" onClick={() => setCesiumRetryKey((key) => key + 1)}>RETRY INITIALIZATION</button>
            </>
          ) : 'INITIALIZING EARTH ENGINE'}
        </div>
      )}

    </main>
  )
}

export default App
