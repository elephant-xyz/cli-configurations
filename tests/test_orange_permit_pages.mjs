import test from 'node:test'
import assert from 'node:assert/strict'
import { fetch } from '../states/FL/Orange/sources/permit_pages/prepare/handler.js'
import { assemble } from '../states/FL/Orange/assemblers/permit_rows/handler.js'
import { handler } from '../states/FL/Orange/transforms/permit_rows/handler.js'

const columns = 'permit_number,application_type,worktype,application_status,parcel_number,permit_address,issue_permit_date,final_date'.split(',')
const permit = extra => ({
  permit_number: 'BLD2020-00001', application_type: 'Building Permit', worktype: 'Roof', application_status: 'Finaled',
  parcel_number: '990000000000010', permit_address: '100   SAMPLE OAK DR', issue_permit_date: '2020-06-11T00:00:00.000',
  final_date: '2020-07-01T00:00:00.000', ...extra })
// The city quotes text and leaves dates and missing values bare.
const cell = value => !value || /^\d{4}-\d\d-\d\dT/.test(value) ? value ?? '' : '"' + value.replaceAll('"', '""') + '"'
const csv = rows => [columns.map(c => `"${c}"`), ...rows.map(r => columns.map(c => cell(r[c])))].map(r => r.join()).join('\n') + '\n'
const count = n => `"count"\n"${n}"\n`

// The CLI fetches the pages, calls the assembler, then the transform once for every emitted record.
async function download(answer) {
  const captures = []
  await fetch({ params: {}, tools: {
    http: { request: async request => { const text = answer(request.multiValueQueryString); return { status: 200, request, text: () => text } } },
    capture: { save: async (name, response) => { captures.push({ name, request: response.request, text: response.text() }) } },
  } })
  return captures
}
async function run(rows, captures) {
  captures ??= await download(q => q.$select[0] === 'count(*)' ? count(rows.length) : csv(rows))
  const results = []
  await assemble({ sources: { permit_pages: [{ captures }] }, tools: { readText: c => c.text }, emit: async record => {
    const [capture] = record.captures
    const out = { key: record.record_key, links: [] }
    await handler({
      input: { captures: { captures: [{ name: capture.name, request: capture.provenance.from.request }] }, capture_documents: { permit: 'document' } },
      readCapture: async () => JSON.stringify(capture.json),
      writeJson: async (name, value) => { out[name] = value },
      writeRelationship: async ({ type, from, to }) => { out.links.push([type, from, to].join(' ')) },
      map: () => {},
      reject: reason => { out.rejected = reason },
    })
    results.push(out)
  } })
  return results
}
const one = async extra => (await run([permit(extra)]))[0]

test('a permit keeps its number, dates, parcel and address', async () => {
  const r = await one()
  assert.deepEqual(r.property_improvement, {
    permit_number: 'BLD2020-00001', permit_issue_date: '2020-06-11', final_inspection_date: '2020-07-01', improvement_type: 'Roofing',
    improvement_action: null, improvement_status: 'Completed', completion_date: null, contractor_type: null })
  assert.equal(r.parcel.parcel_identifier, '990000000000010')
  const a = r.normalized_address
  assert.deepEqual([a.street_number, a.street_name, a.street_suffix_type, a.city_name], ['100', 'SAMPLE OAK', 'Dr', null])
  assert.ok(r.links.includes('parcel_has_property_improvement parcel property_improvement'))
})

test('the pages follow the count, and a change during the download fails', async () => {
  const offsets = []
  await download(q => q.$select[0] === 'count(*)' ? count(100001) : (offsets.push(q.$offset[0]), csv([])))
  assert.deepEqual(offsets, ['0', '50000', '100000'])
  let counts = 0
  await assert.rejects(download(q => q.$select[0] === 'count(*)' ? count(++counts) : csv([])), /changed/)
})

test('a missing row fails, quotes and line feeds do not', async () => {
  const captures = await download(q => q.$select[0] === 'count(*)' ? count(2) : csv([permit()]))
  await assert.rejects(run(null, captures), /Expected 2 permits, got 1/)
  const rows = await run([permit({ permit_address: '100 "OLD" SAMPLE DR\n990000000000010' }), permit({ permit_number: 'BLD2020-00002' })])
  assert.deepEqual(rows.map(r => r.key), ['BLD2020-00001', 'BLD2020-00002'])
  assert.equal(rows[0].normalized_address.street_name, '"OLD" SAMPLE')
})

