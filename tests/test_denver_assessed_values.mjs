import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const ID = '0123456789012'
const LAYER = 'https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/ArcGIS/rest/services/ODC_PROP_PARCELS_A/FeatureServer/245'
// An invented house worth $400,000, assessed with the 2026 residential formula.
const PARCEL = {
  SCHEDNUM: ID, MAPNUM: '01234', BLKNUM: '56', PARCELNUM: '789', APPENDAGE: '012', D_CLASS_CN: 'SFR Grade C', TOT_UNITS: 1,
  SITUS_ADDRESS_LINE1: '100 N SAMPLE ST', SITUS_ADDR_NBR: '100', SITUS_STR_NAME_PRE_DIR: 'N', SITUS_STR_NAME: 'SAMPLE', SITUS_STR_NAME_POST_TYPE: 'ST',
  SITUS_CITY: 'DENVER', SITUS_STATE: 'CO', SITUS_ZIP: '80200-1234', LEGAL_DESC: 'L 1 BLK 2 SAMPLE ESTATES', RES_ORIG_YEAR_BUILT: 2001, LAND_AREA: 1000, RES_ABOVE_GRADE_AREA: 1200,
  APPRAISED_LAND_VALUE: 100000, APPRAISED_IMP_VALUE: 300000, APPRAISED_TOTAL_VALUE: 400000,
  ASSESSED_LAND_VALUE_LOCAL: 6120, ASSESSED_BLDG_VALUE_LOCAL: 18360, ASSESSED_TOTAL_VALUE_LOCAL: 24480, EXEMPT_AMT_LOCAL: 0, TAXABLE_AMT_LOCAL: 24480,
  ASSESSED_LAND_VALUE_SCH: 7050, ASSESSED_BLDG_VALUE_SCH: 21150, ASSESSED_TOTAL_VALUE_SCH: 28200, EXEMPT_AMT_SCH: 0, TAXABLE_AMT_SCH: 28200,
  SALE_DATE: Date.UTC(2020, 0, 2), SALE_MONTHDAY: '0102', SALE_YEAR: '2020', SALE_PRICE: 350000, RECEPTION_NUM: '2020000001', ASAL_INSTR: 'WD',
}
const get = (url, query) => ({ method: 'GET', url, multiValueQueryString: query })
const run = (group, change, publication = { id: 245, editingInfo: { dataLastEditDate: Date.UTC(2026, 5, 1) } }) => runHandler('CO/Denver/transforms/' + group, {
  parcel: { request: get(LAYER + '/query', { where: ["SCHEDNUM='" + ID + "'"], outFields: ['*'], returnGeometry: ['true'], outSR: ['4326'], f: ['json'] }),
    body: { spatialReference: { wkid: 4326 }, features: [{ attributes: { ...PARCEL, ...change }, geometry: { rings: [[[-105, 39], [-105, 39.001], [-104.999, 39.001], [-104.999, 39], [-105, 39]]] } }] } },
  receptions: { request: get(LAYER + '/query', { where: ["RECEPTION_NUM='2020000001'"], returnCountOnly: ['true'], f: ['json'] }), body: { count: 1 } },
  publication: { request: get(LAYER, { f: ['json'] }), body: publication },
})

const failed = /Cannot establish assessment year and bases/
// What the county prints for a land and a building value, with both parts rounded to $10.
const values = (land, building, [localLand, localBuilding], [schoolLand, schoolBuilding]) => ({
  APPRAISED_LAND_VALUE: land, APPRAISED_IMP_VALUE: building, APPRAISED_TOTAL_VALUE: land + building,
  ASSESSED_LAND_VALUE_LOCAL: localLand, ASSESSED_BLDG_VALUE_LOCAL: localBuilding, ASSESSED_TOTAL_VALUE_LOCAL: localLand + localBuilding, TAXABLE_AMT_LOCAL: localLand + localBuilding,
  ASSESSED_LAND_VALUE_SCH: schoolLand, ASSESSED_BLDG_VALUE_SCH: schoolBuilding, ASSESSED_TOTAL_VALUE_SCH: schoolLand + schoolBuilding, TAXABLE_AMT_SCH: schoolLand + schoolBuilding,
})
const none = Object.fromEntries(['LOCAL', 'SCH'].flatMap(b => ['ASSESSED_LAND_VALUE_', 'ASSESSED_BLDG_VALUE_', 'ASSESSED_TOTAL_VALUE_', 'EXEMPT_AMT_', 'TAXABLE_AMT_'].map(n => [n + b, null])))

