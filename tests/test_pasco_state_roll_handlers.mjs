import test from 'node:test'
import assert from 'node:assert/strict'
import { fetch } from '../states/FL/Pasco/sources/state_roll/prepare/handler.js'
import { assemble } from '../states/FL/Pasco/assemblers/tax_by_parcel/handler.js'
import { handler } from '../states/FL/Pasco/transforms/roll_tax/handler.js'

const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0'
const ftp = 'https://ftp01.pascopa.com/real_estate/'
const id = '35-24-16-0090-00000-8270'
const other = '35-24-16-0090-00000-8280'
const roll = {
  OBJECTID: 11, PARCEL_ID: id, CO_NO: 61, ASMNT_YR: 2026, FILE_T: 'R', PHY_ADDR1: '8100 SAMPLE OAK',
  JV: 250000, AV_NSD: 130000, TV_NSD: 80000, TV_SD: 105000, LND_VAL: 40000
}
const site = [id, '8100', 'SAMPLE OAK', 'DRIVE', 'HUDSON', '34667', '', '']
const legal = [id, 'BEACON WOODS EAST PB 20 PG 5 LOT 827']
const csv = (header, rows) => [header.split(' '), ...rows].map(r => '"' + r.join('","') + '"')

// Runs the real download against rows kept in memory, so the assembler reads what the source saves.
async function download(rows) {
  const captures = []
  const http = { request: async ({ url, multiValueQueryString: q }) => {
    const [from, to] = q.where?.[0].match(/BETWEEN (\d+) AND (\d+)/)?.slice(1).map(Number) ?? []
    const data = url === layer ? { editingInfo: { lastEditDate: 5 } } : q.returnCountOnly ? { count: rows.length } :
      q.returnIdsOnly ? { objectIds: rows.map(r => r.OBJECTID) } :
        { features: rows.filter(r => r.OBJECTID >= from && r.OBJECTID <= to).map(attributes => ({ attributes })) }
    return { status: 200, json: () => data, request: { method: 'GET', url, multiValueQueryString: q }, text: JSON.stringify(data) }
  } }
  await fetch({ input: { request_identifier: 'state_roll', run: 'bulk-' + 'a'.repeat(40) }, params: {}, tools: {
    http, capture: { save: async (name, r) => { captures.push({ name, request: r.request, text: r.text }) } }
  } })
  return captures
}

async function join(rollRows, sites, legals = [legal], params = {}, change = c => c) {
  const file = (name, header, rows) => ({ name: name.replace('_', '-'), member: name + '.csv', lines: csv(header, rows), request: { method: 'GET', url: ftp + name + '.zip' } })
  const records = []
  await assemble({
    sources: {
      weekly: [{ captures: [file('site_addresses', 'PARCEL ADDRESS_NUMBER STREET_NAME STREET_SUFFIX CITY ZIP_CODE UNIT_TYPE UNIT_IDENTIFIER', sites),
        file('legal', 'Parcel_Num Legal_Desc', legals)] }],
      state_roll: [{ captures: change(await download(rollRows)) }]
    },
    params, emit: async r => { records.push(r) },
    tools: {
      readText: c => c.text,
      listZipMembers: c => [{ name: c.member, size: 1 }],
      openLines: ({ capture }) => Object.assign(capture.lines.map((text, i) => ({ text, line: i + 1 })), { close() {} }),
      createSpillStore: () => {
        const items = []
        return { bucketCount: 1, put: (key, value) => items.push({ key, value }), readBucket: () => items.toReversed(), close() {} }
      }
    }
  })
  return records
}

async function run(record) {
  const files = {}, links = []
  const outcome = kind => reason => { files.outcome = kind + ' ' + reason }
  await handler({
    input: {
      parcel: record.parcel, capture_documents: { roll: 'doc_roll' },
      captures: { request_identifier: record.record_key, captures: record.captures.map(c => ({ name: c.name, request: c.provenance.from.request })) }
    },
    readCapture: async name => JSON.stringify(record.captures.find(c => c.name === name).json),
    writeJson: async (name, value) => { files[name] = value },
    writeRelationship: async r => { links.push([r.type, r.from, r.to].join(' ')) },
    map: () => {},
    reject: outcome('reject'), skip: outcome('skip')
  })
  return { files, links, outcome: files.outcome }
}

