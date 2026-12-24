import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const ID = '012345000000010010'
const request = endpoint => ({
  method: 'GET', url: 'https://search.property-appraiser.org/api/v1/' + endpoint,
  multiValueQueryString: { $filter: ["strap eq '" + ID + "'"] },
})
const parcel = (transform, fields) => runHandler('FL/Osceola/transforms/' + transform, {
  parcel: { request: request('ParcelMarket'), body: { value: [{
    strap: ID, SitusStreet: '0 SAMPLE OAK RD', situsCity: 'KISSIMMEE', situsZip: '34741',
    dorDesc: 'VACANT', numofbuildings: 0, taxyear: 2026, currTaxable: 1, ...fields,
  }] } },
  values: { request: request('PropertyValues'), body: { value: [] } },
  sales: { request: request('sales'), body: { value: [{ strap: ID, dos: '2020-01-02T00:00:00', sale_id: 1, price: 10 }] } },
})

for (const transform of ['county', 'tax', 'sales_history']) {
  test('Osceola ' + transform + ': only land without a building may lack a house number', async () => {
    for (const dorDesc of ['VACANT RESIDENTIAL', 'PASTURE']) {
      const { files } = await parcel(transform, { dorDesc })
      assert.equal(files?.property.property_type, 'LandParcel', dorDesc)
      assert.equal(files.normalized_address.street_number, null)
      assert.equal(files.normalized_address.street_name, 'SAMPLE OAK')
    }
    for (const fields of [
      { numofbuildings: 1 }, { numofbuildings: null }, { dorDesc: null }, { situsCity: 'OSCEOLA COUNTY' }, { dorDesc: 'TIMESHARE' }, { dorDesc: 'CONDOMINIUM' },
      { SitusStreet: '0' }, { SitusStreet: '0 SAMPLE OAK' }, { SitusStreet: '0 SAMPLE OAK RD UNIT 5' },
      { SitusStreet: 'SAMPLE OAK RD' }, { SitusStreet: '0 UNKNOWN RD' },
      { SitusStreet: '0 US HWY' }, { SitusStreet: '0 UNNAMED DIRT RD' }, { SitusStreet: '0 LOT5 SAMPLE RD' }, { SitusStreet: '0 N 0 SAMPLE RD' }, { SitusStreet: '0 N OF LAKE SAMPLE RD' }, { SitusStreet: '0 SAMPLE AND OAK RD' },
    ]) assert.deepEqual(await parcel(transform, fields), { kind: 'reject', reason: 'INVALID_SITUS' }, JSON.stringify(fields))
  })

  test('Osceola ' + transform + ': a numbered address keeps its classification, an empty ZIP+4 is no error', async () => {
    const { files } = await parcel(transform, { SitusStreet: '100 SAMPLE OAK RD', situsZip: '34741-    ' })
    assert.equal(files.property.property_type, 'VacantLand')
    assert.equal(files.normalized_address.street_number, '100')
    assert.equal(files.normalized_address.postal_code, '34741')
  })
}
