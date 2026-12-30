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

test('El Paso permit layer: saves every page and stops at a layer that changes', async () => {
  const { fetch } = await import('../states/CO/El_Paso/sources/permit_layer/prepare/handler.js')
  const [a, b, c] = ['A1', 'A2', 'A3'].map((PermitNum, i) => entry(i + 1, '2010-01-02T18:00:00Z', { PermitNum }))
  const read = async ({ count = 3, pages = [[a, b], [c]], firsts = [a, c] }) => {
    const saved = []
    const asked = []
    const queue = [...pages]
    const request = async ({ multiValueQueryString: { where: [where], returnCountOnly } }) => {
      asked.push(where)
      const rows = returnCountOnly ? [] : where.startsWith('OBJECTID IN') ? firsts : queue.shift() ?? []
      return { status: 200, json: () => ({ count, features: rows.map((attributes) => ({ attributes })) }) }
    }
    await fetch({ tools: { http: { request }, capture: { save: async (name) => { saved.push(name) } } } })
    return { saved, asked }
  }
  const { saved, asked } = await read({})
  assert.deepEqual(saved, ['page-001', 'page-002'])
  assert.match(asked[2], /OBJECTID > 2$/)
  assert.equal(asked[3], 'OBJECTID IN (1,3)')
  await assert.rejects(read({ count: 4 }), /Incomplete/)
  await assert.rejects(read({ count: 2, pages: [[a, b, c]], firsts: [a] }), /changed/)
  await assert.rejects(read({ pages: [[b, a], [c]] }), /Unordered/)
  await assert.rejects(read({ firsts: [a] }), /changed/)
  await assert.rejects(read({ firsts: [a, { ...c, PermitNum: 'A9' }] }), /changed/)
})

test('El Paso permit layer: one record per number, with every entry', async () => {
  const { assemble } = await import('../states/CO/El_Paso/assemblers/permit_layer/handler.js')
  const read = async (...pages) => {
    const outcomes = {}
    await assemble({
      sources: { permit_layer: [{ captures: pages.map((rows) => ({ text: JSON.stringify({ features: rows.map((attributes) => ({ attributes })) }) })) }] },
      tools: { readText: ({ text }) => text },
      emit: async ({ record_key, captures }) => {
        const request = { method: 'GET', url: 'https://maps.pprbd.org/server/rest/services/Permits_Full_B_WM/MapServer/0/query' }
        outcomes[record_key] = await runHandler('CO/El_Paso/transforms/permit_layer', Object.fromEntries(captures.map(({ name, json }) => [name, { request, body: json }])), { captures: { request_identifier: record_key } })
      },
    })
    return outcomes
  }
  const other = entry(3, '2010-01-02T18:00:00Z', { PermitNum: 'A2' })
  const { A1, A2 } = await read([later, other], [first])
  assert.equal(A1.files.property_improvement.permit_issue_date, '2022-03-28')
  assert.ok(A1.links.includes('normalized_address > source_http_request_2'))
  assert.equal(A2.files.property_improvement.permit_issue_date, '2010-01-02')
  assert.equal(A2.files.parcel.parcel_identifier, '1234567890')
  assert.equal((await read([first, { ...later, AddressLow: 90 }])).A1.reason, 'CONFLICTING_PERMIT_RECORDS')
  assert.equal((await read([{ ...first, parcel: null }])).A1.files.parcel, undefined)
})

test('El Paso: leaves out placeholders and keeps an initial inside a street name', async () => {
  const request = { method: 'GET', url: 'https://maps.pprbd.org/server/rest/services/Permits_Full_B_WM/MapServer/0/query', multiValueQueryString: { where: ["PermitNum='A1'"] } }
  for (const [transform, name, body] of [['permits', 'permit', (row) => ({ features: [{ attributes: row }] })], ['permit_layer', 'permit-1', (row) => [row]]]) {
    const read = (fields) => runHandler('CO/El_Paso/transforms/' + transform, { [name]: { request, body: body({ ...first, ...fields }) } }, { captures: { request_identifier: 'A1' } })
    const { files } = await read({ StreetCity: 'EL PASO COUNTY', StreetZip: '00000', parcel: '0000000000' })
    assert.deepEqual([files.normalized_address.city_name, files.normalized_address.postal_code, files.parcel], [null, null, undefined])
    for (const AddressSuite of ['DR', '80903', 'CO', 'NA', '0']) assert.equal((await read({ AddressSuite })).files.normalized_address.unit_identifier, null)
    assert.equal((await read({ AddressSuite: 'UNIT 80' })).files.normalized_address.unit_identifier, '80')
    assert.equal((await read({ StreetZip: '08910' })).files.normalized_address.postal_code, null)
    assert.equal((await read({ ProjectDesc: 'INTERIOR REMODEL (TEST)' })).reason, 'TEST_PERMIT')
    for (const [StreetName, StreetType, suffix] of [['MILTON E PROBY', 'PKWY', 'Pkwy'], ['SAMPLE', 'EXPY', 'Expy'], ['SAMPLE', 'PLZ', 'Plz']])
      assert.equal((await read({ StreetName, StreetType })).files.normalized_address.street_suffix_type, suffix)
    const place = async (AddressSuite, StreetCity = 'COLORADO SPRINGS', AddressHigh = 100) => {
      const { files, reason } = await read({ AddressSuite, StreetCity, AddressHigh })
      return files ? [files.normalized_address.street_number, files.normalized_address.unit_identifier] : reason
    }
    for (const [tag, town] of [['[FTN]', 'FOUNTAIN'], ['(FOUN', 'FOUNTAIN'], ['(M.S.)', 'MANITOU SPRINGS'], ['[MANITOU]', 'MANITOU SPRINGS'], ['(MON)', 'MONUMENT'], ['[GMF]', 'GREEN MOUNTAIN FALLS']])
      assert.deepEqual(await place(tag, town), ['100', null], tag)
    assert.deepEqual(await place('1/2'), ['100 1/2', null])
    for (const [suite, unit] of [['BLDG 3', 'BLDG 3'], ['BLD. A', 'BLDG A'], ['BUILDING #12', 'BLDG 12'], ['APT. #9', '9'], ['SUITE #9-B', '9-B'], ['BLDG3', 'BLDG3']])
      assert.deepEqual(await place(suite), ['100', unit], suite)
    for (const args of [['[FTN]', 'COLORADO SPRINGS'], ['(REAR)'], ['(CO)'], ['1/2', 'COLORADO SPRINGS', 104], ['1/2 UNIT 3'], ['101/102'], ['A & B'], ['1ST FLR'], ['LOT 5'], ['BLDG 2/3'], ['BLDG A & B']])
      assert.equal(await place(...args), 'INVALID_PERMIT_SITUS', args.join())
    for (const StreetName of ['N SAMPLE', 'SAMPLE E']) assert.equal((await read({ StreetName })).reason, 'INVALID_PERMIT_SITUS')
  }
})
