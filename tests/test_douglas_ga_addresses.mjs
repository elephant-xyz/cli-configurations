// Offline tests for Douglas, GA parcel numbers with a letter and for its address columns. Parcels and addresses are invented.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fetch } from '../states/GA/Douglas/sources/services/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const url = 'https://services.arcgis.com/S5A11uZvQ48OH97O/arcgis/rest/services/Parcels_County/FeatureServer/0/query'
const ring = [[-84.7, 33.7], [-84.7, 33.701], [-84.699, 33.701], [-84.699, 33.7], [-84.7, 33.7]]
const page = (id, change = {}) => {
  const a = {
    PIN: id, LL_DIST_SE: id.slice(0, 7), PARCEL: id.slice(7), STATUS: 'ACTIVE', PIN_WG: id, HOUSENUM: '100', PREDIR: ' ', PRETYPE: ' ', NAME: 'SAMPLE',
    SUFTYPE: 'DR', SUFDIR: ' ', UNIT: ' ', UNITNUM: ' ', OTHER: ' ', CITY: 'DOUGLASVILLE', STATE: 'GA', ZIPCODE: '30134',
    DEED_DATE: 'Sep 29 2017', SALEPRICE: 170000, ACREAGE_GI: 0.2, ...change,
  }
  a.ADDRESS ??= ['HOUSENUM', 'PREDIR', 'PRETYPE', 'NAME', 'SUFTYPE', 'SUFDIR', 'UNIT', 'UNITNUM'].map(k => a[k].trim()).filter(Boolean).join(' ')
  return { spatialReference: { wkid: 4326 }, features: [{ attributes: a, geometry: { rings: [ring] } }] }
}
const run = (group, id, change) => runHandler('GA/Douglas/transforms/' + group, {
  parcel: { request: { method: 'GET', url, multiValueQueryString: { where: ["PIN='" + id + "'"] } }, body: page(id, change) },
})
const download = async (id, change) => {
  const saved = []
  await fetch({ input: { parcel_id: id }, tools: { http: { request: async () => ({ status: 200, json: () => page(id, change) }) }, capture: { save: async name => { saved.push(name) } } } })
  return saved
}
const groups = ['county_services', 'sales_history_services']
const ID = '01234567890'

test('a letter can stand for the eighth digit, follow the last, or both', async () => {
  for (const id of [ID, '0123456A001', '01234560001A', '0123456A001B']) {
    assert.deepEqual(await download(id), ['parcel'], id)
    for (const group of groups) {
      const { files, mapped } = await run(group, id)
      assert.equal(files.property.parcel_identifier, id)
      assert.ok(mapped.some(m => m.field === 'parcel_identifier' && m.selector.at(-1) === 'PIN'))
    }
  }
  for (const id of ['0123456', '0123456A01', '0123456A0001', '0123456a001', 'A1234560001', '012345A0001', '01234560A01', '01234560001AB', '01234560001-A', '00000000000', '012345600012']) {
    await assert.rejects(download(id), /Expected/, id)
    for (const group of groups) assert.equal((await run(group, id)).kind, 'reject', id)
  }
  // The parts must still give the number.
  for (const change of [{ LL_DIST_SE: '0123457' }, { PARCEL: 'A002' }, { PIN_WG: '01234560001' }]) {
    await assert.rejects(download('0123456A001', change), /matching PIN components/)
    for (const group of groups) assert.equal((await run(group, '0123456A001', change)).kind, 'reject')
  }
})

