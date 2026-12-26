// All parcels, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const id = '001-01001000'
const parcel = { parcel_identifier: id }
const shown = ({ files: { normalized_address: a } }) =>
  [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]
const none = [null, null, null, null, null, null]

const layer = 'https://services1.arcgis.com/W8nsWsU3ZKxVPuk7/arcgis/rest/services/HenryCountyParcels/FeatureServer/0/query'
const query = Object.fromEntries(Object.entries({
  f: 'json', where: '1=1', outFields: '*', orderByFields: 'OBJECTID ASC', resultType: 'standard',
  resultRecordCount: '2000', returnGeometry: 'true', geometryPrecision: '7', outSR: '4326',
}).map(([k, v]) => [k, [v]]))
const county = (STREET_NUM, STREET_NAME, STREET_TYPE, more = {}) => runHandler('GA/Henry/transforms/county_bulk', {
  county: {
    request: { method: 'GET', url: layer, multiValueQueryString: query },
    body: { spatialReference: { wkid: 4326 }, features: [{ attributes: {
      OBJECTID: 1, PARCEL_ID: id, STREET_NUM, STREET_NAME, STREET_TYPE, Shape__Area: 43560,
      STREET_ADDRESS: [STREET_NUM, STREET_NAME, STREET_TYPE].filter(Boolean).join(' '), ...more } }] },
  },
}, { parcel, captures: { request_identifier: id } })

test('a parcel without a full street is written with what the county states', async () => {
  for (const [parts, expected] of [
    [['100', 'MAPLE', 'ST'], ['100', null, 'MAPLE', 'St', null, null]],
    [['0', 'MAPLE', 'ST'], [null, null, 'MAPLE', 'St', null, null]],
    [['0', '', ''], none],
    [['', null, null], none],
    [['0', 'MAPLE', ''], [null, null, 'MAPLE', null, null, null]],
    [['100', '', 'PL'], ['100', null, null, 'Pl', null, null]],
    [['100', '', ''], ['100', null, null, null, null, null]],
    // No street name.
    [['100', 'UNKNOWN', ''], ['100', null, null, null, null, null]],
    [['0', 'OFF HIGHWAY 20', ''], none],
    // 5 can be a unit or a part of the name.
    [['100', 'MAPLE 5', ''], ['100', null, null, null, null, null]],
    // The printed line disputes the parts.
    [['100', 'MAPLE', 'ST', { STREET_ADDRESS: '100 OAK ST' }], none],
    [['100', 'MAPLE', 'ST', { UNIT: '2' }], ['100', null, 'MAPLE', 'St', null, '2']],
    [['100', 'MAPLE', 'ST', { UNIT: '2', STREET_ADDRESS: '100 MAPLE ST 2' }], ['100', null, 'MAPLE', 'St', null, '2']],
  ]) assert.deepEqual(shown(await county(...parts)), expected, JSON.stringify(parts))
})

test('the page of another parcel is refused', async () => {
  assert.equal((await county('100', 'MAPLE', 'ST', { PARCEL_ID: '001-01002000' })).reason, 'INVALID_SOURCE_EVIDENCE')
})

const sale = situs => runHandler('GA/Henry/transforms/annual_sales', {
  sales: {
    request: { method: 'GET', url: 'https://content.civicplus.com/api/assets/ga-henrycounty/c6bb7e03-7afa-47f0-b03e-4c5b2b2d5b44' },
    body: [{ parcel: id, ordinal: 1, fields: [situs, '3/1/2025', '$5,000', 'Qualified', 'X', '1', 'Residential'] }],
  },
}, { parcel, captures: { request_identifier: id } })

test('a sale does not depend on its address', async () => {
  for (const [situs, expected] of [
    ['100 MAPLE ST 2', ['100', null, 'MAPLE', 'St', null, '2']],
    ['MAPLE', [null, null, 'MAPLE', null, null, null]],
    ['100 PL', ['100', null, null, 'Pl', null, null]],
    ['', none],
    ['100 3&4 MAPLE CT', ['100', null, null, 'Ct', null, null]],
    ['100 MAPLE ST UNIT 0', ['100', null, 'MAPLE', 'St', null, null]],
    // Two units: neither is certain.
    ['100 MAPLE ST 2 UNIT 3', ['100', null, 'MAPLE', 'St', null, null]],
  ]) {
    const result = await sale(situs)
    assert.deepEqual(shown(result), expected, situs)
    assert.deepEqual(result.files.sales_history_1, { ownership_transfer_date: '2025-03-01', purchase_price_amount: 5000 })
  }
})

const permit = (FULL_ADDRESS, more = {}) => runHandler('GA/Henry/transforms/mcdonough_permit', {
  permit: {
    request: { method: 'GET', url: 'https://services2.arcgis.com/dgx32BVRbJalzueU/arcgis/rest/services/2024_ALL_BUILDING_PERMITS_WFL1_view/FeatureServer/0/query',
      multiValueQueryString: { where: ["PROJECT='1'"], outFields: ['PROJECT,ISSUE_DATE,PermitType,DESCRIPTION,FULL_ADDRESS,PostalCity,Zip,State,PARCEL_NO'] } },
    body: { features: [{ attributes: { PROJECT: '1', ISSUE_DATE: '3/1/2024', PermitType: 'PLUMBING', DESCRIPTION: 'PLUMBING',
      FULL_ADDRESS, PostalCity: 'MCDONOUGH', Zip: 30253, State: 'GA', PARCEL_NO: id, ...more } }] },
  },
})

test('a permit is written with the part of its address that can be read', async () => {
  for (const [line, expected] of [
    ['100 MAPLE ST W', ['100', null, 'MAPLE', 'St', 'W', null]],
    ['100 MAPLE', ['100', null, 'MAPLE', null, null, null]],
    ['100 MAPLE PARKWAY CONNECTOR', ['100', null, null, null, null, null]],
    ['0 HIGHWAY 20/81', [null, null, 'HIGHWAY 20/81', null, null, null]],
    ['100 HIGHWAY 20/81 W', ['100', null, 'HIGHWAY 20/81', null, 'W', null]],
    ['100-140 MAPLE RD', ['100-140', null, 'MAPLE', 'Rd', null, null]],
    // Two streets, a unit without a label, no street.
    ['100 MAPLE RD OAK ST', ['100', null, null, null, null, null]],
    ['100 MAPLE 5', ['100', null, null, null, null, null]],
    ['100 MAPLE AND OAK ST', ['100', null, null, null, null, null]],
    ['VARIOUS', none],
    [null, none],
  ]) assert.deepEqual(shown(await permit(line)), expected, line)
})
