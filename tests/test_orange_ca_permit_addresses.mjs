import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'
import { fetch } from '../states/CA/Orange/sources/services3/prepare/handler.js'

const day = s => Date.parse(s)
const a = {
  OBJECTID: 7, casenumber: 'BLD2020-00001', parcel: '12345678', casestatus: 'Finaled',
  applicationreceived: day('2020-01-02'), permitissued: day('2020-01-05'), permitfinalized: day('2020-02-01'),
}
// The download and the conversion each have a copy of the rules: run them one at a time.
const input = { request_identifier: '7', permit_number: a.casenumber, issued: '2020-01-05' }
async function download(address) {
  let capture
  const body = { features: [{ attributes: { ...a, address } }] }
  await fetch({ input, params: {}, tools: {
    http: { request: async r => ({ status: 200, json: () => body, request: { method: 'GET', ...r } }) },
    capture: { save: async (_, { request }) => { capture = { request, body } } },
  } })
  return capture
}
const clear = await download('100 E Sample Ave Anaheim, Ca 92805')
async function convert(address) {
  const { files, mapped } = await runHandler('CA/Orange/transforms/property_improvement_services3', { permit: { ...clear, body: { features: [{ attributes: { ...a, address } }] } } })
  const n = files.normalized_address
  const fed = mapped.filter(m => m.entity === 'normalized_address').map(m => m.field)
  assert.deepEqual(fed.toSorted(), Object.keys(n).filter(k => n[k] != null && !['country_code', 'state_code', 'county_name'].includes(k)).toSorted())
  return [n.street_number, n.street_pre_directional_text, n.street_name, n.street_suffix_type, n.unit_identifier]
}

test('Orange CA permits: number ranges, buildings and streets without a type', async () => {
  for (const [line, expected] of Object.entries({
    '100110 E Sample Ave': ['100-110', 'E', 'SAMPLE', 'Ave', null],
    '10001010 Sample Way': ['1000-1010', null, 'SAMPLE', 'Way', null],
    '1000110011 Sample Way': ['10001-10011', null, 'SAMPLE', 'Way', null],
    '101103 W Sample St Bldg 4': ['101-103', 'W', 'SAMPLE', 'St', 'BLDG 4'],
    '100 Sample Rd Bldg 12a': ['100', null, 'SAMPLE', 'Rd', 'BLDG 12A'],
    '100 Sample Rd Bldg C': ['100', null, 'SAMPLE', 'Rd', 'BLDG C'],
    '100 Sample Rd Bldg E': ['100', null, 'SAMPLE', 'Rd', 'BLDG E'],
    '100 W Broadway Bldg 16': ['100', 'W', 'BROADWAY', null, 'BLDG 16'],
    '100 Sample Rd 7-12': ['100', null, 'SAMPLE', 'Rd', '7-12'],
    '100 Sample Rd B231-34': ['100', null, 'SAMPLE', 'Rd', 'B231-34'],
    '100 W Sample Mnr': ['100', 'W', 'SAMPLE', 'Mnr', null],
    '100 W Sample Manor': ['100', 'W', 'SAMPLE', 'Mnr', null],
    '100 N Manor St': ['100', 'N', 'MANOR', 'St', null],
    '100110 E Broadway 5': ['100-110', 'E', 'BROADWAY', null, '5'],
    '100110 Sample Ave 111': ['100-110', null, 'SAMPLE', 'Ave', '111'],
    '100 W Broadway': ['100', 'W', 'BROADWAY', null, null],
    '100 W Broadway 18a': ['100', 'W', 'BROADWAY', null, '18A'],
    '100 W Broadway A': ['100', 'W', 'BROADWAY', null, 'A'],
    '100 W Broadway Unit 5': ['100', 'W', 'BROADWAY', null, '5'],
    '100 E Camino Vista 4': ['100', 'E', 'CAMINO VISTA', null, '4'],
    '100 W Center Street Promenade': ['100', 'W', 'CENTER STREET PROMENADE', null, null],
    '100 W Center Street Prom 229': ['100', 'W', 'CENTER STREET PROMENADE', null, '229'],
  })) {
    await download(line + ' Anaheim, Ca 92805')
    assert.deepEqual(await convert(line + ' Anaheim, Ca 92805'), expected, line)
  }
})

test('Orange CA permits: an address that can be read in two ways is refused', async () => {
  for (const line of [
    '110100 Sample Ave', '100100 Sample Ave', '100111 Sample Ave', '100000 Sample Ave', '1001102 Sample Ave', '100110 110 Sample Ave', '100110 1/2 Sample Ave', '100110 Sample Ave 100', '100110 Sample Ave 104', '100110 Sample Ave 110',
    '100 110 Sample Ave', '100 -110 Sample Ave', '100 Sample Rd Bldg', '100 Sample Rd Bldg 0', '100 Sample Rd Bldg Maint', '100 Sample Rd Bldg 4 Unit 5',
    '100 Bldg 4', '100 St Sample', '100 Sample Rd Lot 4', '100 Sample Rd 0-5', '100 Sample Rd 7-', '100 Sample Rd 1-2-3', '100 W Broadway 5 Unit 6',
    '100 Via Sample 4', '100 Broadway E', '100 Broadway 5 N', '100 Broadway 0', '100 Sample Blvd Original P',
  ]) {
    await assert.rejects(download(line + ' Anaheim, Ca 92805'), /site|situs|street|unit/, line)
    await assert.rejects(convert(line + ' Anaheim, Ca 92805'), /site|situs|street|unit/, line)
  }
})
