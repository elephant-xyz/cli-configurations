// Offline tests for Marion, FL parcels with several addresses. Parcels, amounts and addresses are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch as county } from '../states/FL/Marion/sources/gis/prepare/handler.js'
import { fetch as roll } from '../states/FL/Marion/sources/services9/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const id = '00001-000-01'
const parcel = (SITUS_1, SITUS_2) => ({ PARCEL: id, SITUS_1, SITUS_2, PR_1: 1000 })
const tax = (PHY_ADDR1, PHY_ADDR2) => ({ CO_NO: 52, PARCEL_ID: id, PARCELNO: id, PHY_ADDR1, PHY_ADDR2, PHY_CITY: 'SAMPLEVILLE', PHY_ZIPCD: 32000, ASMNT_YR: 2025, JV: 5, AV_NSD: 4, TV_NSD: 3, TV_SD: 3, LND_VAL: 1 })
async function download(fetch, attributes) {
  const captures = {}, body = { features: [{ attributes }] }
  const http = { request: async request => ({ status: 200, json: () => body, request }) }
  await fetch({ input: { parcel_id: id }, tools: { http, capture: { save: async (name, r) => { captures[name] = { request: r.request, body } } } } })
  return captures
}
const read = (name, captures) => runHandler('FL/Marion/transforms/' + name, captures, { captures: { request_identifier: id, sourceUrl: 'https://gis.marionfl.org/sample*' } })
const parts = ({ files: { normalized_address: a } }) => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier]
const source = ({ mapped }, field) => mapped.filter(m => m.entity === 'normalized_address' && m.field === field).map(m => m.selector.at(-1))
const groups = [
  { fetch: county, row: parcel, names: ['county_gis', 'sales_history_gis'], columns: ['SITUS_1', 'SITUS_2'] },
  { fetch: roll, row: tax, names: ['tax_services9'], columns: ['PHY_ADDR1', 'PHY_ADDR2'] },
]

test('the first of several addresses names the parcel', async () => {
  for (const { fetch, row, names, columns } of groups)
    for (const [first, second, expected, unitFrom] of [
      ['100 NE SAMPLE CT', '104 NE SAMPLE CT', ['100', 'NE', 'SAMPLE', 'Ct', null]],
      ['100 NE SAMPLE CT', '7 OTHER AVE', ['100', 'NE', 'SAMPLE', 'Ct', null]],
      ['100 NE SAMPLE CT', '100B NE SAMPLE CT', ['100', 'NE', 'SAMPLE', 'Ct', null]],
      ['100 NE SAMPLE CT', '100 NE SAMPLE CT UNIT 1', ['100', 'NE', 'SAMPLE', 'Ct', null]],
      ['100 SAMPLE PASS UNIT 1', '100 SAMPLE PASS UNIT 2', ['100', null, 'SAMPLE', 'Pass', '1'], 0],
      ['100 SAMPLE PASS UNIT 1', '104 SAMPLE PASS BLDG 2', ['100', null, 'SAMPLE', 'Pass', '1'], 0],
      ['100 SAMPLE PASS ALL UNITS', '100 SAMPLE PASS UNIT A', ['100', null, 'SAMPLE', 'Pass', null]],
      // A remark behind the placeholder number 1 says nothing about the first address.
      ['100 SAMPLE PASS', '1 COMMON AREA', ['100', null, 'SAMPLE', 'Pass', null]],
      ['100 SAMPLE UNITS', '', ['100', null, 'SAMPLE UNITS', null, null]],
      ['100 OLD BARN RD', '', ['100', null, 'OLD BARN', 'Rd', null]],
      ['100 E HWY 9 ALL UNITS', ' ', ['100', 'E', 'HWY 9', null, null]],
      // As before.
      ['100 SAMPLE PASS', '', ['100', null, 'SAMPLE', 'Pass', null]],
      ['100 SAMPLE PASS', null, ['100', null, 'SAMPLE', 'Pass', null]],
      ['100 SAMPLE PASS UNIT 1', ' ', ['100', null, 'SAMPLE', 'Pass', '1'], 0],
      ['100 SAMPLE PASS', 'UNIT 1', ['100', null, 'SAMPLE', 'Pass', '1'], 1],
      ['100 SAMPLE PASS', '# 1', ['100', null, 'SAMPLE', 'Pass', '1'], 1],
      ['100 ALL UNITS RD', '', ['100', null, 'ALL UNITS', 'Rd', null]],
    ]) {
      const captures = await download(fetch, row(first, second))
      for (const name of names) {
        const result = await read(name, captures), label = [name, first, second].join(' | ')
        assert.deepEqual(parts(result), expected, label)
        assert.deepEqual(source(result, 'street_number'), [columns[0]], label)
        assert.deepEqual(source(result, 'unit_identifier'), unitFrom === undefined ? [] : [columns[unitFrom]], label)
      }
    }
})

test('a second line that is no address, or a first line that is none, is refused', async () => {
  for (const { fetch, row, names } of groups) {
    const good = await download(fetch, row('100 SAMPLE PASS', ''))
    for (const [first, second] of [
      ['100 SAMPLE PASS', '1 UNIT 400'], ['100 SAMPLE PASS', '1 #400'], ['100 SAMPLE PASS', '1 #A4'], ['100 SAMPLE PASS', 'SEE 104 SAMPLE PASS'], ['100 SAMPLE PASS', '1 BLDG 2'], ['100 SAMPLE PASS', '1 APT 2'], ['100 SAMPLE PASS', '1 STE 2'], ['100 SAMPLE PASS', '1 SUITE 2'], ['100 SAMPLE PASS', '1 APARTMENT 2'],
      ['100 SAMPLE PASS BARN 1', '100 SAMPLE PASS BARN 10'], ['100 SAMPLE PASS', '1 LOT 2'], ['100 SAMPLE PASS', '104'],
      ['100 SAMPLE PASS', '104 9'], ['100 SAMPLE PASS', '0 SEE NOTES'], ['100 SAMPLE PASS', 'SEE NOTES'], ['100 SAMPLE PASS UNIT 1', 'UNIT 2'],
      ['', '104 SAMPLE PASS'], ['0 SAMPLE PASS', '104 SAMPLE PASS'], ['1', '104 SAMPLE PASS'], ['100 SAMPLE PASS BLDG 1', '100 SAMPLE PASS BLDG 2'], ['100 ALL UNITS', ''], ['ALL UNITS', ''],
    ]) {
      const label = first + ' | ' + second
      await assert.rejects(download(fetch, row(first, second)), Error, label)
      const [[name, capture]] = Object.entries(good)
      for (const transform of names) await assert.rejects(read(transform, { [name]: { ...capture, body: { features: [{ attributes: row(first, second) }] } } }), /secondary address|Ambiguous street|Missing street number|Invalid street name/, transform + ' ' + label)
    }
  }
})
