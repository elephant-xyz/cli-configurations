import test from 'node:test'
import assert from 'node:assert/strict'
import { fetch } from '../states/FL/Lake/sources/roll_history/prepare/handler.js'
import { assemble } from '../states/FL/Lake/assemblers/history_by_parcel/handler.js'
import { handler as taxes } from '../states/FL/Lake/transforms/roll_taxes/handler.js'
import { handler as sales } from '../states/FL/Lake/transforms/roll_sales/handler.js'

const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0'
const id = '012224002000029800'
const row = {
  OBJECTID: 11, PARCEL_ID: '01-22-24-0020-000-29800', CO_NO: 45, ASMNT_YR: 2026, FILE_T: 'R', S_LEGAL: 'SAMPLE ESTATES LOT 298 PB 5 PG', PHY_ADDR1: '100 SAMPLE OAK DR',
  PHY_ADDR2: ' ', PHY_CITY: 'CLERMONT', PHY_ZIPCD: 34711, ALT_KEY: '1234567', DOR_UC: '001', NO_BULDNG: 1, NO_RES_UNT: 1,
  JV: 250000, AV_NSD: 130000, TV_NSD: 80000, TV_SD: 105000, LND_VAL: 40000,
  M_PAR_SAL1: ' ', SALE_PRC1: 385100, SALE_YR1: 2025, SALE_MO1: '10', OR_BOOK1: '6618', OR_PAGE1: '2206',
  M_PAR_SAL2: ' ', SALE_PRC2: 0, SALE_YR2: 0, SALE_MO2: ' ', OR_BOOK2: ' ', OR_PAGE2: ' '
}
const other = { ...row, OBJECTID: 12, PARCEL_ID: '01-22-24-0020-000-29900', ALT_KEY: '1234568' }

// Runs the real download against rows kept in memory, so the assembler reads what the source saves.
async function split(rows, params = {}, change = c => c) {
  rows = rows.toSorted((a, b) => a.OBJECTID - b.OBJECTID)
  const captures = []
  const request = async ({ url, multiValueQueryString: q }) => {
    const [from, to] = q.where?.[0].match(/BETWEEN (\d+) AND (\d+)/)?.slice(1).map(Number) ?? []
    const data = url === layer ? { editingInfo: { lastEditDate: 5 } } : q.returnCountOnly ? { count: rows.length } :
      q.returnIdsOnly ? { objectIds: rows.map(r => r.OBJECTID) } :
        { features: rows.filter(r => r.OBJECTID >= from && r.OBJECTID <= to).map(attributes => ({ attributes })) }
    return { status: 200, json: () => data, request: { method: 'GET', url, multiValueQueryString: q }, text: JSON.stringify(data) }
  }
  await fetch({ input: { request_identifier: 'roll_history', run: 'bulk-' + 'a'.repeat(40) }, params: {}, tools: {
    http: { request }, capture: { save: async (name, r) => { captures.push({ name, request: r.request, text: r.text }) } }
  } })
  const records = [], items = []
  await assemble({
    sources: { roll_history: [{ captures: change(captures) }] }, params, emit: async r => { records.push(r) },
    tools: {
      readText: c => c.text,
      createSpillStore: () => ({ bucketCount: 1, put: (key, value) => items.push({ key, value }), readBucket: () => items, close() {} })
    }
  })
  return records
}

async function run(handler, change = {}) {
  const [record] = await split([{ ...row, ...change }])
  const files = {}, links = []
  const outcome = kind => reason => { files.outcome = kind + ' ' + reason }
  await handler({
    input: {
      parcel: record.parcel, capture_documents: { roll: 'doc_roll' },
      captures: { request_identifier: record.record_key, captures: record.captures.map(c => ({ name: c.name, request: c.provenance.from.request })) }
    },
    readCapture: async () => JSON.stringify(record.captures[0].json),
    writeJson: async (name, value) => { files[name] = value },
    writeRelationship: async r => { links.push([r.type, r.from, r.to].join(' ')) },
    reject: outcome('reject'), skip: outcome('skip')
  })
  return { files, links, outcome: files.outcome }
}

