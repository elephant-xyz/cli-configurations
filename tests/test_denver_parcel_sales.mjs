import test from 'node:test'
import assert from 'node:assert/strict'
import { fetch } from '../states/CO/Denver/sources/services1/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const ID = '0123456789012'
const LAYER = 'https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/ArcGIS/rest/services/ODC_PROP_PARCELS_A/FeatureServer/245'
// An invented vacant parcel.
const PARCEL = {
  SCHEDNUM: ID, MAPNUM: '01234', BLKNUM: '56', PARCELNUM: '789', APPENDAGE: '012', D_CLASS_CN: 'VACANT LAND',
  SITUS_ADDRESS_LINE1: '100 N SAMPLE ST', SITUS_ADDR_NBR: '100', SITUS_STR_NAME_PRE_DIR: 'N', SITUS_STR_NAME: 'SAMPLE', SITUS_STR_NAME_POST_TYPE: 'ST',
  SITUS_CITY: 'DENVER', SITUS_STATE: 'CO', SITUS_ZIP: '80200-1234', LEGAL_DESC: 'L 1 BLK 2 SAMPLE ESTATES', LAND_AREA: 1000, ASAL_INSTR: 'WD: WARRANTY',
}
// What the county prints for a sale on one day.
const sale = (day, RECEPTION_NUM, SALE_PRICE = 100000) =>
  ({ SALE_DATE: Date.parse(day), SALE_YEAR: Number(day.slice(0, 4)), SALE_MONTHDAY: day.slice(5, 7) + day.slice(8), SALE_PRICE, RECEPTION_NUM })
const get = (url, query) => ({ method: 'GET', url, multiValueQueryString: query })
const parcel = change => ({ spatialReference: { wkid: 4326 }, features: [{ attributes: { ...PARCEL, ...change } }] })
const run = (group, change, count = 1) => runHandler('CO/Denver/transforms/' + group, {
  parcel: { request: get(LAYER + '/query', { where: ["SCHEDNUM='" + ID + "'"], outFields: ['*'], returnGeometry: ['true'], outSR: ['4326'], f: ['json'] }), body: parcel(change) },
  receptions: { request: get(LAYER + '/query', { where: ["RECEPTION_NUM='" + change.RECEPTION_NUM + "'"], returnCountOnly: ['true'], f: ['json'] }), body: { count } },
})
const written = ({ files: { sales_history: s, deed: d } }) => [s.ownership_transfer_date, s.purchase_price_amount, d?.instrument_number]

for (const [group, number] of [['county_services1', n => n], ['sales_history_services1', () => undefined]]) {
  test('Denver ' + group + ': a recording number may start with JT', async () => {
    assert.deepEqual(written(await run(group, sale('1998-09-08', 'JT00123456'))), ['1998-09-08', 100000, number('JT00123456')])
    // The price is left out when other parcels have the same number.
    assert.deepEqual(written(await run(group, sale('1998-09-08', 'JT00123456'), 2)), ['1998-09-08', undefined, number('JT00123456')])
    assert.deepEqual(written(await run(group, sale('1998-09-08', '0000123456'))), ['1998-09-08', 100000, number('0000123456')])
  })
  test('Denver ' + group + ': a sale may be older than 1970', async () => {
    assert.deepEqual(written(await run(group, sale('1902-03-04', '1902000001'))), ['1902-03-04', 100000, number('1902000001')])
    assert.deepEqual(written(await run(group, sale('1969-12-30', '1969000001', 0))), ['1969-12-30', undefined, number('1969000001')])
  })
  test('Denver ' + group + ': an empty date or number is refused', async () => {
    for (const change of [
      sale('1970-01-01', '1970000001'), sale('1969-12-31', '2020000001'), sale('1998-09-08', '0000000000'), sale('1998-09-08', 'JT00000000'), sale('1998-09-08', 'JT'), sale('1998-09-08', 'XX00123456'),
      sale('1998-09-08', '00JT123456'), sale('1998-09-08', 'JT00123456A'), sale('1998-09-08', null), { ...sale('1969-12-30', '1969000001'), SALE_DATE: -0.5 },
    ]) await assert.rejects(run(group, change), /Invalid parcel sale/, JSON.stringify(change))
    await assert.rejects(run(group, { ...sale('1969-12-30', '1969000001'), SALE_YEAR: 1970 }), /Conflicting parcel sale dates/)
  })
}

test('Denver download: a recording number may start with JT', async () => {
  const load = async change => {
    const saved = [], asked = []
    const request = async r => {
      asked.push(r.multiValueQueryString.where[0])
      return { status: 200, json: () => asked.length === 1 ? parcel(change) : { count: 1 } }
    }
    await fetch({ input: { parcel_id: ID }, params: {}, tools: { http: { request }, capture: { save: async name => { saved.push(name) } } } })
    return [saved, asked[1]]
  }
  for (const number of ['JT00123456', '0000123456'])
    assert.deepEqual(await load(sale('1998-09-08', number)), [['parcel', 'receptions'], "RECEPTION_NUM='" + number + "'"])
  for (const number of ['0000000000', 'JT00000000', 'JT', 'XX00123456', 'JT00123456A', "JT1' OR '1'='1", null])
    await assert.rejects(load(sale('1998-09-08', number)), /Missing sale reception/, String(number))
})