test('joins the state tax row of a parcel with the county address and legal description', async () => {
  const [record, ...rest] = await join([roll, { ...roll, OBJECTID: 12, PARCEL_ID: other }], [site])
  assert.equal(rest.length, 0, 'a parcel without a county address gives no record')
  assert.equal(record.record_key, id)
  assert.deepEqual(record.captures.map(c => c.name).sort(), ['legal', 'roll', 'site'])
  const { files, links } = await run(record)
  assert.deepEqual(files.tax_2026, {
    tax_year: 2026, property_market_value_amount: 250000, property_assessed_value_amount: 130000, property_taxable_value_amount: 80000,
    county_taxable_value_amount: 80000, school_taxable_value_amount: 105000, property_land_amount: 40000, property_building_amount: null,
    monthly_tax_amount: null, period_start_date: null, period_end_date: null
  })
  assert.equal(files.property.parcel_identifier, id)
  assert.equal(files.property.subdivision, 'BEACON WOODS EAST')
  assert.deepEqual([files.normalized_address.street_number, files.normalized_address.street_name, files.normalized_address.street_suffix_type], ['8100', 'SAMPLE OAK', 'Dr'])
  assert.deepEqual(files.location, { section: '35', township: '24S', range: '16E', block: null, lot: '827' })
  for (const link of ['property_has_tax property tax_2026', 'tax_has_file tax_2026 file', 'property_has_file property file', 'property_has_address property normalized_address',
    'tax_has_source_http_request tax_2026 source_http_request_roll', 'normalized_address_has_source_http_request normalized_address source_http_request_site'])
    assert.ok(links.includes(link), link)
})

test('names no parcel twice and leaves out conflicting rows', async () => {
  const twin = { ...roll, OBJECTID: 12 }
  assert.equal((await join([roll, twin], [site])).length, 1, 'polygons of one parcel repeat the same facts')
  await assert.rejects(join([roll, { ...twin, JV: 1 }], [site]), /Missing eligible/)
})

test('a parcel with several addresses gets the first one of the county file', async () => {
  const later = [id, '9', 'OTHER', 'ROAD', 'HUDSON', '34667', '', '']
  const first = async (rolled, sites) => {
    const { files, outcome } = await run((await join([{ ...roll, PHY_ADDR1: rolled }], sites))[0])
    return outcome ?? files.normalized_address.street_number
  }
  // The roll names one of the addresses, not always the first.
  for (const rolled of ['8100 SAMPLE OAK', '9 OTHER', ' ']) assert.equal(await first(rolled, [site, later]), '8100')
  assert.equal(await first('10 OTHER', [site, later]), 'reject CONFLICTING_SITUS')
  assert.equal(await first('9 OTHER', [[id, '0', ...site.slice(2)], later]), 'reject INVALID_SITUS')
  const [one] = await join([roll], [site])
  assert.equal(one.captures.find(c => c.name === 'site').json.ADDRESS_NUMBER, '8100', 'one address keeps its form')
})

test('verification_ids selects parcels and refuses unknown ones', async () => {
  const rows = [roll, { ...roll, OBJECTID: 12, PARCEL_ID: other }]
  const sites = [site, [other, ...site.slice(1)]]
  assert.deepEqual((await join(rows, sites, [legal], { verification_ids: [other] })).map(r => r.record_key), [other])
  await assert.rejects(join([roll], [site], [legal], { verification_ids: [other] }), /Missing eligible/)
})

test('refuses an incomplete roll and a changed county file', async () => {
  await assert.rejects(join([roll], [site], [legal], {}, c => c.slice(0, 2)), /Incomplete/)
  await assert.rejects(join([roll], [site], [legal], {}, c => [...c, c.at(-1)]), /Invalid row/)
  await assert.rejects(join([roll], [site.slice(1)]), /Invalid Pasco row/)
  await assert.rejects(join([roll], [site], []), /Empty Pasco/)
})

test('reads quotes and commas inside a legal description', async () => {
  const [record] = await join([roll], [site], [[id, 'LOTS ""A"",""B""']])
  assert.equal(record.captures.find(c => c.name === 'legal').json.Legal_Desc, 'LOTS "A","B"')
})

test('states no tax record without a usable address or value', async () => {
  const outcome = async (r, s) => (await run((await join([{ ...roll, ...r }], [s ?? site]))[0])).outcome
  assert.equal(await outcome({}, [id, '0', 'SAMPLE OAK', 'DRIVE', 'HUDSON', '34667', '', '']), 'reject INVALID_SITUS')
  assert.equal(await outcome({ PHY_ADDR1: '8200 SAMPLE OAK' }), 'reject CONFLICTING_SITUS')
  assert.equal(await outcome({ PHY_ADDR1: ' ' }), undefined)
  assert.equal(await outcome({ JV: null }), 'reject INVALID_ASSESSMENT')
  assert.equal(await outcome({ ASMNT_YR: 2027 }), 'reject INVALID_ASSESSMENT')
  assert.equal(await outcome({ JV: 0, AV_NSD: 0, TV_NSD: 0, TV_SD: 0, LND_VAL: 0 }), undefined)
})