for (const group of groups) {
  const from = (mapped, field) => mapped.filter(m => m.entity === 'normalized_address' && m.field === field).map(m => m.selector.at(-1))

  test(group + ': a street without a type, or with another word there, is published by its name', async () => {
    for (const [change, name, type, nameFrom, typeFrom] of [
      [{ PRETYPE: 'HWY', NAME: '9', SUFTYPE: ' ' }, 'HWY 9', null, ['PRETYPE', 'NAME'], []],
      [{ PRETYPE: 'HWY', NAME: '9 & 10', SUFTYPE: ' ' }, 'HWY 9 & 10', null, ['PRETYPE', 'NAME'], []],
      [{ NAME: 'THE SAMPLES', SUFTYPE: ' ' }, 'THE SAMPLES', null, ['NAME'], []],
      [{ NAME: 'PARK', SUFTYPE: ' ' }, 'PARK', null, ['NAME'], []],
      [{ NAME: 'SAMPLE TURN', SUFTYPE: 'CHASE' }, 'SAMPLE TURN CHASE', null, ['NAME', 'SUFTYPE'], []],
      [{ NAME: 'SAMPLE RD', SUFTYPE: 'CONNECTOR' }, 'SAMPLE RD CONNECTOR', null, ['NAME', 'SUFTYPE'], []],
      [{ NAME: 'SAMPLE RD', SUFTYPE: ' ' }, 'SAMPLE', 'Rd', ['NAME'], ['NAME']],
      [{ PRETYPE: 'LAKE', NAME: 'DR', SUFTYPE: ' ' }, 'LAKE', 'Dr', ['PRETYPE'], ['NAME']],
      [{ PRETYPE: 'S', NAME: 'SAMPLE', SUFTYPE: ' ' }, 'SAMPLE', null, ['NAME'], []],
      [{ PRETYPE: 'HWY', NAME: 'PARK', SUFTYPE: 'CHASE' }, 'HWY PARK CHASE', null, ['PRETYPE', 'NAME', 'SUFTYPE'], []],
      [{ SUFTYPE: 'BRANCH' }, 'SAMPLE', 'Br', ['NAME'], ['SUFTYPE']],
      [{ SUFTYPE: 'COMMONS' }, 'SAMPLE', 'Cmns', ['NAME'], ['SUFTYPE']],
      [{ SUFTYPE: 'VIEW' }, 'SAMPLE', 'Vw', ['NAME'], ['SUFTYPE']],
      [{ SUFTYPE: 'HAVN' }, 'SAMPLE', 'Hvn', ['NAME'], ['SUFTYPE']],
      // As before.
      [{}, 'SAMPLE', 'Dr', ['NAME'], ['SUFTYPE']],
      [{ NAME: 'SAMPLE RD', SUFTYPE: 'CT' }, 'SAMPLE RD', 'Ct', ['NAME'], ['SUFTYPE']],
    ]) {
      const { files: { normalized_address: a }, mapped } = await run(group, ID, change)
      assert.deepEqual([a.street_name, a.street_suffix_type, from(mapped, 'street_name'), from(mapped, 'street_suffix_type')], [name, type, nameFrom, typeFrom])
    }
    for (const change of [{ NAME: '9', SUFTYPE: ' ' }, { NAME: '9', SUFTYPE: 'RD' }, { NAME: 'SAMPLE', SUFTYPE: 'NULL' }, { NAME: 'SAMPLE', SUFTYPE: '9' }, { NAME: 'SAMPLE', SUFTYPE: 'CHASE LOT' }, { NAME: 'A & B' }, { NAME: '9 & 10TH' }, { NAME: 'UNKNOWN', SUFTYPE: ' ' }, { NAME: 'SAMPLE BLDG' }, { CITY: ' ' }, { CITY: '9' }])
      assert.equal((await run(group, ID, change)).kind, 'reject', JSON.stringify(change))
  })

  test(group + ': a building is the unit and keeps its mark', async () => {
    const unit = async change => { const { files, mapped } = await run(group, ID, change); return [files.normalized_address.unit_identifier, from(mapped, 'unit_identifier')] }
    assert.deepEqual(await unit({ UNIT: 'BLDG', UNITNUM: '3A' }), ['BLDG 3A', ['UNIT', 'UNITNUM']])
    assert.deepEqual(await unit({ UNIT: 'STE', UNITNUM: '3A' }), ['3A', ['UNITNUM']])
    assert.deepEqual(await unit(), [null, []])
    for (const change of [{ UNIT: 'BLDG' }, { UNIT: 'BLDG', UNITNUM: '3 A' }, { UNIT: 'BLDG', UNITNUM: '0' }, { UNIT: 'NULL', UNITNUM: 'NULL' }])
      assert.equal((await run(group, ID, change)).kind, 'reject', JSON.stringify(change))
  })

  test(group + ': the address of the tax roll can be written differently but must be the same', async () => {
    const read = async (ADDRESS_WG, change) => {
      const { kind, files, mapped } = await run(group, ID, { ...change, ADDRESS_WG })
      return kind === 'completed' ? [files.normalized_address.unit_identifier, from(mapped, 'unit_identifier')] : kind
    }
    const suite = { UNIT: 'STE', UNITNUM: 'B' }, none = [null, []], unit = ['B', ['UNITNUM']]
    for (const [roll, change, expected] of [['', {}, none], ['100 SAMPLE DR', {}, none], ['100 Sample Drive', {}, none], ['100** SAMPLE, DR.', {}, none],
      ['0 SAMPLE DR', {}, none], ['0 SAMPLE DRIVE', {}, none], ['100 N SAMPLE DR SW', { PREDIR: 'N', SUFDIR: 'SW' }, none],
      ['', suite, unit], ['100 SAMPLE DR STE B', suite, unit], ['100 SAMPLE DR B', suite, unit], ['100 SAMPLE DR #B', suite, unit],
      // The whole building: the unit is only one of many.
      ['100 SAMPLE DR', suite, none], ['0 SAMPLE DR', suite, none],
      ...Object.entries({ HILL: 'HL', COVE: 'CV', TRACE: 'TRCE', VALLEY: 'VLY', POINTE: 'PTE', HOLLOW: 'HOLW', VISTA: 'VIS', HAVEN: 'HAVN' })
        .map(([long, SUFTYPE]) => ['100 SAMPLE ' + long, { SUFTYPE }, none]),
      ['100 SAMPLE IND DR', { NAME: 'SAMPLE INDUSTRIAL' }, none]])
      assert.deepEqual(await read(roll, change), expected, roll)
    for (const [roll, change] of [['102 SAMPLE DR'], ['100 OTHER DR'], ['0 OTHER DR'], ['100 SAMPLE CT'], ['100 N SAMPLE DR'], ['100 SAMPLE DR B'], ['100 SAMPLE DR C', suite], ['0 SAMPLE DR B', suite], ['SAMPLE DR'], ['0'], ['100'],
      ['100 SAMPLE DR', { SUFDIR: 'SW' }]])
      assert.equal(await read(roll, change), 'reject', roll)
  })
}
