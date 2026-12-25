import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const ID = '012345000000010010'
const query = layer => ({ method: 'GET', url: 'https://map.polkflpa.gov/proxy.ashx', multiValueQueryString: {
  ['https://gissrvr/arcgis/rest/services/WebSite/WebSiteQueryNew/MapServer/' + layer + '/query?f']: ['json'],
  where: ["PARCELID='" + ID + "'"], outFields: ['*'],
} })
const day = date => Date.parse(date)
const deed = { PARCEL_ID: ID, TRNS_DSCR: 'WARRANTY DEED', PRICE: 1000, SALEDT: day('2020-01-02') }

function parcel(transform, fields, sales = [deed]) {
  return runHandler('FL/Polk/transforms/' + transform, {
    parcel: { request: query(0), body: { features: [{ attributes: {
      PARCELID: ID, PROP_LOCATION: '100 SAMPLE OAK RD  LAKELAND 33801', DOR_USECD: '0000 (Vacant)',
      VLS_FRMTXRLL: '2026 Final', ASSESSVAL: 5, TOT_BLD_VAL: 0, ...fields,
    } }] } },
    sales: { request: query(3), body: { features: sales.map(attributes => ({ attributes })) } },
  }, { captures: { request_identifier: ID, assembly: { dataset: 'parcel_history', assembler: 'group_parcels', record_key: ID } } })
}

for (const transform of ['county_bulk', 'tax_bulk', 'sales_history_bulk']) {
  test('Polk ' + transform + ': only land without a building may lack a house number', async () => {
    for (const [line, name, suffix, post] of [
      ['SAMPLE OAK RD N', 'SAMPLE OAK', 'Rd', 'N'], ['HWY 60 E', 'HWY 60', null, 'E'], ['COUNTY ROAD 540A', 'COUNTY ROAD 540A', null, null],
      ['5TH ST', '5TH', 'St', null],
    ]) {
      const { files } = await parcel(transform, { PROP_LOCATION: line + '  FORT MEADE 33841' })
      assert.equal(files?.property.property_type, 'LandParcel', line)
      assert.equal(files.address.street_number, null)
      assert.deepEqual([files.address.street_name, files.address.street_suffix_type, files.address.street_post_directional_text], [name, suffix, post])
    }
    for (const [line, value] of [
      ['SAMPLE OAK RD', 5], ['SAMPLE OAK RD', null], ['SAMPLE OAK', 0], ['I 4 W', 0], ['0 SAMPLE OAK RD', 0], ['100-110SAMPLE RD', 0],
      ['SAMPLE OAK RD LOT 5', 0], ['LOT5 SAMPLE RD', 0], ['N 0 SAMPLE RD', 0], ['N OF LAKE SAMPLE RD', 0], ['OFF SAMPLE RD', 0], ['SAMPLE OAK RD & ELM RD', 0], ['SAMPLE OAK RD AND ELM RD', 0], ['UNKNOWN RD', 0], ['US HWY', 0],
    ]) assert.deepEqual(await parcel(transform, { PROP_LOCATION: line + '  FORT MEADE 33841', TOT_BLD_VAL: value }),
      { kind: 'reject', reason: 'AMBIGUOUS_PROPERTY_ADDRESS' }, line)
    for (const fields of [{ SHORT_DESC: 'SAMPLE CONDOMINIUM UNIT 12' }, { DOR_USECD: '0400 (Condominium)' }])
      assert.equal((await parcel(transform, { PROP_LOCATION: 'SAMPLE OAK RD  LAKELAND 33801', ...fields })).reason, 'AMBIGUOUS_PROPERTY_ADDRESS')
    for (const line of [' FROSTPROOF 33843', '100 SAMPLE OAK RD  WINTER  HAVEN 33880', '100 SAMPLE  OAK RD  LAKELAND 33801'])
      assert.equal((await parcel(transform, { PROP_LOCATION: line })).reason, 'INCOMPLETE_PROPERTY_ADDRESS', line)
  })

  test('Polk ' + transform + ': reads ZIP+4', async () => {
    const { files } = await parcel(transform, { PROP_LOCATION: '100 SAMPLE OAK RD  LAKE WALES 33898-1234', TOT_BLD_VAL: 5 })
    assert.deepEqual([files.address.postal_code, files.address.plus_four_postal_code], ['33898', '1234'])
  })
}

test('Polk sales_history_bulk: leaves out an older row without a transfer type', async () => {
  const untyped = SALEDT => ({ ...deed, TRNS_DSCR: null, PRICE: 100, SALEDT })
  const { files } = await parcel('sales_history_bulk', {}, [untyped(day('1965-03-01')), deed])
  assert.equal(files.sales_history.ownership_transfer_date, '2020-01-02')
  assert.equal(files.sales_history_2, undefined)
  for (const rows of [[untyped(deed.SALEDT), deed], [untyped(day('2021-01-01')), deed], [untyped(null), deed], [untyped(day('1965-03-01'))]])
    assert.equal((await parcel('sales_history_bulk', {}, rows)).reason, 'MISSING_TRANSFER_TYPE')
})