test('an application without an issue date is kept and not called permitted', async () => {
  const r = await one({ application_status: 'Open', issue_permit_date: '', final_date: '' })
  assert.equal(r.property_improvement.permit_issue_date, null)
  assert.equal(r.property_improvement.improvement_status, null)
  assert.equal((await one({ application_status: 'Open' })).property_improvement.improvement_status, 'Permitted')
})

test('old permits get their type from the work type', async () => {
  const type = async (application_type, worktype) => (await one({ application_type, worktype })).property_improvement.improvement_type
  assert.equal(await type('History', 'RESB'), 'ResidentialConstruction')
  assert.equal(await type('History', 'Tent'), null)
  assert.equal(await type('Plumbing', 'Irrigation'), 'LandscapeIrrigation')
  assert.equal(await type('Engineering', 'Other'), null)
  assert.equal(await type('Fire Permit', 'FD-TPA'), null)
  assert.equal(await type('Fire Permit', 'TankRem'), null)
  assert.equal(await type('Fire Permit', 'FA'), 'FireProtectionSystem')
  assert.equal((await one({ application_type: 'New Type' })).rejected, 'INVALID_PERMIT_TYPE')
})

test('a permit on several parcels is linked to the first, also when the list is cut', async () => {
  assert.equal((await one({ parcel_number: '990000000000010 * 990000000000020 * 9900000' })).parcel.parcel_identifier, '990000000000010')
})

test("the city's placeholder is not a parcel", async () => {
  assert.equal((await one({ parcel_number: '000000000000000 * 990000000000020' })).parcel.parcel_identifier, '990000000000020')
  assert.equal((await one({ parcel_number: '312130317400021' })).parcel, undefined)
})

test('a final date before the issue date is left out', async () => {
  assert.equal((await one({ final_date: '2020-06-10T00:00:00.000' })).property_improvement.final_inspection_date, null)
})

test('a permit needs an address, not a parcel', async () => {
  assert.equal((await one({ permit_address: 'No Address' })).rejected, 'NO_USABLE_ADDRESS')
  const r = await one({ parcel_number: '' })
  assert.equal(r.parcel, undefined)
  assert.equal(r.normalized_address.street_name, 'SAMPLE OAK')
})

test('address forms', async () => {
  for (const [line, ...expected] of [
    ['100  W SAMPLE OAK AV', '100', 'W', 'SAMPLE OAK', 'Ave', null, null],
    ['100   SAMPLE BV E T-435', '100', null, 'SAMPLE', 'Blvd', 'E', 'T-435'],
    ['100   SAMPLE LN 63', '100', null, 'SAMPLE', 'Ln', null, '63'],
    ['100  S SAMPLE STR STE # 200', '100', 'S', 'SAMPLE', 'St', null, '200'],
    ['100 A  SAMPLE WAY', '100A', null, 'SAMPLE', 'Way', null, null],
    ['100 1/2 S SAMPLE AVE.', '100 1/2', 'S', 'SAMPLE', 'Ave', null, null],
    ['100   -120 SAMPLE CT', '100-120', null, 'SAMPLE', 'Ct', null, null],
    ['100 SAMPLE CIR, ORLANDO, FL 32800', '100', null, 'SAMPLE', 'Cir', null, null],
    ['100 SAMPLE DR ORLANDO FL', '100', null, 'SAMPLE', 'Dr', null, null],
    ['100 SAMPLE DR\n05-23-31-2000-00-551', '100', null, 'SAMPLE', 'Dr', null, null],
    ['NEW BUILDING\n100 SAMPLE DR', '100', null, 'SAMPLE', 'Dr', null, null],
    ['100   33 RD ST 4', '100', null, '33RD', 'St', null, '4'],
    ['100 N SAMPLE 17TH FL', '100', 'N', 'SAMPLE', null, null, '17TH FL'],
    ['100   SAMPLE CR 1', '100', null, 'SAMPLE', 'Cir', null, '1'],
    ['100 36 ST', '100', null, '36', 'St', null, null],
    ['E SAMPLE CENTER RD', null, 'E', 'SAMPLE CENTER', 'Rd', null, null],
    ['100   STATE ROAD 400', '100', null, 'STATE ROAD 400', null, null, null],
  ]) {
    const a = (await one({ permit_address: line })).normalized_address
    assert.deepEqual([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier], expected, line)
  }
  assert.equal((await one({ permit_address: 'SAMPLE AV & OTHER ST' })).rejected, 'NO_USABLE_ADDRESS')
})
