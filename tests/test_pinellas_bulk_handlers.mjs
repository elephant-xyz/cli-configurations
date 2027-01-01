import test from 'node:test'
import assert from 'node:assert/strict'
import { list } from '../states/FL/Pinellas/sources/permit_release/prepare/handler.js'
import { fetch as fetchSales } from '../states/FL/Pinellas/sources/sales_catalog/prepare/handler.js'
import { assemble } from '../states/FL/Pinellas/assemblers/history_by_strap/handler.js'
import { handler as taxes } from '../states/FL/Pinellas/transforms/roll_taxes/handler.js'
import { handler as sales } from '../states/FL/Pinellas/transforms/roll_sales/handler.js'

const url = 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile'
const infoColumns = 'STRAP PARCEL_NUMBER PARCEL_TYPE PROPERTY_USE SUBDIVISION_ID SUBDIVISION SITE_ADDRESS SITE_CITYZIP OWNER1 OWNER2 MAILING_ADDRESS_1 MAILING_ADDRESS_2 MAILING_ADDRESS_3 MAILING_ADDRESS_4 MAILING_CITY MAILING_STATE MAILING_ZIP LEGAL TOTAL_LIVING_SQFT TOTAL_LIVING_UNITS TOTAL_GROSS_SQFT TOTAL_EFF_SQFT YEAR_BUILT YEAR_BUILT OR_BOOK_PAGE SALES_COMP CENSUS EVAC_ZONE ELEVATION_CERT PLAT_BOOK_PAGE ROLL_YEAR CNTY_JST_VALUE CNTY_ASD_VALUE CNTY_TAXABLE_VALUE SCHL_TAXABLE_VALUE MUNI_TAXABLE_VALUE MILLAGE_RATE TAX_DISTRICT TAX_DIST_DSCR SPECIAL_ASSESSMENT TAX_AMOUNT_NO_EX SEAWALL FRONTAGE VIEWS ACREAGE YR_ANNEXED NBORHOOD_CD STATUS LAND_USE_CD CONTAMINATION_YN SUBSIDENCE_YN DLHL_YN VISIBLE_YN TIF_CD TIF_DSCR FUTURE_L1_USE FUTURE_L2_USE FUTURE_L3_USE FUTURE_L4_USE HX_CAP NON_HX_CAP HX_SAVINGS JUST_BUILDING JUST_EXTRA_FEATURES JUST_LAND USE_CD RANGE_TOWNSHIP CURRENT_TAX_DISTRICT CURRENT_TAX_DIST_DSCR WATERFRONT_YN LATITUDE STR_ZIP STR_UNIT STR_SFX_DIR STR_SFX STR_PFX STR_NUM_SFX STR_NUM STR_NAME LONGITUDE STR_CITY'.split(' ')
const salesColumns = 'STRAP PARCEL_NUMBER OR_BKPG GRANTOR GRANTOR_2 GRANTOR_ADDR_1 GRANTOR_ADDR_2 GRANTOR_CITY GRANTOR_STATE GRANTOR_ZIP GRANTEE GRANTEE_2 GRANTEE_ADDR_1 GRANTEE_ADDR_2 GRANTEE_CITY GRANTEE_STATE GRANTEE_ZIP SALES_DATE PRICE QU_FLG DOC_STAMPS REA_CD TRNS_CD MULTI_SALES_YN VACANT_IMPROVED MONTH_REAL DAY_REAL NOTE IMPORTANCE'.split(' ')
const strap = '152736000001100200'
const parcel = {
  STRAP: strap, PARCEL_NUMBER: '36-27-15-00000-110-0200', PARCEL_TYPE: 'Residential', PROPERTY_USE: '0110 Single Family Home',
  SUBDIVISION: 'SAMPLE ESTATES', SITE_ADDRESS: '100 SAMPLE OAK DR', SITE_CITYZIP: 'TARPON SPRINGS, FL 34689',
  OWNER1: 'SECRET OWNER', LEGAL: 'SAMPLE ESTATES LOT 2', TOTAL_LIVING_UNITS: '1', TOTAL_GROSS_SQFT: '1500', YEAR_BUILT: '1980',
  ROLL_YEAR: '2026', CNTY_JST_VALUE: '300000', CNTY_ASD_VALUE: '200000', CNTY_TAXABLE_VALUE: '150000', SCHL_TAXABLE_VALUE: '175000',
  MUNI_TAXABLE_VALUE: '149000', MILLAGE_RATE: '17.5', VISIBLE_YN: 'Y', JUST_BUILDING: '180000', JUST_LAND: '120000', LATITUDE: '28.1',
  LONGITUDE: '-82.7', STR_ZIP: '34689', STR_SFX: 'DR', STR_NUM: '100', STR_NAME: 'SAMPLE OAK', STR_CITY: 'TARPON SPRINGS'
}
const sale = {
  STRAP: strap, PARCEL_NUMBER: parcel.PARCEL_NUMBER, OR_BKPG: '20000/0001', GRANTOR: 'SECRET SELLER', GRANTEE: 'SECRET BUYER',
  SALES_DATE: '2020-05-06 00:00:00', PRICE: '250000', MULTI_SALES_YN: 'N', MONTH_REAL: 'Y', DAY_REAL: 'Y', NOTE: 'SECRET NOTE', IMPORTANCE: '1'
}
const csv = (columns, rows) => [columns, ...rows.map(row => Array.isArray(row) ? row : columns.map(c => row[c] ?? ''))]
  .map(row => '"' + row.join('","') + '"')
