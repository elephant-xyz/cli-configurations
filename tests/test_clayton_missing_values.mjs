// Only `elephant-cli validate` refuses a record. All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runCli } from './run_cli.mjs'
import { runHandler } from './run_handler.mjs'

const root = 'https://publicaccess.claytoncountyga.gov'
const pin = '09999 001001'
const CSV = '"parid","sale_date","sale_price","sale_key","book","page","grantor","grantee"'
const sale = (day, price, key, seller = 'MAPLE ANN') =>
  `"${pin}","${day} 12:00:00 AM","${price}","${key}","100","${key}","${seller}","OAK BEN"`

// Each page is a list of sections, each section a list of rows. The defaults are an ordinary parcel.
const residential = (card = {}, sale = {}, values = {}) => ({
  RESIDENTIAL: Object.entries({
    'Card #': '1', Year: '2026', 'Year Built': '2001', 'Living Area': '1,500', '% Complete': '100%', Stories: '1',
    Bedrooms: '2', 'Full Baths': '1', 'Half Baths': '', ...card,
  }),
  APPEAL_SALE_INFO: Object.entries({ 'Latest Sale Date': '', 'Sale Price': '', ...sale }),
  RESIDENTIAL_ASMT: Object.entries({ 'Land FMV': '20,000', 'Improvement - FMV': '80,000', 'Total - FMV': '100,000', ...values }),
})
const permits = (detail, ...rows) => ({
  PERMITS: Object.entries(detail),
  PERMITS_SUMMARY: [['Permit #', 'Amount', 'Date', 'Status'], ...rows],
})
const profile = (year, assessed = '40,000', district = '1 - COUNTY FIRE') => ({
  DEK_PROFILE: [['Tax Year', year], ['Tax District/Description', district]],
  DEK_PROF_C1: [['', '', '', '', '', 'Total Millage Rate'], ['', '', '', '', '', '41.5']],
  DEK_PROF_C2_2: [['Property Class', 'R3 - Residential'], ['Exemptions', '']],
  DEK_PROF_C6: [['Year', 'Cycle', 'Billed'], ['2026', '1', '900.00'], ['2025', '1', '800.00'], ['Total:', '', '1,700.00']],
  DEK_PROF_C7: [['', '', assessed]],
  DEK_PROF_P3: [['Owner', '', '', '', '', '', ''], ['OAK BEN', '', '7 ELM ST', '', 'JONESBORO', 'GA', '30236']],
})
const PAGES = {
  residential: residential(),
  land: { LAND_MAIN: [['Year', '2026'], ['Zoning', 'R']], LAND_SUMMARY: [['Line'], ['1']] },
  oby: null,
  'dek-profile': profile('2026'),
  'value-history-main': {
    VALUE_HISTORY_MAIN: [['Year', 'Land', 'Building', '', 'Total'], ['2026', '20,000', '80,000', '', '100,000'], ['2025', '19,000', '70,000', '', '89,000']],
    VALUE_HIST_ASMT: [['Year', '', '', 'Total'], ['2026', '', '', '40,000'], ['2025', '', '', '35,600']],
  },
  'permits-summary': null,
  'tax-by-authority': { TAX_BY_AUTHORITY: [['Code', '', 'Name'], ['COUNTY - OPER', '', 'COUNTY OPERATIONS']] },
  transfers: [sale('06/01/2020', '90000', '11')],
}
const page = (sections, { mode, year, site, more }) => `<html><body>
<input id="hdXPin" value="${pin}"><input id="hdPin" value="${pin}"><input id="hdMode" value="${mode.toUpperCase()}">
<input id="hdXTaxYr" value="${year}"><input id="hdTaxYear" value="${year}">
<h1><table><tr><td class="DataletHeaderTop">PARID: ${pin}</td></tr><tr><td class="DataletHeaderBottom" align="right">${site}</td></tr></table></h1>
${more ? '<a title="next page"></a>' : ''}<div class="holder">${typeof sections === 'string' ? sections : sections ? '' : '-- No Data --'}</div>
${typeof sections === 'string' ? '' : Object.entries(sections ?? {}).map(([name, rows], i) => `<div id="datalet_div_${i}" name="${name}"><table id="t${i}">${
  rows.map((row) => '<tr>' + row.map((cell) => `<td>${cell}</td>`).join('') + '</tr>').join('')}</table></div>`).join('\n')}
</body></html>`

