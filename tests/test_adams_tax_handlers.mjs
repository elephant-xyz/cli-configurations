import test from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from './run_cli.mjs'

const ID = '0171900000001'
const ACCOUNT = 'R0000001'
const BASE = 'https://www.adcotax.com/treasurer/treasurerweb/'
const LEGAL = 'SUB:SAMPLE ESTATES FILING NO 1 BLK:2 LOT:3'
const tr = cells => '<tr>' + cells.map(c => '<td>' + c + '</td>').join('') + '</tr>'
const links = "<div id=\"accountLinks\"><a href='../treasurerweb/account.jsp?account=" + ACCOUNT + "'>Account Summary</a></div>"
const field = (label, value) => '<div class="d-table-row"><span class="label">' + label + '</span><fieldset>' + value + '</fieldset></div>'

// Levies add up to $300.00. An exemption of $50.00 leaves $250.00.
function run(situs, { city = '', listed = LEGAL, exempt = false, net = '$250.00', charge = exempt ? '$250.00' : '$300.00', total = charge, bill = '$300.00', agency = 'GENERAL' } = {}) {
  const page = (action, body) => ({ request: { method: 'GET', url: BASE + 'account.jsp', multiValueQueryString: { account: [ACCOUNT], ...(action && { action: [action] }) } }, body: '<html><body>' + links + body + '</body></html>' })
  return runCli('CO/Adams/transforms/tax_www', 'Tax', {
    search: { request: { method: 'GET', url: BASE + 'searchResults.jsp', multiValueQueryString: { searchId: ['1'] } },
      body: '<html><body>One item found.<table><tbody><tr><td><strong>ACCOUNT<br/>' + ACCOUNT + "</strong></td><td><a href='account.jsp?account=" + ACCOUNT + "'><table><tr><td><b><font>" + ID + '</font></b><b>Balance: 0.00</b></td><td><b>' + situs + '</b><br/><b>' + city + '</b></td><td>SAMPLE OWNER</td><td>' + listed + '</td></tr></table></a></td></tr></tbody></table></body></html>' },
    summary: page('', field('Account Id', ACCOUNT) + field('Parcel Number', ID) + field('Situs Address', situs) + field('Legal', LEGAL) + '<div id="middle">Total Billed ' + total + '</div>'),
    billing: page('billing', '<h2>Tax Billed at 2025 Rates</h2>' + field('Account Number', ACCOUNT) + '<table class="account">' + [
      ['SAMPLE SCHOOL', '001', 'School', '20.0000000', bill === '$0.00' ? bill : '$200.00'], [agency, '002', 'Non-School', '10.0000000', bill === '$0.00' ? bill : '$100.00'],
      ['Taxes Billed 2025', '', '', '30.0000000', bill],
      ...(exempt ? [['Exemptions 2025', '', '', '', '($50.00) <table>' + tr(['Senior', '', '', '', '($50.00)']) + '</table>'], ['Net Taxes Billed for 2025', '', '', '', net]] : []),
      ['SINGLE FAMILY RES', 'School', '$150,000.00', '$10,000.00'], ['SINGLE FAMILY RES', 'Non-School', '$150,000.00', '$10,000.00'],
      ['Total', 'School', '$150,000.00', '$10,000.00'], ['Total', 'Non-School', '$150,000.00', '$10,000.00'],
    ].map(tr).join('') + '</table>'),
    tx: page('tx', '<table class="account">' + (charge ? tr(['2025', 'Tax Charge', '1/8/26', charge, '$0.00']) : '') + '</table>'),
  })
}
const parts = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier, a.city_name]

