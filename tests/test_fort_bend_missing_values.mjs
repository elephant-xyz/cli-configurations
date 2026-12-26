// All parcels, addresses and amounts here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runCli } from './run_cli.mjs'

const cell = (key, value) => `<table><tr><td id="p_View_td${key}">${value}</td></tr></table>`
const table = (key, rows) => `<table id="p_View_${key}">${rows.map(r => '<tr>' + r.map(c => `<td>${c}</td>`).join('') + '</tr>').join('')}</table>`
const empty = Object.fromEntries('PropertyValueHeader VITotalImprovementMV VITotalLandMV VITotalMV VIAgUse VITotalAppraisedValue VIHomesteadCapLoss VITotalAssessedValueRP'
  .split(' ').map(key => [key, 'N/A']))
const year = (tax_year, building, land, market, assessed = market) => [tax_year, building, land, market, '$0', '$0', '$0', '$0', market, '$0', '$0', assessed]
const run = (group, { sales = [['5/1/2020', '', '', '2020000001', '-']], history = [year('2025', '$5', '$10', '$15')], districts = [], ...fields } = {}) => runCli(
  `TX/Fort_Bend/transforms/${group}_esearch`, { county: 'County', tax: 'Tax', sales_history: 'Sales History' }[group], { appraisal: {
    request: { method: 'GET', url: 'https://esearch.fbcad.org/Property-Detail/PropertyQuickRefID/R7' },
    body: Object.entries({ PropertyID: 'R7', PropertyAddress: '100 Maple LN, Richmond, TX 77406', GILegalDescription: 'EXAMPLE OAKS, BLOCK 1, LOT 2',
      GIPropertyType: 'Real Land', GITitle: '2026 GENERAL', VITitle: '2026 VALUE', EETitle: '2026 ENTITIES', ...empty, ...fields })
      .map(([key, value]) => cell(key, value)).join('') + table('tblSalesHistoryData', sales) + table('tblValueHistoryDataRP', history) +
      table('divEntitiesAndExemptionsData', districts),
  } })

test('an unusual or missing address keeps the parcel', () => {
  for (const [i, [raw, expected]] of [
    ['100 Maple LN, Richmond, TX 77406', '100|-|MAPLE|Ln|-|-|RICHMOND|77406'],
    ['Maple ST, REAR, Fresno, TX 77545', '-|-|MAPLE|St|-|REAR|FRESNO|77545'],
    ['100 W Maple RD, REAR #2, Stafford, TX 77477', '100|W|MAPLE|Rd|-|REAR 2|STAFFORD|77477'],
    ['100 Maple RD, SPC #4, Beasley, TX 77417', '100|-|MAPLE|Rd|-|4|BEASLEY|77417'],
    ['100 Maple RD, BLDG #B, Beasley, TX 77417', '100|-|MAPLE|Rd|-|BLDG B|BEASLEY|77417'],
    ['FM 999, REAR, Houston, TX 77053', '-|-|FM 999|-|-|REAR|HOUSTON|77053'],
    ['Maple Oak, Fresno, TX 77545', '-|-|MAPLE OAK|-|-|-|FRESNO|77545'],
    ['TIMBER LOT, Wallis, TX 77485', '-|-|-|-|-|-|WALLIS|77485'],
    ['0 Unknown, Wallis, TX 77485', '-|-|-|-|-|-|WALLIS|77485'],
    ['HL&P ROW, Houston, TX 77053', '-|-|-|-|-|-|HOUSTON|77053'],
    // The letter is the name of the street. Only validate refuses it.
    ['100 Avenue N, Rosenberg, TX 77471', '100|-|AVENUE N|-|-|-|ROSENBERG|77471'],
    ['100-104 Maple ST, Rosenberg, TX 77471', '100-104|-|MAPLE|St|-|-|ROSENBERG|77471'],
    ['100 & 102 Maple ST, Rosenberg, TX 77471', '100 & 102|-|MAPLE|St|-|-|ROSENBERG|77471'],
    ['100 1/2 Maple ST, Rosenberg, TX 77471', '100 1/2|-|MAPLE|St|-|-|ROSENBERG|77471'],
    ['100 7/8 Maple ST, Rosenberg, TX 77471', '100 7/8|-|MAPLE|St|-|-|ROSENBERG|77471'],
    ['100-B 9th ST, Rosenberg, TX 77471', '100-B|-|9TH|St|-|-|ROSENBERG|77471'],
    ['100 B Maple ST, REAR, Rosenberg, TX 77471', '100B|-|MAPLE|St|-|REAR|ROSENBERG|77471'],
    ['100 A S 9th ST, Rosenberg, TX 77471', '100A|S|9TH|St|-|-|ROSENBERG|77471'],
    ['100 C Maple ST, Rosenberg, TX 77471', '100C|-|MAPLE|St|-|-|ROSENBERG|77471'],
    ['100 J Maple RD, REAR, Rosenberg, TX 77471', '100|-|J MAPLE|Rd|-|REAR|ROSENBERG|77471'],
    ['100 B J Maple RD, Rosenberg, TX 77471', '100|-|B J MAPLE|Rd|-|-|ROSENBERG|77471'],
    ['100 B ST, Rosenberg, TX 77471', '100|-|B|St|-|-|ROSENBERG|77471'],
    ['100 Maple ST, Rosenberg 77471', '100|-|MAPLE|St|-|-|ROSENBERG|77471'],
  ].entries()) {
    const group = ['county', 'tax', 'sales_history'][i % 3]
    let files
    try { ({ files } = run(group, { PropertyAddress: raw })) } catch (error) {
      // The script writes the record. Validate refuses it as long as the schema asks for another street name.
      assert.match(error.message, /"valid":false.*street_name/, raw)
      assert.match(expected, /^[^|]*\|-\|(?:-|\w+ [NSEW])\|/, raw)
      continue
    }
    assert.ok(files, raw)
    const a = files.normalized_address
    assert.equal([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier,
      a.city_name, a.postal_code].map(v => v ?? '-').join('|'), expected)
  }
})

