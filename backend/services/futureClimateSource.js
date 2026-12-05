const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createWriteStream } = require('node:fs')
const { Readable, Transform } = require('node:stream')
const { pipeline: streamPipeline } = require('node:stream/promises')

const DATASET_ID = 'NASA/NEX-GDDP-CMIP6/v2.0'
const DATASET_TITLE = 'NASA Earth Exchange Global Daily Downscaled Projections for CMIP6'
const SOURCE_URL = 'https://www.nccs.nasa.gov/data-collections/nex-gddp-cmip6/'
const AWS_BUCKET_URL = 'https://nex-gddp-cmip6.s3.us-west-2.amazonaws.com/'
const AWS_PREFIX = 'NEX-GDDP-CMIP6/'
const AWS_COG_BUCKET_URL = 'https://nex-gddp-cmip6-cog.s3.us-west-2.amazonaws.com/'
const THREDDS_GRID_URL = 'https://ds.nccs.nasa.gov/thredds/ncss/grid/AMES/NEX/GDDP-CMIP6/'
const SCENARIOS = Object.freeze({
  ssp126: { id: 'ssp126', label: 'SSP1-2.6' },
  ssp245: { id: 'ssp245', label: 'SSP2-4.5' },
  ssp585: { id: 'ssp585', label: 'SSP5-8.5' },
})
const SOURCE_VARIABLES = Object.freeze({
  tas: { id: 'tas', label: 'Near-surface air temperature', units: 'K', outputUnits: '°C' },
  tasmax: { id: 'tasmax', label: 'Daily maximum near-surface air temperature', units: 'K', outputUnits: '°C' },
  tasmin: { id: 'tasmin', label: 'Daily minimum near-surface air temperature', units: 'K', outputUnits: '°C' },
  pr: { id: 'pr', label: 'Precipitation flux', units: 'kg m-2 s-1', outputUnits: 'mm/year' },
})
const FUTURE_START_YEAR = 2015
const FUTURE_END_YEAR = 2100
const DISCOVERY_TTL_MS = 30 * 60 * 1000

const responseCache = new Map()
const inflight = new Map()
const downloadInflight = new Map()

function objectUrl(key, bucketUrl = AWS_BUCKET_URL) {
  const encodedKey = key.split('/').map(encodeURIComponent).join('/')
  return new URL(encodedKey, bucketUrl)
}

function parseObjectEtag(value) {
  return value?.trim().replace(/^"|"$/g, '') ?? null
}

async function getPublicObjectMetadata({ key, bucketUrl = AWS_BUCKET_URL, signal } = {}) {
  const response = await fetch(objectUrl(key, bucketUrl), { method: 'HEAD', signal: signal ?? AbortSignal.timeout(30_000) })
  if (!response.ok) {
    const error = new Error(`Public NASA S3 object HEAD returned HTTP ${response.status}.`)
    error.code = response.status === 404 ? 'NASA_OBJECT_NOT_FOUND' : 'NASA_OBJECT_HEAD_FAILED'
    error.httpStatus = response.status
    throw error
  }
  return {
    key,
    url: objectUrl(key, bucketUrl).toString(),
    size: Number(response.headers.get('content-length')),
    contentType: response.headers.get('content-type'),
    etag: parseObjectEtag(response.headers.get('etag')),
    lastModified: response.headers.get('last-modified'),
    acceptsRanges: response.headers.get('accept-ranges')?.toLowerCase() === 'bytes',
    checksumSha256: response.headers.get('x-amz-checksum-sha256'),
  }
}

function validateObjectSignature(buffer, kind) {
  if (kind === 'netcdf4' && buffer.subarray(0, 8).toString('hex') !== '894844460d0a1a0a') {
    throw Object.assign(new Error('NASA S3 object does not have the expected NetCDF4/HDF5 signature.'), { code: 'INVALID_NASA_OBJECT' })
  }
  if (kind === 'geotiff') {
    const signature = buffer.subarray(0, 4).toString('hex')
    if (!['49492a00', '4d4d002a', '49492b00', '4d4d002b'].includes(signature)) {
      throw Object.assign(new Error('NASA S3 object does not have a valid TIFF/BigTIFF signature.'), { code: 'INVALID_NASA_OBJECT' })
    }
  }
}