test('gives one record per parcel and leaves out unclear or withheld rows', async () => {
  const records = await split([row, { ...other, OBJECTID: 13 }, other])
  assert.deepEqual(records.map(r => [r.record_key, r.captures[0].json.JV]), [[id, 250000], ['012224002000029900', 250000]])
  assert.equal((await split([row, other, { ...other, OBJECTID: 13, JV: 1 }])).length, 1)
  assert.equal((await split([row, { ...other, S_LEGAL: 'CONFIDENTIAL' }])).length, 1)
  await assert.rejects(split([row, { ...row, OBJECTID: 12, ALT_KEY: '1234568' }], { verification_ids: ['1234567'] }), /Missing eligible/)
  assert.deepEqual((await split([row, other], { verification_ids: ['1234568'] })).map(r => r.record_key), ['012224002000029900'])
  await assert.rejects(split([row], {}, c => c.slice(0, 2)), /Incomplete/)
  await assert.rejects(split([row], {}, c => [...c, c.at(-1)]), /Invalid row/)
})

test('roll_taxes supplies the year of the roll', async () => {
  const { files, links } = await run(taxes)
  assert.deepEqual(files.tax, {
    tax_year: 2026, property_market_value_amount: 250000, property_assessed_value_amount: 130000, property_taxable_value_amount: 80000,
    county_taxable_value_amount: 80000, school_taxable_value_amount: 105000, property_land_amount: 40000, property_building_amount: null,
    monthly_tax_amount: null, period_start_date: null, period_end_date: null
  })
  assert.equal(files.property.parcel_identifier, id)
  assert.deepEqual([files.normalized_address.street_number, files.normalized_address.street_name, files.normalized_address.street_suffix_type], ['100', 'SAMPLE OAK', 'Dr'])
  for (const link of ['property_has_tax property tax', 'tax_has_file tax file', 'property_has_file property file', 'property_has_address property normalized_address',
    'tax_has_source_http_request tax source_http_request']) assert.ok(links.includes(link), link)
  assert.equal((await run(taxes, { JV: null })).outcome, 'reject INVALID_ASSESSMENT_AMOUNT')
  for (const handler of [taxes, sales]) {
    assert.equal((await run(handler, { PHY_ADDR1: 'SAMPLE OAK DR' })).files.normalized_address.street_number, null)
    assert.equal((await run(handler, { PHY_ADDR1: ' ' })).files.normalized_address.city_name, 'CLERMONT')
    assert.equal((await run(handler, { PHY_ADDR1: ' ', PHY_CITY: ' ', PHY_ZIPCD: 0 })).outcome, 'reject NO_LOCAL_ADDRESS')
  }
})

test('roll_sales states the price and month of a sale but no invented day', async () => {
  const second = { SALE_PRC2: 90000, SALE_YR2: 2026, SALE_MO2: '02', OR_BOOK2: '6683', OR_PAGE2: '1056' }
  const { files, links } = await run(sales, second)
  assert.deepEqual(files.sales_history_1, { ownership_transfer_date: null, purchase_price_amount: 90000 })
  assert.deepEqual(files.sales_history_2, { ownership_transfer_date: null, purchase_price_amount: 385100 })
  assert.match(files.file.name, /sales 2026-02 OR 6683\/1056 \$90000, 2025-10 OR 6618\/2206 \$385100$/)
  assert.deepEqual(links.filter(l => l.startsWith('property_has_sales')), ['property_has_sales_history property sales_history_1'])
  assert.equal((await run(sales, { ...second, M_PAR_SAL2: 'D' })).files.sales_history_1.purchase_price_amount, 385100, 'an amount for several parcels is not a price')
  assert.equal((await run(sales, { ...second, M_PAR_SAL2: 'D', OR_BOOK2: ' ' })).files.sales_history_1.purchase_price_amount, 385100, 'a sale left out needs no reference')
  assert.equal((await run(sales, { SALE_PRC1: 0 })).outcome, 'skip NO_PRICED_SALE')
  assert.equal((await run(sales, { SALE_YR1: 0, SALE_PRC1: 0 })).outcome, 'skip NO_PRICED_SALE')
  for (const change of [{ SALE_MO1: '13' }, { SALE_YR1: 0 }, { SALE_YR1: 2027 }, { ...second, OR_BOOK2: '6618', OR_PAGE2: '2206' }])
    assert.equal((await run(sales, change)).outcome, 'reject INVALID_SALE', JSON.stringify(change))
  assert.equal((await run(sales, { ASMNT_YR: 2027 })).outcome, 'reject INVALID_LAKE_ROLL_ROW')
})
