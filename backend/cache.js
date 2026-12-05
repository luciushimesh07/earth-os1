const MAX_CACHE_ENTRIES = 256

function cacheSet(cache, key, data) {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, { data, timestamp: Date.now() })

  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) break
    cache.delete(oldestKey)
  }
}

module.exports = { cacheSet }
