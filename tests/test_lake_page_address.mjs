import test from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from './run_cli.mjs'

const page = (location, legal = 'SAMPLE ESTATES LOT 1') => `<table>
<tr><td class="property_field">Parcel Number:</td><td>01-23-45-0001-000-00100</td><td class="property_field">Alternate Key:</td><td>1234567</td></tr>
<tr><td class="property_field">Property Location:</td><td>${location}</td></tr><tr><td class="property_field">Property Description:</td><td>${legal}</td></tr></table>
<table id="cphMain_gvSalesHistory"><tr><th>Book/Page</th><th>Sale Date</th><th>Instrument</th><th>Qualified/Unqualified</th><th>Vacant/Improved</th><th>Sale Price</th></tr><tr><td>No sales found</td></tr></table>`
const run = (...args) => runCli('FL/Lake/transforms/property', 'County', { appraiser: {
  request: { method: 'GET', url: 'https://www.lakecopropappr.com/property-details.aspx', multiValueQueryString: { AltKey: ['1234567'] } }, body: page(...args),
} }, { captures: { request_identifier: '1234567' } })

test('Lake property page: what cannot be read of the address stays null', () => {
  for (const [location, legal, ...expected] of [
    ['100 SAMPLE OAK DR # # 5D<br />EUSTIS FL, 32726-1234', undefined, '100', 'SAMPLE OAK', 'Dr', '5D', 'EUSTIS', '32726', '1234'],
    ['SAMPLE OAK DR<br />EUSTIS FL, 32726', undefined, null, 'SAMPLE OAK', 'Dr', null, 'EUSTIS', '32726', null],
    ['100 SAMPLE OAK DR<br />EUSTIS FL,', undefined, '100', 'SAMPLE OAK', 'Dr', null, 'EUSTIS', null, null],
    ['100 SAMPLE OAK DR<br />FL, 32726', undefined, '100', 'SAMPLE OAK', 'Dr', null, null, '32726', null],
    ['100 SAMPLE OAK DR<br />EUSTIS FL, 32726', 'SAMPLE CONDO UNIT 7', '100', 'SAMPLE OAK', 'Dr', null, 'EUSTIS', '32726', null],
  ]) {
    const a = run(location, legal).files?.normalized_address
    assert.deepEqual([a?.street_number, a?.street_name, a?.street_suffix_type, a?.unit_identifier, a?.city_name, a?.postal_code, a?.plus_four_postal_code], expected, location)
  }
  assert.equal(run('<br /> FL,').reason, 'NO_LOCAL_ADDRESS')
})
