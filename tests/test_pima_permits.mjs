import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const { fetch } = await import('../states/AZ/Pima/sources/tucson/prepare/handler.js')
const { assemble } = await import('../states/AZ/Pima/assemblers/one_per_permit/handler.js')

const day = (text) => Date.parse(text)
const permit = (OBJECTID, NUMBER, fields = {}) => ({
  OBJECTID, NUMBER, ADDRESS: '100 E SAMPLE OAK ST ', UNITORSUITE: null, PARCEL: '123456780',
  STATUS: 'Issued', TYPE: 'Commercial Building', WORKCLASS: 'Commercial New Building Permit',
  APPLYDATE: day('2020-01-02'), ISSUEDATE: day('2020-02-03'), COMPLETEDATE: null, PRO_URL: null, CITY: null, POSTALCODE: null, ...fields,
})
const older = { CITY: 'TUCSON', POSTALCODE: '85701', MAINADDRESS: null }

// Answers like the ArcGIS layers do, two rows a page, and returns the saved captures.
async function download(layers, { count = (rows) => rows.length, revision = () => 1, more = false } = {}) {
  const saved = []
  const http = { request: async (request) => {
    const query = request.multiValueQueryString
    const name = /Permits|Commercial/.exec(request.url)[0]
    const rows = layers[{ Permits: 'history', Commercial: 'commercial' }[name]]
    const last = Number(/OBJECTID > (\d+)$/.exec(query.where?.[0])?.[1])
    const body = !query.where ? { editingInfo: { lastEditDate: revision() } }
      : query.returnCountOnly ? { count: count(rows) }
        : { exceededTransferLimit: more, features: rows.filter((r) => r.OBJECTID > last).slice(0, 2).map((attributes) => ({ attributes })) }
    return { status: 200, request, json: () => body }
  } }
  await fetch({ tools: { http, capture: { save: async (name, response) => {
    saved.push({ name, request: response.request, text: JSON.stringify(response.json()) })
  } } } })
  return saved
}

async function split(layers) {
  const records = {}
  await assemble({
    sources: { tucson: [{ captures: await download(layers) }] },
    tools: { readText: (capture) => capture.text },
    emit: async ({ record_key, captures }) => {
      assert.ok(!(record_key in records), 'one record per permit')
      records[record_key] = captures
    },
  })
  return records
}

const transform = (number, captures) => runHandler('AZ/Pima/transforms/permits',
  Object.fromEntries(captures.map(({ name, json, provenance }) => [name, { request: provenance.from.request, body: json }])),
  { captures: { request_identifier: number } })

const none = { commercial: [permit(1, 'C1')] }

test('Tucson: a permit in both layers becomes one record from the refreshed row', async () => {
  const records = await split({
    history: [permit(3, 'T1', older), permit(9, 'T3 ', older)],
    commercial: [permit(1, 'T1', { STATUS: 'Complete', COMPLETEDATE: day('2020-05-06') }), permit(2, 'T9')],
  })
  assert.deepEqual(Object.keys(records).sort(), ['T1', 'T3', 'T9'])

  const { files } = await transform('T1', records.T1)
  assert.equal(files.property_improvement.improvement_status, 'Completed')
  assert.equal(files.property_improvement.completion_date, '2020-05-06')
  assert.equal(files.normalized_address.postal_code, null)

  const [capture] = records.T3
  const url = 'https://pro.tucsonaz.gov/permitdetails/T3'
  const linked = await transform('T3', [{ ...capture, json: { ...capture.json, PRO_URL: url } }])
  assert.equal(linked.files.property_improvement.permit_number, 'T3')
  assert.equal(linked.files.normalized_address.postal_code, '85701')
  assert.equal(linked.files.file.original_url, url)
})

