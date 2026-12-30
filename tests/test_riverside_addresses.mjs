import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runHandler } from './run_handler.mjs'

const parts = ({ files, reason }) => {
  const a = files?.normalized_address
  return a ? [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier] : reason
}
const file = async (SITUS_STREET, UNIT_NUMBER = null) => parts(await runHandler('CA/Riverside/transforms/property_open', { parcel: {
  request: { method: 'GET', url: 'https://hub.arcgis.com/api/v3/datasets/47ad3e55e5c94243b1ecf1629d210452_50/downloads/data' },
  provenance: { source_id: 'open_parcels' },
  body: { APN: '100000001', SITUS_STREET, UNIT_NUMBER, STREET_NUMBER: /^\S+/.exec(SITUS_STREET)[0], STREET_SUFFIX: ' ', CLASS_CODE: 'Single Family Dwelling', SUBDIVISION_NAME: null, LOT_TYPE: null },
} }, { parcel: { parcel_identifier: '100000001' } }))
const permit = async (site_addr, site_zip) => {
  const result = await runHandler('CA/Riverside/transforms/permits', { permit: {
    request: { method: 'GET', url: 'https://corstat.coronaca.gov/resource/2agx-camz.json',
      multiValueQueryString: { $where: ["site_apn='100000001' AND issued IS NOT NULL AND permit_no='B00-00001'"] } },
    body: [{ permit_no: 'B00-00001', issued: '2020-01-02', site_apn: '100000001', site_addr, site_city: 'CORONA', site_zip }],
  } })
  return result.reason ?? [...parts(result), result.files.normalized_address.postal_code]
}

test('Riverside: every group of a parcel reads its address the same way', () => {
  const [first, ...others] = ['property', 'sales', 'taxes', 'property_open'].map((name) =>
    /^function parseAddress[\s\S]*?^}/m.exec(readFileSync(new URL(`../states/CA/Riverside/transforms/${name}/handler.js`, import.meta.url), 'utf8'))[0])
  for (const other of others) assert.equal(other, first)
})

test('Riverside: numbered streets, A St and streets with a &', async () => {
  for (const [line, expected] of [
    ['100 47 AVE', ['100', null, '47', 'Ave', null]],
    ['100 1 ST', ['100', null, '1', 'St', null]],
    ['100 AVE 44', ['100', null, 'AVE 44', null, null]],
    ['100 N A ST', ['100', 'N', 'A', 'St', null]],
    ['100 TOWN & COUNTRY DR', ['100', null, 'TOWN & COUNTRY', 'Dr', null]],
    ['100 N C&D BLVD', ['100', 'N', 'C&D', 'Blvd', null]],
  ]) {
    assert.deepEqual(await file(line), expected, line)
    assert.deepEqual(await permit(line, '92879'), [...expected, '92879'], line)
  }
  for (const line of ['100 243 HWY', '100 147 AVE', '100 AVE 7', '100 AVE 44 HWY', '100 SAMPLE AVE 44 5', '100 N A', '100 E ST', '100 A & B ST', '100 SAMPLE & OAK DR', '100 1/2 SAMPLE ST']) {
    assert.equal(await file(line), 'INVALID_SITUS_ADDRESS', line)
    assert.equal(await permit(line, '92879'), 'INVALID_SITUS_ADDRESS', line)
  }
})

test('Riverside parcel files: units', async () => {
  for (const [line, unit, expected] of [
    ['100 SAMPLE ST ##3', '#3', '3'], ['100 SAMPLE ST ##B       ', '#B       ', 'B'], ['100 SAMPLE ST #NO 5     ', 'NO 5     ', '5'],
    ['100 SAMPLE ST #7', '7', '7'], ['100 SAMPLE LOOP # 1706', ' ', '1706'], ['100 VIA SAMPLE UNIT A', null, 'A'],
  ]) assert.equal((await file(line, unit))[4], expected, line)
  for (const [line, unit] of [['100 SAMPLE ST ##3', '#4'], ['100 SAMPLE ST', '4'], ['100 SAMPLE ST #A&B', 'A&B'], ['100 SAMPLE ST #1,2,3', '1,2,3'], ['100 SAMPLE ST #10 D', '10 D']])
    assert.equal(await file(line, unit), 'INVALID_SITUS_ADDRESS', line)
})

test('Riverside permits: a ZIP of 0 is unknown', async () => {
  assert.deepEqual(await permit('100 SAMPLE ST', '0'), ['100', null, 'SAMPLE', 'St', null, null])
  for (const [line, zip] of [['36000 TRACT', '0'], ['TRACT 36000', '0'], ['0', '0'], ['100 SAMPLE ST', '106'], ['100 SAMPLE ST', '9288']])
    assert.equal(await permit(line, zip), 'INVALID_SITUS_ADDRESS', line + ' ' + zip)
})
