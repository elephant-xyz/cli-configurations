// Offline tests for Douglas, CO parcels with several accounts. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'
import { fetch } from '../states/CO/Douglas/sources/apps/prepare/handler.js'

const id = '100000000001', groups = ['county', 'tax', 'sales_history']
const url = 'https://apps.douglas.co.us/assessor/account-query'
const all = { term: { state_parcel_number: id } }, real = { bool: { must: [all], must_not: [{ prefix: { account_number: 'P' } }] } }
const amounts = { actualValue: 100000, assessedValue: 7000, millLevy: 80, taxDollars: 560, alternateAssessedValue: 0, alternateMillLevy: 0, alternateTaxDollars: 0 }
const account = (account_number, account_type = 'Commercial') => ({
  state_parcel_number: id, account_number, account_status: 'Active', account_type, tax_district_number: '0001', legal_description: 'LOT 1 BLK 2 SAMPLE SUB',
  land_survey: { county: 'Douglas', state: 'Colorado', township: '6', range: '67', section: '1' }, tax_authority_ids: [1], actual_value_sum: 100000,
  value_history: [{ tax_year: 2025, actual_value: 100000, assessed_value: 7000, taxable_value: 100000, taxable_assessed_value: 7000 }],
  primary_address: { address_number: '100', street_name: 'SAMPLE', street_type: 'ST', street_address: '100 SAMPLE ST', city: 'SAMPLEVILLE', zip_code: '80100' },
  sales: [{ non_sale: false, multi_parcel: false, recording_number: '2020000001', sale_date: '2020-02-03', sale_price: 100000, deed_type: 'WD', grantor: 'SAMPLE HOMES LLC', grantee: 'EXAMPLE LAND LLC' }],
})
const card = {
  isPrivate: false, stateParcelNumber: id, accountNumber: 'R0000001', accountType: 'Commercial', taxDistrictNumber: '0001', legalDescription: 'LOT 1 BLK 2 SAMPLE SUB',
  addresses: [{ isPrimary: true, street: '100 SAMPLE ST', city: 'SAMPLEVILLE', state: 'CO', zipCode: '80100' }], latitude: 39.4, longitude: -104.9, township: '6', range: '67', section: '1',
  taxAuthorities: [{ id: 1, name: 'Douglas County Government' }], owners: [],
  valuesByAbstractCode: [{ taxYear: 2025, abstractCode: '1', abstractCodeDescription: 'COMMERCIAL LAND', ...amounts }],
  sales: [{ recordingNumber: '2020000001', date: '2020-02-03T00:00:00', price: 100000, deedType: 'WD', grantor: 'SAMPLE HOMES LLC', grantee: 'EXAMPLE LAND LLC' }],
}
// The county's search: at most `size` accounts, and how many there are.
const search = (accounts, { query, size }) => {
  const hits = accounts.filter(a => !query.bool || !a.account_number.startsWith(query.bool.must_not[0].prefix.account_number))
  return { timed_out: false, _shards: { failed: 0 }, hits: { total: hits.length, hits: hits.slice(0, size).map(a => ({ _id: a.account_number, _source: a })) } }
}

async function prepare(accounts, down = () => false, change = body => body) {
  const captures = {}, searches = []
  await fetch({ input: { parcel_id: id }, tools: {
    http: { request: async request => {
      if (request.method === 'POST') searches.push(request.json)
      const body = request.method === 'POST' ? change(search(accounts, request.json), searches.length) : card
      return { status: down(searches.length) ? 503 : 200, json: () => body, body, request: { method: request.method, url: request.url, ...(request.json && { json: request.json }) } }
    } },
    capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } },
  } })
  return { captures, searches }
}
const publish = (group, captures) => runHandler(`CO/Douglas/transforms/${group}_apps`, captures)

test('asks once for a parcel with one account', async () => {
  const { captures, searches } = await prepare([account('R0000001')])
  assert.deepEqual(searches, [{ query: all, size: 2 }])
  for (const group of groups) assert.equal((await publish(group, captures)).files.property.parcel_identifier, id)
})

test('reads the land and buildings of a parcel with business equipment', async () => {
  for (const equipment of [['P0000001'], ['P0000001', 'P0000002', 'P0000003']])
    for (const accounts of [[account('R0000001'), ...equipment.map(n => account(n, 'Personal'))], [...equipment.map(n => account(n, 'Personal')), account('R0000001')]]) {
      const { captures, searches } = await prepare(accounts)
      assert.deepEqual(searches, [{ query: all, size: 2 }, { query: real, size: 2 }])
      assert.deepEqual(captures.account.body.hits.hits.map(h => h._id), ['R0000001'])
      for (const group of groups) {
        const { files } = await publish(group, captures)
        assert.equal(files.property.parcel_identifier, id)
        assert.deepEqual(files.source_http_request_account.json, { query: real, size: 2 })
      }
    }
})

test('refuses a parcel without exactly one account for land and buildings', async () => {
  for (const numbers of [[], ['P0000001'], ['P0000001', 'P0000002'], ['R0000001', 'R0000002'], ['R0000001', 'R0000002', 'P0000001'], ['R0000001', 'M0000001'], ['R0000001', 'M0000001', 'P0000001'], ['M0000001', 'P0000001']])
    await assert.rejects(prepare(numbers.map(n => account(n))), /Missing or conflicting Douglas assessor account/, numbers.join())
  const inactive = { ...account('R0000002'), account_status: 'Inactive' }
  await assert.rejects(prepare([account('R0000001'), inactive, account('P0000001')]), /Missing or conflicting/)
  await assert.rejects(prepare([inactive, account('P0000001')]), /Missing or conflicting/)
  // The second answer is checked like the first one.
  for (const broken of [{ timed_out: true }, { _shards: { failed: 1 } }, { error: {} }])
    await assert.rejects(prepare([account('R0000001'), account('P0000001')], undefined, (body, n) => n === 2 ? { ...body, ...broken } : body), /Missing or conflicting/)
  for (const failing of [1, 2]) await assert.rejects(prepare([account('R0000001'), account('P0000001')], n => n === failing), /Assessor search HTTP 503/)
})

