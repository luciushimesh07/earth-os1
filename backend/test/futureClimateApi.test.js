const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const routes = require('../routes/future')
const { ncssUrl } = require('../services/futureClimatePipeline')

test('NCSS requests target the canonical NASA v2 THREDDS path without duplicating directories', () => {
  const url = ncssUrl({ threddsPath: 'AMES/NEX/GDDP-CMIP6/ACCESS-CM2/ssp245/r1i1p1f1/tas/tas_day_ACCESS-CM2_ssp245_r1i1p1f1_gn_2050_v2.0.nc', variable: 'tas' }, { north: 15, south: 14.75, east: 74, west: 73.75 }, 2050, 2050)
  assert.equal(url.origin, 'https://ds.nccs.nasa.gov')
  assert.equal(url.pathname, '/thredds/ncss/grid/AMES/NEX/GDDP-CMIP6/ACCESS-CM2/ssp245/r1i1p1f1/tas/tas_day_ACCESS-CM2_ssp245_r1i1p1f1_gn_2050_v2.0.nc')
  assert.equal(url.searchParams.get('time_start'), '2050-01-01T00:00:00Z')
  assert.equal(url.searchParams.get('time_end'), '2050-12-31T23:59:59Z')
})

async function withServer(run) {
  const app = express()
  app.use('/api/future', routes)
  const server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const address = server.address()
  try { await run(`http://127.0.0.1:${address.port}/api/future`) }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) }
}

test('temperature API returns structured validation errors for invalid source choices', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/temperature?scenario=ssp999&year=2050&model=ACCESS-CM2&latitude=10&longitude=70`)
    const body = await response.json()
    assert.equal(response.status, 400)
    assert.equal(body.status, 'unavailable')
    assert.equal(body.error.code, 'INVALID_SCENARIO')
    assert.equal(body.metadata, null)
  })
})

test('precipitation API rejects missing coordinates without contacting NASA', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/precipitation?scenario=ssp245&year=2050&model=ACCESS-CM2`)
    const body = await response.json()
    assert.equal(response.status, 400)
    assert.equal(body.error.code, 'INVALID_REGION')
  })
})

test('projection endpoints reject invalid years, model omission and oversized regions', async () => {
  await withServer(async (base) => {
    const invalidYear = await fetch(`${base}/temperature?scenario=ssp245&year=2101&model=ACCESS-CM2&latitude=10&longitude=70`)
    assert.equal((await invalidYear.json()).error.code, 'INVALID_YEAR')
    const absentModel = await fetch(`${base}/temperature?scenario=ssp245&year=2050&latitude=10&longitude=70`)
    assert.equal((await absentModel.json()).error.code, 'INVALID_MODEL')
    const largeArea = await fetch(`${base}/temperature?scenario=ssp245&year=2050&model=ACCESS-CM2&north=12&south=10&east=70&west=69`)
    assert.equal((await largeArea.json()).error.code, 'REGION_TOO_LARGE')
  })
})
