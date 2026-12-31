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
function run(situs, { city = '', listed = LEGAL, exempt = false, net = '$250.00', charge = exempt ? '$250.00' : '$300.00', total = charge, bill = '$300.00', agency = 'GENERAL', amounts = 'Total Billed ' + total, later = [], school = '$10,000.00', levy = '$200.00' } = {}) {
  const page = (action, body) => ({ request: { method: 'GET', url: BASE + 'account.jsp', multiValueQueryString: { account: [ACCOUNT], ...(action && { action: [action] }) } }, body: '<html><body>' + links + body + '</body></html>' })
  return runCli('CO/Adams/transforms/tax_www', 'Tax', {
    search: { request: { method: 'GET', url: BASE + 'searchResults.jsp', multiValueQueryString: { searchId: ['1'] } },
      body: '<html><body>One item found.<table><tbody><tr><td><strong>ACCOUNT<br/>' + ACCOUNT + "</strong></td><td><a href='account.jsp?account=" + ACCOUNT + "'><table><tr><td><b><font>" + ID + '</font></b><b>Balance: 0.00</b></td><td><b>' + situs + '</b><br/><b>' + city + '</b></td><td>SAMPLE OWNER</td><td>' + listed + '</td></tr></table></a></td></tr></tbody></table></body></html>' },
    summary: page('', field('Account Id', ACCOUNT) + field('Parcel Number', ID) + field('Situs Address', situs) + field('Legal', LEGAL) + '<div id="middle">' + amounts + '</div>'),
    billing: page('billing', '<h2>Tax Billed at 2025 Rates</h2>' + field('Account Number', ACCOUNT) + '<table class="account">' + [
      ['SAMPLE SCHOOL', '001', 'School', '20.0000000', bill === '$0.00' ? bill : levy], [agency, '002', 'Non-School', '10.0000000', bill === '$0.00' ? bill : '$100.00'],
      ['Taxes Billed 2025', '', '', '30.0000000', bill],
      ...(exempt ? [['Exemptions 2025', '', '', '', '($50.00) <table>' + tr(['Senior', '', '', '', '($50.00)']) + '</table>'], ['Net Taxes Billed for 2025', '', '', '', net]] : []),
      ['SINGLE FAMILY RES', 'School', '$150,000.00', school], ['SINGLE FAMILY RES', 'Non-School', '$150,000.00', '$10,000.00'],
      ['Total', 'School', '$150,000.00', school], ['Total', 'Non-School', '$150,000.00', '$10,000.00'],
    ].map(tr).join('') + '</table>'),
    tx: page('tx', '<table class="account">' + later.map(([year, type, value]) => tr([year, type, '6/1/26', value, '$0.00'])).join('') + (charge ? tr(['2025', 'Tax Charge', '1/8/26', charge, '$0.00']) : '') + '</table>'),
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

test('Adams tax: a street is read the way the county writes it', () => {
  for (const [situs, city, expected] of [
    ['100 HIGHWAY 1', '', ['100', null, 'HIGHWAY 1', null, null, null, null]],
    ['100 HWY 1 #B-5 THORNTON', 'THORNTON', ['100', null, 'HWY 1', null, null, 'B-5', 'THORNTON']],
    ['100 INTERSTATE 1 THORNTON', 'THORNTON', ['100', null, 'INTERSTATE 1', null, null, null, 'THORNTON']],
    ['100 EXPLORADOR CALLE', '', ['100', null, 'EXPLORADOR CALLE', null, null, null, null]],
    ['100 S 1ST AVDR THORNTON', 'THORNTON', ['100', 'S', '1ST AVE', 'Dr', null, null, 'THORNTON']],
    ['100 S 1ST AVCT', '', ['100', 'S', '1ST AVE', 'Ct', null, null, null]],
    ['100 SAMPLE RD TERC THORNTON', 'THORNTON', ['100', null, 'SAMPLE RD', 'Ter', null, null, 'THORNTON']],
    ['100 SAMPLE DRS', '', ['100', null, 'SAMPLE', 'Dr', 'S', null, null]],
    ['100 SAMPLE CTW', '', ['100', null, 'SAMPLE', 'Ct', 'W', null, null]],
    ['100 SAMPLE RDG', '', ['100', null, 'SAMPLE', 'Rdg', null, null, null]],
    ['100 SAMPLE BND', '', ['100', null, 'SAMPLE', 'Bnd', null, null, null]],
    ['100 SAMPLE PT', '', ['100', null, 'SAMPLE', 'Pt', null, null, null]],
    ['100 SAMPLE ROAD', '', ['100', null, 'SAMPLE', 'Rd', null, null, null]],
    ['100 SAMPLE STREET', '', ['100', null, 'SAMPLE', 'St', null, null, null]],
    ['100 SAMPLE ST # A THORNTON', 'THORNTON', ['100', null, 'SAMPLE', 'St', null, 'A', 'THORNTON']],
    ['100 SAMPLE ST # 12', '', ['100', null, 'SAMPLE', 'St', null, '12', null]],
    ['100 SAMPLE ST #B 201 THORNTON', 'THORNTON', ['100', null, 'SAMPLE', 'St', null, 'B 201', 'THORNTON']],
  ]) assert.deepEqual(parts(run(situs, { city }).files.normalized_address), expected, situs)
})

test('Adams tax: an address that does not name one property is refused', () => {
  for (const [situs, city] of [['THORNTON', 'THORNTON'], ['0 THORNTON', 'THORNTON'], ['0', ''], ['SAMPLE ST', ''], ['10.1 SAMPLE ST', ''], ['100 SAMPLE', ''],
    ['100 SAMPLE RD CT', ''], ['100 SAMPLE RD TER', ''], ['100 SAMPLE MW', ''], ['100 HIGHWAY', ''], ['100 HIGHWAY A', ''], ['100 SAMPLE CALLE', ''], ['100 1/2 SAMPLE ST', ''], ['100 SAMPLE ST #A & B', ''], ['100 SAMPLE ST # AB', ''], ['100 SAMPLE CTW N', ''], ['100 SAMPLE ST #12 AB THORNTON', ''], ['100 SAMPLE ST THORNTON', ''], ['100 SAMPLE ST #', ''], ['100 SAMPLE ST UNIT 5', ''], ['100 VACANT ST', ''], ['100 SAMPLE CIRW N', ''], ['100 SAMPLE ST', 'THORNTON'], ['100 SAMPLE ST BRIGHTON', 'THORNTON']])
    assert.throws(() => run(situs, { city }), /Incomplete or ambiguous Treasurer situs/, situs)
  // Not even a bill that names it makes CT a city.
  assert.throws(() => run('100 SAMPLE RD CT', { agency: 'CT' }), /Incomplete or ambiguous Treasurer situs/)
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

test('Adams tax: a tax that the county corrected later has the corrected amount', () => {
  const now = ['2025', 'Tax Abatement', '$300.00'], back = ['2025', 'Tax Abatement', '($400.00)']
  const corrected = (options = {}) => run('100 SAMPLE ST', { charge: '$400.00', amounts: 'Original Taxes $400.00 Adjustments ($100.00) Total Billed $300.00', later: [now, back], ...options })
  const values = tax => [tax.tax_year, tax.yearly_tax_amount, tax.property_assessed_value_amount, tax.county_taxable_value_amount, tax.school_taxable_value_amount]
  assert.deepEqual(values(corrected().files.tax), [2025, 300, 10000, 10000, 10000])
  // Levies of 30.00 on 10,000 give $300.00. Values that do not give the tax are left out.
  assert.deepEqual(values(corrected({ school: '$20,000.00' }).files.tax), [2025, 300, 10000, undefined, undefined])
  const two = { school: '$20,000.00', levy: '$400.00', bill: '$500.00' }
  assert.deepEqual(values(corrected({ ...two, charge: '$900.00', amounts: 'Original Taxes $900.00', later: [['2025', 'Tax Adjustment', '($400.00)']] }).files.tax), [2025, 500, 10000, 10000, 20000])
  // Without a correction the values stay as the bill prints them.
  assert.deepEqual(values(run('100 SAMPLE ST', { school: '$20,000.00' }).files.tax), [2025, 300, 10000, 10000, 20000])
  const zero = corrected({ bill: '$0.00', amounts: 'Original Taxes $400.00 Adjustments ($400.00) Total Billed $0.00', later: [back] })
  assert.deepEqual(values(zero.files.tax), [2025, 0, 10000, undefined, undefined])
  assert.equal(corrected({ charge: '$250.10', amounts: 'Original Taxes $250.10', later: [['2025', 'Tax Omission', '$49.90']] }).files.tax.yearly_tax_amount, 300)
  assert.equal(corrected({ charge: '$250.10', amounts: 'Original Taxes $250.10', later: [['2025', 'Tax Adjustment', '$49.90']] }).files.tax.yearly_tax_amount, 300)

  // An earlier year is corrected too. Payments and refunds do not count, and a year without a charge stays out.
  const past = run('100 SAMPLE ST', { later: [['2024', 'Tax Abatement', '$80.00'], ['2024', 'Tax Abatement', '($200.00)'], ['2024', 'Refund', '$120.00'], ['2024', 'Tax Payment', '$200.00'], ['2024', 'Tax Charge', '$200.00'], ['2023', 'Tax Abatement', '$50.00']] }).files
  assert.deepEqual([past.tax.yearly_tax_amount, past.tax.county_taxable_value_amount, past.tax_1.tax_year, past.tax_1.yearly_tax_amount, past.tax_2], [300, 10000, 2024, 80, undefined])
  // A special assessment is on the summary only.
  assert.equal(run('100 SAMPLE ST', { amounts: 'Original Taxes $300.00 Adjustments $5.00 Total Billed $305.00' }).files.tax.yearly_tax_amount, 300)

  assert.throws(() => corrected({ later: [] }), /Summary and billing disagree/)
  assert.throws(() => corrected({ amounts: 'Original Taxes $390.00 Adjustments ($90.00) Total Billed $300.00' }), /Summary and billing disagree/)
  assert.throws(() => corrected({ amounts: '' }), /Summary and billing disagree/)
  assert.throws(() => corrected({ later: [back] }), /Billing and annual charge disagree/)
  assert.throws(() => corrected({ later: [now, back, ['2025', 'Tax Adjustment', '($10.00)']] }), /Billing and annual charge disagree/)
  assert.throws(() => corrected({ later: [now, back, ['2025', 'Tax Adjustment', 'n/a']] }), /Invalid tax amount/)
  assert.throws(() => run('100 SAMPLE ST', { later: [['2024', 'Tax Abatement', '($201.00)'], ['2024', 'Tax Charge', '$200.00']] }), /Negative annual tax/)
})
