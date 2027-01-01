// Offline tests for the units of Douglas, CO parcels. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'
import { fetch } from '../states/CO/Douglas/sources/apps/prepare/handler.js'

const id = '100000000001'
const amounts = { actualValue: 100000, assessedValue: 7000, millLevy: 80, taxDollars: 560, alternateAssessedValue: 0, alternateMillLevy: 0, alternateTaxDollars: 0 }

// Prepare and the three transforms compare the two pages with the same rules: run all, as the node does.
const groups = ['county', 'tax', 'sales_history']
function pages(printed, line, unit_number, more = {}, place = {}) {
  const account = {
    state_parcel_number: id, account_number: 'R0000001', account_status: 'Active', account_type: 'Residential', tax_district_number: '0001', legal_description: 'LOT 1 BLK 2 SAMPLE SUB',
    land_survey: { county: 'Douglas', state: 'Colorado', township: '6', range: '67', section: '1' }, tax_authority_ids: [1], actual_value_sum: 100000,
    value_history: [{ tax_year: 2025, actual_value: 100000, assessed_value: 7000, taxable_value: 100000, taxable_assessed_value: 7000 }],
    primary_address: { address_number: '100', street_name: 'SAMPLE', street_type: 'ST', unit_number, street_address: line, city: 'SAMPLEVILLE', zip_code: '80100', ...place },
    sales: [{ non_sale: false, multi_parcel: false, recording_number: '2020000001', sale_date: '2020-02-03', sale_price: 100000, deed_type: 'WD', grantor: 'SAMPLE HOMES LLC', grantee: 'EXAMPLE LAND LLC' }],
  }
  const card = {
    isPrivate: false, stateParcelNumber: id, accountNumber: 'R0000001', accountType: 'Residential', taxDistrictNumber: '0001', legalDescription: account.legal_description,
    addresses: [{ isPrimary: true, street: printed, city: 'SAMPLEVILLE', state: 'CO', zipCode: '80100' }], latitude: 39.4, longitude: -104.9, township: '6', range: '67', section: '1',
    taxAuthorities: [{ id: 1, name: 'Douglas County Government' }],
    valuesByAbstractCode: [{ taxYear: 2025, abstractCode: '1', abstractCodeDescription: 'IMPROVED RESIDENTIAL LAND', ...amounts }], owners: [],
    sales: [{ recordingNumber: '2020000001', date: '2020-02-03T00:00:00', price: 100000, deedType: 'WD', grantor: 'SAMPLE HOMES LLC', grantee: 'EXAMPLE LAND LLC' }], ...more,
  }
  const search = { timed_out: false, _shards: { failed: 0 }, hits: { total: 1, hits: [{ _id: 'R0000001', _source: account }] } }
  return { search, card }
}
async function prepare(...args) {
  const { search, card } = pages(...args), captures = {}
  await fetch({ input: { parcel_id: id }, tools: {
    http: { request: async request => { const body = request.method === 'POST' ? search : card; return { status: 200, json: () => body, body, request } } },
    capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } },
  } })
  assert.deepEqual(Object.keys(captures), ['account', 'card'])
}
function transforms(...args) {
  const { search, card } = pages(...args)
  const captures = {
    account: { request: { method: 'POST', url: 'https://apps.douglas.co.us/assessor/account-query', json: { query: { term: { state_parcel_number: id } }, size: 2 } }, body: search },
    card: { request: { method: 'GET', url: 'https://apps.douglas.co.us/realware/DATA/2025/detail/R0000001.json' }, body: card },
  }
  return Promise.allSettled(groups.map(async group => {
    const a = (await runHandler(`CO/Douglas/transforms/${group}_apps`, captures)).files.normalized_address
    return [a.street_number, a.street_name, a.street_suffix_type, a.unit_identifier]
  }))
}
const reads = async (args, ...expected) => {
  await prepare(...args)
  for (const [i, r] of (await transforms(...args)).entries()) assert.deepEqual(r.value ?? r.reason, expected, `${groups[i]} ${args[0]}`)
}
const refuses = async (args, error) => {
  await assert.rejects(prepare(...args), error, args[0])
  for (const [i, r] of (await transforms(...args)).entries()) assert.match(String(r.reason), error, `${groups[i]} ${args[0]}`)
}

test('reads a unit that only one page marks with #', async () => {
  for (const unit of ['5', 'C', 'A36'])
    for (const [printed, line] of [[' #', ''], ['#', ''], ['', '#'], ['#', '#'], ['', '']])
      await reads([`100 SAMPLE ST ${printed}${unit}`, `100 SAMPLE ST ${line}${unit}`, unit], '100', 'SAMPLE', 'St', unit)
  await reads(['100 SAMPLE ST', '100 SAMPLE ST', null], '100', 'SAMPLE', 'St', null)
})

test('still refuses pages that name different places', async () => {
  for (const args of [
    ['100 SAMPLE ST #5', '100 SAMPLE ST 6', '6'], ['100 SAMPLE ST #5', '100 SAMPLE ST', null], ['100 SAMPLE ST #5', '100 OTHER ST 5', '5'],
    ['100 SAMPLE ST # 5', '100 SAMPLE ST 5', '5'], ['100 SAMPLE ST ##5', '100 SAMPLE ST 5', '5'], ['100 SAMPLE ST #5', '100 SAMPLE ST 5', '5', { isPrivate: true }],
    // The county's unit field is empty: # is the only sign of a unit.
    ['100 SAMPLE ST #5', '100 SAMPLE ST 5', null], ['100 SAMPLE ST N', '100 SAMPLE ST #N', null, {}, { post_direction_code: 'N' }],
    ['100 SAMPLE ST #5', '100 SAMPLE ST 5', null, {}, { street_name: 'SAMPLE ST #5', street_type: null }],
  ]) await refuses(args, /Conflicting or private/)
  // Both pages print unit 5, the county's unit field has another one.
  await refuses(['100 SAMPLE ST #5', '100 SAMPLE ST 5', '6'], /Conflicting street or unit/)
})
