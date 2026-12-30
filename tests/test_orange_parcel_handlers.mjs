import test from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from './run_cli.mjs'

const ID = '282201123400050'
const NO_SALES = '<tr><td colspan="8"> There are no sales for the selected parcel </td></tr>'
const SALE = '<tr class="DataRow"><td>01/02/2020</td><td>$100,000</td><td>20200000001</td><td>/</td><td>Warranty Deed</td></tr>'
const value = text => '<tr class="ValueRow"><td class="OperatorCell">+</td>' + (text ? '<td class="ValueCell"><span>' + text + '</span></td>' : '') + '</tr>'
const page = ({ situs, market = ['$75,000', '$70,000'], use = '0001 - Vacant Residential', sales = SALE, buildings = ['$0', '$0'], land = ['$75,000', '$70,000'], built = '', headers = ['Land', 'Building(s)', 'Market Value', 'Assessed Value'], legal = 'SAMPLE ESTATES 1/2 LOT 5', owner = '', mail = '', lots = [], columns = [land, buildings, market, ['$75,000', '$70,000']], years = [2026, 2025] }) => `
<h1>Property Record - 01-22-28-1234-00-050</h1>
<fieldset><legend>Physical Address</legend>${situs}<br>Orlando, FL 32801</fieldset>
<span id="PropertyUse">${use}</span><span id="PropertyDescription">${legal}</span>
<fieldset><legend>Names</legend>${owner}</fieldset><fieldset><legend>Mailing Address</legend>${mail}</fieldset>
<table id="LandGrid"><tr class="HeaderRow"><th>Land Use Code</th><th>Zoning</th><th>Land Units</th><th>Unit Price</th><th>Land Value</th></tr>
${lots.map(amount => '<tr class="DataRow"><td>0001 - Vacant Residential</td><td>R-1</td><td>1 Units</td><td>$1.00</td><td>' + amount + '</td></tr>').join('')}</table>
<table class="BenefitsGrid"><tr class="HeaderRow"><th>Tax Year Values</th>
${headers.map(name => '<th class="ValueColumnHeader">' + name + '</th>').join('')}</tr>
<tr><td><table>${years.map(year => '<tr class="MetaRow"><td class="MetaDescription">' + year + '</td><td><img title="Certified Tax Roll"></td></tr>').join('')}</table></td>
${columns.map(column => '<td class="DataCell"><table>' + column.map(value).join('') + '</table></td>').join('')}</tr></table>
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

for (const [transform, group] of [['property', 'County'], ['sales', 'Sales History'], ['taxes', 'Tax']]) {
  test('Orange ' + transform + ': a new parcel is land if its land is worth the whole market value', () => {
    const fresh = { situs: 'Sample Oak Dr', headers: ['Market Value', 'Assessed Value'], years: [2026], columns: [['$30,000'], ['$30,000']], lots: ['$20,000', '$10,000'] }
    const { files } = run(transform, group, fresh)
    assert.deepEqual([files.normalized_address.street_number, files.normalized_address.street_name, files.property.property_type], [null, 'SAMPLE OAK', 'LandParcel'])
    for (const fields of [{ lots: ['$20,000'] }, { lots: [] }, { lots: ['$30,000', ''] }, { built: '2026' }, { use: '0004 - Vacant Condo' }, { headers: ['Features', 'Assessed Value'] },
      { years: [2026, 2025], columns: [['$30,000', '$90,000'], ['$30,000', '$90,000']] }])
      assert.equal(run(transform, group, { ...fresh, ...fields }).reason, 'INVALID_STREET_OR_UNIT', JSON.stringify(fields))
    // A small correction below zero in an older year is no building.
    assert.equal(run(transform, group, { situs: 'Sample Oak Dr', buildings: ['$0', '($7)'] }).kind, 'completed')
    for (const buildings of [['($7)', '$0'], ['$0', '$7']]) assert.equal(run(transform, group, { situs: 'Sample Oak Dr', buildings }).reason, 'INVALID_STREET_OR_UNIT')
  })

  test('Orange ' + transform + ': an unusual unit form needs the same unit in the legal description', () => {
    const use = '0400 - Condo-Residential'
    const read = (situs, legal) => {
      const { reason, files } = run(transform, group, { situs, use, legal: 'SAMPLE CONDO 1/2 ' + legal })
      return reason ?? [files.normalized_address.street_name, files.normalized_address.street_suffix_type, files.normalized_address.unit_identifier].join('|')
    }
    for (const [situs, legal, unit] of [
      ['100 Sample Oak Rd Hngr 77', 'UNIT 77', '77'], ['100 Sample Oak Rd 5105', 'UNIT 5105 BLDG 2', '5105'], ['100 Sample Oak Rd Unit 2020 N', 'UNIT 2020 N', '2020 N'],
      ['100 Sample Oak Rd Unit 4C/N', 'UNIT 4C/N (LESS PART)', '4C/N'], ['100 Sample Oak Rd Unit C-9 A/K/A Unit 104', 'BLDG 1 UNIT C-9', 'C-9'],
      ['100 Sample Oak Rd Unit D/Ste 205', 'UNIT D A/K/A SUITE 205', 'D'], ['100 Sample Oak Rd Unit 7', 'UNIT 8', '7'],
    ]) assert.equal(read(situs, legal), 'SAMPLE OAK|Rd|' + unit, situs)
    for (const [situs, legal] of [['100 Sample Oak Rd Hngr 77', 'UNIT 78'], ['100 Sample Oak Rd 5105', 'UNIT 5'], ['100 Sample Oak Rd', 'UNIT 5'], ['100 Sample Oak Rd Bldg A', 'BLDG A UNIT 5'], ['100 Highway 50', 'UNIT 50']])
      assert.equal(read(situs, legal), 'MISSING_CONDOMINIUM_UNIT', situs)
    for (const [situs, legal] of [['100 Sample Oak Rd Unit 2020 N', 'UNIT 2020 S'], ['100 Sample Oak Rd Ste 310/330', 'UNIT 8101'], ['100 Sample Oak Rd Unit 3 A/K/A Unit 4', 'UNIT 3 AND UNIT 4'], ['Sample Oak Rd Hngr 77', 'UNIT 77']])
      assert.equal(read(situs, legal), 'INVALID_STREET_OR_UNIT', situs)
  })
}

test('Orange: a mailing address that cannot be read does not cost the parcel', () => {
  const company = mail => run('property', 'County', { situs: '100 Sample Oak Dr', owner: 'Sample Homes LLC', mail }).files
  assert.equal(company('200 Example St Ste 5<br>Orlando, FL 32801').normalized_address_mail.unit_identifier, '5')
  const files = company('200 Example St Ste 5 N<br>Orlando, FL 32801')
  assert.equal(files.company.name, 'Sample Homes LLC')
  assert.equal(files.normalized_address_mail, undefined)
})
