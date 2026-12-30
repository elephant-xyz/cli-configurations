import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const county = 'San_Bernardino'
const { fetch } = await import(`../states/CA/${county}/sources/hcd/prepare/handler.js`)
const { assemble } = await import(`../states/CA/${county}/assemblers/housing_permits/handler.js`)

let id = 0
const row = (fields) => ({
  _id: ++id, JURIS_NAME: 'HESPERIA', CNTY_NAME: 'San Bernardino', YEAR: 2022, APN: '0405-342-06-0000', STREET_ADDRESS: '100 SAMPLE OAK DR',
  JURS_TRACKING_ID: 'BLD22-0001', UNIT_CAT: 'SFD', BP_ISSUE_DT1: '2022-02-03', NO_BUILDING_PERMITS: 1, CO_ISSUE_DT1: null, ...fields,
})
const request = { method: 'GET', url: 'https://data.ca.gov/api/3/action/datastore_search' }

async function split(...pages) {
  const records = []
  const total = pages.flat().length
  await assemble({
    sources: { hcd: [{ captures: pages.map((page, i) => ({ name: 'page_' + i, text: JSON.stringify({ result: { total, records: page } }) })) }] },
    tools: { readText: ({ text }) => text }, emit: async (record) => { records.push(record) },
  })
  return records
}
async function run(...rows) {
  const [{ record_key, captures }] = await split(rows)
  return runHandler(`CA/${county}/transforms/housing_permits`, Object.fromEntries(captures.map(({ name, json }) => [name, { request, body: json }])),
    { captures: { request_identifier: record_key } })
}

test('San Bernardino housing table: saves every page and stops at a table that changes', async () => {
  const rows = [row(), row(), row()]
  const read = async (answers) => {
    const saved = []
    const offsets = []
    const http = { request: async ({ multiValueQueryString: { offset } }) => {
      offsets.push(offset[0])
      return { status: 200, json: () => ({ success: true, result: answers.shift() }) }
    } }
    await fetch({ tools: { http, capture: { save: async (name) => { saved.push(name) } } } })
    return [saved, offsets]
  }
  assert.deepEqual(await read([{ total: 3, records: rows.slice(0, 2) }, { total: 3, records: rows.slice(2) }]), [['page-001', 'page-002'], ['0', '2']])
  await assert.rejects(read([{ total: 3, records: rows.slice(0, 2) }, { total: 4, records: rows.slice(2) }]), /changed/)
  await assert.rejects(read([{ total: 3, records: rows.slice(0, 2) }, { total: 3, records: [] }]), /incomplete/)
  await assert.rejects(read([{ total: 3, records: [rows[1], rows[0], rows[2]] }]), /Unexpected row/)
})

test('San Bernardino housing table: one record per permit number', async () => {
  const numbers = async (...ids) => (await split([row(), ...ids.map((JURS_TRACKING_ID) => row({ JURS_TRACKING_ID }))])).slice(1).map((record) => record.record_key)
  assert.deepEqual(await numbers('PEN20-0001/BFT21-0002', 'pmt21-01234', '2019-1234', 'Building Permit 2021-248', 'PERMIT NO. B17-1', '2019-56', 'BLDG-24-3 ADU'),
    ['BFT21-0002', 'PMT21-01234', '2019-1234', '2021-248', 'B17-1', '2019-56', 'BLDG-24-3'])
  assert.deepEqual(await numbers(null, 'N/A', 'SFR', '33048', '20466-1', 'TR 31737', 'Tract 20079', 'PLN20-20001', '2022-12', '2024-03-01', 'BFT21-0002/BFT21-0003'), [])
  // Reports of several years belong to one permit. One without an issue date is not a permit yet.
  const records = await split([row({ BP_ISSUE_DT1: null })], [row(), row({ JURS_TRACKING_ID: 'BLD22-0009', BP_ISSUE_DT1: null }), row({ JURS_TRACKING_ID: 'BLD22-0010', JURIS_NAME: 'ADELANTO' })])
  assert.deepEqual(records.map((record) => [record.record_key, record.captures.length]), [['BLD22-0001', 2]])
  // Some years leave out the hyphens.
  assert.deepEqual((await split([row(), row({ JURS_TRACKING_ID: 'BLD220001' })])).map((record) => [record.record_key, record.captures[0].json.length]), [['BLD22-0001', 2]])
  // A number that two cities use is left out, also when the other city has its own source.
  const shared = { JURS_TRACKING_ID: 'BLD22-0002' }
  for (const JURIS_NAME of ['BANNING', 'ADELANTO'])
    assert.deepEqual((await split([row(), row(shared), row({ ...shared, JURIS_NAME })])).map((record) => record.record_key), ['BLD22-0001'])
  assert.equal((await split([row(), row({ JURS_TRACKING_ID: 'BLD220001', JURIS_NAME: 'BANNING' })])).length, 2)
})