async function downloadPublicObject({ key, destination, bucketUrl = AWS_BUCKET_URL, expectedSize, expectedETag, kind = 'netcdf4', signal, fetchImpl = fetch, onProgress = (record) => console.info('[NEX-GDDP-CMIP6 download]', JSON.stringify(record)) } = {}) {
  const head = await getPublicObjectMetadata({ key, bucketUrl, signal })
  if (!Number.isFinite(head.size) || head.size <= 0 || (expectedSize != null && head.size !== expectedSize)) {
    throw Object.assign(new Error('NASA object size did not match its catalog listing.'), { code: 'NASA_OBJECT_SIZE_MISMATCH', expectedSize, actualSize: head.size })
  }
  if (expectedETag && head.etag !== expectedETag) {
    throw Object.assign(new Error('NASA object ETag changed after catalog discovery.'), { code: 'NASA_OBJECT_ETAG_MISMATCH', expectedETag, actualETag: head.etag })
  }
  const etagPart = (head.etag || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '')
  const target = `${destination}.${etagPart}`
  const existing = await fs.stat(target).catch(() => null)
  if (existing?.size === head.size) {
    const sidecar = await fs.readFile(`${target}.meta.json`, 'utf8').then(JSON.parse).catch(() => null)
    if (sidecar?.etag === head.etag && sidecar?.key === key && sidecar?.byteLength === head.size) {
      const signature = Buffer.alloc(8)
      const handle = await fs.open(target, 'r')
      try { await handle.read(signature, 0, 8, 0) } finally { await handle.close() }
      validateObjectSignature(signature, kind)
      return { ...sidecar, destination: target, cached: true, remote: head }
    }
  }

  if (downloadInflight.has(target)) return downloadInflight.get(target)
  const operation = (async () => {
    await fs.mkdir(path.dirname(target), { recursive: true })
    const timeoutMs = Math.max(30_000, Number(process.env.FUTURE_CLIMATE_DOWNLOAD_TIMEOUT_MS) || 600_000)
    const retries = Math.max(0, Math.min(4, Number(process.env.FUTURE_CLIMATE_DOWNLOAD_RETRIES) || 2))
    let lastError
    for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
      const partial = `${target}.${process.pid}.${Date.now()}.partial`
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('NASA object download timed out.')), timeoutMs)
      const abortFromCaller = () => controller.abort(signal.reason)
      signal?.addEventListener('abort', abortFromCaller, { once: true })
      try {
        const response = await fetchImpl(head.url, { signal: controller.signal, headers: expectedETag ? { 'If-Match': `"${expectedETag}"` } : undefined })
        if (!response.ok) {
          const error = new Error(`Public NASA S3 object GET returned HTTP ${response.status}.`)
          error.code = response.status === 404 ? 'NASA_OBJECT_NOT_FOUND' : 'NASA_OBJECT_DOWNLOAD_FAILED'
          error.httpStatus = response.status
          throw error
        }
        const contentLength = Number(response.headers.get('content-length'))
        if (contentLength !== head.size) throw Object.assign(new Error('NASA S3 GET content-length differs from HEAD.'), { code: 'NASA_OBJECT_SIZE_MISMATCH', expectedSize: head.size, actualSize: contentLength })
        const sha256 = createHash('sha256')
        const md5 = createHash('md5')
        let downloadedBytes = 0
        let nextLogAt = 32 * 1024 * 1024
        let firstChunk = Buffer.alloc(0)
        const meter = new Transform({ transform(chunk, _encoding, callback) {
          downloadedBytes += chunk.length
          sha256.update(chunk)
          md5.update(chunk)
          if (firstChunk.length < 8) firstChunk = Buffer.concat([firstChunk, chunk.subarray(0, 8 - firstChunk.length)])
          if (downloadedBytes >= nextLogAt || downloadedBytes === head.size) {
            onProgress({ key, downloadedBytes, totalBytes: head.size, percent: Math.floor(downloadedBytes * 100 / head.size), attempt })
            nextLogAt += 32 * 1024 * 1024
          }
          callback(null, chunk)
        } })
        await streamPipeline(Readable.fromWeb(response.body), meter, createWriteStream(partial, { flags: 'wx' }), { signal: controller.signal })
        if (downloadedBytes !== head.size) throw Object.assign(new Error('NASA S3 object download was incomplete.'), { code: 'NASA_OBJECT_SIZE_MISMATCH', expectedSize: head.size, actualSize: downloadedBytes })
        validateObjectSignature(firstChunk, kind)
        const sha256Base64 = sha256.digest('base64')
        const md5Hex = md5.digest('hex')
        if (head.checksumSha256 && head.checksumSha256 !== sha256Base64) throw Object.assign(new Error('NASA S3 SHA-256 checksum does not match the object response.'), { code: 'NASA_OBJECT_CHECKSUM_MISMATCH' })
        if (head.etag && !head.etag.includes('-') && /^[\da-f]{32}$/i.test(head.etag) && head.etag.toLowerCase() !== md5Hex) throw Object.assign(new Error('NASA S3 single-part ETag/MD5 did not match the downloaded object.'), { code: 'NASA_OBJECT_CHECKSUM_MISMATCH' })
        await fs.rename(partial, target)
        const manifest = { key, url: head.url, etag: head.etag, lastModified: head.lastModified, byteLength: downloadedBytes, sha256: sha256Base64, checksum: head.checksumSha256 ? 'S3 SHA-256 verified' : head.etag?.includes('-') ? 'S3 multipart ETag recorded; not treated as a content checksum' : 'single-part ETag MD5 verified', retrievedAt: new Date().toISOString() }
        await fs.writeFile(`${target}.meta.json`, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' })
        return { ...manifest, destination: target, cached: false, remote: head }
      } catch (error) {
        lastError = error
        await fs.rm(partial, { force: true }).catch(() => {})
        const retryableHttp = error.httpStatus >= 500 || error.httpStatus === 429
        if (error.httpStatus) {
          if (!retryableHttp) throw error
        } else if (error.code && !['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'UND_ERR_SOCKET'].includes(error.code) && !error.name.includes('Timeout')) {
          throw error
        }
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abortFromCaller)
      }
      if (attempt <= retries) await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** (attempt - 1))))
    }
    throw lastError || new Error('NASA S3 download failed after retries.')
  })().finally(() => downloadInflight.delete(target))
  downloadInflight.set(target, operation)
  return operation
}

