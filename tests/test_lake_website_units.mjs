import test from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from './run_cli.mjs'

const read = (street, legal) => {
  const field = (name, value) => '<tr><td class="property_field">' + name + '</td><td>' + value + '</td></tr>'
  const { files, reason } = runCli('FL/Lake/transforms/sales', 'Sales History', { appraiser: {
    request: { method: 'GET', url: 'https://www.lakecopropappr.com/property-details.aspx', multiValueQueryString: { AltKey: ['1234567'] } },
    body: '<table>' + field('Parcel Number:', '01-23-24-0001-000-00100') + field('Alternate Key:', '1234567') +
      field('Property Location:', street + '<br>EUSTIS FL, 32726') + field('Property Description:', legal) + '</table>' +
      '<table id="cphMain_gvSalesHistory"><tr>' + 'Book/Page|Sale Date|Instrument|Qualified/Unqualified|Vacant/Improved|Sale Price'.split('|').map((name) => '<th>' + name + '</th>').join('') +
      '</tr><tr>' + ['1234 / 0567', '1/2/2020', 'Warranty Deed', 'Qualified', 'Improved', '$1,000.00'].map((cell) => '<td>' + cell + '</td>').join('') + '</tr></table>',
  } })
  const address = files?.normalized_address
  return address ? [address.street_name, address.unit_identifier] : reason
}

test('Lake website: the unit of a condominium comes from the address or the description', () => {
  const condo = (unit, more = '') => 'SAMPLE OAKS CONDOMINIUM UNIT ' + unit + more + ', 1/24 INT IN COMMON ELEMENTS'
  for (const [street, legal, name, unit] of [
    ['100 SAMPLE OAK ST # # D-1', condo('D-1'), 'SAMPLE OAK', 'D-1'],
    ['100 SAMPLE OAK ST # UNIT 9', 'SAMPLE SUB LOT 9', 'SAMPLE OAK', '9'],
    ['100 SAMPLE OAK ST # # 112D', condo('D-112'), 'SAMPLE OAK', 'D-112'],
    ['100 SAMPLE OAK ST # 04-A', condo('4-A'), 'SAMPLE OAK', '4-A'],
    ['100 SAMPLE OAK ST 001', condo('1'), 'SAMPLE OAK', '1'],
    ['100 SAMPLE OAK ST', condo('5-B'), 'SAMPLE OAK', '5-B'],
    ["100 SAMPLE'S RD", 'SAMPLE SUB LOT 9', 'SAMPLES', null],
  ]) assert.deepEqual(read(street, legal), [name, unit], street)
  for (const [street, legal] of [
    ['100 SAMPLE OAK ST', condo('4A', ', BLK 1')], ['100 SAMPLE OAK ST', condo('4 BUILDING 2')], ['100 SAMPLE OAK ST', condo('4 & UNIT 5')],
    ['100 SAMPLE OAK ST # 7', condo('4')], ['100 SAMPLE OAK ST 7', condo('4')], ['100 US HIGHWAY 27', condo('4')],
  ]) assert.equal(read(street, legal), 'CONFLICTING_PROPERTY_UNIT', street + ' ' + legal)
})
