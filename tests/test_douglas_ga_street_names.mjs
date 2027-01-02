import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const ID = '01234567890'
const URL_ = 'https://services.arcgis.com/S5A11uZvQ48OH97O/arcgis/rest/services/Parcels_County/FeatureServer/0/query'
// An invented home on Sample's Dr.
const HOME = {
  PIN: ID, LL_DIST_SE: ID.slice(0, 7), PARCEL: ID.slice(7), STATUS: 'ACTIVE', PIN_WG: ID, HOUSENUM: '100', PREDIR: ' ', PRETYPE: ' ', NAME: "SAMPLE'S",
  SUFTYPE: 'DR', SUFDIR: ' ', UNIT: ' ', UNITNUM: ' ', OTHER: ' ', CITY: 'DOUGLASVILLE', STATE: 'GA', ZIPCODE: '30134',
  DEED_DATE: 'Sep 29 2017', SALEPRICE: 170000, ACREAGE_GI: 0.2,
}
const ring = [[-84.7, 33.7], [-84.7, 33.701], [-84.699, 33.701], [-84.699, 33.7], [-84.7, 33.7]]
const run = (group, change) => {
  const a = { ...HOME, ...change }
  a.ADDRESS ??= [a.HOUSENUM, a.PREDIR, a.PRETYPE, a.NAME, a.SUFTYPE, a.SUFDIR].map(x => x.trim()).filter(Boolean).join(' ')
  return runHandler('GA/Douglas/transforms/' + group, {
    parcel: { request: { method: 'GET', url: URL_, multiValueQueryString: { where: ["PIN='" + ID + "'"] } },
      body: { spatialReference: { wkid: 4326 }, features: [{ attributes: a, geometry: { rings: [ring] } }] } },
  })
}

for (const group of ['county_services', 'sales_history_services']) {
  const street = async change => {
    const { files: { normalized_address: a }, mapped } = await run(group, change)
    const from = field => mapped.filter(m => m.entity === 'normalized_address' && m.field === field).map(m => m.selector.at(-1))
    return [a.street_pre_directional_text, a.street_name, a.street_suffix_type, from('street_pre_directional_text'), from('street_name')]
  }

  test('Douglas GA ' + group + ': a possessive street name is written without its apostrophe', async () => {
    assert.deepEqual(await street(), [null, 'SAMPLES', 'Dr', [], ['NAME']])
    assert.deepEqual(await street({ NAME: "SAMPLE'S NEST" }), [null, 'SAMPLES NEST', 'Dr', [], ['NAME']])
    assert.deepEqual(await street({ NAME: "ST SAMPLE'S" }), [null, 'ST SAMPLES', 'Dr', [], ['NAME']])
    assert.deepEqual(await street({ NAME: "ANN O'SAMPLE" }), [null, "ANN O'SAMPLE", 'Dr', [], ['NAME']])
  })

  test('Douglas GA ' + group + ': a direction in the type column is the direction', async () => {
    assert.deepEqual(await street({ PRETYPE: 'S', NAME: 'SAMPLE' }), ['S', 'SAMPLE', 'Dr', ['PRETYPE'], ['NAME']])
    assert.deepEqual(await street({ PREDIR: 'N', NAME: 'SAMPLE' }), ['N', 'SAMPLE', 'Dr', ['PREDIR'], ['NAME']])
    assert.deepEqual(await street({ PRETYPE: 'OLD', NAME: 'SAMPLE' }), [null, 'OLD SAMPLE', 'Dr', [], ['PRETYPE', 'NAME']])
    // Two directions: nothing is moved.
    assert.deepEqual(await street({ PREDIR: 'N', PRETYPE: 'N', NAME: 'SAMPLE' }), ['N', 'N SAMPLE', 'Dr', ['PREDIR'], ['PRETYPE', 'NAME']])
    assert.deepEqual(await street({ PREDIR: 'N', PRETYPE: 'S', NAME: 'SAMPLE' }), ['N', 'S SAMPLE', 'Dr', ['PREDIR'], ['PRETYPE', 'NAME']])
  })

  test('Douglas GA ' + group + ': an address that differs from its parts is still refused', async () => {
    const refused = async change => (await run(group, change).catch(() => ({ kind: 'refused' }))).kind !== 'completed'
    assert.equal(await refused(), false)
    assert.equal(await refused({ ADDRESS: '100 SAMPLES DR' }), true)
    assert.equal(await refused({ NAME: "UNKNOWN'S" }), true)
    assert.equal(await refused({ PRETYPE: 'S', NAME: 'UNKNOWN' }), true)
    assert.equal(await refused({ PRETYPE: 'N', NAME: 'A' }), true)
  })
}