const other = { STRAP: '152736000001100300', PARCEL_NUMBER: '36-27-15-00000-110-0300' }

async function split(parcels, saleLines, params = {}) {
  const file = (name, lines) => ({ name: name.toLowerCase().replace(/_/g, '-'), table: name, lines,
    request: { url, method: 'POST', body: 'hdn_tbl_name=' + name + '&hdn_ftype=csv' } })
  const records = []
  await assemble({
    sources: {
      catalog: [{ captures: [file('RP_PROPERTY_INFO', csv(infoColumns, parcels)), file('RP_PERMITS', []), file('RP_MILLAGE_RATES', [])] }],
      sales_catalog: [{ captures: [file('RP_SALES_HISTORY', saleLines)] }]
    },
    params, emit: async r => { records.push(r) },
    tools: {
      listZipMembers: c => [{ name: c.table + '.csv', size: 1 }],
      openLines: ({ capture }) => capture.lines.map((text, i) => ({ text, line: i + 1 })),
      createSpillStore: () => {
        const rows = []
        return { bucketCount: 1, put: (key, value) => rows.push({ key, value }), readBucket: () => rows, close() {} }
      }
    }
  })
  return records
}

async function run(handler, record) {
  const files = {}, links = []
  const outcome = kind => reason => { files.outcome = kind + ' ' + reason }
  await handler({
    input: {
      parcel: record.parcel, capture_documents: Object.fromEntries(record.captures.map(c => [c.name, 'doc_' + c.name])),
      captures: { request_identifier: record.record_key, captures: record.captures.map(c => ({ name: c.name, request: c.provenance.from.request,
        provenance: { member: c.provenance.member, source_id: c.name === 'sales' ? 'sales_catalog' : 'catalog' } })) }
    },
    readCapture: async name => JSON.stringify(record.captures.find(c => c.name === name).json),
    writeJson: async (name, value) => { files[name] = value },
    writeRelationship: async r => { links.push([r.type, r.from, r.to].join(' ')) },
    map: () => {},
    reject: outcome('reject'), skip: outcome('skip')
  })
  return { files, links, outcome: files.outcome }
}
const entities = files => Object.entries(files).filter(([k]) => k.startsWith('sales_history')).map(([, v]) => v)

