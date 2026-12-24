import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const PARCEL = '123456780'
const run = (transform, fields) => runHandler('AZ/Pima/transforms/' + transform, { parcel: {
  request: { method: 'GET', url: 'https://gisdata.pima.gov/arcgis1/rest/services/GISOpenData/LandRecords/MapServer/12/query',
    multiValueQueryString: { where: ["PARCEL='" + PARCEL + "'"], outFields: ['*'], returnGeometry: ['true'], outSR: ['4326'], f: ['json'] } },
  body: { features: [{ attributes: {
    PARCEL, ADR_STATUS: 'ONE', ADDRESS_OL: '100 E SAMPLE OAK ST', LAT: 32, LON: -111, LEGAL1: 'SAMPLE ESTATES LOT 5 BLK 2', LEGAL2: null,
    LEGAL3: null, LEGAL4: null, LOT_R: '5', LOT: '00005', RECORDDATE: '20200102', SEQ_NUM_D: 20200020001, DOCKET: null, PAGE: null, ...fields,
  } }] },
} }, { captures: { request_identifier: PARCEL } })

for (const transform of ['property', 'sales']) {
  test('Pima ' + transform + ': a zero-padded or multi-lot legal text is no lot conflict', async () => {
    for (const [LEGAL1, subdivision, block] of [
      ['SAMPLE ESTATES LOT 5 BLK 2', 'SAMPLE ESTATES', '2'], ['SAMPLE ESTATES    LOT 0005 BLK 002', 'SAMPLE ESTATES', '2'],
      ["SAMPLE ESTATES LOT 5 & W30' LOT 4 BLK 2", null, null], ['SAMPLE RESUB OF LOTS 1 2 & 3 LOT 5 BLK 2', 'SAMPLE RESUB OF LOTS 1 2 & 3', '2'],
    ]) {
      const { files } = await run(transform, { LEGAL1 })
      assert.deepEqual([files?.location.lot, files?.property.subdivision, files?.location.block], ['5', subdivision, block], LEGAL1)
    }
    assert.equal((await run(transform, { LEGAL1: 'SAMPLE ESTATES LOT 6' })).reason, 'CONFLICTING_LOTS')
  })
}

test('Pima sales: older deeds are read with a short sequence or without one', async () => {
  for (const [fields, name] of [
    [{}, ', sequence 20200020001'], [{ RECORDDATE: '19920102', SEQ_NUM_D: 92000001 }, ', sequence 92000001'],
    [{ RECORDDATE: '19800102', SEQ_NUM_D: 0 }, ''], [{ RECORDDATE: '19800102', SEQ_NUM_D: 0, DOCKET: '12', PAGE: 3 }, ', docket 12, page 3'],
  ]) {
    const { files } = await run('sales', fields)
    assert.equal(files?.file.name, 'Pima County Assessor ownership record' + name)
    assert.equal(files.sales_history.ownership_transfer_date, (fields.RECORDDATE ?? '20200102').replace(/(....)(..)(..)/, '$1-$2-$3'))
  }
  assert.equal((await run('sales', { RECORDDATE: '19930102', SEQ_NUM_D: 92000001 })).reason, 'DEED_YEAR_MISMATCH')
  for (const fields of [{ SEQ_NUM_D: 12345 }, { SEQ_NUM_D: 0, DOCKET: '12' }, { RECORDDATE: null, SEQ_NUM_D: 0 }])
    assert.equal((await run('sales', fields)).reason, 'INCOMPLETE_DEED', JSON.stringify(fields))
})
