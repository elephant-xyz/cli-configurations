import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'
import { fetch } from '../states/FL/Osceola/sources/appraiser/prepare/handler.js'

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

test('Osceola appraiser: requests that can never succeed are finished', async () => {
  const id = '3226323000000A0400'
  const row = { strap: id + '       ', SitusStreet: '100 SAMPLE OAK RD', situsCity: 'KISSIMMEE', situsZip: '34741', dorDesc: 'VACANT', numofbuildings: 0, taxyear: 2026, currTaxable: 1 }
  const sale = { strap: id.toLowerCase(), dos: '2020-01-02T00:00:00', sale_id: 1, price: 10 }
  const read = async ({ parcels = { value: [row] }, sales = { value: [sale] }, next = '3226323700000B0000' }) => {
    const captures = {}
    const bodies = { ParcelMarket: parcels, PropertyValues: { value: [] }, sales }
    await fetch({ input: { parcel_id: id }, tools: {
      http: { request: async (request) => ({ status: 200, request, json: () => request.multiValueQueryString.$top ? { value: next ? [{ strap: next }] : [] } : bodies[request.url.split('/').at(-1)] }) },
      capture: { save: async (name, response) => { captures[name] = { request: response.request, body: response.json() } } },
    } })
    const outcomes = []
    for (const transform of ['county', 'tax', 'sales_history']) {
      const { kind, reason } = await runHandler('FL/Osceola/transforms/' + transform, captures)
      outcomes.push(reason ?? kind)
    }
    return outcomes
  }
  // Some recent sales have a lower-case parcel number.
  assert.deepEqual(await read({}), ['completed', 'completed', 'completed'])
  // The parcel is no longer on the current roll.
  assert.deepEqual(await read({ parcels: { value: [] }, sales: { value: [] } }), ['PARCEL_NOT_FOUND', 'PARCEL_NOT_FOUND', 'PARCEL_NOT_FOUND'])
  // An empty roll, or one that does have the parcel, is a temporary error.
  for (const next of [null, id + '       ', '3226323000000A0000']) await assert.rejects(read({ parcels: { value: [] }, next }), /does not show/)
  // An empty answer without that evidence is not skipped.
  const filter = (text) => ({ request: { multiValueQueryString: { $filter: [text] } } })
  const parcel = { ...filter("strap eq '" + id + "'"), body: { value: [] } }
  const following = { ...filter("strap ge '" + id + "'"), body: { value: [{ strap: '3226323700000B0000' }] } }
  for (const transform of ['county', 'tax', 'sales_history']) {
    const outcome = async (captures) => (await runHandler('FL/Osceola/transforms/' + transform, captures)).reason
    assert.equal(await outcome({ parcel, 'next-parcel': following }), 'PARCEL_NOT_FOUND')
    for (const captures of [{ parcel }, { parcel, 'next-parcel': { ...following, body: { value: [] } } }, { parcel: { ...parcel, body: { value: '' } }, 'next-parcel': following },
      { parcel: { ...parcel, body: { value: [], '@odata.nextLink': 'more' } }, 'next-parcel': following }]) assert.equal(await outcome(captures), 'INVALID_PARCEL_CAPTURE')
  }
  // More sales than one page.
  assert.deepEqual(await read({ sales: { value: [sale], '@odata.nextLink': 'https://example.org' } }), ['completed', 'completed', 'INVALID_HISTORY_CAPTURE'])
  await assert.rejects(read({ sales: { value: [{ ...sale, strap: '3226323000000B0400' }] } }), /Inconsistent/)
  await assert.rejects(read({ parcels: { value: [row, row] } }), /one matching/)
  await assert.rejects(read({ parcels: { value: [row], '@odata.nextLink': 'https://example.org' } }), /Incomplete/)
})
