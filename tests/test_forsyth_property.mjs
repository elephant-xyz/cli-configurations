// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runCli } from './run_cli.mjs'

const facts = {
  'BILL NUMBER': '3', PARCEL: '999   032', 'ACCOUNT NUMBER': '100001',
  'PROPERTY ADDRESS': '12 MAPLE DR', 'LEGAL DESCRIPTION': '1-1 999 LT 7 MAPLE GROVE',
}
const summary = (more) => `<html><body>
<div id="collapseParcelInfo"><table>${Object.entries({ ...facts, ...more }).map(([k, v]) => `<tr><th>${k}</th> <td>${v}</td></tr>`).join('')}</table></div>
<div id="collapseTaxInfo"><table><tbody><tr><td>3</td><td>2026</td><td>REAL</td><td>$ 100.00</td><td>$ 0.00</td><td>$ 100.00</td><td>$ 100.00</td><td>$ 0.00</td></tr></tbody></table></div>
<div id="collapseTaxHistory"><table><tr><th>YEAR</th></tr><tr><td>2026</td><td>MADE UP</td><td>$ 100.00</td><td>Y</td><td>$ 250000</td><td>$ 100000</td></tr></table></div>
<script>x({"value":"2,100001","dataSource":[{"TaxYear":2026,"TaxYearBilling":2026,"YearData":"2,100001"}]})</script></body></html>`
const request = {
  method: 'GET', url: 'https://forsythproperty.assurancegov.com/Property/Summary', multiValueQueryString: { pcliID: ['2'], pan: ['100001'] },
}
const transform = (group, more, asked = request) =>
  runCli('GA/Forsyth/transforms/' + group.toLowerCase() + '_forsythproperty', group, { summary: { request: asked, body: summary(more) } })

for (const group of ['County', 'Tax']) {
  test(group + ': the page of a parcel', () => {
    const { files } = transform(group)
    assert.equal(files.property.parcel_identifier, '999   032')
    assert.equal(files.property.property_legal_description_text, facts['LEGAL DESCRIPTION'])
    assert.equal(files.normalized_address.street_name, 'MAPLE')
    assert.equal(files.location.lot, '7')
  })

  test(group + ': an unusual parcel number, a unit and a missing legal description are written as they are', () => {
    const { files } = transform(group, { PARCEL: '999 013 L01', 'PROPERTY ADDRESS': '12 MAPLE DR 201', 'LEGAL DESCRIPTION': '&nbsp;' })
    assert.equal(files.property.parcel_identifier, '999 013 L01')
    assert.equal(files.property.property_legal_description_text, null)
    assert.equal(files.normalized_address.street_name, 'MAPLE')
    assert.equal(files.normalized_address.unit_identifier, '201')
    assert.equal(files.location.lot, null)
  })

  // validate refuses a parcel without a street; the script does not.
  test(group + ': an address that cannot be read is left to validate', () => {
    for (const address of ['', '999 032', 'MAPLE RD / OAK DR'])
      assert.throws(() => transform(group, { 'PROPERTY ADDRESS': address }), /street_name/)
    assert.throws(() => transform(group, { PARCEL: '999 013 L01', 'PROPERTY ADDRESS': '999 013 L01' }), /street_name/)
  })

  test(group + ': the page of another bill is refused', () => {
    assert.equal(transform(group, {}, { ...request, multiValueQueryString: { pcliID: ['4'], pan: ['100001'] } }).kind, 'reject')
    assert.equal(transform(group, { 'BILL NUMBER': '4' }).kind, 'reject')
  })
}
