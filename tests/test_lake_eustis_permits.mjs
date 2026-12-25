import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const { fetch } = await import('../states/FL/Lake/sources/eustis_permits/prepare/handler.js')
const { assemble } = await import('../states/FL/Lake/assemblers/eustis_permits/handler.js')

const cell = dateTime => dateTime ? [{ dateTime }] : null
const permit = ({ uuid = 'a', number = '25-00001', type = 'Re-Roof', status = 'Complete', submitted = '2025-06-02T04:00:00.000Z', issued = '2025-06-03T04:00:00.000Z',
  closed = null, isTest = false, parcel = '011926060000403900', address = '1991 SAMPLE AVE, EUSTIS, FL 32726' } = {}) => ({
  columns: [[{}], [{}], [{}], null, cell(submitted), cell(issued), [{}]],
  record: { uuid, issuedIdentifier: number, isTest, closedAt: closed, status: { name: status }, recordTemplate: { name: type },
    mainBackwardsCompatibleLocationInformation: address || parcel ? { parcelDisplayName: parcel, address: address && { str: address } } : null },
})
const answer = (totalCount, rows) => JSON.stringify({ data: { getViewsDataForViewDashboard: [{ totalCount, rows }] } })

async function download(permits, { total = permits.length, status = 200, size = 1000, change = answer => answer } = {}) {
  const saved = {}
  await fetch({
    input: { request_identifier: 'eustis_permits', run: 'bulk-' + 'a'.repeat(40) }, tools: {
      capture: { save: async (name, response) => { saved[name] = response.text() } },
      http: { request: async ({ url, method, body }) => {
        assert.deepEqual([url, method], ['https://app.govwell.com/api/graphql', 'POST'])
        assert.doesNotMatch(body, /owner|applicant/i)
        const { variables: { inputs: [{ limit, offset, filters: [filter] }] } } = JSON.parse(body)
        if (!filter) return { status, text: () => answer(total, permits.slice(0, limit)) }
        const { type, exactStart, exactEnd } = filter.date
        const found = permits.filter(({ columns: { 5: issued } }) => type === 'IsNull' ? !issued : issued && issued[0].dateTime >= exactStart && issued[0].dateTime.slice(0, 10) <= exactEnd)
        return { status, text: () => change(answer(found.length, found.slice(offset, offset + Math.min(limit, size))), offset) }
      } },
    },
  })
  return saved
}
const many = [permit({ uuid: 'x', issued: null }), permit({ uuid: 'y', issued: '1984-05-01T04:00:00.000Z' }),
  ...['a', 'b', 'c'].map(uuid => permit({ uuid }))]

test('Eustis permits: every permit of the list is in one of its years, or was never issued', async () => {
  assert.deepEqual(Object.keys(await download(many, { size: 2 })), ['permits-not-issued-0', 'permits-until-1989-0', 'permits-2025-0', 'permits-2025-2'])
})

test('Eustis permits: a list that is not complete fails', async () => {
  await assert.rejects(download(many, { total: 6 }), /counts 6 permits, its list has 5/)
  await assert.rejects(download(many, { size: 0 }), /ends after 0 of 1/)
  await assert.rejects(download(Array(10000).fill(permit())), /more permits than the list shows/)
  await assert.rejects(download([]), /counts 0/)
  await assert.rejects(download(many, { size: 2, change: (text, offset) => offset ? answer(2, []) : text }), /2025: the list changed/)
  await assert.rejects(download(many, { size: 2, change: (text, offset) => offset ? answer(3, [many[3]]) : text }), /2025: the list has a permit twice/)
  await assert.rejects(download(many, { change: text => text.replace('{', '{"errors":[{}],') }), /Unexpected answer/)
  await assert.rejects(download(many, { status: 403 }), /HTTP 403/)
})

async function split(...pages) {
  const out = []
  await assemble({
    sources: { eustis_permits: [{ captures: pages.map((rows, i) => ({ name: 'permits-' + i, text: answer(rows.length, rows) })) }] },
    tools: { readText: ({ text }) => text }, emit: async record => { out.push(record) },
  })
  return out
}

test('Eustis permits: a record for every permit with a parcel number', async () => {
  const found = await split([permit({ status: 'Submitted', issued: null }), permit({ uuid: 'b', parcel: null })],
    [permit(), permit({ uuid: 'c', isTest: true }), permit({ uuid: 'd', address: null, parcel: null }), permit({ uuid: 'e' })], [permit({ status: 'Submitted', issued: null })])
  // The last two have one number: the city gave it twice.
  assert.deepEqual(found.map(({ record_key, captures: [{ json, provenance }] }) => [record_key, json.number, json.status, provenance.from.name, provenance.row]),
    [['a', '25-00001', 'Complete', 'permits-1', 0], ['e', '25-00001', 'Complete', 'permits-1', 3]])
  await assert.rejects(split([{ ...permit(), columns: [null] }]), /columns/)
})

