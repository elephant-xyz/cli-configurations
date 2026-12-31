// Offline tests for the address of an Adams parcel, from the download to County and Sales History.
// All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'
import { fetch } from '../states/CO/Adams/sources/services3/prepare/handler.js'

const id = '0100000000001'
const PIN = id.slice(1)
const place = { x: -104.9, y: 39.9 }

// The parcel prints `line`, the address table prints `rows`: [text, changes, geometry].
async function run({ no = '100', name = 'SAMPLE', type = 'ST', post = null, unit = null, line = `${no} ${name} ${type}${post ? ' ' + post : ''}${unit ? ' ' + unit : ''}`, rows, direct }) {
  const parcel = { PIN, PARCELNB: id, SUBNAME: 'SAMPLE SUB', STREETNO: no, STREETDIR: null, STREETNAME: name, STREETSUF: type, STREETPOSTDIR: post, STREETALP: unit, LOCCITY: 'SAMPLEVILLE', LOCZIP: '80000', CONCATADDR1: line, CONCATADDR2: 'SAMPLEVILLE CO 80000', LEGAL: 'SAMPLE SUB LOT 1' }
  const features = {
    Parcels: [{ attributes: parcel }],
    Addresses: rows.map(([text, changes = {}, geometry = place]) => ({ geometry, attributes: { PIN, PARCELNB: id, St_Num: text && no, St_Dir: null, St_Name: text && name, St_Type: text && type, Unit: null, MH_Space: null, ADDR_FULL: text, ...changes } })),
    Property_Sales: [{ attributes: { pin: PIN, parcelnb: id, recptno: '2000000', book: null, page: null, deedtype: 'WD', saledt: Date.parse('2015-05-05T00:00:00Z'), salep: 200000 } }],
  }
  // `direct` lets a clear address pass the download, then gives the transforms the real rows.
  const clear = { Parcels: [{ attributes: { ...parcel, CONCATADDR1: '1 A ST' } }], Addresses: [] }
  const captures = {}
  let bodies = !direct
  const http = { request: async request => {
    const layer = /services\/(\w+)\//.exec(request.url)[1]
    const body = request.multiValueQueryString.groupByFieldsForStatistics ? { features: [{ attributes: { recptno: '2000000', parcels: 1 } }] }
      : { ...(layer !== 'Property_Sales' && { spatialReference: { wkid: 4326 } }), features: bodies || layer === 'Property_Sales' ? features[layer] : clear[layer] }
    return { status: 200, json: () => body, request, body }
  } }
  await fetch({ input: { parcel_id: id }, tools: { http, capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } } } })
  if (direct) for (const [name, layer] of [['parcels', 'Parcels'], ['addresses', 'Addresses']]) captures[name].body = { ...captures[name].body, features: features[layer] }
  const groups = []
  for (const group of ['county_services3', 'sales_history_services3']) groups.push(await runHandler('CO/Adams/transforms/' + group, captures))
  if (groups.some(g => g.kind !== 'completed')) { assert.deepEqual(groups.map(g => g.reason), ['INVALID_SOURCE_EVIDENCE', 'INVALID_SOURCE_EVIDENCE']); throw Error('REFUSED_BY_TRANSFORMS') }
  assert.deepEqual(groups[0].files.normalized_address, groups[1].files.normalized_address)
  assert.deepEqual(groups[0].files.location, groups[1].files.location)
  const { normalized_address: a, location, geometry } = groups[0].files
  assert.equal(geometry?.latitude ?? null, location.latitude)
  // The work ledger names the row and the column that each value was read from.
  for (const { files, mapped } of groups) for (const { capture, selector, entity, field } of mapped) {
    if (!['normalized_address', 'location', 'geometry'].includes(entity)) continue
    const value = selector.reduce((v, k) => v[k], captures[capture].body)
    assert.ok(String(value ?? '').trim(), entity + '.' + field)
    assert.notEqual(files[entity][field] ?? null, null, entity + '.' + field)
    if (/itude$/.test(field)) assert.equal(files[entity][field], value)
    else if (field === 'street_post_directional_text') assert.ok(String(value).endsWith(files[entity][field]), 'direction')
  }
  for (const { files, mapped } of groups) for (const field of ['unit_identifier', 'street_post_directional_text']) assert.equal(mapped.some(x => x.field === field), files.normalized_address[field] !== null, field)
  return [a.street_number, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier, location.latitude]
}
const plain = ['100', 'SAMPLE', 'St', null, null, 39.9]