function xmlDecode(value) {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
}

function elements(xml, tag) {
  return [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map((match) => xmlDecode(match[1].trim()))
}

function element(block, tag) {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))
  return match ? xmlDecode(match[1].trim()) : null
}

function parseS3Listing(xml) {
  const commonPrefixes = elements(xml, 'CommonPrefixes').map((block) => element(block, 'Prefix')).filter(Boolean)
  const contents = elements(xml, 'Contents').map((block) => ({
    key: element(block, 'Key'),
    size: Number(element(block, 'Size')),
    lastModified: element(block, 'LastModified'),
    etag: element(block, 'ETag')?.replace(/^"|"$/g, '') ?? null,
  })).filter((entry) => entry.key)
  return {
    commonPrefixes,
    contents,
    isTruncated: elements(xml, 'IsTruncated')[0] === 'true',
    nextContinuationToken: elements(xml, 'NextContinuationToken')[0] ?? null,
  }
}

async function fetchS3Listing({ prefix, delimiter = '/', maxKeys = 1000, signal }) {
  const url = new URL(AWS_BUCKET_URL)
  url.searchParams.set('list-type', '2')
  url.searchParams.set('prefix', prefix)
  url.searchParams.set('max-keys', String(maxKeys))
  if (delimiter) url.searchParams.set('delimiter', delimiter)

  const response = await fetch(url, { signal: signal ?? AbortSignal.timeout(20_000) })
  const body = await response.text()
  if (!response.ok) {
    const sourceCode = body.match(/<Code>([^<]+)<\/Code>/)?.[1]
    const error = new Error(`NASA S3 catalog returned HTTP ${response.status}${sourceCode ? ` (${sourceCode})` : ''}.`)
    error.code = 'NASA_CATALOG_UNAVAILABLE'
    error.httpStatus = response.status
    throw error
  }
  if (!body.includes('<ListBucketResult')) {
    const error = new Error('NASA S3 catalog returned an unexpected listing response.')
    error.code = 'NASA_CATALOG_INVALID_RESPONSE'
    throw error
  }
  return parseS3Listing(body)
}