test('Tucson: a permit with several addresses uses only the marked main address', async () => {
  const at = (ADDRESS, MAINADDRESS) => ({ ...older, ADDRESS, MAINADDRESS })
  const records = await split({
    history: [
      permit(1, 'SAME', older), permit(2, 'SAME', older),
      permit(3, 'MAIN', at('100 E OAK ST', 0)), permit(4, 'OPEN', at('100 E OAK ST', null)),
      permit(5, 'MAIN', at('300 E OAK ST', 1)), permit(6, 'OPEN', at('300 E OAK ST', null)),
      permit(7, 'TWO', at('100 E OAK ST', 1)), permit(8, 'TWO', at('300 E OAK ST', 1)),
      permit(9, 'SIDE', at('100 E OAK ST', 0)), permit(10, 'SIDE', at('300 E OAK ST', 1)),
      permit(11, 'SITE', at('100 E OAK ST', 0)), permit(12, 'SITE', at('300 E OAK ST', 1)),
    ],
    // Refreshed rows for the address the city marks as secondary, one of them with a building added.
    commercial: [permit(1, 'SIDE', { ADDRESS: '100 E OAK ST' }),
      permit(2, 'SITE', { ADDRESS: '100 E OAK ST', UNITORSUITE: 'BLDG 5' })],
  })
  assert.deepEqual(Object.keys(records).sort(), ['MAIN', 'SAME', 'SIDE', 'SITE'])
  assert.equal(records.SITE[0].json.ADDRESS, '300 E OAK ST')
  assert.equal(records.MAIN[0].json.ADDRESS, '300 E OAK ST')
  assert.equal(records.SIDE[0].json.ADDRESS, '300 E OAK ST')
})

test('Tucson: only a completed permit gets a completion date', async () => {
  for (const [STATUS, expected] of [['Complete', '2020-05-06'], ['Canceled', null], ['Withdrawn', null], ['Denied', null], ['Issued', null]]) {
    const records = await split({ ...none, history: [permit(1, 'T1', { ...older, STATUS, COMPLETEDATE: day('2020-05-06') })] })
    assert.equal((await transform('T1', records.T1)).files.property_improvement.completion_date, expected, STATUS)
  }
})

test('Tucson: a layer that is cut short or changes fails', async () => {
  const history = [permit(1, 'T1', older)]
  await assert.rejects(download({ ...none, history }, { count: (rows) => rows.length + 1 }), /Truncated/)
  await assert.rejects(download({ ...none, history }, { more: true }), /disagrees/)
  let edits = 0 // the first layer is edited after both were checked
  await assert.rejects(download({ ...none, history }, { revision: () => (++edits === 3 ? 2 : 1) }), /changed/)
  const { ISSUEDATE, ...undated } = history[0]
  await assert.rejects(download({ ...none, history: [undated] }), /Missing Tucson permit field/)
  const captures = (await download({ ...none, history: [1, 2, 3].map((n) => permit(n, 'T' + n, older)) }))
    .filter(({ name }) => name !== 'history-000002')
  await assert.rejects(assemble({
    sources: { tucson: [{ captures }] }, tools: { readText: (c) => c.text }, emit: async () => {},
  }), /Incomplete Tucson permit layer history/)
})

test('Tucson: reads buildings as units and street names that contain a suffix word', async () => {
  const run = async (fields) => {
    const records = await split({ ...none, history: [permit(1, 'T1', { ...older, ...fields })] })
    return transform('T1', records.T1)
  }
  const { files } = await run({ ADDRESS: '750 W STARR PASS BL ', UNITORSUITE: 'BLDG 10' })
  assert.deepEqual(
    [files.normalized_address.street_name, files.normalized_address.street_suffix_type, files.normalized_address.unit_identifier],
    ['STARR PASS', 'Blvd', 'BLDG 10'])
  assert.equal((await run({ WORKCLASS: 'Fire Alarm System Permit' })).files.property_improvement.improvement_type, 'FireProtectionSystem')
  assert.equal((await run({ WORKCLASS: 'Grading' })).files.property_improvement.improvement_type, 'SiteDevelopment')
  assert.equal((await run({ WORKCLASS: 'Swimming Pool Demolition Permit' })).files.property_improvement.improvement_type, 'Demolition')
  assert.equal((await run({ ADDRESS: null })).reason, 'INVALID_SITUS_ADDRESS')
  assert.equal((await run({ ISSUEDATE: day('1810-01-01') })).reason, 'INCONSISTENT_PERMIT_DATES')
})