test('permit_release names the client, since the site refuses the default one', async () => {
  let headers
  const label = { length: 1, text: () => 'Dec 24, 03:07 AM' }
  const load = () => () => ({ closest: () => ({ find: () => label }) })
  const rows = await list({ from: '2026-12-24', to: '2026-12-24', params: {}, tools: { cheerio: { load }, http: { request: async r => {
    headers = r.headers
    return { status: 200, url: r.url, headers: { date: 'Thu, 24 Dec 2026 12:00:00 GMT' }, text: () => '' }
  } } } })
  assert.deepEqual(rows, [{ request_identifier: '2026-12-24' }])
  assert.match(headers['User-Agent'], /elephant-cli/)
})

test('sales_catalog downloads the sales history table only', async () => {
  const saved = []
  const tools = { capture: { download: async (name, options) => { saved.push([name, options]) } } }
  await fetchSales({ input: { request_identifier: 'sales_catalog', run: 'bulk-' + 'a'.repeat(40) }, params: {}, tools })
  assert.deepEqual(saved, [['rp-sales-history', { url, form: { fields: { hdn_tbl_name: 'RP_SALES_HISTORY', hdn_ftype: 'csv' }, filename: 'RP_SALES_HISTORY_csv.zip' } }]])
  await assert.rejects(fetchSales({ input: { request_identifier: 'other' }, params: {}, tools }))
})

test('history_by_strap joins a parcel with its sales and leaves people out', async () => {
  const records = await split([parcel, { ...parcel, ...other }, { ...parcel, ...other, STRAP: '152736000001100400', PARCEL_NUMBER: '36-27-15-00000-110-0400', VISIBLE_YN: 'N' }],
    csv(salesColumns, [sale, { ...sale, STRAP: '152736000001100400', PARCEL_NUMBER: '36-27-15-00000-110-0400' }]))
  assert.deepEqual(records.map(r => [r.record_key, r.captures.map(c => c.name)]), [[strap, ['property', 'sales']], [other.STRAP, ['property']]])
  assert.deepEqual(records[0].captures[1].provenance.lines, [2])
  assert.equal(records[0].captures[1].json[0].PRICE, '250000')
  assert.doesNotMatch(JSON.stringify(records.map(r => r.captures.map(c => c.json))), /SECRET/)
})

test('history_by_strap gives no partial sales history for a row broken over several lines', async () => {
  const lines = csv(salesColumns, [sale, { ...sale, ...other }])
  lines.push('"' + strap + '","' + parcel.PARCEL_NUMBER + '","cut', 'rest","of","the row"')
  const records = await split([parcel, { ...parcel, ...other }], lines)
  assert.deepEqual(records.map(r => r.captures.length), [1, 2])
  await assert.rejects(split([parcel], [...lines, ...Array(101).fill('"' + strap + '","new layout"')]), /Changed/)
})

test('history_by_strap reads quotes and commas inside a field', async () => {
  const [record] = await split([{ ...parcel, LEGAL: 'LOTS ""A"",""B""' }], csv(salesColumns, [sale]))
  assert.equal(record.captures[0].json.LEGAL, 'LOTS "A","B"')
})

test('history_by_strap refuses changed columns', async () => {
  await assert.rejects(split([parcel], ['"STRAP","PRICE"']), /schema/)
})

test('roll_taxes supplies the roll year of the property file', async () => {
  const [record] = await split([parcel], csv(salesColumns, [sale]))
  const { files, links } = await run(taxes, record)
  assert.equal(files.property.parcel_identifier, '15 27 36 00000 110 0200')
  assert.equal(files.normalized_address.street_name, 'SAMPLE OAK')
  assert.deepEqual(files.tax_2026, {
    tax_year: 2026, property_market_value_amount: 300000, property_assessed_value_amount: 200000, property_taxable_value_amount: 150000,
    county_taxable_value_amount: 150000, school_taxable_value_amount: 175000, city_taxable_value_amount: 149000,
    property_land_amount: 120000, property_building_amount: 180000, millage_rate: 17.5,
    monthly_tax_amount: null, period_start_date: null, period_end_date: null
  })
  assert.ok(links.includes('property_has_tax property tax_2026') && links.includes('tax_has_file tax_2026 file'))
  assert.ok(!JSON.stringify([files, links]).includes('RP_SALES_HISTORY'))
  const [blank] = await split([{ ...parcel, CNTY_TAXABLE_VALUE: '' }], csv(salesColumns, [sale]))
  assert.equal((await run(taxes, blank)).outcome, 'reject INVALID_ASSESSMENT')
  const condo = { ...parcel, PARCEL_TYPE: 'Condo', PROPERTY_USE: '0430 Condominium' }
  const [common, unit] = await split([{ ...condo, TOTAL_GROSS_SQFT: '' }, { ...condo, ...other, SITE_ADDRESS: '100 SAMPLE OAK DR # 7', STR_UNIT: '# 7' }], csv(salesColumns, [sale]))
  assert.equal((await run(taxes, common)).outcome, 'reject MISSING_CONDO_UNIT')
  assert.equal((await run(taxes, unit)).files.normalized_address.unit_identifier, '7')
})