function cacheGet(key) {
  const cached = responseCache.get(key)
  if (!cached || Date.now() - cached.createdAt > DISCOVERY_TTL_MS) return null
  return cached.value
}

function cachePut(key, value) {
  responseCache.set(key, { createdAt: Date.now(), value })
  if (responseCache.size > 256) responseCache.delete(responseCache.keys().next().value)
  return value
}

async function memoized(key, load) {
  const cached = cacheGet(key)
  if (cached) return cached
  if (inflight.has(key)) return inflight.get(key)
  const promise = load().then((value) => cachePut(key, value)).finally(() => inflight.delete(key))
  inflight.set(key, promise)
  return promise
}

async function getModelDirectories({ signal } = {}) {
  return memoized('model-directories', async () => {
    const result = await fetchS3Listing({ prefix: AWS_PREFIX, delimiter: '/', signal })
    return result.commonPrefixes
      .map((prefix) => prefix.slice(AWS_PREFIX.length).replace(/\/$/, ''))
      .filter((id) => id && !id.includes('/'))
      .sort((left, right) => left.localeCompare(right))
      .map((id) => ({ id, directory: id }))
  })
}

async function getScenarioDirectories(modelDirectory, { signal } = {}) {
  return memoized(`scenarios:${modelDirectory}`, async () => {
    const prefix = `${AWS_PREFIX}${modelDirectory}/`
    const result = await fetchS3Listing({ prefix, delimiter: '/', signal })
    return result.commonPrefixes
      .map((entry) => entry.slice(prefix.length).replace(/\/$/, ''))
      .filter((id) => Object.hasOwn(SCENARIOS, id))
      .sort()
  })
}

function parseYearFiles(listing, variable) {
  const years = new Map()
  for (const object of listing.contents) {
    const filename = object.key.split('/').at(-1)
    const match = filename.match(new RegExp(`^${variable}_day_.+_(\\d{4})_v2\\.0\\.nc$`))
    if (!match) continue
    const year = Number(match[1])
    const previous = years.get(year)
    if (!previous || object.lastModified > previous.lastModified) years.set(year, object)
  }
  return years
}

async function discoverModelVariable({ modelDirectory, scenario, variable, signal }) {
  const cacheKey = `files:${modelDirectory}:${scenario}:${variable}`
  return memoized(cacheKey, async () => {
    const scenarioPrefix = `${AWS_PREFIX}${modelDirectory}/${scenario}/`
    const scenarioListing = await fetchS3Listing({ prefix: scenarioPrefix, delimiter: '/', signal })
    const ensembleMembers = scenarioListing.commonPrefixes
      .map((entry) => entry.slice(scenarioPrefix.length).replace(/\/$/, ''))
      .filter(Boolean)
      .sort()

    if (!ensembleMembers.length) return { modelDirectory, scenario, variable, status: 'scenario_unavailable', ensembleMembers: [], years: new Map() }

    const yearFiles = new Map()
    for (const member of ensembleMembers) {
      const variablePrefix = `${scenarioPrefix}${member}/${variable}/`
      const variableListing = await fetchS3Listing({ prefix: variablePrefix, delimiter: '', maxKeys: 1000, signal })
      for (const [year, object] of parseYearFiles(variableListing, variable)) {
        if (!yearFiles.has(year)) yearFiles.set(year, { ...object, member })
      }
    }

    return {
      modelDirectory,
      scenario,
      variable,
      status: yearFiles.size ? 'available' : 'variable_unavailable',
      ensembleMembers,
      years: yearFiles,
    }
  })
}