test('San Bernardino housing table: publishes the permit, its address and its parcel', async () => {
  const { files, links } = await run(row(), row({ YEAR: 2023, STREET_ADDRESS: '100 Sample Oak Drive\nPHELAN, CA 92371', BP_ISSUE_DT1: null, NO_BUILDING_PERMITS: 0, CO_ISSUE_DT1: '2023-05-06' }), row({ STREET_ADDRESS: 'N/A' }))
  assert.deepEqual(files.property_improvement, {
    permit_number: 'BLD22-0001', permit_issue_date: '2022-02-03', completion_date: '2023-05-06',
    improvement_type: 'ResidentialConstruction', improvement_status: 'Completed', contractor_type: null,
  })
  const { street_number, street_name, street_suffix_type, city_name, postal_code } = files.normalized_address
  assert.deepEqual([street_number, street_name, street_suffix_type, city_name, postal_code], ['100', 'SAMPLE OAK', 'Dr', 'PHELAN', '92371'])
  assert.equal(files.parcel.parcel_identifier, '040534206')
  assert.ok(links.includes('parcel > property_improvement'))
  assert.equal((await run(row())).files.property_improvement.improvement_status, 'Permitted')
})

test('San Bernardino housing table: unclear permits and parcel numbers are left out', async () => {
  const other = async (first, second) => (await run(row(first), ...(second ? [row(second)] : []))).reason
  assert.equal(await other({}, { STREET_ADDRESS: '102 SAMPLE OAK DR' }), 'CONFLICTING_PERMIT_RECORDS')
  assert.equal(await other({}, { BP_ISSUE_DT1: '2022-02-04' }), 'CONFLICTING_PERMIT_RECORDS')
  assert.equal(await other({}, { APN: '0405-342-07' }), 'CONFLICTING_PERMIT_RECORDS')
  assert.equal(await other({}, { APN: '0405-342-06-0000, 0405-342-07-0000' }), 'CONFLICTING_PERMIT_RECORDS')
  // The same parcel number, once without its leading zero.
  assert.equal((await run(row({ APN: '040534206' }), row({ APN: '405342060000' }))).files.parcel.parcel_identifier, '040534206')
  const saved = (fields, request_identifier = 'BLD22-0001') => runHandler(`CA/${county}/transforms/housing_permits`, { 'permit-1': { request, body: [row(fields)] } }, { captures: { request_identifier } })
  for (const fields of [{ CNTY_NAME: 'Orange' }, { JURS_TRACKING_ID: 'BLD22-0002' }]) assert.equal((await saved(fields)).reason, 'PERMIT_NUMBER_MISMATCH')
  for (const number of ['BLD22-000', '22', '-', null]) assert.equal((await saved({}, number)).reason, 'PERMIT_NUMBER_MISMATCH')
  assert.equal(await other({ NO_BUILDING_PERMITS: 12 }), 'SEVERAL_UNITS')
  assert.equal(await other({ CO_ISSUE_DT1: '2021-01-01' }), 'INCONSISTENT_PERMIT_DATES')
  assert.equal(await other({ BP_ISSUE_DT1: '1990-01-01' }), 'INCONSISTENT_PERMIT_DATES')
  assert.equal(await other({ BP_ISSUE_DT1: '2023-01-01' }), 'INCONSISTENT_PERMIT_DATES')
  for (const APN of ['21868321', '1.05374E+12', '0000-000-00', 'NA']) assert.equal((await run(row({ APN }))).files.parcel, undefined, APN)
})

test('San Bernardino housing table: addresses', async () => {
  const read = async (STREET_ADDRESS, fields) => {
    const { files, reason } = await run(row({ STREET_ADDRESS, ...fields }))
    const a = files?.normalized_address
    return a ? [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier, a.city_name, a.postal_code] : reason
  }
  assert.deepEqual(await read('174 VITA WAY   PHELAN 92371'), ['174', null, 'VITA', 'Way', null, 'PHELAN', '92371'])
  assert.deepEqual(await read('174 W Vita Rd. , PHELAN, CA 92371-4703'), ['174', 'W', 'VITA', 'Rd', null, 'PHELAN', '92371'])
  assert.deepEqual(await read('174 VITA RD HESPERIA, CA'), ['174', null, 'VITA', 'Rd', null, 'HESPERIA', null])
  assert.deepEqual(await read('174 CORTE VITA TR 37341-4:17\nMurriet'), ['174', null, 'CORTE VITA', null, null, null, null])
  assert.deepEqual(await read('174 Vita Dr, LOT 38, PHELAN, CA 92371'), ['174', null, 'VITA', 'Dr', null, 'PHELAN', '92371'])
  assert.deepEqual(await read('174 VITA DR Unit: LOT 49\nPHELAN, CA 92371'), ['174', null, 'VITA', 'Dr', null, 'PHELAN', '92371'])
  assert.equal((await read('174 VITA DR Unit: UNIT 2'))[4], null)
  assert.equal((await read('174 VITA DR Unit: UNIT 2', { UNIT_CAT: 'ADU' }))[4], '2')
  assert.equal((await read('174 VITA DR   P 92211'))[5], null)
  for (const line of [null, 'N/A', 'No associated address', 'VITA DR', '0 VITA DR', '999999 SEE DESCRIPTION', '174 VITA DR 2', '174 VITA DR B', '174 VITA CT MURRIETA', '174 VITA DR UNIT 1-4', '174 VITA DR BLDG 3', '174 AVE'])
    assert.equal(await read(line), 'INVALID_SITUS_ADDRESS', line)
})