test('roll_taxes and roll_sales publish a condominium villa without a unit and names with an apostrophe', async () => {
  const villa = { ...parcel, PARCEL_TYPE: 'Condo', PROPERTY_USE: '0430 Condominium' }
  for (const handler of [taxes, sales]) {
    const go = async fields => {
      const row = { ...villa, ...fields }
      row.SITE_ADDRESS = [row.STR_NUM, row.STR_NAME, row.STR_SFX, row.STR_UNIT].filter(Boolean).join(' ')
      const { files, outcome } = await run(handler, (await split([row], csv(salesColumns, [sale])))[0])
      return outcome ?? [files.normalized_address.street_name, files.normalized_address.unit_identifier, files.property.property_type, files.property.ownership_estate_type]
    }
    assert.deepEqual(await go({}), ['SAMPLE OAK', null, 'Building', undefined])
    assert.deepEqual(await go({ STR_UNIT: '# 7' }), ['SAMPLE OAK', '7', 'Unit', 'Condominium'])
    assert.deepEqual(await go({ STR_NAME: "SAMPLE'S OAK" }), ["SAMPLE'S OAK", null, 'Building', undefined])
    assert.deepEqual(await go({ STR_NAME: "SAMPLE'S" }), ['SAMPLES', null, 'Building', undefined])
    assert.deepEqual(await go({ STR_NAME: 'SAMPLE WYNDE', STR_SFX: '' }), ['SAMPLE WYNDE', null, 'Building', undefined])
    assert.deepEqual(await go({ PROPERTY_USE: '0904 Condo Common Area Assn Own - open/green space', TOTAL_GROSS_SQFT: '' }), ['SAMPLE OAK', null, 'LandParcel', undefined])
    for (const fields of [{ TOTAL_GROSS_SQFT: '' }, { STR_NAME: 'SAMPLE OAK DR 5B', STR_SFX: '' }, { STR_NAME: 'A SAMPLE OAK' },
      { STR_NAME: 'SAMPLE HIGHWAY 7', STR_SFX: '' }, { STR_NAME: 'SAMPLE REAR', STR_SFX: '' }, { STR_NAME: 'SAMPLE DR WEST', STR_SFX: '' }])
      assert.equal(await go(fields), 'reject MISSING_CONDO_UNIT', JSON.stringify(fields))
    assert.equal(await go({ STR_NAME: 'S SAMPLE' }), 'reject INVALID_PROPERTY_SITUS')
    assert.deepEqual(await go({ STR_ZIP: '33755-1234', SITE_CITYZIP: villa.STR_CITY + ', FL 33755-1234', STR_UNIT: 'STE. #7' }), ['SAMPLE OAK', '7', 'Unit', 'Condominium'])
    assert.equal(await go({ STR_ZIP: '33755--123', SITE_CITYZIP: villa.STR_CITY + ', FL 33755--123' }), 'reject INVALID_PROPERTY_SITUS')
  }
})

