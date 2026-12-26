// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const site = 'https://prod-container.trueprodigyapi.com/public/property/'
const row = {
  pid: 7, pYear: '2026', webSuppression: 0, confidential: 0, propType: 'R', primarySitus: 1, inactive: 0, active: 'Yes',
  streetNum: '100', streetName: 'MAPLE', streetSuffix: 'LN', city: 'CONROE', state: 'TX', zip: '77301',
  streetPrimary: '100 MAPLE LN', fullSitus: '100 MAPLE LN, CONROE, TX, 77301',
  legalDescription: 'EXAMPLE OAKS, BLOCK 1, LOT 2', lot: '2', block: '1', name: 'DOE, JANE', deedDt: '2020-05-01 00:00:00',
  valueReady: 1, landValue: 10, improvementValue: 20, appraisedValue: 30, marketValue: 30,
}
const deed = (deedID, day, more) => ({ deedID, pid: 7, deedDt: day + ' 00:00:00', deedType: 'WD', deedDescription: 'Warnty Deed', ...more })
const dead = { deedType: 'DELETED', deedDescription: 'Deleted Transfer' }
const portal = (group, deeds, more) => runHandler('TX/Montgomery/transforms/' + group + '_prod_container', {
  roll: { request: { method: 'POST', url: site + 'search', json: { pid: { operator: '=', value: '7' } } },
    body: { results: [{ ...row, ...more }], totalProperty: { propertyCount: 1 } } },
  deeds: { request: { method: 'GET', url: site + '7/deeds' }, body: { results: deeds } },
})
const days = ({ files }) => Object.values(files).map((x) => x.ownership_transfer_date).filter(Boolean)
const people = ({ files }) => Object.values(files).filter((x) => x.last_name).map((x) => x.first_name + ' ' + x.last_name).sort()

test('a deleted deed is no transfer, also when the roll still names it', async () => {
  const deeds = [
    deed(1, '2020-05-01', { ...dead, buyer: 'ROE, RICHARD' }),
    deed(2, '2010-03-02', { buyer: 'DOE, JANE', seller: 'POE, PAUL' }),
    deed(3, '2010-03-02', { ...dead, seller: 'ROE, RITA' }),
  ]
  const county = await portal('county', deeds)
  assert.deepEqual(days(county), ['2010-03-02'])
  assert.deepEqual(people(county), ['Jane Doe', 'Paul Poe'])
  assert.deepEqual(days(await portal('sales_history', deeds)), ['2010-03-02'])
  // The roll can also have moved on to the last deed that counts.
  assert.deepEqual(days(await portal('sales_history', deeds, { deedDt: '2010-03-02 00:00:00' })), ['2010-03-02'])
  await assert.rejects(portal('sales_history', deeds, { deedDt: '2015-01-01 00:00:00' }), /conflicts/)
})

test('only deleted deeds are no sale', async () => {
  const deeds = [deed(1, '2020-05-01', dead)]
  assert.deepEqual(days(await portal('county', deeds)), [])
  assert.deepEqual(await portal('sales_history', deeds), { kind: 'skip', reason: 'NO_QUALIFYING_SALE' })
})

test('the county codes of a deed type', async () => {
  const kinds = { GD: 'Gift Deed', TD: "Trustee's Deed", CRD: 'Correction Deed', CWD: 'Correction Deed', ARD: "Administrator's Deed",
    DF: 'Deed in Lieu of Foreclosure', QCD: 'Quitclaim Deed', ERD: 'Personal Representative Deed', AFT: undefined }
  for (const [deedType, kind] of Object.entries(kinds)) {
    const { files } = await portal('county', [deed(1, '2020-05-01', { deedType, deedDescription: '', instrumentNum: '5' })])
    assert.equal(files.deed_1.deed_type, kind)
  }
})

test('an owner whom the roll calls a trustee is no plain person on a deed', async () => {
  const deeds = [deed(1, '2020-05-01', { buyer: 'DOE, JANE A', seller: 'POE, PAUL' })]
  assert.deepEqual(people(await portal('county', deeds, { nameSecondary: 'JANE DOE, TRUSTEE' })), ['Paul Poe'])
})

const lots = { 2: '2', '43-D': '43-D', '124-8': '124-8', A: 'A', 'RES D-2': 'RES D-2', '12-15': null, '44,45': null, '3 & 4': null, '47 PT': null, '38PT': null, 'VARIOUS LOTS': null, '': null }
test('the lot is one whole lot', async () => {
  for (const [lot, expected] of Object.entries(lots))
    for (const group of ['county', 'sales_history', 'tax'])
      assert.equal((await portal(group, [deed(1, '2020-05-01')], { lot })).files.location.lot, expected, group + ' ' + lot)
})

const certified = (group, more) => {
  const request = { method: 'GET', url: 'https://drive.usercontent.google.com/download',
    multiValueQueryString: { id: ['1lEns8GOonlUyrixsq4Wx2DfaslETwD8P'], export: ['download'], confirm: ['t'] } }
  const provenance = { kind: 'extract', original_request: request, source_id: 'certified_2026',
    member: '2026-11-24_2026_APPRAISAL_INFO.TXT', selector: 'prop_id=7', lines: [1] }
  const body = {
    prop_id: '000000000007', prop_type_cd: 'R', prop_val_yr: '02026', sup_num: '000000000000',
    situs_num: '100', situs_street_prefx: '', situs_street: 'MAPLE', situs_street_suffix: 'LN', situs_unit: '', situs_city: 'CONROE', situs_zip: '77301',
    legal_desc: 'EXAMPLE OAKS, BLOCK 1, LOT 2', legal_desc2: '', legal_acreage: '0000000000001000', block: '1', tract_or_lot: '2',
    land_hstd_val: '000000000000010', land_non_hstd_val: '000000000000000', imprv_hstd_val: '000000000000020', imprv_non_hstd_val: '000000000000000',
    appraised_val: '000000000000030', market_value: '00000000000030', ...more,
  }
  return runHandler('TX/Montgomery/transforms/' + group + '_roll', { certified: { request, provenance, body } },
    { parcel: { parcel_identifier: '7' }, captures: { request_identifier: '7' } })
}

test('the certified roll: one lot, and one complete unit', async () => {
  for (const group of ['county', 'tax']) {
    assert.equal((await certified(group, { tract_or_lot: '12-15' })).files.location.lot, null)
    const unit = async (legal_desc) => (await certified(group, { situs_unit: 'APT 5', legal_desc })).files.normalized_address.unit_identifier
    assert.equal(await unit('EXAMPLE CONDO, UNIT 503'), '503')
    assert.equal(await unit('EXAMPLE CONDO, UNIT 501, UNIT 503'), null)
    assert.equal(await unit('EXAMPLE CONDO, BLDG 3, UNIT 503'), 'BLDG 3 UNIT 503')
    assert.equal(await unit('EXAMPLE CONDO, BLDG 3, BLDG 4, UNIT 503'), null)
    assert.equal(await unit('EXAMPLE CONDO, UNIT 603'), null)
  }
})
