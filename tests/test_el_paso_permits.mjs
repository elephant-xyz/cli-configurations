import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'
import { fetch, list } from '../states/CO/El_Paso/sources/permits/prepare/handler.js'

const at = (text) => Date.parse(text)
const entry = (OBJECTID, PermitDate, fields) => ({
  OBJECTID, PermitDate: at(PermitDate), PermitNum: 'A1', PermitDept: 'B', EPC_BOCC_DistrictNum: 1, StreetState: 'CO',
  AddressLow: 100, AddressHigh: 100, StreetDir: null, StreetName: 'SAMPLE OAK', StreetType: 'DR', StreetCity: 'COLORADO SPRINGS',
  StreetZip: '80903', AddressSuite: null, PermitStatus: 'F', ProjectCode: '1', ProjectDesc: 'RESIDENCE', parcel: '1234567890', ...fields,
})
const first = entry(1, '2022-03-28T18:00:00Z')
const later = entry(2, '2022-05-09T18:00:00Z')
const answer = (rows) => ({ http: { request: async (request) => ({ status: 200, request, json: () => ({ features: rows.map((attributes) => ({ attributes })) }) }) } })

async function read(issue_date, rows) {
  const captures = {}
  const capture = { save: async (name, response) => { captures[name] = { request: response.request, body: response.json() } } }
  await fetch({ input: { request_identifier: 'A1', issue_date }, tools: { ...answer(rows), capture } })
  return runHandler('CO/El_Paso/transforms/permits', captures, { captures: { request_identifier: 'A1' } })
}

test('El Paso: a permit number listed twice becomes one permit with its first date', async () => {
  for (const rows of [[first, later], [later, first]]) {
    const { files } = await read('2022-03-28', rows)
    assert.equal(files.property_improvement.permit_issue_date, '2022-03-28')
    assert.deepEqual(await read('2022-05-09', rows), { kind: 'skip', reason: 'REPEATED_PERMIT' })
  }
  assert.equal((await read('2022-03-28', [first])).kind, 'completed')
})

test('El Paso: entries that differ in more than their date are rejected', async () => {
  for (const date of ['2022-03-28', '2022-05-09']) {
    const { reason } = await read(date, [first, { ...later, AddressLow: 300, AddressHigh: 300 }])
    assert.equal(reason, 'CONFLICTING_PERMIT_RECORDS')
  }
})

test('El Paso: a date that no entry has, or no entry at all, is an error', async () => {
  await assert.rejects(read('2022-04-01', [first, later]), /date mismatch/)
  await assert.rejects(read('2022-03-28', []), /Missing building permit/)
  await assert.rejects(read('2022-03-28', [first, { ...later, PermitDept: 'X' }]), /Missing building permit/)
})

test('El Paso: a permit number entered twice on one day is listed once', async () => {
  const twin = entry(2, '2022-03-28T18:05:00Z')
  assert.deepEqual(await list({ from: '2022-03-28', to: '2022-03-28', tools: answer([first, twin]) }), [{ request_identifier: 'A1', issue_date: '2022-03-28' }])
  assert.equal((await read('2022-03-28', [twin, first])).kind, 'completed')
})

test('El Paso: keeps the house number range of the source', async () => {
  const number = async (AddressLow, AddressHigh) => {
    const { files, reason } = await read('2022-03-28', [{ ...first, AddressLow, AddressHigh }])
    return files?.normalized_address.street_number ?? reason
  }
  assert.equal(await number(100, 100), '100')
  assert.equal(await number(100, 104), '100-104')
  assert.equal(await number(100, 90), 'INVALID_PERMIT_SITUS')
  assert.equal(await number(100, null), 'INVALID_PERMIT_SITUS')
})
