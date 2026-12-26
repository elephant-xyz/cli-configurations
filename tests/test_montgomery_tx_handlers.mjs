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
const printed = (x) => {
  const line = [x.streetNum, x.streetPrefix, x.streetName, x.streetSuffix].filter(Boolean).join(' ')
  return { ...x, streetPrimary: line, fullSitus: [line, x.city, x.state, x.zip].filter(Boolean).join(', ') }
}
const portal = (group, deeds, more, rows = [{ ...row, ...more }]) => runHandler('TX/Montgomery/transforms/' + group + '_prod_container', {
  roll: { request: { method: 'POST', url: site + 'search', json: { pid: { operator: '=', value: '7' } } },
    body: { results: rows, totalProperty: { propertyCount: rows.length } } },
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
  // A roll that names a deed missing from the list costs the parcel nothing.
  assert.deepEqual(days(await portal('sales_history', deeds, { deedDt: '2015-01-01 00:00:00' })), ['2010-03-02'])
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

// lot field, block field, legal description: what is published as lot, block and subdivision
const lots = [
  ['2', '1', 'EXAMPLE OAKS, BLOCK 1, LOT 2', '2', '1', 'EXAMPLE OAKS'],
  ['2', '', 'S100000 - EXAMPLE OAKS 03, LOT 2, 0.5000 ACRES', '2', null, 'EXAMPLE OAKS 03'],
  ['2', '1', 'EXAMPLE RESERVE 30 BLK 1 LOT 2', '2', '1', undefined],
  ['RES D-2', '', 'EXAMPLE OAKS, RES D-2, ACRES 1.5', 'RES D-2', null, undefined],
  // A tract of a survey is no subdivision.
  ['43-D', '', 'A0001 - DOE JOHN, TRACT 43-D, ACRES 2', '43-D', null, undefined],
  ['17A', '', 'A0001 DOE JOHN, TR 17-A, 3.3200 ACRES', '17A', null, undefined],
  ['28', '', 'A0001 DOE JOHN, LOT 28, 31.7520 ACRES', '28', null, undefined],
  // Several lots or tracts, or a part of one.
  ['12-15', '1', 'EXAMPLE OAKS, BLOCK 1, LOT 12-15', null, null, undefined],
  ['4', '1', 'EXAMPLE OAKS, BLOCK 1, LOT 4, 5-A', null, null, undefined],
  ['11', '', 'A0001 - DOE JOHN, TRACT 11, 75-A, ACRES 3.037', null, null, undefined],
  ['18', '', 'A0001 - DOE JOHN, TRACT 18 (13.000 AC), A0002 - ROE JOHN, TRACT 49-B (17.000 AC), ACRES 30', null, null, undefined],
  ['10-A', '', 'A0001 DOE JOHN, TRACT 44,45 LOT 10-A, ACRES 0.230', null, null, undefined],
  ['53-C', '', 'A0001 DOE JOHN, TRACT 53-C PT, ACRES 0.5', null, null, undefined],
  ['30-B', '', 'A0001 DOE JOHN, TRACT 30-B (SPLIT FOR AG), ACRES 10', null, null, undefined],
  // The legal description says something else.
  ['41', '', 'A0001 - DOE JOHN, TRACT 41-A, ACRES 1.202', null, null, undefined],
  ['11', '', 'A0001 - DOE JOHN, TRACT 11, EXAMPLE OAKS BK 2 LOT 3-C, 4-A, ACRES 3.323', null, null, undefined],
  ['2', '3', 'EXAMPLE OAKS, BLOCK 1, LOT 2', null, null, undefined],
  ['VARIOUS LOTS', '', 'EXAMPLE OAKS', null, null, undefined],
]
test('lot, block and subdivision need one whole lot in the legal description', async () => {
  for (const [lot, block, legalDescription, ...expected] of lots) {
    const shown = ({ files: { location, property } }) => [location.lot, location.block, property.subdivision ?? undefined]
    for (const group of ['county', 'sales_history', 'tax']) {
      const result = await portal(group, [deed(1, '2020-05-01')], { lot, block, legalDescription })
      assert.deepEqual(shown(result), expected, group + ' ' + legalDescription)
      assert.equal(result.files.property.property_legal_description_text, legalDescription)
    }
    for (const group of ['county', 'tax'])
      assert.deepEqual(shown(await certified(group, { tract_or_lot: lot, block, legal_desc: legalDescription })), expected, group + ' roll ' + legalDescription)
  }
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

test('the certified roll: one complete unit', async () => {
  for (const group of ['county', 'tax']) {
    const unit = async (legal_desc) => (await certified(group, { situs_unit: 'APT 5', legal_desc })).files.normalized_address.unit_identifier
    assert.equal(await unit('EXAMPLE CONDO, UNIT 503'), '503')
    assert.equal(await unit('EXAMPLE CONDO, UNIT 501, UNIT 503'), null)
    assert.equal(await unit('EXAMPLE CONDO, BLDG 3, UNIT 503'), 'BLDG 3 UNIT 503')
    assert.equal(await unit('EXAMPLE CONDO, BLDG 3, BLDG 4, UNIT 503'), null)
    assert.equal(await unit('EXAMPLE CONDO, UNIT 603'), null)
    const type = async (situs_unit) => (await certified(group, { situs_unit, legal_desc: 'EXAMPLE CONDO, BLDG 3, UNIT 503' })).files.property.property_type
    assert.equal(await type('APT 5'), 'Unit')
    assert.equal(await type('BLDG'), 'LandParcel')
  }
})

// What the roll and the portal say about the place -> number, direction, name, suffix, direction, unit, city, ZIP
const shown = ({ files: { normalized_address: a } }) => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type,
  a.street_post_directional_text, a.unit_identifier, a.city_name, a.postal_code]
const nowhere = [null, null, null, null, null, null, null, null]

test('land without a street keeps its record', async () => {
  const none = { streetNum: null, streetName: null, streetSuffix: null, city: null, state: null, zip: null, streetPrimary: '', fullSitus: null }
  for (const group of ['county', 'sales_history', 'tax']) {
    for (const more of [none, { ...none, primarySitus: null }]) {
      const result = await portal(group, [deed(1, '2020-05-01')], more)
      assert.deepEqual(shown(result), nowhere)
      assert.equal(result.files.normalized_address.state_code, 'TX')
      assert.equal(result.files.property.parcel_identifier, '7')
    }
  }
  for (const group of ['county', 'tax']) {
    const result = await certified(group, { situs_num: '0', situs_street: '', situs_street_suffix: '', situs_city: '', situs_zip: '' })
    assert.deepEqual(shown(result), nowhere)
    assert.equal(result.files.tax_2026.property_market_value_amount, 30)
  }
})

test('the portal: an unusual part of an address costs only that part', async () => {
  const cases = [
    [{ streetNum: '508-A' }, ['508-A', null, 'MAPLE', 'Ln', null, null, 'CONROE', '77301']],
    [{ streetSuffix: 'GRV' }, ['100', null, 'MAPLE GRV', null, null, null, 'CONROE', '77301']],
    [{ streetSuffix: 'XYZ' }, ['100', null, 'MAPLE XYZ', null, null, null, 'CONROE', '77301']],
    [{ streetNum: null, streetName: '29135 FM 2978', streetSuffix: null }, ['29135', null, 'FM 2978', null, null, null, 'CONROE', '77301']],
    // `validate` refuses the letter at the end. The script writes what the county says.
    [{ streetName: 'AVENUE E', streetSuffix: null }, ['100', null, 'AVENUE E', null, null, null, 'CONROE', '77301']],
    [{ state: 'TEXAS', city: 'CUT & SHOOT', zip: '7730' }, ['100', null, 'MAPLE', 'Ln', null, null, 'CUT AND SHOOT', null]],
    [{ streetName: 'UNKNOWN', streetSuffix: null, city: 'UNKNOWN' }, ['100', null, null, null, null, null, null, '77301']],
  ]
  for (const group of ['county', 'sales_history', 'tax'])
    for (const [more, expected] of cases) assert.deepEqual(shown(await portal(group, [deed(1, '2020-05-01')], printed({ ...row, ...more }))), expected)
})

test('the portal: owners whose rows disagree cost only that value', async () => {
  const roll = [row, printed({ ...row, zip: '77302', legalDescription: 'EXAMPLE OAKS', landValue: 11 })]
  for (const group of ['county', 'sales_history', 'tax']) {
    const { files } = await portal(group, [deed(1, '2020-05-01')], {}, roll)
    assert.equal(files.normalized_address.street_name, 'MAPLE')
    assert.equal(files.normalized_address.postal_code, null)
    assert.equal(files.property.property_legal_description_text, null)
    if (group === 'sales_history') continue
    assert.equal(files.tax_2026.property_land_amount, null)
    assert.equal(files.tax_2026.property_market_value_amount, 30)
  }
})

test('the portal: a deed without a date costs only itself', async () => {
  const deeds = [deed(1, '2020-05-01'), { ...deed(2, ''), deedDt: null }, deed(3, '2020-02-31'), deed(1, '2020-05-01')]
  for (const group of ['county', 'sales_history']) assert.deepEqual(days(await portal(group, deeds)), ['2020-05-01'])
  assert.deepEqual(await portal('sales_history', deeds.slice(1, 2)), { kind: 'skip', reason: 'NO_QUALIFYING_SALE' })
})

test('the portal still refuses another parcel', async () => {
  for (const group of ['county', 'sales_history', 'tax'])
    assert.equal((await portal(group, [deed(1, '2020-05-01')], { pid: 8 })).kind, 'reject')
  for (const group of ['county', 'sales_history'])
    assert.equal((await portal(group, [deed(1, '2020-05-01', { pid: 8 })])).kind, 'reject')
})

test('the certified roll: an unusual part of an address costs only that part', async () => {
  const none = { situs_num: '', situs_street: '', situs_street_suffix: '', situs_city: '', situs_zip: '' }
  const cases = [
    [{ situs_num: '29245-29265-292' }, [null, null, 'MAPLE', 'Ln', null, null, 'CONROE', '77301']],
    [{ situs_num: '101 & 103', situs_zip: '7730', situs_city: 'CONROE,' }, ['101 & 103', null, 'MAPLE', 'Ln', null, null, 'CONROE', null]],
    [{ situs_street_suffix: '', situs_num: '', situs_street: '8845 SIX PINES' }, ['8845', null, 'SIX PINES', null, null, null, 'CONROE', '77301']],
    [{ situs_street: '336', situs_street_prefx: 'N', situs_street_suffix: 'LOOP', situs_unit: 'W' }, ['100', 'N', '336', 'Loop', 'W', null, 'CONROE', '77301']],
    [{ situs_street: '12345', situs_num: '' }, [null, null, null, null, null, null, 'CONROE', '77301']],
    [{ situs_street: 'BENTHAVEN', situs_street_suffix: 'E' }, ['100', null, 'BENTHAVEN', null, 'E', null, 'CONROE', '77301']],
    // `validate` refuses the letter at the end. The script writes what the county says.
    [{ situs_street: 'AVENUE E', situs_street_suffix: '' }, ['100', null, 'AVENUE E', null, null, null, 'CONROE', '77301']],
    [{ situs_unit: 'SPC 1' }, ['100', null, 'MAPLE', 'Ln', null, null, 'CONROE', '77301']],
    [{ situs_street: 'ROSIE LN #100', situs_street_suffix: '' }, ['100', null, 'ROSIE', 'Ln', null, '100', 'CONROE', '77301']],
    // A subdivision, and a whole address that names no suffix, are no street.
    [{ ...none, situs_street: 'EXAMPLE OAKS', situs_city: 'CONROE' }, [null, null, null, null, null, null, 'CONROE', null]],
    [{ ...none, situs_street: '100 MAPLE CROSSING CONROE TX 77301' }, ['100', null, null, null, null, null, null, null]],
    [{ ...none, situs_street: '100 MAPLE DR, CONROE, TX 77301' }, ['100', null, 'MAPLE', 'Dr', null, null, 'CONROE', '77301']],
  ]
  for (const group of ['county', 'tax'])
    for (const [more, expected] of cases) assert.deepEqual(shown(await certified(group, more)), expected, JSON.stringify(more))
})

test('the certified roll still refuses another parcel', async () => {
  for (const group of ['county', 'tax']) assert.equal((await certified(group, { prop_id: '000000000008' })).kind, 'reject')
})

test('the portal: a direction in one unit field and a unit in the other', async () => {
  for (const group of ['county', 'sales_history', 'tax']) {
    const parts = async (more) => {
      const { files: { normalized_address: a } } = await portal(group, [deed(1, '2020-05-01')], more)
      return [a.street_name, a.street_post_directional_text, a.unit_identifier]
    }
    assert.deepEqual(await parts({ condoUnit: 'E' }), ['MAPLE', null, 'E'])
    assert.deepEqual(await parts({ streetSecondary: 'N', condoUnit: '12' }), ['MAPLE', 'N', '12'])
    assert.deepEqual(await parts({ streetSecondary: 'N', mhSpaceNum: '4' }), ['MAPLE', 'N', '4'])
    assert.deepEqual(await parts({ streetSecondary: 'UNIT 3' }), ['MAPLE', null, 'UNIT 3'])
  }
})

test('the portal: the order of the deed list does not matter', async () => {
  const cases = [
    // One ID, a valid and a deleted row, or two dates: nobody knows which one holds.
    [[deed(1, '2020-05-01'), deed(1, '2020-05-01', dead)], []],
    [[deed(1, '2020-05-01'), deed(1, '2019-05-01')], []],
    [[deed(1, '2020-05-01'), { ...deed(1, ''), deedDt: null }], []],
    // The same row twice is one deed.
    [[deed(1, '2020-05-01'), deed(1, '2020-05-01')], ['2020-05-01']],
    // Without an ID each row is a deed.
    [[deed(null, '2020-05-01', { instrumentNum: '5' }), deed(undefined, '2019-05-01', { instrumentNum: '6' })], ['2020-05-01', '2019-05-01']],
  ]
  const instruments = ({ files }) => Object.values(files).map((x) => x.instrument_number).filter(Boolean).sort()
  for (const [deeds, expected] of cases)
    for (const list of [deeds, [...deeds].reverse()]) {
      const county = await portal('county', list)
      assert.deepEqual(days(county), expected)
      const sales = await portal('sales_history', list)
      if (expected.length) assert.deepEqual(days(sales), expected)
      else assert.deepEqual(sales, { kind: 'skip', reason: 'NO_QUALIFYING_SALE' })
      if (expected.length === 2) assert.deepEqual(instruments(county), ['5', '6'])
    }
})

test('the portal: a street or place that the printed lines dispute stays unknown', async () => {
  const cases = [
    [{ streetName: 'OAK' }, [null, null, null, null, null, null, 'CONROE', '77301']],
    [{ fullSitus: '100 OAK LN, CONROE, TX, 77301' }, [null, null, null, null, null, null, 'CONROE', '77301']],
    [{ fullSitus: '100 MAPLE LN, WILLIS, TX, 77378' }, ['100', null, 'MAPLE', 'Ln', null, null, null, null]],
    [{ streetSecondary: 'UNIT 3', fullSitus: '100 MAPLE LN UNIT 3, CONROE, TX, 77301' }, ['100', null, 'MAPLE', 'Ln', null, 'UNIT 3', 'CONROE', '77301']],
  ]
  for (const group of ['county', 'sales_history', 'tax'])
    for (const [more, expected] of cases)
      assert.deepEqual(shown(await portal(group, [deed(1, '2020-05-01')], more)), expected, JSON.stringify(more))
})

test('the certified roll: a blank amount costs only that value', async () => {
  for (const group of ['county', 'tax']) {
    const values = async (more) => {
      const { files: { tax_2026: t } } = await certified(group, more)
      return [t.property_assessed_value_amount, t.property_market_value_amount, t.property_land_amount, t.property_building_amount]
    }
    // The lexicon has no null for an unknown assessed or market value. It is left out.
    assert.deepEqual(await values({ appraised_val: '' }), [undefined, 30, 10, 20])
    assert.deepEqual(await values({ market_value: '' }), [30, undefined, null, 20])
    assert.deepEqual(await values({ imprv_hstd_val: '' }), [30, 30, null, null])
    assert.deepEqual(await values({ land_hstd_val: '' }), [30, 30, 10, 20])
    assert.equal((await certified(group, { legal_acreage: '' })).kind, 'completed')
  }
})
