// All parcels, addresses, permits and amounts here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runCli } from './run_cli.mjs'
import { runHandler } from './run_handler.mjs'

const line = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier,
  a.city_name, a.postal_code].map(v => v ?? '-').join('|')
const escape = s => s.replace(/&/g, '&amp;').replace(/'/g, '&#039;')
function parcel(group, { number = '100', name = 'MAPLE ST', place = 'columbia-sc-29201', series = '', last = ['', ''], layer = {}, owner = '', legal = '', again = '', tms = 'R00001-01-01' } = {}) {
  const site = [number, name].filter(Boolean).join(' ')
  const slug = [number, name, place].filter((v, i) => v || (i === 2 && (number || name))).join('-').toLowerCase()
  const fields = { GID: '1', TMS: tms, Address_Nu: number, Address_Di: '', Address_Na: name, Zillow_Addr: slug, Address: site, Zoning_Pri: 'R1', Zoning_Sec: '',
    Taxable_Va: '10', Market_Val: '10', Building_V: '0', Land_Value: '10', Acreage: '1.000', Owner_Name: owner, Legal_Desc: legal, Bldg1_Beds: '0', Bldg1_Bath: '0', Bldg1_YrBu: '',
    Heated_SQF: '0 ft', Last_Sale_: last[0], Last_Sale1: last[1], MarkSeries: series, OptedOut: '0' }
  const get = (url, query) => ({ method: 'GET', url: 'https://richlandmaps.com/apps/api/' + url, multiValueQueryString: query })
  return runCli('SC/Richland/transforms/' + group + '_richlandmaps', { county: 'County', sales_history: 'Sales History' }[group], {
    parcel: { request: get('GetParcelData.php', { taxId: ['R00001-01-01'] }), body: '<Parcel>' + Object.entries(fields).map(([k, v]) => `<${k}>${escape(v)}</${k}>`).join('') + again + '</Parcel>' },
    layer: { request: get('layers/GetParcels.php', { where: ['tms=R00001-01-01'] }), body: { data: [{ TMS: 'R00001-01-01', Situs: escape(site).toLowerCase(), optedout: 'false', gid: '1',
      Acreage: '1', Primary_Zoning: 'R1', Secondary_Zoning: '', Year_Built: '', Heated_SqFt: '0', Total_SqFt: '0', Num_Beds: '0', Num_Baths: '0', ...layer }] } },
  })
}
// The script writes the record. Validate refuses it as long as the schema asks for a street.
function written(run, expected) {
  let files
  try { ({ files } = run()) } catch (error) {
    assert.match(error.message, /"valid":false.*street_name/)
    assert.match(expected, /^[^|]*\|-\|-\|/)
    return
  }
  assert.ok(files, expected)
  assert.equal(line(files.normalized_address), expected)
}

test('a parcel without its own house number keeps the street, never the number of a neighbour', () => {
  const sale = { series: '5/1/2020†100†Q' }
  for (const [i, [number, name, expected]] of [
    ['100', 'MAPLE ST', '100|-|MAPLE|St|-|-|COLUMBIA|29201'],
    ['NX821', 'MAPLE ST', '-|-|MAPLE|St|-|-|COLUMBIA|29201'],
    ['R 5', 'MAPLE ST', '-|-|MAPLE|St|-|-|COLUMBIA|29201'],
    ['1000BK', 'MAPLE ST', '-|-|MAPLE|St|-|-|COLUMBIA|29201'],
    ['S/W', 'MAPLE ST', '-|-|MAPLE|St|-|-|COLUMBIA|29201'],
    ['7-A', 'MAPLE ST', '7-A|-|MAPLE|St|-|-|COLUMBIA|29201'],
    ['E/S', "MILLIE'S LN", '-|-|MILLIES|Ln|-|-|COLUMBIA|29201'],
    // The parcel is north of the street, not on it.
    ['N OF', 'MAPLE ST', '-|-|-|-|-|-|COLUMBIA|29201'],
    ['', '', '-|-|-|-|-|-|COLUMBIA|29201'],
  ].entries()) written(() => parcel(i % 2 ? 'county' : 'sales_history', { number, name, ...sale }), expected)
  written(() => parcel('county', { name: 'MAPLE RD APT B1', place: '' }), '100|-|MAPLE|Rd|-|B1|-|-')
})

test('a lot in the street line is no part of the street', () => {
  for (const group of ['county', 'sales_history']) {
    const sale = { series: '5/1/2020†100†Q' }
    written(() => parcel(group, { ...sale, name: 'MAPLE RD LOT 32' }), '100|-|MAPLE|Rd|-|LOT 32|COLUMBIA|29201')
    written(() => parcel(group, { ...sale, number: '', name: 'MAPLE RD LOT 32' }), '-|-|MAPLE|Rd|-|LOT 32|COLUMBIA|29201')
    // The page repeats a field.
    written(() => parcel(group, { ...sale, again: '<Address_Na>MAPLE ST</Address_Na>' }), '100|-|MAPLE|St|-|-|COLUMBIA|29201')
    assert.equal(parcel(group, { ...sale, again: '<TMS>R00001-01-02</TMS>' }).kind, 'reject')
    for (const [legal, lot, block] of [
      ['LOT 9 BLOCK A  10X20', '9', 'A'], ['LOT 9 10X20', '9', null], ['LOT 7-A', '7-A', null], ['LOT 9 BLOCK 0-1', '9', '0-1'], ['LOT 9 BLOCK M-M 6X11', '9', 'M-M'], ['LOT 9 F/K/A PT LOT 9', '9', null], ['LOT D 10 X 20', 'D', null],
      ['LOT PT 9 FKA LOT 9', null, null], ['LOT 9 & 10 BLOCK 2 & 3', null, null], ['LOT 6 7 & 8', null, null], ['LOT B C & PT A', null, null], ['LOT 9 & PART LOT 5 BLOCK', null, null], ['LOT C, 170X65', 'C', null], ['LOT 9 BLOCK D  100', '9', 'D'], ['LOT 3-5', null, null], ['LOT PARCEL B', null, null],
    ]) {
      const { location } = parcel(group, { ...sale, legal }).files
      assert.deepEqual([location.lot, location.block], [lot, block], legal)
    }
  }
})

test('the latest sale can stand outside the history', () => {
  const layer = { Sale_Date: '20200501', Sale_Price: '500' }
  const sales = options => Object.values(parcel('county', options).files).filter(f => f.ownership_transfer_date)
    .map(f => [f.ownership_transfer_date, f.purchase_price_amount])
  assert.deepEqual(sales({ last: ['May 1, 2020', '$500'], layer }), [['2020-05-01', 500]])
  assert.deepEqual(sales({ last: ['May 1, 2020', '$500'], layer, series: '1/1/1970†0†NONE' }), [['2020-05-01', 500], ['1970-01-01', undefined]])
  // The map layer names another sale.
  assert.deepEqual(sales({ last: ['May 1, 2020', '$600'], layer, series: '1/2/2010†7†Q' }), [['2010-01-02', 7]])
  // Two prices for one day.
  assert.deepEqual(sales({ last: ['May 1, 2020', '$500'], layer, series: '5/1/2020†400†Q' }), [['2020-05-01', undefined]])
  assert.deepEqual(sales({ series: '2/30/2020†400†Q‡1/2/2010†7†Q' }), [['2010-01-02', 7]])
  assert.equal(parcel('sales_history', { last: ['January 1, 1970', '$0'] }).kind, 'skip')
  assert.ok(parcel('sales_history', { last: ['May 1, 2020', '$500'], layer }).files.sales_history_1)
})

test('an owner whose name is cut off is left out', () => {
  assert.equal(parcel('county', { owner: 'DOE JANE' }).files.person.first_name, 'Jane')
  for (const owner of ['DOE- JANE', "DOE JANE' A"]) assert.equal(parcel('county', { owner }).files.person, undefined)
})

test('the page of another parcel is refused', () => {
  for (const group of ['county', 'sales_history']) assert.equal(parcel(group, { tms: 'R00001-01-02' }).kind, 'reject')
})

const bill = (year, location, tms = '00001-01-01') => {
  const notice = 'R-' + year + '-1', row = (k, v) => `<div><strong>${k}</strong></div><div>${v}</div>`
  const charge = (k, v) => `<div class="col-6">${k}</div><div>${v}</div>`
  return ['bill-' + notice.toLowerCase(), { request: { method: 'POST', url: 'https://www7.richlandcountysc.gov/TreasurerTaxInfoPayment/Main', multiValueQueryString: { handler: ['GetRealEstate'] },
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `noticeNumber=${notice}&viewType=_PrintRealEstateReceipt&year=${year}` },
  body: '<html><body>Richland County Real Estate Property Tax Receipt' + row('Notice #', notice) + row('Tax Year', year) + row('Tax Map #', tms) + row('Location', location) +
    '<table><thead><tr><th>Total Assessment</th><th>Millage</th></tr></thead><tbody><tr><td>1</td><td>100</td><td>0.5</td></tr></tbody></table>' +
    ['County Tax', 'Current Payment'].map(k => charge(k, '50.00')).join('') +
    ['City Tax', 'County Sales-Cr', 'Homestead', 'County Relief', 'Solid Waste', 'City Pen', 'Pen/Cost'].map(k => charge(k, '0.00')).join('') + '</body></html>' }]
}
const receipts = (...bills) => runCli('SC/Richland/transforms/tax_www7', 'Tax', Object.fromEntries(bills))

test('a tax receipt without a house number keeps its street', () => {
  for (const [location, expected] of [
    ['100 MAPLE ST', '100|-|MAPLE|St|-|-|-|-'],
    ['129-A MAPLE ST', '129-A|-|MAPLE|St|-|-|-|-'],
    ['1000BK MAPLE ST', '-|-|MAPLE|St|-|-|-|-'],
    ['S/W MAPLE DR', '-|-|MAPLE|Dr|-|-|-|-'],
    ['S/W OF MAPLE RD', '-|-|-|-|-|-|-|-'],
    ['', '-|-|-|-|-|-|-|-'],
    ['100 MAPLE RD LOT 32', '100|-|MAPLE|Rd|-|LOT 32|-|-'],
  ]) written(() => receipts(bill('2025', location)), expected)
  // The newest bill cuts the street off.
  written(() => receipts(bill('2025', 'S/E MAPLE HOUSE R'), bill('2024', 'S/E MAPLE HOUSE RD')), '-|-|MAPLE HOUSE|Rd|-|-|-|-')
  assert.equal(receipts(bill('2025', '100 MAPLE ST'), bill('2024', '100 MAPLE ST', '00001-01-02')).kind, 'reject')
})

function permit(address, more = {}) {
  const a = { AddressTypeName: 'Site Address', IsMain: true, CountryTypeName: 'US', City: 'Columbia', StateName: 'SC', PostalCode: '29205', ...address }
  const show = unit => ['AddressLine1', 'PreDirection', 'AddressLine2', 'StreetTypeName', 'PostDirection', 'AddressLine3'].map(k => a[k])
    .concat(unit, a.City, a.StateName, a.PostalCode).filter(Boolean).join(' ')
  a.FullAddress = show(a.UnitOrSuite)
  const row = { ModuleName: 2, CaseNumber: 'BLD-1', CaseId: 'AB', MainParcel: '00001-01-01', CaseType: 'Roofing', CaseWorkclass: 'New', CaseStatus: 'Issued',
    IssueDate: '2024-03-04T00:00:00', Address: a, AddressDisplay: show(a.UnitOrSuite && 'Unit: ' + a.UnitOrSuite), ...more }
  return runHandler('SC/Richland/transforms/property_improvement_cityofcolumbiasc_energovweb', { 'permit-ab': {
    request: { method: 'POST', url: 'https://cityofcolumbiasc-energovweb.tylerhost.net/apps/selfservice/api/energov/search/search',
      headers: { tenantName: 'ColumbiaSCProd', 'Tyler-TenantUrl': 'ColumbiaSCProd' }, json: { SearchModule: 1, FilterModule: 2, ExactMatch: true, Keyword: 'BLD-1' } },
    body: { Success: true, Result: { TotalPages: 1, TotalFound: 1, PermitsFound: 1, EntityResults: [row] } } } }, { captures: { request_identifier: 'AB' } })
}

test('an unusual permit address keeps the permit', async () => {
  const street = { AddressLine1: '100', AddressLine2: 'Maple', StreetTypeName: 'Rd' }
  for (const [address, expected] of [
    [street, '100|-|MAPLE|Rd|-|-|COLUMBIA|29205'],
    [{ ...street, AddressLine2: 'Maple (Bldg 31)' }, '100|-|MAPLE|Rd|-|BLDG 31|COLUMBIA|29205'],
    [{ ...street, AddressLine2: 'Maple- Building 1', UnitOrSuite: 'Unit A & B' }, '100|-|MAPLE|Rd|-|BUILDING 1 UNIT A & B|COLUMBIA|29205'],
    [{ ...street, AddressLine2: 'Maple (Unit 29)' }, '100|-|MAPLE|Rd|-|29|COLUMBIA|29205'],
    [{ ...street, AddressLine2: 'Maple (Cath Lab)' }, '100|-|MAPLE|Rd|-|-|COLUMBIA|29205'],
    [{ ...street, StreetTypeName: 'Rd.', UnitOrSuite: 'Ste. 200' }, '100|-|MAPLE|Rd|-|STE 200|COLUMBIA|29205'],
    [{ ...street, StreetTypeName: 'Plaza', AddressLine3: 'UNIT' }, '100|-|MAPLE|Plz|-|-|COLUMBIA|29205'],
    [{ ...street, StreetTypeName: 'Arch' }, '100|-|MAPLE ARCH|-|-|-|COLUMBIA|29205'],
    [{ ...street, AddressLine3: '2F', UnitOrSuite: 'Suite' }, '100|-|MAPLE|Rd|-|-|COLUMBIA|29205'],
    [{ ...street, AddressLine1: '100 S' }, '100|S|MAPLE|Rd|-|-|COLUMBIA|29205'],
    [{ ...street, AddressLine1: '100; 104' }, '100; 104|-|MAPLE|Rd|-|-|COLUMBIA|29205'],
    [{ ...street, AddressLine1: '100 7/8' }, '100 7/8|-|MAPLE|Rd|-|-|COLUMBIA|29205'],
    [{ ...street, City: 'Colu7mbia', PostalCode: '0' }, '100|-|MAPLE|Rd|-|-|-|-'],
    [{ AddressLine1: '1 Mapletown' }, '-|-|-|-|-|-|COLUMBIA|29205'],
    [{ AddressLine1: '2474 Maple Avenue Unit A' }, '2474|-|MAPLE|Ave|-|A|COLUMBIA|29205'],
    [{ AddressLine1: '2474 Maple Avenue Unit A', UnitOrSuite: 'B' }, '2474|-|MAPLE|Ave|-|-|COLUMBIA|29205'],
  ]) {
    const { files, reason } = await permit(address)
    assert.ok(files, expected + ': ' + reason)
    assert.equal(line(files.normalized_address), expected)
  }
  const { files } = await permit(street, { ApplyDate: 'soon', ClosedDate: '2024-05-06T00:00:00' })
  assert.deepEqual([files.property_improvement.application_received_date, files.property_improvement.permit_close_date], [null, '2024-05-06'])
  assert.equal((await permit(street, { CaseNumber: 'BLD-2' })).kind, 'reject')
})
