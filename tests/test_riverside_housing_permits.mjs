import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const county = 'Riverside'
const { fetch } = await import(`../states/CA/${county}/sources/hcd/prepare/handler.js`)
const { assemble } = await import(`../states/CA/${county}/assemblers/housing_permits/handler.js`)

let id = 0
const row = (fields) => ({
  _id: ++id, JURIS_NAME: 'PALM DESERT', CNTY_NAME: 'Riverside', YEAR: 2022, APN: '341-411-010', STREET_ADDRESS: '100 SAMPLE OAK DR',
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

test('Riverside housing table: saves every page and stops at a table that changes', async () => {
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

test('Riverside housing table: one record per permit number', async () => {
  const numbers = async (...ids) => (await split([row(), ...ids.map((JURS_TRACKING_ID) => row({ JURS_TRACKING_ID }))])).slice(1).map((record) => record.record_key.replace('PALM DESERT ', ''))
  assert.deepEqual(await numbers('PEN20-0001/BFT21-0002', 'pmt21-01234', '2019-1234', 'Building Permit 2021-248', 'PERMIT NO. B17-1', '2019-56', 'BLDG-24-3 ADU'),
    ['BFT21-0002', 'PMT21-01234', '2019-1234', '2021-248', 'B17-1', '2019-56', 'BLDG-24-3'])
  assert.deepEqual(await numbers(null, 'N/A', 'SFR', '33048', '20466-1', 'TR 31737', 'Tract 20079', 'PLN20-20001', '2022-12', '2024-03-01', 'BFT21-0002/BFT21-0003'), [])
  // Reports of several years belong to one permit. One without an issue date is not a permit yet.
  const records = await split([row({ BP_ISSUE_DT1: null })], [row(), row({ JURS_TRACKING_ID: 'BLD22-0009', BP_ISSUE_DT1: null }), row({ JURS_TRACKING_ID: 'BLD22-0010', JURIS_NAME: 'CORONA' })])
  assert.deepEqual(records.map((record) => [record.record_key, record.captures.length]), [['PALM DESERT BLD22-0001', 2]])
  // Some years leave out the hyphens.
  assert.deepEqual((await split([row(), row({ JURS_TRACKING_ID: 'BLD220001' })])).map((record) => [record.record_key, record.captures[0].json.length]), [['PALM DESERT BLD22-0001', 2]])
  // Two forms of one number on one parcel can be one permit, so both are left out.
  for (const JURS_TRACKING_ID of ['BL22-0003', 'BLD22-3'])
    assert.deepEqual((await split([row({ JURS_TRACKING_ID: 'BLD22-0003' }), row({ JURS_TRACKING_ID }), row()])).map((record) => record.record_key), ['PALM DESERT BLD22-0001'])
  assert.equal((await split([row({ JURS_TRACKING_ID: 'BLD22-0003' }), row({ JURS_TRACKING_ID: 'BL22-0003', APN: '1' })])).length, 2)
  assert.equal((await split([row({ JURS_TRACKING_ID: 'BLD-22-0003' }), row({ JURS_TRACKING_ID: 'BLD220003', APN: '1' })])).length, 1)
  // The house and its second unit, and the permits of two cities, are different permits.
  assert.equal((await split([row({ JURS_TRACKING_ID: 'BLD22-0003' }), row({ JURS_TRACKING_ID: 'BADU22-0003', UNIT_CAT: 'ADU' })])).length, 2)
  assert.deepEqual((await split([row(), row({ JURIS_NAME: 'BANNING' }), row({ JURIS_NAME: 'CORONA' })])).map((record) => record.record_key), ['PALM DESERT BLD22-0001', 'BANNING BLD22-0001'])
})

test('Riverside housing table: publishes the permit, its address and its parcel', async () => {
  const { files, links } = await run(row(), row({ YEAR: 2023, STREET_ADDRESS: '100 Sample Oak Drive\nMENIFEE, CA 92585', BP_ISSUE_DT1: null, NO_BUILDING_PERMITS: 0, CO_ISSUE_DT1: '2023-05-06' }), row({ STREET_ADDRESS: 'N/A' }))
  assert.deepEqual(files.property_improvement, {
    permit_number: 'BLD22-0001', permit_issue_date: '2022-02-03', completion_date: '2023-05-06',
    improvement_type: 'ResidentialConstruction', improvement_status: 'Completed', contractor_type: null,
  })
  const { street_number, street_name, street_suffix_type, city_name, postal_code } = files.normalized_address
  assert.deepEqual([street_number, street_name, street_suffix_type, city_name, postal_code], ['100', 'SAMPLE OAK', 'Dr', 'MENIFEE', '92585'])
  assert.equal(files.parcel.parcel_identifier, '341411010')
  assert.ok(links.includes('parcel > property_improvement'))
  assert.equal((await run(row())).files.property_improvement.improvement_status, 'Permitted')
})

test('Riverside housing table: unclear permits are left out', async () => {
  const other = async (first, second) => (await run(row(first), ...(second ? [row(second)] : []))).reason
  assert.equal(await other({}, { STREET_ADDRESS: '102 SAMPLE OAK DR' }), 'CONFLICTING_PERMIT_RECORDS')
  assert.equal(await other({}, { BP_ISSUE_DT1: '2022-02-04' }), 'CONFLICTING_PERMIT_RECORDS')
  assert.equal(await other({}, { APN: '341-411-010, 341-411-011' }), 'CONFLICTING_PERMIT_RECORDS')
  assert.equal(await other({ APN: '341-411-010, 341-411-011' }), 'INVALID_PARCEL_IDENTIFIER')
  const saved = (fields, request_identifier = 'PALM DESERT BLD22-0001') => runHandler(`CA/${county}/transforms/housing_permits`, { 'permit-1': { request, body: [row(fields)] } }, { captures: { request_identifier } })
  for (const fields of [{ CNTY_NAME: 'Orange' }, { JURIS_NAME: 'BANNING' }, { JURS_TRACKING_ID: 'BLD22-0002' }]) assert.equal((await saved(fields)).reason, 'PERMIT_NUMBER_MISMATCH')
  for (const number of ['PALM DESERT BLD22-000', 'PALM DESERT 22', 'PALM DESERT -', 'BLD22-0001', null]) assert.equal((await saved({}, number)).reason, 'PERMIT_NUMBER_MISMATCH')
  assert.equal(await other({ NO_BUILDING_PERMITS: 12 }), 'SEVERAL_UNITS')
  assert.equal(await other({ CO_ISSUE_DT1: '2021-01-01' }), 'INCONSISTENT_PERMIT_DATES')
  assert.equal(await other({ BP_ISSUE_DT1: '1990-01-01' }), 'INCONSISTENT_PERMIT_DATES')
  assert.equal(await other({ BP_ISSUE_DT1: '2023-01-01' }), 'INCONSISTENT_PERMIT_DATES')
  // The publication needs a parcel number.
  assert.equal(await other({ APN: 'TBD' }), 'INVALID_PARCEL_IDENTIFIER')
  assert.equal(await other({ APN: '000-000-002' }), 'INVALID_PARCEL_IDENTIFIER')
})

test('Riverside housing table: addresses', async () => {
  const read = async (STREET_ADDRESS, fields) => {
    const { files, reason } = await run(row({ STREET_ADDRESS, ...fields }))
    const a = files?.normalized_address
    return a ? [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier, a.city_name, a.postal_code] : reason
  }
  assert.deepEqual(await read('174 VITA WAY   MENIFEE 92585'), ['174', null, 'VITA', 'Way', null, 'MENIFEE', '92585'])
  assert.deepEqual(await read('174 W Vita Rd. , MENIFEE, CA 92585-4703'), ['174', 'W', 'VITA', 'Rd', null, 'MENIFEE', '92585'])
  assert.deepEqual(await read('174 VITA RD PALM DESERT, CA'), ['174', null, 'VITA', 'Rd', null, 'PALM DESERT', null])
  assert.deepEqual(await read('174 CORTE VITA TR 37341-4:17\nMurriet'), ['174', null, 'CORTE VITA', null, null, null, null])
  assert.deepEqual(await read('174 Vita Dr, LOT 38, MENIFEE, CA 92585'), ['174', null, 'VITA', 'Dr', null, 'MENIFEE', '92585'])
  assert.deepEqual(await read('174 VITA DR Unit: LOT 49\nMENIFEE, CA 92585'), ['174', null, 'VITA', 'Dr', null, 'MENIFEE', '92585'])
  assert.equal((await read('174 VITA DR Unit: UNIT 2'))[4], null)
  assert.equal((await read('174 VITA DR Unit: UNIT 2', { UNIT_CAT: 'ADU' }))[4], '2')
  assert.equal((await read('174 VITA DR   P 92211'))[5], null)
  for (const line of [null, 'N/A', 'No associated address', 'VITA DR', '0 VITA DR', '999999 SEE DESCRIPTION', '174 VITA DR 2', '174 VITA DR B', '174 VITA CT MURRIETA', '174 VITA DR UNIT 1-4', '174 VITA DR BLDG 3', '174 AVE'])
    assert.equal(await read(line), 'INVALID_SITUS_ADDRESS', line)
})

test('Riverside housing table: rows of the unincorporated county and lots with a building', async () => {
  const read = async (STREET_ADDRESS, fields = { JURIS_NAME: 'RIVERSIDE COUNTY' }) => {
    const { JURIS_NAME = 'PALM DESERT' } = fields
    const { files, reason } = await runHandler(`CA/${county}/transforms/housing_permits`, { 'permit-1': { request, body: [row({ STREET_ADDRESS, ...fields })] } }, { captures: { request_identifier: JURIS_NAME + ' BLD22-0001' } })
    const a = files?.normalized_address
    return a ? [a.street_number, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.city_name, a.postal_code] : reason
  }
  assert.deepEqual(await read('174 VITA CT MURRIETA'), ['174', 'VITA', 'Ct', null, 'MURRIETA', null])
  assert.deepEqual(await read('174 VITA CT PALM DESERT'), ['174', 'VITA', 'Ct', null, 'PALM DESERT', null])
  assert.deepEqual(await read('174 VITA CT 92585'), ['174', 'VITA', 'Ct', null, null, '92585'])
  assert.deepEqual(await read('174 VITA TRL WEST'), ['174', 'VITA', 'Trl', 'W', null, null])
  assert.deepEqual(await read('174 VITA DR PM 12345:67 Unit: Bldg 15 lot 67\nMENIFEE, CA 92585', {}), ['174', 'VITA', 'Dr', null, 'MENIFEE', '92585'])
  for (const line of ['174 VITA CT SAMPLETOWN', '174 VITA CT 2', 'VITA CT MURRIETA', '174 VITA CT MURRIETA 12', '174 VITA DR Unit: Bldg 15'])
    assert.equal(await read(line), 'INVALID_SITUS_ADDRESS', line)
  assert.equal(await read('174 VITA CT MURRIETA', {}), 'INVALID_SITUS_ADDRESS')
})

test('Riverside housing table: parcel numbers with misplaced hyphens or zeros', async () => {
  const apn = async (...values) => {
    const { files, reason } = await run(...values.map((APN) => row({ APN })))
    return reason ?? files.parcel.parcel_identifier
  }
  for (const value of ['341-411010-', '341411-010', '341-411--010']) assert.equal(await apn(value), '341411010', value)
  assert.equal(await apn('000-000-002', '341-411-010'), '341411010')
  // A number that is written well is used, as before.
  assert.equal(await apn('341-411010-', '341-411-011'), '341411011')
  assert.equal(await apn('341-411010-', '341-411--011'), 'CONFLICTING_PERMIT_RECORDS')
  for (const value of ['341-411-01', '341-411-010-8', '3414110108', '000-000002', 'T341-411-010', '34-1411-010']) assert.equal(await apn(value), 'INVALID_PARCEL_IDENTIFIER', value)
})