function run(transform, group, pages = {}, { site = '12 MAPLE ST', more } = {}) {
  const captures = {}
  for (const [name, content] of Object.entries({ ...PAGES, ...pages })) {
    const prior = /^dek-profile-(\d{4})$/.exec(name)?.[1]
    const own = 'cst-' + name
    if (name === 'transfers') {
      const token = '00000000-0000-4000-8000-000000000001'
      captures['cst-report'] = {
        request: { method: 'GET', url: root + '/reports/ShowReport.aspx', multiValueQueryString: { parid: [pin], taxyr: ['2026'], reportClass: ['CSVSales'] } },
        body: `<body onload="window.location = 'showreport.aspx?internal=csv&d=${token}'"></body>`,
      }
      captures[own] = {
        request: { method: 'GET', url: root + '/reports/showreport.aspx', multiValueQueryString: { internal: ['csv'], d: [token] } },
        body: [CSV, ...content].join('\r\n'),
      }
      continue
    }
    const mode = prior ? 'dek_profile' : name.replace(/-/g, '_')
    captures[own] = {
      request: { method: 'GET', url: root + '/Datalets/Datalet.aspx', multiValueQueryString: { mode: [mode], pin: [pin], ...(prior ? { taxyr: [prior] } : {}) } },
      body: page(content, { mode, year: prior ?? '2026', site, more: more && name === 'residential' }),
    }
  }
  const wanted = group === 'Tax' ? /dek|value|authority/ : /^(?!.*authority)/
  return runCli('GA/Clayton/transforms/' + transform, group, Object.fromEntries(Object.entries(captures).filter(([name]) => wanted.test(name))))
}
const county = (...args) => run('county_publicaccess', 'County', ...args)
const sales = (...args) => run('sales_history_publicaccess', 'Sales History', ...args)
const tax = (...args) => run('tax_publicaccess_tax', 'Tax', ...args)
const kinds = (files, prefix) => Object.keys(files).filter((name) => name.startsWith(prefix)).sort()

test('an ordinary parcel is read as before', () => {
  const { files } = county()
  assert.equal(files.property.build_status, 'Improved')
  assert.equal(files.property.property_structure_built_year, 2001)
  assert.equal(files.layout.is_finished, true)
  assert.equal(kinds(files, 'layout_room').length, 3)
  assert.equal(files.tax_2026.yearly_tax_amount, 900)
  assert.equal(files.tax_2026.millage_rate, 41.5)
  assert.equal(files.tax_2026.property_market_value_amount, 100000)
  assert.equal(tax().files.tax_2025.property_assessed_value_amount, 35600)
  assert.equal(sales().files.sales_history_11.purchase_price_amount, 90000)
})

test('permits without a number, repeated ones and those of another address', () => {
  const list = (...args) => {
    const { files } = county({ 'permits-summary': permits(...args) })
    return kinds(files, 'property_improvement').map((name) => files[name])
  }
  const closed = 'C - Closed Permit'
  const blank = list({ 'Permit #': '', 'Permit Date': '01/02/2001', Status: closed, 'Permit Type': 'ROOF', 'Closed Date': '03/04/2001' }, ['', '', '01/02/2001', closed])
  assert.deepEqual(blank.map((p) => [p.permit_number, p.permit_issue_date, p.permit_close_date, p.improvement_type]), [[null, '2001-01-02', '2001-03-04', 'Roofing']])
  const other = ['77', '', '05/06/2003', closed]
  const detail = { 'Permit #': '66', 'Permit Date': '01/02/2001', Status: closed, 'Permit Type': 'ROOF' }
  assert.deepEqual(list(detail, ['66', '', '01/02/2001', closed], other, other).map((p) => p.permit_number), ['66', '77'])
  // The permit of another house or street is left out, however often it is listed. The others stay.
  for (const Address of ['14 MAPLE ST', '12 OAK ST'])
    assert.deepEqual(list({ ...detail, Address }, ['66', '', '01/02/2001', closed], ['66', '', '01/02/2001', closed], other).map((p) => p.permit_number), ['77'])
  assert.equal(list({ ...detail, Address: "0 M'APLE ST" }, ['66', '', '01/02/2001', closed]).length, 1)
  // Details that belong to none of the rows are not used.
  assert.deepEqual(list({ ...detail, 'Permit #': '99' }, other).map((p) => [p.permit_number, p.improvement_type]), [['77', null]])
})

test('buildings that are unfinished, one of several or of another year', () => {
  const unfinished = county({ residential: residential({ '% Complete': '80%', 'Living Area': '', 'Year Built': '' }) }).files
  assert.equal('build_status' in unfinished.property, false)
  assert.deepEqual([unfinished.layout.is_finished, unfinished.layout.livable_area_sq_ft, unfinished.layout.built_year], [false, null, null])
  assert.equal(kinds(unfinished, 'layout_room').length, 0)

  const several = county({}, { more: true }).files
  assert.equal(several.property.property_structure_built_year, null)
  assert.equal('build_status' in several.property, false)
  assert.equal(several.layout.built_year, 2001)

  const old = county({ residential: residential({ Year: '2025' }), land: { LAND_MAIN: [['Year', '2025'], ['Zoning', 'R']] } }).files
  assert.equal('property_structure_built_year' in old.property, false)
  assert.equal(old.property.zoning, null)
  assert.equal(kinds(old, 'layout').length + kinds(old, 'structure').length, 0)
})

