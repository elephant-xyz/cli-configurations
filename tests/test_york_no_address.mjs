// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { assemble } from '../states/SC/York/assemblers/no_address/handler.js'
import { runHandler } from './run_handler.mjs'

const service = 'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/'
const KEYS = {
  Parcels: 'AprAccNum', PropMain: 'PropertyID', Ownership: 'PropertyID', Land: 'PropertyID', Buildings: 'PropertyID',
  BuildingSketchArea: 'Propertyid', Sfyi: 'PropertyID', DeedHistory: 'propertyid',
}
const parcel = (AprAccNum, TAXMAPID, more) => ({
  AprAccNum, TAXMAPID, ParcelID: TAXMAPID, PropertyAddress: ' ', LegalDescription: 'LOT 5', LandUseDesc: 'RESIDENTIAL VACANT', LotNumber: '5', AprTotVal: 10, ...more,
})
// The captures of a download. Each table is a list of pages; a page that is cut inside an account is followed
// by one that starts with that account again.
function download(tables) {
  return Object.entries(KEYS).flatMap(([table, key]) => {
    const url = service + (table === 'Parcels' ? table : 'Patriot_YCGIS_' + table) + '/FeatureServer/0/query'
    const pages = tables[table] ?? [[]]
    const capture = (name, where, json) => ({
      name: table.toLowerCase() + '-' + name, json,
      request: { method: 'GET', url, multiValueQueryString: { where: [where], outFields: ['*'], orderByFields: [key + ' ASC,OBJECTID ASC'] } },
    })
    return [
      capture('count', key + ' > 0', { count: 0 }),
      ...pages.map((rows, i) => capture(i + 1, key + ' > 0' + (i ? ` AND ${key} >= ${rows[0][key]}` : ''), {
        features: rows.map((attributes) => ({ attributes, ...(table === 'Parcels' ? { geometry: { rings: [[[1, 2]], [[3, 4]]] } } : {}) })),
      })),
    ]
  })
}
// The numbers of a supervised run are not compared with the pinned list.
async function join(tables, params = { verification_ids: ['9990000001'] }, records = []) {
  await assemble({
    sources: { patriot_no_address: [{ captures: download(tables) }] }, params,
    tools: { readText: (capture) => JSON.stringify(capture.json) }, emit: async (record) => { records.push(record) },
  })
  return records
}
const keys = (records) => records.map((r) => r.record_key)
const accounts = (records) => records.map((r) => r.captures[0].json.features[0].attributes.AprAccNum)

test('only parcels that were left out for their blank address are joined', async () => {
  const records = await join({ Parcels: [[
    parcel(1, '9990000001'), parcel(2, '9990000002', { PropertyAddress: null }),
    parcel(3, '9990000003', { PropertyAddress: '12 MAPLE DR' }),
    parcel(4, '9990000004-001'), parcel(5, '0000000000'), parcel(6, null), // homes and hangars
    parcel(7, '9990000007', { ParcelID: '9990000008' }),
    parcel(9, '9990000009'), parcel(9, '9990000010'), // one account for two parcels
    parcel(11, '9990000011'),
  ]], PropMain: [[{ PropertyID: 1, ParcelID: '9990000001' }, { PropertyID: 11, ParcelID: '9990000012' }]] })
  assert.deepEqual(keys(records), ['9990000001', '9990000002'])
})

test('a repeated parcel is joined once, from its one row with a value', async () => {
  const twice = (...rows) => join({ Parcels: [[...rows, parcel(9, '9990000009')]] })
  assert.deepEqual(accounts(await twice(parcel(1, '9990000001', { AprTotVal: null }), parcel(2, '9990000001'))), [2, 9])
  assert.deepEqual(accounts(await twice(parcel(1, '9990000001'), parcel(2, '9990000001'))), [9])
  assert.deepEqual(accounts(await twice(parcel(1, '9990000001', { AprTotVal: null }), parcel(2, '9990000001', { PropertyAddress: '12 MAPLE DR' }))), [9])
})

test('other parcels than the verified ones stop the join before its first record', async () => {
  const digest = createHash('sha256').update('9990000001\n9990000002').digest('hex')
  const records = []
  await assert.rejects(join({ Parcels: [[parcel(1, '9990000002'), parcel(2, '9990000001')]] }, {}, records), new RegExp('2 parcels.*' + digest))
  assert.deepEqual(records, [])
})

test('a record has all rows of its account, also those from the next page', async () => {
  const deed = (propertyid, OBJECTID) => ({ propertyid, OBJECTID, SaleDate: 1652832000000 + OBJECTID, SalePrice: 10, Book: '1', Page: String(OBJECTID) })
  const [one, two] = await join({
    Parcels: [[parcel(1, '9990000001'), parcel(2, '9990000002')]],
    PropMain: [[{ PropertyID: 1, ParcelID: '9990000001' }], [{ PropertyID: 2, ParcelID: '9990000002' }]],
    DeedHistory: [[deed(1, 1), deed(2, 2)], [deed(2, 2), deed(2, 3), deed(4, 4)]],
  })
  const deeds = (record) => record.captures.find((c) => c.name === 'deedhistory')
  assert.deepEqual(deeds(one).json.features.map((f) => f.attributes.OBJECTID), [1])
  assert.deepEqual(deeds(two).json.features.map((f) => f.attributes.OBJECTID), [2, 3])
  assert.deepEqual([deeds(one), deeds(two)].map((c) => [c.provenance.from.name, c.provenance.row]), [['deedhistory-1', 0], ['deedhistory-2', 0]])
  const captures = Object.fromEntries(two.captures.map((c) => [c.name, { request: c.provenance.from.request, body: c.json }]))
  for (const group of ['county', 'sales_history']) {
    const { files } = await runHandler('SC/York/transforms/' + group + '_services1_no_address', captures, { parcel: two.parcel })
    assert.equal(files.property.parcel_identifier, '9990000002')
    assert.deepEqual([files.normalized_address.street_name, files.normalized_address.street_number], [null, null])
  }
})

// The CLI gives a handler no file but its own, so these are copies.
test('the parcels are asked for and read like all others', () => {
  const read = (path) => readFileSync(new URL('../states/SC/York/' + path + '/handler.js', import.meta.url), 'utf8')
  assert.equal(read('sources/patriot_no_address/prepare'), read('sources/patriot_pages/prepare').replace("'patriot_pages'", "'patriot_no_address'"))
  for (const id of ['county_services1', 'sales_history_services1']) assert.equal(read('transforms/' + id + '_no_address'), read('transforms/' + id))
})