for (const group of ['county_services1', 'tax_services1'])
  test('Denver ' + group + ': the reduction leaves a building of $1,000 as it is', async () => {
    const tax = async change => {
      const { tax: t } = (await run(group, change)).files
      return [t.tax_year, t.property_building_amount, t.property_assessed_value_amount, t.school_taxable_value_amount]
    }
    assert.deepEqual(await tax({}), [2026, 300000, 24480, 28200])
    // $480,000 x 6.12% is $29,376 and $1,000 x 6.8% is $68.
    assert.deepEqual(await tax(values(480000, 1000, [29380, 70], [33840, 70])), [2026, 1000, 29450, 33910])
    // Above $700,000 the reduction is $70,000.
    assert.deepEqual(await tax(values(899000, 1000, [56380, 70], [63380, 70])), [2026, 1000, 56450, 63450])
    // A building of $1,100 is reduced to $1,000 and not to $990: $29,444 is expected.
    assert.deepEqual(await tax(values(480000, 1100, [29367, 70], [33840, 80])), [2026, 1100, 29437, 33920])
    // A building of $2,000 is reduced to $1,800.
    assert.deepEqual(await tax(values(480000, 2000, [29380, 120], [33840, 140])), [2026, 2000, 29500, 33980])
    // The same rule for land, and a part under $1,000 is not raised to it.
    assert.deepEqual(await tax(values(1000, 480000, [70, 29380], [70, 33840])), [2026, 480000, 29450, 33910])
    assert.deepEqual(await tax(values(480000, 0, [29380, 0], [33840, 0])), [2026, 0, 29380, 33840])
    // $900 x 6.8% is $61.20. The total may be $10 off: $29,437.20 is expected here.
    assert.deepEqual(await tax(values(480000, 900, [29380, 60], [33840, 60])), [2026, 900, 29440, 33900])
    assert.deepEqual(await tax(values(480000, 900, [29387, 60], [33840, 60])), [2026, 900, 29447, 33900])
    for (const local of [29367, 29388]) await assert.rejects(run(group, values(480000, 900, [local, 60], [33840, 60])), failed, String(local))
    for (const change of [
      values(480000, 1000, [29400, 70], [33840, 70]), values(480000, 1000, [29350, 70], [33840, 70]), values(480000, 1000, [29380, 70], [33860, 70]),
      values(480000, 0, [29390, 0], [33840, 0]), values(400000, 100000, [24480, 6140], [28200, 7050]), values(480000, 1000, [30000, 60], [33840, 70]),
      { ...values(480000, 1000, [29380, 70], [33840, 70]), APPRAISED_TOTAL_VALUE: 481100 },
    ]) await assert.rejects(run(group, change), failed, JSON.stringify(change))
  })

test('Denver: a home without assessed values has a County record and no tax', async () => {
  const { files, links } = await run('county_services1', none)
  assert.deepEqual([files.tax, files.property.parcel_identifier, files.normalized_address.street_name], [undefined, ID, 'SAMPLE'])
  assert.equal(links.includes('source_http_request_publication > document_publication'), true)
  await assert.rejects(run('tax_services1', none), failed)
  // The saved pages are still checked.
  const edited = year => ({ id: 245, editingInfo: { dataLastEditDate: Date.UTC(year, 5, 1) } })
  for (const change of [none, {}]) for (const page of [{ error: { code: 500 } }, { ...edited(2026), error: { code: 500 } }, { ...edited(2026), id: 1 }, edited(2025), edited(2027), { id: 245 }])
    for (const group of ['county_services1', 'tax_services1']) await assert.rejects(run(group, change, page), failed, JSON.stringify(page))
  await assert.rejects(run('county_services1', none, 'busy'), SyntaxError)
  for (const change of [{ APPRAISED_TOTAL_VALUE: 400100 }, { APPRAISED_LAND_VALUE: null }]) await assert.rejects(run('county_services1', { ...none, ...change }), failed, JSON.stringify(change))
  // One value left, or a zero, is not a missing assessment.
  for (const name of Object.keys(none)) for (const value of [0, 100, undefined])
    await assert.rejects(run('county_services1', { ...none, [name]: value }), failed, name + ' ' + value)
})