test('reads one address that the two tables write differently', async () => {
  for (const text of ['100 SAMPLE ST', '100 Sample St', '100  SAMPLE  ST']) assert.deepEqual(await run({ rows: [[text]] }), plain, text)
  assert.deepEqual(await run({ line: '100 SAMPLE  ST', rows: [['100 SAMPLE ST']] }), plain)
  assert.deepEqual(await run({ type: 'ROAD', rows: [['100 SAMPLE RD', { St_Type: 'RD' }]] }), ['100', 'SAMPLE', 'Rd', null, null, 39.9])
})

test('keeps the address of the parcel when the address table is blank or empty', async () => {
  assert.deepEqual(await run({ rows: [[' ']] }), plain)
  assert.deepEqual(await run({ rows: [] }), [...plain.slice(0, 5), null])
  assert.deepEqual(await run({ unit: '#5', rows: [[' ', { Unit: '5' }]] }), ['100', 'SAMPLE', 'St', null, '5', 39.9])
  for (const changes of [{ Unit: '5' }, { MH_Space: '0101' }]) await assert.rejects(run({ rows: [[' ', changes]] }), /REFUSED_BY_TRANSFORMS/)
})

test('reads the unit that both tables print', async () => {
  for (const [unit, text, listed] of [['#5', '100 SAMPLE ST UNIT#5', '5'], ['#2-304', '100 SAMPLE ST UNIT #2-304', '2-304'], ['# 1', '100 SAMPLE ST UNIT#1', '1'], ['#A', '100 SAMPLE ST #A', '#A'], ['#4', '100 SAMPLE ST #4', null], ['#7', ' ', null]])
    assert.deepEqual(await run({ unit, rows: [[text, { Unit: listed }]] }), ['100', 'SAMPLE', 'St', null, unit.replace(/# ?/, ''), 39.9], unit)
  await assert.rejects(run({ unit: '#5', rows: [['100 SAMPLE ST UNIT#6', { Unit: '6' }]] }), /AMBIGUOUS_SITUS/)
  await assert.rejects(run({ unit: '#5', rows: [['100 SAMPLE ST']] }), /AMBIGUOUS_SITUS/)
  await assert.rejects(run({ rows: [['100 SAMPLE ST UNIT#5', { Unit: '5' }]] }), /AMBIGUOUS_SITUS/)
  await assert.rejects(run({ unit: '#5', rows: [['100 SAMPLE ST UNIT#5', { Unit: '6' }]] }), /REFUSED_BY_TRANSFORMS/)
  await assert.rejects(run({ unit: '#A & B', rows: [['100 SAMPLE ST UNIT#A & B', { Unit: 'A & B' }]] }), /REFUSED_BY_TRANSFORMS/)
})

test('reads a parcel with several addresses when its own is one of them', async () => {
  const other = ['102 SAMPLE ST', { St_Num: '102' }, { x: -104.8, y: 39.8 }]
  assert.deepEqual(await run({ rows: [other, ['100 SAMPLE ST']] }), plain)
  assert.deepEqual(await run({ rows: [['100 SAMPLE ST'], ['100 SAMPLE ST']] }), plain)
  // One address at two places: the address is known, the point is not.
  assert.deepEqual(await run({ rows: [['100 SAMPLE ST'], ['100 SAMPLE ST', {}, { x: -104.8, y: 39.8 }]] }), [...plain.slice(0, 5), null])
  await assert.rejects(run({ rows: [other, other] }), /AMBIGUOUS_SITUS/)
  // A building with units A and B is not unit A.
  await assert.rejects(run({ unit: '#A', rows: [['100 SAMPLE ST UNIT#A', { Unit: 'A' }], ['100 SAMPLE ST UNIT#B', { Unit: 'B' }]] }), /AMBIGUOUS_SITUS/)
})

test('reads a direction glued to the street type', async () => {
  assert.deepEqual(await run({ type: 'CIRE', rows: [['100 SAMPLE CIRE']] }), ['100', 'SAMPLE', 'Cir', 'E', null, 39.9])
  assert.deepEqual(await run({ type: 'PKYS', unit: '#A', rows: [['100 SAMPLE PKWYS UNIT#A', { St_Type: 'PKWYS', Unit: 'A' }]] }), ['100', 'SAMPLE', 'Pkwy', 'S', 'A', 39.9])
  for (const [type, suffix] of [['CTE', 'Ct'], ['DRE', 'Dr'], ['BLVDE', 'Blvd']]) assert.deepEqual(await run({ type, rows: [[`100 SAMPLE ${type}`]] }), ['100', 'SAMPLE', suffix, 'E', null, 39.9])
  // Parcels has the direction in a column of its own, Addresses in the street type.
  assert.deepEqual(await run({ type: 'CIR', post: 'E', rows: [['100 SAMPLE CIRE', { St_Type: 'CIRE' }]] }), ['100', 'SAMPLE', 'Cir', 'E', null, 39.9])
  assert.deepEqual(await run({ type: 'PKYN', unit: '#A', rows: [['100 SAMPLE PKWY N UNIT#A', { St_Type: 'PKWYN', Unit: 'A' }]] }), ['100', 'SAMPLE', 'Pkwy', 'N', 'A', 39.9])
  await assert.rejects(run({ type: 'CIRE', post: 'W', rows: [['100 SAMPLE CIRE W']] }), /REFUSED_BY_TRANSFORMS/)
  await assert.rejects(run({ type: 'CIR', post: 'E', rows: [['100 SAMPLE CIR W', { St_Type: 'CIRW' }]] }), /AMBIGUOUS_SITUS/)
})

test('reads an avenue drive and an avenue court', async () => {
  for (const [type, suffix] of [['AVDR', 'Dr'], ['AVCT', 'Ct']]) assert.deepEqual(await run({ name: '1ST', type, rows: [['100 1ST ' + type]] }), ['100', '1ST AVE', suffix, null, null, 39.9])
})

test('reads the streets without a type, and no others', async () => {
  for (const name of ['HWY 1', 'HIGHWAY 1', 'INTERSTATE 1', 'I-1', 'HWY E-470', 'VALLEY HIGHWAY', 'EXPLORADOR CALLE'])
    assert.deepEqual(await run({ name, type: ' ', line: '100 ' + name + '  ', rows: [['100 ' + name, { St_Type: null }]] }), ['100', name, null, null, null, 39.9], name)
  for (const name of ['SAMPLE', 'SAMPLE HWY 1', 'HWY 1 RAMP', 'HWY'])
    await assert.rejects(run({ name, type: ' ', line: '100 ' + name + '  ', rows: [['100 ' + name, { St_Type: null }]] }), /REFUSED_BY_TRANSFORMS/, name)
})

test('refuses a parcel without an address or with a mobile home space', async () => {
  await assert.rejects(run({ line: ' ', rows: [[' ']] }), /AMBIGUOUS_SITUS/)
  await assert.rejects(run({ no: '0', rows: [['0 SAMPLE ST']] }), /AMBIGUOUS_SITUS/)
  await assert.rejects(run({ rows: [['100 SAMPLE ST', { MH_Space: '0101' }]] }), /AMBIGUOUS_SITUS/)
  await assert.rejects(run({ rows: [['100 SAMPLE ST', { St_Name: 'OTHER' }]] }), /REFUSED_BY_TRANSFORMS/)
})

test('both transforms refuse on their own what the download refuses', async () => {
  const unitA = ['100 SAMPLE ST UNIT#A', { Unit: 'A' }]
  for (const [why, parcel] of Object.entries({
    'mobile home space': { rows: [['100 SAMPLE ST', { MH_Space: '0101' }]] },
    'building with two units': { unit: '#A', rows: [unitA, ['100 SAMPLE ST UNIT#B', { Unit: 'B' }]] },
    'other address text': { rows: [['102 SAMPLE ST', { St_Num: '100' }]] },
    'other parcel text': { line: '102 SAMPLE ST', rows: [['100 SAMPLE ST']] },
    'other direction': { rows: [['100 SAMPLE ST', { St_Dir: 'N' }]] },
    'other street type': { rows: [['100 SAMPLE ST', { St_Type: 'AVE' }]] },
    'no own address': { rows: [['102 SAMPLE ST', { St_Num: '102' }]] },
  })) {
    await assert.rejects(run({ ...parcel, direct: true }), /REFUSED_BY_TRANSFORMS/, why)
  }
  assert.deepEqual(await run({ rows: [['100 SAMPLE ST']], direct: true }), plain)
})
