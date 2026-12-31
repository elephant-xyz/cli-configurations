// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const deed = (SaleDate, OwnerName, more = {}) => ({ SaleDate, Price: '100', Book: '00011', Page: '00022', SaleType: 'WARRANTY DEED', OwnerName, ConfidentialFlag: 'N', ...more })
function card({ sales = [deed('03/09/1999', 'SAMPLE ANN')], owners = ['SAMPLE ANN'], values = [['2025', '30', '20', '50']], land = { SqFt: '5000', Front: '50', Depth: '100' }, extra = '' } = {}) {
  const propertyDetail = { PCN: '00000000000000010', FormattedPCN: '00-00-00-00-00-000-0010', ConfidentialFlag: 'N', Location: '1 SAMPLE DR', LegalDesc: 'SAMPLE OAKS LT 1',
    OwnerName: 'SAMPLE ANN', SaleDate: sales[0].SaleDate, Book: sales[0].Book, Page: sales[0].Page, PropertyUse: '0100 - SINGLE FAMILY', UseCode: '0100', Units: '1' }
  const label = (key, value) => `<span id="MainContent_lbl${key}">${value}</span>`
  const model = { propertyDetail, ownerInfo: owners, salesInfo: sales, taxInfo: [], assessmentInfo: [], landDetails: [land], extraDetails: [], structuralDetails: {},
    appraisalInfo: values.map(([TaxYear, ImprovementValue, LandValue, TotalMarketValue]) => ({ TaxYear, ImprovementValue, LandValue, TotalMarketValue })) }
  return '<table>' + label('Location', propertyDetail.Location) + label('PCN', propertyDetail.FormattedPCN) + ['LegalDesc', 'SaleDate', 'Book', 'Page'].map((k) => label(k, propertyDetail[k])).join('') + '</table>' +
    '<table id="salesTable">' + sales.map((s) => `<tr><td>${s.SaleDate}</td><td>$${s.Price}</td><td>${s.Book} / ${s.Page}</td><td>${s.SaleType}</td><td>${s.OwnerName}</td></tr>`).join('') + '</table>' + extra + '\n' +
    'var model = ' + JSON.stringify(model) + ';\n'
}
const run = (group, options) => runHandler('FL/Palm_Beach/transforms/' + group + '_pbcpao',
  { card: { request: { method: 'GET', url: 'https://pbcpao.gov/Property/Details', multiValueQueryString: { parcelId: ['00000000000000010'] } }, body: card(options) } })
const names = (files, kind) => Object.keys(files).filter((name) => name.startsWith(kind))
const refused = { kind: 'reject', reason: 'INVALID_SOURCE_EVIDENCE' }

test('a deed with a line per buyer is one transfer with all its buyers', async () => {
  const sales = [deed('03/09/1999', 'SAMPLE ANN'), deed('03/09/1999', 'EXAMPLE BOB'), deed('03/01/1999', 'EXAMPLE BOB', { SaleType: '' })]
  const { files, links } = await run('county', { sales })
  assert.deepEqual(names(files, 'sales_history_'), ['sales_history_0'])
  assert.equal(files.sales_history_0.ownership_transfer_date, '1999-03-09')
  assert.equal(links.filter((link) => link.startsWith('sales_history_0 > person_')).length, 2)
  assert.deepEqual(names((await run('sales_history', { sales })).files, 'sales_history_'), ['sales_history_0'])
})

test('a confidential buyer on a second line stays out', async () => {
  const { links } = await run('county', { sales: [deed('03/09/1999', 'SAMPLE ANN'), deed('03/09/1999', 'EXAMPLE BOB', { ConfidentialFlag: 'Y' })] })
  assert.equal(links.filter((link) => link.startsWith('sales_history_0 > person_')).length, 1)
})

test('lines of one deed that contradict each other are refused', async () => {
  for (const more of [{ Price: '9' }, { SaleType: 'QUIT CLAIM' }, { SaleDate: '02/09/1999' }])
    for (const group of ['county', 'sales_history'])
      assert.deepEqual(await run(group, { sales: [deed('03/09/1999', 'SAMPLE ANN'), deed('03/09/1999', 'SAMPLE ANN', more)] }), refused)
})

test('a year whose components do not add up keeps only its total', async () => {
  for (const group of ['county', 'tax']) {
    const { files } = await run(group, { values: [['2025', '30', '20', '50'], ['2024', '30', '20', '40']] })
    const value = ({ property_building_amount: b, property_land_amount: l, property_market_value_amount: m }) => [b, l, m].map((v) => v ?? null)
    assert.deepEqual(value(files.tax_2025), [30, 20, 50])
    assert.deepEqual(value(files.tax_2024), [null, null, 40])
  }
})

test('an owner printed twice is one, and a primary owner who is not listed is refused', async () => {
  const { links } = await run('county', { owners: ['SAMPLE ANN', 'SAMPLE ANN &'] })
  assert.equal(links.filter((link) => link === 'person_0 > property').length, 1)
  assert.deepEqual(await run('county', { owners: ['EXAMPLE BOB'] }), refused)
})

test('the lot has whole feet or none', async () => {
  const { files } = await run('county', { land: { SqFt: '5000', Front: '27.2', Depth: '100' } })
  assert.deepEqual([files.lot.lot_length_feet, files.lot.lot_width_feet], [null, 100])
})

// The page prints two history tables, an id used twice and a table without an id.
const historyPage = '<div id="history"><table><tr><th>Tax Year</th><th>2025</th><th>2024</th></tr>' +
  '<tr><td>Total Market Value</td><td>$50</td><td>$40</td></tr><tr><td>Total Market Value</td><td>$1</td><td>$2</td></tr></table></div>' +
  '<div id="twice"><table><tr><th>Other</th><th>2025</th></tr></table></div><div id="twice"></div>'

test('yearly values are cited to the first row with their label, under their year', async () => {
  for (const group of ['county', 'tax']) {
    const { mapped } = await run(group, { values: [['2025', '30', '20', '50'], ['2024', '30', '20', '40']], extra: historyPage })
    const cells = (entity) => ['tax_year', 'property_market_value_amount'].flatMap((field) => mapped.filter((m) => m.entity === entity && m.field === field).map((m) => m.selector))
    const at = (row, cell) => `#history > table:nth-child(1) > tbody:nth-child(1) > tr:nth-child(${row}) > ${cell}`
    assert.deepEqual(cells('tax_2025'), [at(1, 'th:nth-child(2)'), at(2, 'td:nth-child(2)')])
    assert.deepEqual(cells('tax_2024'), [at(1, 'th:nth-child(3)'), at(2, 'td:nth-child(3)')])
  }
})
