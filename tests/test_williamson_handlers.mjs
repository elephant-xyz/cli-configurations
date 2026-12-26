// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const permit = async (situsaddress, permitdesc) => {
  const row = { permitid: '1', adhoctaxyear: '2025', permitnumber: 'P-1', quickrefid: 'R000001', issuedate: '2025-01-02T00:00:00.000',
    permittypecode: 'REM', permitdesc, situsaddress }
  const { files } = await runHandler('TX/Williamson/transforms/property_improvement_permits', { permit: {
    request: { method: 'GET', url: 'https://data.wcad.org/resource/fqhf-gyjx.json', multiValueQueryString: { permitid: ['1'] } }, body: [row] } },
  { captures: { request_identifier: '1' } })
  return files.normalized_address.unit_identifier
}

test('a permit has its unit with the building, or none', async () => {
  const at = (unit) => '100 MAPLE DR, ' + unit + ', ROUND ROCK, TX  78664'
  assert.equal(await permit(at('UNIT #808'), 'Bldg 8, Ste 808// Sample LLC - Bldg 8, Ste 808--Finish out'), 'BLDG 8 UNIT 808')
  assert.equal(await permit(at('UNIT #315'), '1 story shell building Bldg. 3'), 'BLDG 3 UNIT 315')
  assert.equal(await permit(at('UNIT #808'), 'Ste 808 Finish out'), '808')
  assert.equal(await permit(at('UNIT #808'), 'Building a deck at ste 808'), '808')
  assert.equal(await permit(at('BLDG #8 UNIT 808'), 'Bldg 8, Ste 808 finish out'), 'BLDG 8 UNIT 808')
  // The building is in the unit already.
  assert.equal(await permit(at('UNIT #2-203'), 'Suite 203 of office building 2'), '2-203')
  assert.equal(await permit(at('STE #2'), 'Bldg 2 // shell'), '2')
  // Another building or unit, or several.
  assert.equal(await permit(at('BLDG #8 UNIT 808'), 'Bldg 9, Ste 808 finish out'), null)
  assert.equal(await permit(at('UNIT #808'), 'Bldg 8 and Bldg 9, Ste 808 finish out'), null)
  assert.equal(await permit(at('UNIT #808'), 'Bldg 8, Ste 807 finish out'), null)
  assert.equal(await permit(at('UNIT #7-B'), 'Bldg 9 // gallery'), null)
  assert.equal(await permit(at('UNIT #A'), 'Duplex - Building #5 - Units 501 and 502'), null)
})

const page = (table, key) => ({ method: 'GET', url: 'https://data.wcad.org/resource/' + table + '.json', multiValueQueryString: { $where: [key + " like 'R______'"] } })
const certified = { quickrefid: 'R000001', propertyid: '1', propertytypekey: 'RP', propertystatuscode: 'A', tax_year: '2025', propertylegaltype: 'S',
  situsaddress: '100 MAPLE DR, ROUND ROCK, TX  78664', legaldescription: 'S1000 - EXAMPLE OAKS, BLOCK A, LOT 2', legallocationdesc: 'S1000 - EXAMPLE OAKS',
  totalpropmktvalue: '30', totallandmktvalue: '10', totalimpmktvalue: '20', totalassessedvalue: '30', subblock: 'A', sublot: '2' }
const parcel = { parcel: { parcel_identifier: 'R000001' } }

test('the lot is one lot', async () => {
  const lots = { 2: '2', '1 (PT)': '1 (PT)', '2-B': '2-B', '8-2': '8-2', GG: 'GG', '1-4': null, '15-17/N': null, '1-2(PTS)': null, '9, 9A': null, '35A & 35B': null, 'A & B': null }
  for (const [sublot, expected] of Object.entries(lots)) {
    const { files } = await runHandler('TX/Williamson/transforms/tax_wcad', { certified: { request: page('ai3c-c9pf', 'quickrefid'), body: [{ ...certified, sublot }] } }, parcel)
    assert.deepEqual([files.location.lot, files.location.block], [expected, 'A'], sublot)
  }
})

test('a cancelled deed is no transfer', async () => {
  const sales = (...entries) => runHandler('TX/Williamson/transforms/sales_history_wcad', {
    certified: { request: page('ai3c-c9pf', 'quickrefid'), body: [certified] },
    sales: { request: page('pvyy-mm8r', 'quickrefid'), body: entries.map(([date, otherref]) => ({ quickrefid: 'R000001', propertyid: '1', deeddate: date + 'T00:00:00.000', instrumenttype: 'WD', otherref })) },
  }, parcel)
  const { files } = await sales(['2020-05-01', 'CANCELLATION'], ['2010-05-01', 'LOVE & AFFECTION'])
  assert.deepEqual(Object.values(files).map((x) => x.ownership_transfer_date).filter(Boolean), ['2010-05-01'])
  assert.equal((await sales(['2020-05-01', 'CANCELLATION'])).kind, 'skip')
})