test('roll_sales links every sale, the latest priced one first', async () => {
  const [record] = await split([parcel], csv(salesColumns, [
    { ...sale, SALES_DATE: '2001-02-03 00:00:00', PRICE: '90000', IMPORTANCE: '3' },
    { ...sale, SALES_DATE: '2022-01-31 00:00:00', PRICE: '', IMPORTANCE: '1' },
    { ...sale, IMPORTANCE: '2' }
  ]))
  const { files, links } = await run(sales, record)
  assert.deepEqual(files.sales_history, { ownership_transfer_date: '2020-05-06', purchase_price_amount: 250000 })
  assert.deepEqual(entities(files).slice(1), [{ ownership_transfer_date: '2022-01-31' }, { ownership_transfer_date: '2001-02-03', purchase_price_amount: 90000 }])
  assert.deepEqual(links.filter(l => /^property_has_sales|_has_file/.test(l)),
    ['property_has_file property file', ...['sales_history', 'sales_history_2', 'sales_history_3'].flatMap(s => ['property_has_sales_history property ' + s, 'sales_history_has_file ' + s + ' file'])])
  assert.ok(links.includes('sales_history_has_source_http_request sales_history source_http_request_sales'))
})

test('roll_sales states no placeholder date and no price of several parcels', async () => {
  const [record] = await split([parcel], csv(salesColumns, [
    { ...sale, SALES_DATE: '1977-12-31 00:00:00', MONTH_REAL: 'N', DAY_REAL: 'N', PRICE: '30000' },
    { ...sale, SALES_DATE: '2010-04-05 00:00:00', MULTI_SALES_YN: 'Y', PRICE: '9000000' },
    { ...sale, SALES_DATE: '1899-01-01 00:00:00', PRICE: '0' }
  ]))
  assert.deepEqual(entities((await run(sales, record)).files),
    [{ ownership_transfer_date: null, purchase_price_amount: 30000 }, { ownership_transfer_date: '2010-04-05' }])
})

test('roll_sales ranks a sale of an unknown day after a dated sale of the same period', async () => {
  const primary = async rows => (await run(sales, (await split([parcel], csv(salesColumns, rows)))[0])).files.sales_history
  const year = { ...sale, SALES_DATE: '2015-12-31 00:00:00', MONTH_REAL: 'N', DAY_REAL: 'N', PRICE: '1000' }
  const dated = { ...sale, SALES_DATE: '2015-11-02 00:00:00', PRICE: '2000', IMPORTANCE: '2' }
  assert.equal((await primary([year, dated])).purchase_price_amount, 2000)
  assert.equal((await primary([year, { ...dated, SALES_DATE: '2014-11-02 00:00:00' }])).purchase_price_amount, 1000)
  assert.equal((await primary([{ ...year, SALES_DATE: '1899-01-01 00:00:00', MONTH_REAL: 'Y', DAY_REAL: 'Y' }, { ...dated, SALES_DATE: '1898-06-01 00:00:00' }])).purchase_price_amount, 2000)
})

test('roll_sales needs the statement that a price is for one parcel', async () => {
  const [record] = await split([parcel], csv(salesColumns, [{ ...sale, MULTI_SALES_YN: '' }]))
  assert.deepEqual((await run(sales, record)).files.sales_history, { ownership_transfer_date: '2020-05-06' })
})

test('roll_sales skips parcels without a sale and rejects broken values', async () => {
  const outcome = async rows => (await run(sales, (await split([parcel], csv(salesColumns, rows)))[0])).outcome
  assert.equal(await outcome([{ ...sale, ...other }]), 'skip NO_SALES')
  assert.equal(await outcome([{ ...sale, SALES_DATE: '1899-01-01 00:00:00', PRICE: '' }]), 'skip NO_SALES')
  assert.equal(await outcome([{ ...sale, SALES_DATE: '2020-02-30 00:00:00' }]), 'reject INVALID_SALE_DATE')
  assert.equal(await outcome([{ ...sale, PRICE: '1,000' }]), 'reject INVALID_SALE_PRICE')
  assert.equal((await run(sales, (await split([{ ...parcel, SITE_ADDRESS: '9 OTHER ST' }], csv(salesColumns, [sale])))[0])).outcome, 'reject INVALID_PROPERTY_SITUS')
})