test('Adams tax: a street may come without a city, with a unit, or with a two-word city', () => {
  for (const [situs, city, expected] of [
    ['100 SAMPLE ST THORNTON', 'THORNTON', ['100', null, 'SAMPLE', 'St', null, null, 'THORNTON']],
    ['100 W 1ST PL', '', ['100', 'W', '1ST', 'Pl', null, null, null]],
    ['100 SAMPLE ST SAMPLE CITY', 'SAMPLE_CITY', ['100', null, 'SAMPLE', 'St', null, null, 'SAMPLE CITY']],
    ['100 SAMPLE ST SAMPLE CITY', '', ['100', null, 'SAMPLE', 'St', null, null, 'SAMPLE CITY']],
    ['100 SAMPLE OAK DR #A-2 THORNTON', 'THORNTON', ['100', null, 'SAMPLE OAK', 'Dr', null, 'A-2', 'THORNTON']],
    ['100 SAMPLE WAY #7 A SAMPLE CITY', 'SAMPLE_CITY', ['100', null, 'SAMPLE', 'Way', null, '7 A', 'SAMPLE CITY']],
    ['100 SAMPLE PKYN #D', '', ['100', null, 'SAMPLE', 'Pkwy', 'N', 'D', null]],
    ['100 SAMPLE LP THORNTON', 'THORNTON', ['100', null, 'SAMPLE', 'Loop', null, null, 'THORNTON']],
  ]) assert.deepEqual(parts(run(situs, { city, agency: 'CITY OF SAMPLE CITY' }).files.normalized_address), expected, situs)
})

test('Adams tax: an address that does not name one property is refused', () => {
  for (const [situs, city] of [['THORNTON', 'THORNTON'], ['0 THORNTON', 'THORNTON'], ['0', ''], ['SAMPLE ST', ''], ['10.1 SAMPLE ST', ''], ['100 SAMPLE', ''],
    ['100 SAMPLE RD CT', ''], ['100 SAMPLE RD TERC', ''], ['100 SAMPLE ST #12 AB THORNTON', ''], ['100 SAMPLE ST THORNTON', ''], ['100 SAMPLE ST #', ''], ['100 SAMPLE ST UNIT 5', ''], ['100 VACANT ST', ''], ['100 SAMPLE CIRW N', ''], ['100 SAMPLE ST', 'THORNTON'], ['100 SAMPLE ST BRIGHTON', 'THORNTON']])
    assert.throws(() => run(situs, { city }), /Incomplete or ambiguous Treasurer situs/, situs)
})

test('Adams tax: a legal description cut by the search page must begin the full one', () => {
  assert.equal(run('100 SAMPLE ST', { listed: 'SUB:SAMPLE ESTATES FILING NO 1 BLK...' }).files.property.property_legal_description_text, LEGAL)
  for (const listed of ['SUB:OTHER ESTATES FILING NO 1 BLK...', 'SUB:SAMPLE ESTATES', '...'])
    assert.throws(() => run('100 SAMPLE ST', { listed }), /Treasurer parcel or situs mismatch/, listed)
})

test('Adams tax: the billed tax is the amount after an exemption', () => {
  const [full, reduced, none] = [run('100 SAMPLE ST'), run('100 SAMPLE ST', { exempt: true }), run('100 SAMPLE ST', { bill: '$0.00', charge: '', total: '$0.00' })].map(r => r.files.tax)
  assert.deepEqual([full.yearly_tax_amount, full.county_taxable_value_amount, full.property_assessed_value_amount], [300, 10000, 10000])
  assert.deepEqual([reduced.yearly_tax_amount, reduced.county_taxable_value_amount, reduced.property_assessed_value_amount], [250, undefined, 10000])
  assert.equal(none.yearly_tax_amount, 0)
  assert.throws(() => run('100 SAMPLE ST', { charge: '', total: '$300.00' }), /Billing and annual charge disagree/)
  assert.throws(() => run('100 SAMPLE ST', { exempt: true, net: '$240.00' }), /Exemption and net taxes disagree/)
  assert.throws(() => run('100 SAMPLE ST', { exempt: true, total: '$300.00' }), /Summary and billing disagree/)
  assert.throws(() => run('100 SAMPLE ST', { exempt: true, charge: '$300.00', total: '$250.00' }), /Billing and annual charge disagree/)
})