test('a parcel without any data keeps its address, an error page is refused', () => {
  const none = { residential: null, land: null, 'dek-profile': null, 'value-history-main': null, transfers: [] }
  assert.equal(county(none).files.normalized_address.street_name, 'MAPLE')
  assert.deepEqual(sales(none), { kind: 'skip', reason: 'NO_QUALIFYING_SALE' })
  const broken = 'The system encountered a problem and cannot complete the requested action.'
  assert.deepEqual(county({ residential: broken }), { kind: 'reject', reason: 'INVALID_SOURCE_EVIDENCE' })
  assert.deepEqual(sales({ residential: broken }), { kind: 'reject', reason: 'INVALID_SOURCE_EVIDENCE' })
})

test('land without a street name is refused only by validate', () => {
  assert.throws(() => county({}, { site: '0' }), /"valid":false.*street_name/s)
})

test('tax years: contradictory amounts are left out, a year without amounts has no record', () => {
  const pages = {
    residential: residential({}, {}, { 'Land FMV': '30,000', 'Improvement - FMV': '70,000' }),
    'dek-profile-2024': profile('2024', '', 'err - err'),
    'dek-profile-2025': profile('2025', '1'),
  }
  for (const files of [county(pages).files, tax(pages).files]) {
    assert.deepEqual(kinds(files, 'tax_2'), ['tax_2025', 'tax_2026'])
    assert.equal(files.tax_2025.property_assessed_value_amount ?? null, null)
    assert.equal(files.tax_2025.property_market_value_amount, 89000)
  }
  const { tax_2026 } = county(pages).files
  assert.deepEqual([tax_2026.property_land_amount ?? null, tax_2026.property_building_amount, tax_2026.property_market_value_amount], [null, null, 100000])

  const bills = profile('2026')
  bills.DEK_PROF_C6.push(['2026', '1', '950.00'], ['2025', '1', '800.00'])
  const { files } = tax({ 'dek-profile': bills })
  assert.equal(files.tax_2026.yearly_tax_amount ?? null, null)
  assert.equal(files.tax_2025.yearly_tax_amount, 800)
})

test('values that do not add up are left out, a total that the profile states too stays', () => {
  const history = {
    VALUE_HISTORY_MAIN: [
      ['Year', 'Land', 'Building', 'Billing Value', 'Total'], ['2026', '20,000', '80,000', '100,000', '100,000'],
      ['2025', '22,000', '70,000', '0', '0'], ['2024', '30,000', '0', '50,000', '50,000'], ['2023', '30,000', '0', '50,000', '50,000'],
    ],
    VALUE_HIST_ASMT: [['Year', 'Land', 'Building', 'Total'], ['2026', '', '', '40,000'], ['2025', '8,800', '28,000', ''], ['2024', '', '', '20,000'], ['2023', '', '', '20,000']],
  }
  const stated = (year, total) => {
    const pages = profile(year, '')
    pages.DEK_PROF_C7 = [['Original', `100% ${total} 40%`], [`100% ${total}`.trim(), '', '40%'], ['Total Taxable/Billing Value', '0 0'], ['0', '', '']]
    return pages
  }
  const pages = { 'value-history-main': history, 'dek-profile-2025': stated('2025', ''), 'dek-profile-2024': stated('2024', '50,000') }
  for (const { files } of [county(pages), tax(pages)]) {
    const values = (year) => ['land', 'building', 'market_value'].map((part) => files['tax_' + year][`property_${part}_amount`] ?? null)
    assert.deepEqual(values(2026), [20000, 80000, 100000])
    assert.deepEqual(values(2025), [null, null, null])
    assert.equal(files.tax_2025.yearly_tax_amount, 800)
    assert.deepEqual(values(2024), [null, null, 50000])
    assert.deepEqual(values(2023), [null, null, null])
    assert.equal(files.tax_2023.property_assessed_value_amount, 20000)
  }
})

test('bills of a parcel without a current profile come from the archived ones', () => {
  const pages = { 'dek-profile': null, 'dek-profile-2025': profile('2025', ''), 'dek-profile-2024': profile('2024', '') }
  for (const { files } of [county(pages), tax(pages)]) {
    assert.equal(files.tax_2025.yearly_tax_amount, 800)
    const sources = Object.keys(files).filter((name) => /tax_2026_to_source/.test(name)).map((name) => name.split('_to_')[1])
    assert.deepEqual(sources.sort(), ['source_http_request_dek_profile_2025', 'source_http_request_value_history_main'])
  }
  // Archived profiles that disagree state no bill.
  pages['dek-profile-2024'].DEK_PROF_C6[2][2] = '801.00'
  assert.equal(tax(pages).files.tax_2025.yearly_tax_amount ?? null, null)
})

