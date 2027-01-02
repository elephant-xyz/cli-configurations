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
    for (const cut of ['80200-1', '80200-12', '80200-123']) assert.deepEqual(zip((await run(group, { SITUS_ZIP: cut })).files.normalized_address), ['80200', null, '100', 'SAMPLE', 'DENVER'])
    for (const change of [{ SITUS_ZIP: '00000' }, { SITUS_ZIP: '00000-12' }, { SITUS_ZIP: '80200-' }, { SITUS_ZIP: '80200-12345' }, { SITUS_ZIP: '802' }, { SITUS_ZIP: 'UNKNOWN' }, { SITUS_ZIP: 'CO 802' }, { SITUS_ZIP: 'AZ' }, { SITUS_ZIP: null, SITUS_ADDR_NBR: '0' }])
      await assert.rejects(run(group, change), /Incomplete Denver situs/, JSON.stringify(change))
  })

for (const group of ['county_services1', 'sales_history_services1', 'tax_services1'])
  test('Denver ' + group + ': an empty city or state is left out, a unit without a number is kept', async () => {
    const read = async change => {
      const { files: { normalized_address: a }, mapped } = await run(group, change)
      const from = field => mapped.filter(m => m.entity === 'normalized_address' && m.field === field).map(m => m.selector.at(-1))
      return [a.city_name, a.state_code, a.postal_code, a.unit_identifier, from('city_name'), from('unit_identifier')]
    }
    const plain = ['DENVER', 'CO', '80200', null, ['SITUS_CITY'], []]
    assert.deepEqual(await read(), plain)
    for (const empty of [null, '', ' ']) {
      assert.deepEqual(await read({ SITUS_CITY: empty }), [null, 'CO', '80200', null, [], []])
      assert.deepEqual(await read({ SITUS_STATE: empty }), plain)
    }
    assert.deepEqual(await read({ SITUS_CITY: 'DENVE' }), plain)
    for (const zip of ['CO', 'CO 80-11']) assert.deepEqual(await read({ SITUS_ZIP: zip }), ['DENVER', 'CO', null, null, ['SITUS_CITY'], []])
    for (const word of ['REAR', 'Rear', 'UPPER', 'LOWER', 'GAR', 'PRK'])
      assert.deepEqual(await read({ SITUS_ADDRESS_LINE1: '100 N SAMPLE ST ' + word, SITUS_UNIT_TYPE: word }), ['DENVER', 'CO', '80200', word, ['SITUS_CITY'], ['SITUS_UNIT_TYPE']])
    assert.deepEqual(await read({ SITUS_ADDRESS_LINE1: '100 N SAMPLE ST UNIT 5', SITUS_UNIT_TYPE: 'UNIT', SITUS_UNIT_IDENT: '5' }), ['DENVER', 'CO', '80200', '5', ['SITUS_CITY'], ['SITUS_UNIT_IDENT']])
    for (const word of ['UNIT', 'STE', '#', 'MS'])
      await assert.rejects(run(group, { SITUS_ADDRESS_LINE1: '100 N SAMPLE ST ' + word, SITUS_UNIT_TYPE: word }), /Incomplete Denver situs/, word)
    for (const change of [{ SITUS_CITY: 'DENV' }, { SITUS_CITY: 'SAMPLEVILLE' }, { SITUS_STATE: 'AZ' }, { SITUS_CITY: null, SITUS_ADDR_NBR: null }])
      await assert.rejects(run(group, change), /Incomplete Denver situs/, JSON.stringify(change))
  })

test('Denver county_services1: the owner is linked to the parcel address only when both are the same', async () => {
  const owner = { OWNER_NAME: 'SAMPLE HOLDINGS LLC', OWNER_ADDRESS_LINE1: '100 N SAMPLE ST', OWNER_CITY: 'DENVER', OWNER_STATE: 'CO', OWNER_ZIP: '80200-1234' }
  const rear = { SITUS_ADDRESS_LINE1: '100 N SAMPLE ST REAR', SITUS_UNIT_TYPE: 'REAR' }
  for (const [change, own] of [
    [{}, null],
    [{ SITUS_CITY: 'DENVE' }, null],
    [{ ...rear, OWNER_ADDRESS_LINE1: '100 N SAMPLE ST REAR' }, null],
    [{ SITUS_CITY: null }, ['DENVER', '80200', '1234', null]],
    [{ SITUS_ZIP: '80200-12' }, ['DENVER', '80200', '1234', null]],
    [rear, ['DENVER', '80200', '1234', null]],
  ]) {
    const { files: { normalized_address_mailing: a }, links } = await run('county_services1', { ...owner, ...change })
    assert.deepEqual(a ? [a.city_name, a.postal_code, a.plus_four_postal_code, a.unit_identifier] : null, own, JSON.stringify(change))
    assert.ok(links.includes('company > ' + (own ? 'normalized_address_mailing' : 'normalized_address')), JSON.stringify(links))
  }
})
