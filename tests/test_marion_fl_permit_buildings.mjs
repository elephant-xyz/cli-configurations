// Offline tests for the building in the address of a Marion, FL permit. Permits, parcels and addresses are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch } from '../states/FL/Marion/sources/gis_property_improvement/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const id = 'BLDC-26-01-00001'
const reply = line => ({ features: [{ attributes: { PERMITNUMBER: id, PERMIT_TYPE: 'Building Safety (Commercial)', WORK_CLASS: 'Roof', PERMIT_STATUS: 'Issued',
  APPLYDATE: Date.UTC(2026, 0, 5, 17), MAIN_PARCEL_NUMBER: '00001-000-01', SITE_ADDRESS_LINE1: line, SITE_ADDRESS_LINE2: 'SAMPLEVILLE, FL 32000' } }] })
async function download(line) {
  const captures = {}
  const http = { request: async request => ({ status: 200, json: () => reply(line), request }) }
  await fetch({ input: { request_identifier: id, application_date: '2026-01-05' }, tools: { http, capture: { save: async (name, r) => { captures[name] = { request: r.request, body: reply(line) } } } } })
  return captures
}
const transform = captures => runHandler('FL/Marion/transforms/property_improvement_gis_property_improvement', captures, { captures: { request_identifier: id, sourceUrl: 'https://gis.marionfl.org/sample*' } })
const parts = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]

test('Marion permits: a building with a number or a letter is the unit', async () => {
  for (const [line, expected] of [
    ['100 NE SAMPLE RD BLDG 3', ['100', 'NE', 'SAMPLE', 'Rd', null, 'BLDG 3']],
    ['100 NE SAMPLE RD BLDG 1200', ['100', 'NE', 'SAMPLE', 'Rd', null, 'BLDG 1200']],
    ['100 SAMPLE AVE Bldg 12A', ['100', null, 'SAMPLE', 'Ave', null, 'BLDG 12A']],
    ['100 SW SAMPLE RD BLDG C', ['100', 'SW', 'SAMPLE', 'Rd', null, 'BLDG C']],
    ['100 SAMPLE LN BLDG A1', ['100', null, 'SAMPLE', 'Ln', null, 'BLDG A1']],
    ['100 N US HWY 99 BLDG 7', ['100', 'N', 'US HWY 99', null, null, 'BLDG 7']],
    // As before.
    ['100 NE SAMPLE RD UNIT 3', ['100', 'NE', 'SAMPLE', 'Rd', null, '3']],
    ['100 NE SAMPLE RD', ['100', 'NE', 'SAMPLE', 'Rd', null, null]],
  ]) {
    const { files, mapped } = await transform(await download(line))
    assert.deepEqual(parts(files.normalized_address), expected, line)
    assert.deepEqual(mapped.filter(m => m.field === 'unit_identifier').map(m => m.selector.at(-1)), expected[5] ? ['SITE_ADDRESS_LINE1'] : [], line)
  }
})

test('Marion permits: a named building, a building with a unit, or no street is refused', async () => {
  const good = await download('100 NE SAMPLE RD')
  for (const line of ['100 NE SAMPLE RD BLDG CABLE EQUIP', '100 NE SAMPLE RD BLDG MAINT', '100 NE SAMPLE RD BLDG CABIN 6', '100 NE SAMPLE RD BLDG P 2', '100 NE SAMPLE RD BLDG 0', '100 NE SAMPLE RD BLDG',
    '100 NE SAMPLE RD BLDG 8 UNIT 802', '100 NE SAMPLE RD UNIT 802 BLDG 8', '100 NE SAMPLE RD BLDG 3 BLDG 4', '100 BLDG 3', 'BLDG 3', '0 BLDG 3', '100 NE SAMPLE RD LOT 3']) {
    await assert.rejects(download(line), Error, line)
    await assert.rejects(transform({ record: { ...good.record, body: reply(line) } }), Error, line)
  }
})