test('one unclear year or amount does not cost the parcel its others', () => {
  const history = [year('2025', '($5)', '$10', '$5'), year('2024', '$5', '$10', '$15'), year('2023', '$5', '$10', '$99'),
    year('2022', '$1', '$1', '$2'), year('2022', '$2', '$2', '$4'), ['2021', ...Array(8).fill('N/A')], year('2020', ...Array(3).fill('N/A')),
    // Without the farm value it is not known whether the two columns hold all of the land.
    ['2019', '$5', '$10', '$15', 'N/A', '$0', '$0', '$0', '$15', '$0', '$0', '$15']]
  for (const group of ['county', 'tax']) {
    const { files } = run(group, { history, districts: [['G01- Example General', 'HS', '$3', '$9'], ['G01- Example General', '', '$0', '$12']] })
    const written = Object.values(files).filter(f => f.tax_year && 'property_building_amount' in f)
      .map(f => [f.tax_year, f.property_building_amount, f.property_land_amount, f.property_market_value_amount, f.property_assessed_value_amount])
    assert.deepEqual(written.sort((a, b) => b[0] - a[0]), [[2025, null, 10, 5, 5], [2024, 5, 10, 15, 15], [2023, null, undefined, undefined, 99], [2019, 5, undefined, undefined, 15]])
  }
})

test('a district that a shared parcel repeats is written once', () => {
  const row = ['G01- Example General', '', 'N/A', 'N/A']
  for (const [group, name] of [['county', 'tax_jurisdiction_'], ['tax', 'tax_authority_']]) {
    const { files } = run(group, { districts: [row, row], history: [], PropertyValueHeader: '$15', VITotalImprovementMV: '$5', VITotalLandMV: '$10', VITotalMV: '$15', VILandAgMV: '$0', VIAgUse: '$0', VILandTimMV: '$0', VITimUse: '$0',
      VITotalAppraisedValue: '$15', VITotalAssessedValueRP: '$15' })
    assert.equal(files.tax_2026.property_market_value_amount, 15)
    assert.deepEqual(Object.keys(files).filter(key => key.startsWith(name)), [name + '1'])
  }
})

test('one impossible transfer date leaves the other transfers', () => {
  const sales = [['2/30/2020', '', '', '2020000001', '-'], ['?', '', '', '2020000002', '-'], ['5/1/2020', '', '', '2020000003', '-'], ['1/1/1970', '', '', '1970000001', '-']]
  for (const group of ['county', 'sales_history']) {
    const { files } = run(group, { sales })
    assert.deepEqual(Object.values(files).map(f => f.ownership_transfer_date).filter(Boolean), ['2020-05-01', '1970-01-01'])
  }
  assert.equal(run('sales_history', { sales: sales.slice(0, 2) }).kind, 'skip')
})

test('the page of another parcel is refused', () => {
  for (const group of ['county', 'tax', 'sales_history']) assert.equal(run(group, { PropertyID: 'R8' }).kind, 'reject')
})

test('a part of a block names no block, and a repeated cell or an empty title keeps the parcel', () => {
  for (const group of ['county', 'tax', 'sales_history']) {
    const blocks = { 'BLOCK S 1/2 9': null, 'BLOCK N 1/2 OF 9': null, 'BLOCK E': 'E', 'BLOCK No 9': null, 'BLOCK 9': '9' }
    for (const [text, block] of Object.entries(blocks)) assert.equal(run(group, { GILegalDescription: 'EXAMPLE OAKS, ' + text }).files.location.block, block, text)
    const repeated = (...cells) => ({ GILegalDescription: cells.join('</td></tr><tr><td id="q_View_tdGILegalDescription">'), EETitle: '' })
    assert.equal(run(group, repeated('EXAMPLE OAKS, BLOCK 1', 'EXAMPLE OAKS, BLOCK 1')).files.property.property_legal_description_text, 'EXAMPLE OAKS, BLOCK 1')
    assert.equal(run(group, repeated('EXAMPLE OAKS, BLOCK 1', 'EXAMPLE OAKS, BLOCK 2')).files.property.property_legal_description_text, null)
    assert.equal(run(group, { PropertyID: 'R7</td></tr><tr><td id="q_View_tdPropertyID">R8' }).kind, 'reject')
  }
})