async function mapLimit(items, limit, callback) {
  const output = Array(items.length)
  let nextIndex = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      try {
        output[index] = await callback(items[index], index)
      } catch (error) {
        output[index] = { status: 'catalog_error', errorCode: error.code ?? 'NASA_CATALOG_UNAVAILABLE' }
      }
    }
  })
  await Promise.all(workers)
  return output
}

async function discoverAvailableModels({ scenario, variable, signal }) {
  if (!Object.hasOwn(SCENARIOS, scenario)) throw new Error(`Unsupported NASA scenario: ${scenario}`)
  if (!Object.hasOwn(SOURCE_VARIABLES, variable)) throw new Error(`Unsupported NASA variable: ${variable}`)
  const models = await getModelDirectories({ signal })
  const availability = await mapLimit(models, 4, async (model) => {
    const records = await discoverModelVariable({ modelDirectory: model.directory, scenario, variable, signal })
    return {
      id: model.id,
      directory: model.directory,
      ensembleMembers: records.ensembleMembers,
      status: records.status,
      availableYears: [...records.years.keys()].sort((left, right) => left - right),
      records,
    }
  })
  return {
    scenario,
    variable,
    models: availability,
    availableModels: availability.filter((model) => model.status === 'available'),
    unavailableModels: availability.filter((model) => model.status !== 'available'),
  }
}

async function getModelFile({ model, scenario, variable, year, signal }) {
  if (scenario !== 'historical' && !Object.hasOwn(SCENARIOS, scenario)) throw Object.assign(new Error(`Unsupported NASA scenario: ${scenario}`), { code: 'INVALID_SCENARIO' })
  if (!Object.hasOwn(SOURCE_VARIABLES, variable)) throw Object.assign(new Error(`Unsupported NASA variable: ${variable}`), { code: 'INVALID_VARIABLE' })
  if (!Number.isInteger(year)) throw Object.assign(new Error('NASA source year must be an integer.'), { code: 'INVALID_YEAR' })
  const models = await getModelDirectories({ signal })
  const modelRecord = models.find((entry) => entry.id === model)
  if (!modelRecord) return { status: 'model_unavailable', model }
  const discovery = await discoverModelVariable({ modelDirectory: modelRecord.directory, scenario, variable, signal })
  const object = discovery.years.get(year)
  if (!object) return { status: discovery.status === 'scenario_unavailable' ? discovery.status : 'year_or_variable_unavailable', model, scenario, variable, year, availableYears: [...discovery.years.keys()].sort((a, b) => a - b) }
  return {
    status: 'available',
    model,
    modelDirectory: modelRecord.directory,
    scenario,
    variable,
    year,
    ensembleMember: object.member,
    sourceObjectKey: object.key,
    sourceObjectSizeBytes: object.size,
    sourceLastModified: object.lastModified,
    sourceETag: object.etag,
    version: '2.0',
    threddsPath: `AMES/NEX/GDDP-CMIP6/${modelRecord.directory}/${scenario}/${object.member}/${variable}/${object.key.split('/').at(-1)}`,
  }
}

async function getScenariosForRepresentativeModel({ model = 'ACCESS-CM2', signal } = {}) {
  const models = await getModelDirectories({ signal })
  const modelRecord = models.find((entry) => entry.id === model)
  if (!modelRecord) return { model, scenarios: [], modelCount: models.length }
  const scenarios = await getScenarioDirectories(modelRecord.directory, { signal })
  return { model, scenarios, modelCount: models.length }
}

module.exports = {
  AWS_COG_BUCKET_URL,
  AWS_BUCKET_URL,
  AWS_PREFIX,
  DATASET_ID,
  DATASET_TITLE,
  FUTURE_END_YEAR,
  FUTURE_START_YEAR,
  SCENARIOS,
  SOURCE_URL,
  SOURCE_VARIABLES,
  THREDDS_GRID_URL,
  discoverAvailableModels,
  fetchS3Listing,
  getModelDirectories,
  getModelFile,
  getScenarioDirectories,
  getScenariosForRepresentativeModel,
  getPublicObjectMetadata,
  downloadPublicObject,
  objectUrl,
  parseS3Listing,
}
