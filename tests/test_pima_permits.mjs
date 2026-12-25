import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const { fetch } = await import('../states/AZ/Pima/sources/tucson/prepare/handler.js')
const { assemble } = await import('../states/AZ/Pima/assemblers/one_per_permit/handler.js')

const day = (text) => Date.parse(text)
const permit = (OBJECTID, NUMBER, fields = {}) => ({
  OBJECTID, NUMBER, ADDRESS: '100 E SAMPLE OAK ST ', UNITORSUITE: null, PARCEL: '123456780',
  STATUS: 'Issued', TYPE: 'Commercial Building', WORKCLASS: 'Commercial New Building Permit',
  APPLYDATE: day('2020-01-02'), ISSUEDATE: day('2020-02-03'), COMPLETEDATE: null, PRO_URL: null, ...fields,
})
// Residential rows have no city or ZIP field.
const commercial = { CITY: null, POSTALCODE: null }
const older = { CITY: 'TUCSON', POSTALCODE: '85701', MAINADDRESS: null }

// Answers like the ArcGIS layers do, two rows a page, and returns the saved captures.
async function download(layers, { count = (rows) => rows.length, revision = () => 1, more = false } = {}) {
  const saved = []
  const http = { request: async (request) => {
    const query = request.multiValueQueryString
    const name = /Permits|Residential|Commercial/.exec(request.url)[0]
    const rows = layers[{ Permits: 'history', Residential: 'residential', Commercial: 'commercial' }[name]]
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

const none = { residential: [permit(1, 'R1')], commercial: [permit(1, 'C1', commercial)] }

test('Tucson: a permit in several layers becomes one record with the refreshed facts', async () => {
  const records = await split({
    history: [permit(3, 'T1', older), permit(5, 'T2', older), permit(6, 'T4', { ...older, UNITORSUITE: '7' }), permit(9, 'T3 ', older)],
    residential: [permit(1, 'T1', { STATUS: 'Complete', COMPLETEDATE: day('2020-05-06') })],
    commercial: [permit(1, 'T9', commercial), permit(2, 'T2', { ...commercial, ADDRESS: '200 E SAMPLE OAK ST' }), permit(3, 'T4', { ...commercial, UNITORSUITE: '8' })],
  })
  assert.deepEqual(Object.keys(records).sort(), ['T1', 'T2', 'T3', 'T4', 'T9'])

  const both = await transform('T1', records.T1)
  assert.equal(both.files.property_improvement.improvement_status, 'Completed')
  assert.equal(both.files.property_improvement.completion_date, '2020-05-06')
  assert.equal(both.files.normalized_address.postal_code, '85701')
  assert.ok(both.links.includes('normalized_address > source_http_request_history'))

  // The older copy names another address, so its city and ZIP do not apply.
  const moved = await transform('T2', records.T2)
  assert.equal(moved.files.normalized_address.street_number, '200')
  assert.equal(moved.files.normalized_address.postal_code, null)
  assert.ok(!moved.links.some((link) => link.includes('history')))

  const url = 'https://pro.tucsonaz.gov/permitdetails/T3'
  const linked = await transform('T3', [{ ...records.T3[0], json: { ...records.T3[0].json, PRO_URL: url } }])
  assert.equal(linked.files.file.original_url, url)

  assert.deepEqual(records.T4.map(({ name }) => name), ['current'])

  assert.equal((await transform('T3', records.T3)).files.property_improvement.permit_number, 'T3')
})

test('Tucson: a permit with several addresses uses only the marked main address', async () => {
  const at = (ADDRESS, MAINADDRESS) => ({ ...older, ADDRESS, MAINADDRESS })
  const records = await split({ ...none, history: [
    permit(1, 'SAME', older), permit(2, 'SAME', older),
    permit(3, 'MAIN', at('100 E OAK ST', 0)), permit(4, 'OPEN', at('100 E OAK ST', null)),
    permit(5, 'MAIN', at('300 E OAK ST', 1)), permit(6, 'OPEN', at('300 E OAK ST', null)),
  ] })
  assert.deepEqual(Object.keys(records).sort(), ['C1', 'MAIN', 'R1', 'SAME'])
  assert.equal(records.MAIN[0].json.ADDRESS, '300 E OAK ST')
})

test('Tucson: a layer that is cut short or changes fails', async () => {
  const history = [permit(1, 'T1', older)]
  await assert.rejects(download({ ...none, history }, { count: (rows) => rows.length + 1 }), /Truncated/)
  await assert.rejects(download({ ...none, history }, { more: true }), /disagrees/)
  let edits = 0 // the first layer is edited after all three were checked
  await assert.rejects(download({ ...none, history }, { revision: () => (++edits === 4 ? 2 : 1) }), /changed/)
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
  assert.equal((await run({ WORKCLASS: 'Swimming Pool Demolition Permit' })).files.property_improvement.improvement_type, 'Demolition')
  assert.equal((await run({ ADDRESS: null })).reason, 'INVALID_SITUS_ADDRESS')
  assert.equal((await run({ ISSUEDATE: day('1810-01-01') })).reason, 'INCONSISTENT_PERMIT_DATES')
})