async function run(values, request = {}) {
  const [{ captures: [{ json }] }] = await split([permit(values)])
  return runHandler('FL/Lake/transforms/eustis_permit', { permit: { request: { method: 'POST', url: 'https://app.govwell.com/api/graphql', ...request }, body: json } })
}

test('Eustis permit: number, parcel, dates, kind of work and status', async () => {
  const { files, links } = await run({ closed: '2025-12-02T04:30:00.000Z' })
  assert.equal(files.parcel.parcel_identifier, '011926060000403900')
  assert.deepEqual(files.property_improvement, {
    permit_number: '25-00001', application_received_date: '2025-06-02', permit_issue_date: '2025-06-03', completion_date: null, permit_close_date: '2025-12-01',
    improvement_type: 'Roofing', improvement_action: 'Replacement', improvement_status: 'Completed', contractor_type: null,
  })
  assert.equal(links.length, 4)
  const facts = async values => {
    const { application_received_date, permit_issue_date, improvement_status, improvement_type } = (await run(values)).files.property_improvement
    return [application_received_date, permit_issue_date, improvement_status, improvement_type]
  }
  // Midnight in winter, before and after the clocks change, and late in the evening
  assert.deepEqual(await facts({ submitted: '2025-01-15T05:00:00.000Z', issued: '2025-03-09T05:00:00.000Z' }), ['2025-01-15', '2025-03-09', 'Completed', 'Roofing'])
  assert.deepEqual(await facts({ submitted: '2025-11-02T04:00:00.000Z', issued: '2025-11-03T04:59:00.000Z' }), ['2025-11-02', '2025-11-02', 'Completed', 'Roofing'])
  assert.deepEqual(await facts({ submitted: '2005-10-31T05:00:00.000Z', issued: '2006-04-01T05:00:00.000Z' }), ['2005-10-31', '2006-04-01', 'Completed', 'Roofing'])
  assert.deepEqual(await facts({ submitted: '2025-06-05T04:00:00.000Z', status: 'Expired', type: 'Legacy' }), [null, '2025-06-03', null, null])
  assert.deepEqual(await facts({ issued: null, status: 'Submitted' }), ['2025-06-02', null, 'Planned', 'Roofing'])
  assert.deepEqual(await facts({ status: 'Submitted' }), ['2025-06-02', '2025-06-03', 'Permitted', 'Roofing'])
  assert.equal((await run({ parcel: '11192606000040390' })).reason, 'INVALID_PARCEL_IDENTIFIER')
  assert.equal((await run({}, { method: 'GET' })).reason, 'INVALID_PERMIT_REQUEST')
})

test('Eustis permit: site addresses', async () => {
  const cases = {
    '551 SAMPLE DR APARTMENT 6206, EUSTIS, FL 32726': '551 SAMPLE Dr # 6206 EUSTIS 32726', '15 W SAMPLE HILL AVE UNIT C1, EUSTIS, FL 32726': '15 W SAMPLE HILL Ave # C1 EUSTIS 32726',
    '2901 S US HWY 441 SUITE 3, EUSTIS, FL 32726': '2901 S US HWY 441 # 3 EUSTIS 32726', '100 E ST, GRAND ISLAND, FL 32735': 'GRAND ISLAND 32735',
    '12 SAMPLE RD SOUTH, UMATILLA, FL 32784': '12 SAMPLE Rd S UMATILLA 32784', '2418 Sample Way': '2418 SAMPLE Way', '12 SAMPLE ST,\nEUSTIS, FL 32726': '12 SAMPLE St EUSTIS 32726', '17 CR 44A, EUSTIS, FL 32736': '17 CR 44A EUSTIS 32736',
    'SAMPLE RD, EUSTIS, FL 32726': 'EUSTIS 32726',
  }
  for (const [address, expected] of Object.entries(cases)) {
    const { address: a } = (await run({ address })).files
    assert.equal([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text,
      a.unit_identifier && '# ' + a.unit_identifier, a.city_name, a.postal_code].filter(Boolean).join(' '), expected, address)
  }
  assert.equal((await run({ address: null })).reason, 'NO_ADDRESS')
})
