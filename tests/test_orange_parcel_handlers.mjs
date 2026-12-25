import test from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from './run_cli.mjs'

const ID = '282201123400050'
const NO_SALES = '<tr><td colspan="8"> There are no sales for the selected parcel </td></tr>'
const SALE = '<tr class="DataRow"><td>01/02/2020</td><td>$100,000</td><td>20200000001</td><td>/</td><td>Warranty Deed</td></tr>'
const value = text => '<tr class="ValueRow"><td class="OperatorCell">+</td>' + (text ? '<td class="ValueCell"><span>' + text + '</span></td>' : '') + '</tr>'
const page = ({ situs, market = ['$75,000', '$70,000'], use = '0001 - Vacant Residential', sales = SALE, buildings = ['$0', '$0'], land = ['$75,000', '$70,000'], built = '', headers = ['Land', 'Building(s)', 'Market Value', 'Assessed Value'] }) => `
<h1>Property Record - 01-22-28-1234-00-050</h1>
<fieldset><legend>Physical Address</legend>${situs}<br>Orlando, FL 32801</fieldset>
<span id="PropertyUse">${use}</span><span id="PropertyDescription">SAMPLE ESTATES 1/2 LOT 5</span>
<table class="BenefitsGrid"><tr class="HeaderRow"><th>Tax Year Values</th>
${headers.map(name => '<th class="ValueColumnHeader">' + name + '</th>').join('')}</tr>
<tr><td><table>${[2026, 2025].map(year => '<tr class="MetaRow"><td class="MetaDescription">' + year + '</td><td><img title="Certified Tax Roll"></td></tr>').join('')}</table></td>
${[land, buildings, market, ['$75,000', '$70,000']].map(column => '<td class="DataCell"><table>' + column.map(value).join('') + '</table></td>').join('')}</tr></table>
${built && '<table class="PrintableGrid"><tr><td class="HeaderColumn">Actual Year Built</td><td>' + built + '</td></tr></table>'}
<table id="SalesGrid"><tr class="HeaderRow"><th>Sale Date</th><th>Sale Amount</th><th>Instrument #</th><th>Book/Page</th><th>Deed Code</th></tr>${sales}</table>`
const run = (transform, group, fields) => runCli('FL/Orange/transforms/' + transform, group, { 'property-card': {
  request: { method: 'GET', url: 'https://prc.ocpafl.org/Searches/vabparcel.aspx/PDF/false/PID/' + ID }, body: page(fields),
} }, { captures: { request_identifier: ID } })

for (const [transform, group] of [['property', 'County'], ['sales', 'Sales History'], ['taxes', 'Tax']])
  test('Orange ' + transform + ': land without a building needs no house number', () => {
    const address = fields => {
      const { reason, files } = run(transform, group, fields)
      return reason ?? [files.normalized_address, files.property.property_type]
    }
    for (const [situs, number, name, suffix] of [['W Sample Oak Dr', null, 'SAMPLE OAK', 'Dr'], ['16Th Ave', null, '16TH', 'Ave'], ['100 Sample Oak Dr', '100', 'SAMPLE OAK', 'Dr']]) {
      const [found, type] = address({ situs })
      assert.deepEqual([found.street_number, found.street_name, found.street_suffix_type, type], [number, name, suffix, 'LandParcel'], situs)
    }
    for (const fields of [
      { situs: 'Sample Oak Dr', buildings: ['$90,000', '$0'] }, { situs: 'Sample Oak Dr', buildings: ['', '$0'] }, { situs: 'Sample Oak Dr', buildings: ['$0'] }, { situs: 'Sample Oak Dr', buildings: ['$0', '$90,000'] },
      { situs: 'Sample Oak Dr', use: '0200 - Mobile Home' }, { situs: 'Unassigned Address Rd' }, { situs: 'Sample Dr - Elm St' }, { situs: 'Sample Dr-Elm St' }, { situs: 'NW Cor Elm St' }, { situs: 'Sample Dr To Elm St' }, { situs: 'Public ROW' },
      { situs: 'Sample Oak Dr', use: '0200 - Mobile&nbsp;Home' }, { situs: 'Public Right Of Way' }, { situs: 'Sample Oak Dr', built: '1990' },
      { situs: 'Sample Oak Dr', use: '3901 - Hotel Condo' }, { situs: 'Sample Oak Dr Unit 5' }, { situs: 'Via Sample' }, { situs: '0 Sample Oak Dr' },
      { situs: 'Unnamed Dr' }, { situs: 'Not Assigned Rd' }, { situs: 'N Side Sample Oak Dr' }, { situs: 'NWC Sample Oak Dr' }, { situs: 'Northwest Corner Sample Oak Dr' }, { situs: 'Sample Dr Or Elm St' }, { situs: 'Sample Oak Dr & Elm St' }, { situs: 'Sample Oak And Elm St' },
    ]) assert.equal(address(fields), 'INVALID_STREET_OR_UNIT', JSON.stringify(fields))
    // Without the land header the zero is the land value.
    assert.notEqual(run(transform, group, { situs: 'Sample Oak Dr', headers: ['Building(s)', 'Market Value', 'Assessed Value'], land: ['$0', '$0'], buildings: ['$90,000', '$90,000'] }).kind, 'completed')
  })

test('Orange: a parcel that was never sold has no sales', () => {
  const fields = { situs: '100 Sample Oak Dr', sales: NO_SALES }
  const { files } = run('property', 'County', fields)
  assert.equal(Object.keys(files).some(name => name.startsWith('sales_history')), false)
  assert.deepEqual(run('sales', 'Sales History', fields), { kind: 'skip', reason: 'NO_SALES' })
  for (const sales of ['<tr><td>Sales are not available</td></tr>', NO_SALES + SALE.replace(' class="DataRow"', '')])
    assert.equal(run('sales', 'Sales History', { ...fields, sales }).reason, 'UNRECOGNIZED_SALE_ROWS')
})

test('Orange: a year without separate land and building values keeps its other values', () => {
  for (const [transform, group] of [['property', 'County'], ['taxes', 'Tax']]) {
    const { files } = run(transform, group, { situs: '100 Sample Oak Dr', land: ['$75,000', ''], buildings: ['$0', ''] })
    assert.deepEqual([files.tax_2026.property_land_amount, files.tax_2026.property_building_amount], [75000, 0])
    assert.deepEqual([files.tax_2025.property_market_value_amount, files.tax_2025.property_land_amount, files.tax_2025.property_building_amount], [70000, undefined, null])
    const next = run(transform, group, { situs: '100 Sample Oak Dr', land: ['', '$60,000'], buildings: ['', '$10,000'] }).files
    assert.deepEqual([next.tax_2026.property_building_amount, next.tax_2025.property_land_amount, next.tax_2025.property_building_amount], [null, 60000, 10000])
    for (const fields of [{ land: ['$75,000'] }, { market: ['', '$70,000'] }])
      assert.equal(run(transform, group, { situs: '100 Sample Oak Dr', ...fields }).reason, 'MISALIGNED_TAX_VALUES')
  }
})
