// Only `elephant-cli validate` refuses a record. All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const parcel = '99N99A001'
async function community(group, fields = {}) {
  return runHandler('GA/Cherokee/transforms/' + group + '_community', {
    property: {
      request: { method: 'POST', url: 'https://community.spatialest.com/ga/cherokee/data/ajaxcalls/db/getData.php', body: 'qtype=assessment_info&field=prc_search%3Aid&value=5' },
      body: JSON.stringify([{
        REALKEY: '5', property_i: '5', PARCEL_NO: parcel, FullAddress: '12 MAPLE RD', legal_description: '', imprv: [],
        saleshistory: [sale('2020-06-01', '90,000')], ...fields,
      }]),
    },
  })
}
const sale = (day, SalePrice) => ({ id: '5', Sale_Date: day + ' 00:00:00', saledate: day.slice(5) + '-' + day.slice(0, 4), SalePrice })
const tax = (fields = {}) => runHandler('GA/Cherokee/transforms/tax_services6', {
  property: {
    request: {
      method: 'GET',
      url: 'https://services6.arcgis.com/dpaY3zboICQILFY5/arcgis/rest/services/Property_Value_TY2024/FeatureServer/0/query',
      multiValueQueryString: { where: ['PropertyReal_ID=5'], outFields: ['*'], returnGeometry: ['false'], f: ['json'] },
    },
    body: JSON.stringify({ features: [{ attributes: {
      PropertyReal_ID: 5, Real_ID_Link: 'https://example.test/5', TINNoSpace: parcel, TIN: parcel, parcel_no: parcel, Tax_Link: 'map_code=' + parcel,
      PIN: '99-0001-0002', PARCEL_NO2: '99-0001-0002', LandDistrict: '99', LandLot: '0001', UniqueID: '0002',
      Property_Address: '12 MAPLE RD', Property_City: 'CANTON', Property_Zip: 30114,
      TOTAL_VAL_24TY: 100, LAND_VALUE_24TY: 40, RES_VAL_24TY: 60, COM_VAL_24TY: 0, OBXF_VAL_24TY: 0,
      TOTAL_VAL_23TY: 'NIL', LAND_VALUE_23TY: 'NIL', RES_VAL_23TY: 'NIL', COM_VAL_23TY: 'NIL', OBXF_VAL_23TY: 'NIL', ...fields,
    } }] }),
  },
})
const brief = (a) => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier].map((x) => x ?? '-').join('|')

test('streets without a number or a known street type are written', async () => {
  for (const [address, expected] of [
    ['12 MAPLE RD', '12|-|MAPLE|Rd|-'],
    ['MAPLE  OVERLOOK', '-|-|MAPLE OVERLOOK|-|-'],
    ['MAPLE CR', '-|-|MAPLE CR|-|-'],
    ['S. R. 20', '-|-|SR 20|-|-'],
    ['12 S. R. 20', '12|-|SR 20|-|-'],
    ['12 #9 MAPLE RD', '12|-|MAPLE|Rd|9'],
    ['1-3 MAPLE RD', '-|-|-|-|-'],
    ['12 UNASSIGNED', '12|-|-|-|-'],
    ['12 MAPLE RD, LOT 4', '12|-|-|-|-'],
    ['', '-|-|-|-|-'],
    [null, '-|-|-|-|-'],
  ])
    for (const group of ['county', 'sales_history'])
      assert.equal(brief((await community(group, { FullAddress: address })).files.normalized_address), expected, String(address))
})

test('one unclear transfer, position, outline or room count is left out', async () => {
  const saleshistory = [sale('2020-06-01', 'n/a'), sale('2019-13-45', '5'), { ...sale('2018-01-02', '5'), saledate: '01-03-2018' }]
  const fields = {
    saleshistory, lat: '0', lng: '0', shape: 'MULTIPOLYGON(((-84 34, -84.1 34, 0 0, -84 34)))', legal_description: 'PT OF LOT 13 MAPLE ACRES',
    imprv: [{ REALKEY: '5', DIGCLASS: 'R', living_area: '1,000', bedrooms: 'x', baths: '1' }],
  }
  const { files } = await community('county', fields)
  assert.deepEqual(files.sales_history_1, { ownership_transfer_date: '2020-06-01' })
  assert.equal('sales_history_2' in files || 'geometry' in files || 'latitude' in files.location, false)
  assert.equal(files.location.lot, null)
  assert.equal('layout_baths_0_1' in files, true)
  assert.deepEqual((await community('sales_history', { saleshistory: saleshistory.slice(1) })), { kind: 'skip', reason: 'NO_SALES_HISTORY' })
  assert.equal((await community('county', { legal_description: 'LOT 13, MAPLE ACRES' })).files.location.lot, '13')
  assert.equal((await community('county', { legal_description: 'LOT 13 & 14 MAPLE ACRES' })).files.location.lot, null)
})

test('tax values without an address, city, ZIP or one clear lot are kept', async () => {
  const usual = (await tax({ Lot: '129D' })).files
  assert.deepEqual([usual.normalized_address.city_name, usual.normalized_address.postal_code, usual.location.lot, usual.tax_2024.property_market_value_amount], ['CANTON', '30114', '129D', 100])
  for (const Lot of ['2,3,4', 'PT12', 'STE H']) {
    const { files } = await tax({ Property_Address: null, Property_City: null, Property_Zip: null, Lot })
    assert.equal(brief(files.normalized_address), '-|-|-|-|-')
    assert.equal(files.location.lot, null)
    assert.equal(files.tax_2024.property_land_amount, 40)
  }
  const { files } = await tax({ Property_City: 'NA', Property_Zip: 3 })
  assert.deepEqual([files.normalized_address.city_name, files.normalized_address.postal_code], [null, null])
})

test('the page of another parcel is still refused', async () => {
  const refused = { kind: 'reject', reason: 'INVALID_SOURCE_EVIDENCE' }
  assert.deepEqual(await community('county', { REALKEY: '6' }), refused)
  assert.deepEqual(await community('sales_history', { saleshistory: [{ ...sale('2020-06-01', '1'), id: '6' }] }), refused)
  assert.deepEqual(await tax({ TIN: '99N99A002' }), refused)
})