test('refuses pages of another search', async () => {
  const { captures } = await prepare([account('R0000001'), account('P0000001')])
  const other = { term: { state_parcel_number: '100000000002' } }, no = real.bool.must_not
  const refuses = async (json, body, error) => {
    for (const group of groups) await assert.rejects(publish(group, { ...captures, account: { request: { ...captures.account.request, json }, body } }), error, JSON.stringify(json))
  }
  const { body } = captures.account
  for (const query of [
    { bool: { must: [all] } }, { bool: { must: [all], must_not: [] } }, { bool: { must: [all], must_not: [...no, { prefix: { account_number: 'M' } }] } },
    { bool: { must: [all], must_not: [{ prefix: { account_number: 'M' } }] } }, { bool: { must: [all, all], must_not: no } }, { bool: { must: [all], must_not: no, should: [] } },
    { ...all, ...real }, { term: { ...all.term, account_type: 'Commercial' } },
  ]) await refuses({ query, size: 2 }, body, /Assessor request mismatch/)
  await refuses({ query: real, size: 1 }, body, /Assessor request mismatch/)
  await refuses({ query: { bool: { must: [other], must_not: no } }, size: 2 }, body, /Missing or conflicting/)
  await refuses({ query: real, size: 2 }, search([account('R0000001'), account('R0000002')], { query: real, size: 2 }), /Missing or conflicting/)
  await refuses({ query: real, size: 2 }, search([account('P0000001')], { query: all, size: 2 }), /Missing or conflicting/)
})

// One account, with these changes on the index and on the card.
async function publishAll(onIndex, onCard) {
  const { captures } = await prepare([account('R0000001')])
  captures.account.body = search([{ ...account('R0000001'), ...onIndex }], { query: all, size: 2 })
  captures.card.body = { ...card, ...onCard }
  return Promise.allSettled(groups.map(group => publish(group, captures)))
}

test('reads the whole lot name', async () => {
  for (const [text, lot, expected] of [
    ['LOT 5 BLK 2 SAMPLE SUB', '5', '5'], ['LOT 5A BLK 2 SAMPLE SUB', '5A', '5A'], ['LOT 5-A SAMPLE SUB', '5A', '5-A'], ['LOT 5A.1 SAMPLE SUB', '5A.1', '5A.1'],
    ['LOT 5 A SAMPLE SUB', '5A', '5 A'], ['LOT 5 A-C SAMPLE SUB', '5AC', '5 A-C'], ['LOT 5 A SAMPLE SUB', '5', '5'], ['LOT 5 A SAMPLE SUB', '0', '5'], ['LOT 5. SAMPLE SUB', '5', '5'], ['LOT 5A.1 SAMPLE SUB', null, '5A.1'], ['LOT #5 SAMPLE SUB', null, '5'],
  ]) for (const r of await publishAll({ legal_description: text, subdivision: { lot } }, { legalDescription: text })) assert.equal(r.value?.files.location.lot ?? r.reason, expected, `${text}, ${lot}`)
  for (const [text, lot] of [['LOT 5 SAMPLE SUB', '6'], ['LOT 5-A SAMPLE SUB', '5'], ['LOT 5A.1 SAMPLE SUB', '5A'], ['LOT 5 A SAMPLE SUB', '5B'], ['LOT 5 AB SAMPLE SUB', '5AB'], ['LOT 5 SAMPLE SUB', '5S']])
    for (const r of await publishAll({ legal_description: text, subdivision: { lot } }, { legalDescription: text })) assert.match(String(r.reason), /Parcel location conflict/, `${text}, ${lot}`)
})

test('compares the block next to the lot', async () => {
  const text = 'LOT 5 A BLK 2 SAMPLE SUB'
  for (const r of await publishAll({ legal_description: text, subdivision: { lot: '5A', block: '2' } }, { legalDescription: text })) assert.equal(r.value?.files.location.block ?? r.reason, '2')
  for (const r of await publishAll({ legal_description: text, subdivision: { lot: '5A', block: '3' } }, { legalDescription: text })) assert.match(String(r.reason), /Parcel location conflict/)
})

test('compares the acres as the index rounds them', async () => {
  const county = async (acres, sum) => (await publishAll({ net_acres_sum: sum }, { landSegments: [{ acres }] }))[0]
  for (const [acres, sum] of [[1.5, 1.5], [1.234567, 1.2346], [0.12345, 0.1235], [0.12345, 0.1234]]) {
    const r = await county(acres, sum)
    assert.equal(r.value?.files.lot.lot_size_acre ?? r.reason, acres)
  }
  for (const [acres, sum] of [[1.234567, 1.2347], [1.234567, 1.23], [1, 2], [1.234545, 1.2346], [null, 0], [null, 1], [0.00002, 0], [0, 0.00002], [1, undefined], [undefined, 1]]) assert.match(String((await county(acres, sum)).reason), /Inconsistent lot acreage/, `${acres} ${sum}`)
})
