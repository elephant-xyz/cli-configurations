// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runCli } from './run_cli.mjs'
import { runHandler } from './run_handler.mjs'

const field = (key, value) => `<table><tr><td id="p_View_td${key}">${value}</td></tr></table>`
const table = (key, rows) => `<table id="p_View_${key}">${rows.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('')}</table>`
const na = Object.fromEntries('PropertyValueHeader VITotalImprovementMV VITotalLandMV VITotalMV VIAgUse VITotalAppraisedValue VIHomesteadCapLoss VITotalAssessedValueRP'
  .split(' ').map((key) => [key, 'N/A']))
const farm = ['2024', '$0', '$10', '$10', '$1,500,000', '$20,000', '$500', '$40', '$20,050', '$0', '$0', '$20,050']
const plain = ['2023', '$5', '$10', '$15', '$0', '$0', '$0', '$0', '$15', '$0', '$0', '$15']
const page = ({ legal = 'EXAMPLE OAKS, BLOCK 1, LOT 2', history = [plain], ...fields }) => Object.entries({
  PropertyID: 'R7', PropertyAddress: '100 Maple LN, Richmond, TX 77406', GILegalDescription: legal, GIPropertyType: 'Real Land',
  GITitle: '2026 GENERAL', VITitle: '2026 VALUE', EETitle: '2026 ENTITIES', OIOwnerName: 'Doe, Jane', ...na, ...fields,
}).map(([key, value]) => field(key, value)).join('') + table('tblSalesHistoryData', [['5/1/2020', 'Roe, Richard', 'Doe, Jane', '2020000001', '-']]) +
  table('tblValueHistoryDataRP', history)
const run = (group, options) => runCli('TX/Fort_Bend/transforms/' + group + '_esearch', { county: 'County', tax: 'Tax', sales_history: 'Sales History' }[group],
  { appraisal: { request: { method: 'GET', url: 'https://esearch.fbcad.org/Property-Detail/PropertyQuickRefID/R7' }, body: page(options) } })

test('the market value includes farm and timber land', () => {
  for (const group of ['county', 'tax']) {
    const { files } = run(group, { history: [farm, plain] })
    const values = (x) => [x.property_land_amount, x.property_market_value_amount, x.agricultural_valuation_amount, x.property_assessed_value_amount]
    assert.deepEqual(values(files.tax_2024), [1500510, 1500510, 20000, 20050])
    assert.deepEqual(values(files.tax_2023), [10, 15, 0, 15])
    // The current roll year has the same values in named fields.
    const current = run(group, { history: [plain], PropertyValueHeader: '$20,050', VITotalImprovementMV: '$0', VITotalLandMV: '$10', VITotalMV: '$10',
      VILandAgMV: '$1,500,000', VIAgUse: '$20,000', VILandTimMV: '$500', VITimUse: '$40', VITotalAppraisedValue: '$20,050', VIHomesteadCapLoss: '$0',
      VITotalAssessedValueRP: '$20,050' })
    assert.deepEqual(values(current.files.tax_2026), [1500510, 1500510, 20000, 20050])
    // Without the proof in the appraised value it is not clear what the two columns hold. They are left out.
    const [year, ...rest] = farm
    const unproven = run(group, { history: [[year, ...rest.slice(0, 7), '$99', ...rest.slice(8)]] })
    assert.deepEqual(values(unproven.files.tax_2024), [undefined, undefined, 20000, 20050])
  }
})

test('the lot is one lot', () => {
  const lots = {
    'LOT 2': '2', 'LOT 1-B, ACRES 2': '1-B', 'LOT 5 (PT), (50 X 100)': '5', 'LOT 10, 4105-000-0100': '10', 'LOT 5, ACRES 0.6': '5',
    'LOT 1,2,3': null, 'LOT 1 & 2': null, 'LOT 13-15': null, 'LOT 12 - 13': null, 'LOTS 3 THRU 5': null, 'LOT 9 THRU 12': null, 'LOT 36 & (PT) 37': null,
    "LOT 5 (S 22') & LOT 6": null, 'LOT 14 AND 15': null,
  }
  for (const [text, expected] of Object.entries(lots)) {
    const { files } = run('sales_history', { legal: 'EXAMPLE OAKS, BLOCK 1, ' + text })
    assert.deepEqual([files.location.lot, files.location.block], [expected, '1'], text)
    assert.equal(files.property.property_legal_description_text, 'EXAMPLE OAKS, BLOCK 1, ' + text)
  }
  for (const group of ['county', 'tax']) assert.equal(run(group, { legal: 'EXAMPLE OAKS, BLOCK 1, LOT 1,2' }).files.location.lot, null)
})

test('a city permit has its unit with the building, or none', async () => {
  const unit = async (UNITORSUITE, DESCRIPTION = '') => {
    const where = "PERMITNUMBER = 'BLD-1'"
    const { files } = await runHandler('TX/Fort_Bend/transforms/property_improvement_interactivemaps', { permit: {
      request: { method: 'GET', url: 'https://interactivemaps.sugarlandtx.gov/512/rest/services/Planning/Permits/MapServer/0/query',
        multiValueQueryString: { where: [where], outFields: ['*'] } },
      body: { features: [{ attributes: { PERMITNUMBER: 'BLD-1', PERMITTYPE: 'BUILDING - ELECTRICAL', PERMITWORKCLASS: 'REMODEL', PERMITSTATUS: 'COMPLETE',
        ISSUEDATE: 1700000000000, ADDRESSLINE1: '100', ADDRESSLINE2: 'MAPLE', CITY: 'SUGAR LAND', STATE: 'TX', POSTALCODE: '77478', UNITORSUITE, DESCRIPTION } }] },
    } })
    return files.normalized_address.unit_identifier
  }
  assert.equal(await unit('STE 101'), '101')
  assert.equal(await unit('BLDG 1 SUITE 101'), 'BLDG 1 UNIT 101')
  assert.equal(await unit('BLDG 5', 'New roof on building 5'), 'BLDG 5')
  assert.equal(await unit('STE 804', 'Salon, Building 08, Unit 804'), 'BLDG 8 UNIT 804')
  assert.equal(await unit('6', 'New office condo building #6, 4 units'), 'BLDG 6')
  assert.equal(await unit('101', 'New salon in unit 444'), null)
  assert.equal(await unit('BLDG 1 SUITE 101', 'Work in building 2'), null)
  assert.equal(await unit('101', 'Building a 2 story house'), '101')
})