test('several instruments on the latest day', () => {
  const latest = (rows, summary) => {
    const { files } = sales({ transfers: rows, residential: residential({}, summary) })
    assert.equal(kinds(files, 'sales_history').length, rows.length)
    return Object.keys(files).filter((name) => /property_to_sales_history/.test(name)).map((name) => /\d+$/.exec(name)[0]).join()
  }
  const day = '06/01/2020'
  assert.equal(latest([sale(day, '0', '13'), sale(day, '90000', '12'), sale('01/01/2010', '95000', '11')]), '12')
  assert.equal(latest([sale(day, '0', '13'), sale(day, '90000', '12')], { 'Latest Sale Date': '01-JUN-20' }), '12')
  assert.equal(latest([sale(day, '80000', '13'), sale(day, '90000', '12')], { 'Latest Sale Date': day, 'Sale Price': '80,000' }), '13')
  assert.equal(latest([sale(day, '0', '13'), sale(day, '0', '12')]), '13')
})

test('one unreadable instrument does not cost the others', () => {
  const rows = [sale('06/01/2020', '90000', '11', 'MAPLE "ANN" B'), sale('13/45/2019', '5', '12'), sale('01/01/2010', '-5', '13'), sale('01/01/2009', '7', '14'), sale('01/01/2008', '7', '14')]
  for (const { files } of [county({ transfers: rows }), sales({ transfers: rows })]) {
    assert.deepEqual(kinds(files, 'sales_history_1'), ['sales_history_11', 'sales_history_13'])
    assert.equal('purchase_price_amount' in files.sales_history_13, false)
  }
  assert.deepEqual(sales({ transfers: [sale('06/01/2020', '1', '11').replace(pin, '09999 001002')] }), { kind: 'reject', reason: 'INVALID_SOURCE_EVIDENCE' })
})

test('the tax roll keeps a parcel with an unclear street, city or outline', async () => {
  const roll = async (attributes, rings) => {
    const url = 'https://services5.arcgis.com/m528W8U8YDYeMPrQ/ArcGIS/rest/services/Clayton_GIS_SD_TAXPARCELS/FeatureServer/0/query'
    const { files } = await runHandler('GA/Clayton/transforms/county_roll', {
      parcel: {
        request: { method: 'GET', url, multiValueQueryString: { where: ['1=1'] } },
        body: {
          spatialReference: { wkid: 4326 },
          features: [{
            attributes: {
              OBJECTID: 1, PARCELID: pin, PROPCARD: root + '/Datalets/Datalet.aspx?mode=&UseSearch=no&pin=' + encodeURIComponent(pin),
              SITEADDRES: '12 MAPLE ST', STREETNO: '12', STREETNAME: 'MAPLE ST', SITECITY: 'JONESBORO', ...attributes,
            },
            geometry: { rings },
          }],
        },
      },
    }, { captures: { request_identifier: pin, assembly: { dataset: 'parcel_pages', assembler: 'by_parcel', record_key: pin, sources: [{ source_id: 'gis_pages' }] } } })
    const { street_number, street_name, street_suffix_type, unit_identifier, city_name } = files.normalized_address
    return [street_number, street_name, street_suffix_type, unit_identifier, city_name, 'geometry' in files]
  }
  const square = [[[-84, 33], [-84, 34], [-83, 34], [-84, 33]]]
  assert.deepEqual(await roll({}, square), ['12', 'MAPLE', 'St', null, 'JONESBORO', true])
  assert.deepEqual(await roll({ SITEADDRES: '0 MAPLE ST', STREETNO: '0', SITECITY: 'UNKNOWN' }, [[[-84, 33], [-84, 34]]]), [null, 'MAPLE', 'St', null, null, false])
  assert.deepEqual(await roll({ SITEADDRES: '14 OAK ST' }), [null, null, null, null, 'JONESBORO', false])
  // The name column is cut after 20 characters.
  assert.deepEqual((await roll({ SITEADDRES: '12 OLD MAPLE HILL CROSSROADS DR', STREETNAME: 'OLD MAPLE HILL CROSS' })).slice(1, 3), ['OLD MAPLE HILL CROSSROADS', 'Dr'])
  // Only a condominium has units. Elsewhere the column names a section of the plat.
  assert.equal((await roll({ UNIT: 'UNIT A' }))[3], null)
  assert.equal((await roll({ UNIT: 'UNIT A', LANDUSED: 'RESIDENTIAL CONDO' }))[3], 'A')
})