test('San Bernardino Adelanto permits: a broken space before the number stays in the list', async () => {
  const { list } = await import('../states/CA/San_Bernardino/sources/permits/prepare/handler.js')
  const read = (JURS_TRACKING_ID) => list({ from: '2023-03-28', to: '2023-03-28', tools: { http: { request: async ({ multiValueQueryString: q }) => ({
    status: 200, json: () => q.returnCountOnly ? { count: 1 } : { features: [{ attributes: { FID: 1, JURS_TRACKING_ID, BP_ISSUE_DT1: '2023-03-28' } }] },
  }) } } })
  assert.ok(JSON.stringify(await read('Â\xa0SAMPLE-2022-1')).includes('Â\xa0SAMPLE-2022-1'))
  await assert.rejects(read('Â SAMPLE-2022-1'))
})

test('San Bernardino housing table: units, trails and directions of the cities', async () => {
  const read = async (STREET_ADDRESS, fields) => {
    const { files, reason } = await run(row({ STREET_ADDRESS, ...fields }))
    const a = files?.normalized_address
    return a ? [a.street_number, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier, a.city_name] : reason
  }
  // TR is not read: it can be a trail or a terrace.
  assert.equal(await read('174 VITA TR, PHELAN, CA 92371'), 'INVALID_SITUS_ADDRESS')
  assert.deepEqual(await read('174 VITA WAY WEST, PHELAN, CA 92371'), ['174', 'VITA', 'Way', 'W', null, 'PHELAN'])
  assert.deepEqual(await read('174 VITA RD, 29 PALMS, CA 92277'), ['174', 'VITA', 'Rd', null, null, 'TWENTYNINE PALMS'])
  assert.deepEqual(await read('174 COVE DR, PHELAN, CA 92371'), ['174', 'COVE', 'Dr', null, null, 'PHELAN'])
  assert.deepEqual(await read('174 VITA PASEO, SUITE# 12\nPHELAN, CA 92371', { UNIT_CAT: 'SFA' }), ['174', 'VITA PASEO', null, null, '12', 'PHELAN'])
  assert.deepEqual(await read('174 VITA Unit: RD\nPHELAN, CA 92371'), ['174', 'VITA', 'Rd', null, null, 'PHELAN'])
  // The second home on a lot.
  for (const unit of ['2', 'B']) assert.deepEqual(await read('174 VITA AV ' + unit, { UNIT_CAT: 'ADU' }), ['174', 'VITA', 'Ave', null, unit, null])
  for (const line of ['174 VITA AV 1234567', '174 VITA AV E 2', '174 VITA 2', '174 COUNTY RD 2', '174 VITA AV BLDG# 2', '174 VITA SUITE 2', '174 AVENUE E DR'])
    assert.equal(await read(line, { UNIT_CAT: 'ADU' }), 'INVALID_SITUS_ADDRESS', line)
})

test('San Bernardino housing table: a year without the house number or with a parcel number of zeros', async () => {
  const both = async (first, second) => {
    const { files, reason } = await run(row(first), row(second))
    return reason ?? [files.normalized_address.street_number, files.parcel?.parcel_identifier]
  }
  assert.deepEqual(await both({ STREET_ADDRESS: 'SAMPLE OAK DR' }, {}), ['100', '040534206'])
  assert.equal(await both({ STREET_ADDRESS: 'SAMPLE ELM DR' }, {}), 'CONFLICTING_PERMIT_RECORDS')
  assert.equal(await both({ STREET_ADDRESS: 'SAMPLE OAK DR' }, { STREET_ADDRESS: 'SAMPLE OAK DR' }), 'INVALID_SITUS_ADDRESS')
  assert.deepEqual(await both({ APN: '0000-000-00' }, {}), ['100', '040534206'])
  assert.equal(await both({ APN: '0405-342-07' }, {}), 'CONFLICTING_PERMIT_RECORDS')
})
