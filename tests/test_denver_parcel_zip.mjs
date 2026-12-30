import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const ID = '0123456789012'
const LAYER = 'https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/ArcGIS/rest/services/ODC_PROP_PARCELS_A/FeatureServer/245'
// An invented rowhouse worth $400,000, assessed with the 2026 residential formula.
const PARCEL = {
  SCHEDNUM: ID, MAPNUM: '01234', BLKNUM: '56', PARCELNUM: '789', APPENDAGE: '012', D_CLASS_CN: 'RESIDENTIAL-ROWHOUSE', TOT_UNITS: 1,
  SITUS_ADDRESS_LINE1: '100 N SAMPLE ST', SITUS_ADDR_NBR: '100', SITUS_STR_NAME_PRE_DIR: 'N', SITUS_STR_NAME: 'SAMPLE', SITUS_STR_NAME_POST_TYPE: 'ST',
  SITUS_CITY: 'DENVER', SITUS_STATE: 'CO', SITUS_ZIP: '80200-1234', LEGAL_DESC: 'L 1 BLK 2 SAMPLE ESTATES', RES_ORIG_YEAR_BUILT: 2001, LAND_AREA: 1000, RES_ABOVE_GRADE_AREA: 1200,
  APPRAISED_LAND_VALUE: 100000, APPRAISED_IMP_VALUE: 300000, APPRAISED_TOTAL_VALUE: 400000,
  ASSESSED_LAND_VALUE_LOCAL: 6120, ASSESSED_BLDG_VALUE_LOCAL: 18360, ASSESSED_TOTAL_VALUE_LOCAL: 24480, EXEMPT_AMT_LOCAL: 0, TAXABLE_AMT_LOCAL: 24480,
  ASSESSED_LAND_VALUE_SCH: 7050, ASSESSED_BLDG_VALUE_SCH: 21150, ASSESSED_TOTAL_VALUE_SCH: 28200, EXEMPT_AMT_SCH: 0, TAXABLE_AMT_SCH: 28200,
  SALE_DATE: Date.UTC(2020, 0, 2), SALE_MONTHDAY: '0102', SALE_YEAR: '2020', SALE_PRICE: 350000, RECEPTION_NUM: '2020000001', ASAL_INSTR: 'WD',
}
const get = (url, query) => ({ method: 'GET', url, multiValueQueryString: query })
const run = (group, change) => runHandler('CO/Denver/transforms/' + group, {
  parcel: { request: get(LAYER + '/query', { where: ["SCHEDNUM='" + ID + "'"], outFields: ['*'], returnGeometry: ['true'], outSR: ['4326'], f: ['json'] }),
    body: { spatialReference: { wkid: 4326 }, features: [{ attributes: { ...PARCEL, ...change }, geometry: { rings: [[[-105, 39], [-105, 39.001], [-104.999, 39.001], [-104.999, 39], [-105, 39]]] } }] } },
  receptions: { request: get(LAYER + '/query', { where: ["RECEPTION_NUM='2020000001'"], returnCountOnly: ['true'], f: ['json'] }), body: { count: 1 } },
  publication: { request: get(LAYER, { f: ['json'] }), body: { id: 245, editingInfo: { dataLastEditDate: Date.UTC(2026, 5, 1) } } },
})

for (const group of ['county_services1', 'sales_history_services1', 'tax_services1'])
  test('Denver ' + group + ': an empty ZIP is left out, a broken one is refused', async () => {
    const zip = a => [a.postal_code, a.plus_four_postal_code, a.street_number, a.street_name, a.city_name]
    assert.deepEqual(zip((await run(group)).files.normalized_address), ['80200', '1234', '100', 'SAMPLE', 'DENVER'])
    for (const empty of [null, '', ' ']) assert.deepEqual(zip((await run(group, { SITUS_ZIP: empty })).files.normalized_address), [null, null, '100', 'SAMPLE', 'DENVER'])
    for (const change of [{ SITUS_ZIP: '00000' }, { SITUS_ZIP: '802' }, { SITUS_ZIP: 'UNKNOWN' }, { SITUS_ZIP: null, SITUS_CITY: null }, { SITUS_ZIP: null, SITUS_ADDR_NBR: '0' }])
      await assert.rejects(run(group, change), /Incomplete Denver situs/, JSON.stringify(change))
  })
