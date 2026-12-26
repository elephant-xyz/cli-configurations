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

const square = { type: 'MultiPolygon', coordinates: [[[[-97.7, 30.6], [-97.6, 30.6], [-97.6, 30.7], [-97.7, 30.7], [-97.7, 30.6]]]] }
const layer = (more) => ({ request: page('an3x-cnmw', 'parcelid'), body: [{ parcelid: 'R000001', propertyid: '1', siteaddress: '100 MAPLE DR, TAYLOR, TX  76574', geometry: square, ...more }] })
const deeds = (...entries) => ({ request: page('pvyy-mm8r', 'quickrefid'), body: entries.map((entry) => ({ quickrefid: 'R000001', propertyid: '1', instrumenttype: 'WD', ...entry })) })
const roll = (more) => ({ request: page('ai3c-c9pf', 'quickrefid'), body: [{ ...certified, ...more }] })
const transform = (name, captures) => runHandler('TX/Williamson/transforms/' + name, captures, parcel)

test('each group reads the part of an address that the line states', async () => {
  const none = [null, null, null, null, null, null, null, null]
  const cases = {
    '100 MAPLE DR, TAYLOR, TX  76574': ['100', null, 'MAPLE', 'Dr', null, null, 'TAYLOR', '76574'],
    // Two roads, or no road at all.
    '458/459 CR COUPLAND, TX 78615': [null, null, null, null, null, null, 'COUPLAND', '78615'],
    'MAPLE/OAK ST TAYLOR, TX 76574': [null, null, null, null, null, null, 'TAYLOR', '76574'],
    // Without its comma the town is still no part of the street.
    '100 CR 437 THORNDALE, TX 76577': ['100', null, 'CR 437', null, null, null, 'THORNDALE', '76577'],
    '100 243 FM THORNDALE, TX 76577': ['100', null, 'FM 243', null, null, null, 'THORNDALE', '76577'],
    '100 MAPLE LN LIBERTY HILL, TX 78642': ['100', null, 'MAPLE', 'Ln', null, null, 'LIBERTY HILL', '78642'],
    'CR 437 THORNDALE, TX 76577-8702': [null, null, 'CR 437', null, null, null, 'THORNDALE', '76577'],
    '437 CR THORNDALE, TX 76577': [null, null, 'CR 437', null, null, null, 'THORNDALE', '76577'],
    '243 FM N BURNET, TX 78611': [null, null, 'FM 243', null, 'N', null, 'BURNET', '78611'],
    // Only a road, its number first: no house number.
    '195 HWY, FLORENCE, TX  76527': [null, null, 'HWY 195', null, null, null, 'FLORENCE', '76527'],
    '95 SH, COUPLAND, TX  78615': [null, null, 'SH 95', null, null, null, 'COUPLAND', '78615'],
    '304 CR W, JARRELL, TX  76537': [null, null, 'CR 304', null, 'W', null, 'JARRELL', '76537'],
    '286 CR SPUR, LIBERTY HILL, TX  78642': [null, null, 'CR 286', 'Spur', null, null, 'LIBERTY HILL', '78642'],
    '100 HWY 195, FLORENCE, TX  76527': ['100', null, 'HWY 195', null, null, null, 'FLORENCE', '76527'],
    '100 TAYLOR, TX 76574': ['100', null, 'TAYLOR', null, null, null, null, '76574'],
    '100 OLD TAYLOR RD, HUTTO, TX  78634': ['100', null, 'OLD TAYLOR', 'Rd', null, null, 'HUTTO', '78634'],
    '35 IH E/S GEORGETOWN, TX 78626': [null, null, null, null, null, null, 'GEORGETOWN', '78626'],
    'MAPLE RD WEST OF OAK RD': none,
    '100 424 HWY 79, THRALL, TX  76578': [null, null, null, null, null, null, 'THRALL', '76578'],
    // A can be a unit.
    '100 A S MAPLE ST, TAYLOR, TX  76574': ['100', null, null, null, null, null, 'TAYLOR', '76574'],
    // The unit is unclear, the street is not.
    '100 MAPLE BLVD, BLDG #Q UNIT 1-4, AUSTIN, TX  78750': ['100', null, 'MAPLE', 'Blvd', null, null, 'AUSTIN', '78750'],
    'EXAMPLE AIRPORT, HNGR #C-10, TAYLOR, TX  76574': [null, null, null, null, null, 'HNGR C-10', 'TAYLOR', '76574'],
    'MAPLE & SONS RD, TAYLOR, TX  76574': [null, null, null, null, null, null, 'TAYLOR', '76574'],
    // Initials are no direction, and RM 620 is a road, not a room.
    '100 J E SAMPLE LN, JARRELL, TX  76537': ['100', null, 'J E SAMPLE', 'Ln', null, null, 'JARRELL', '76537'],
    '100 N RM 620 RD, AUSTIN, TX  78717': ['100', 'N', 'RM 620', 'Rd', null, null, 'AUSTIN', '78717'],
    // A suffix printed twice is one suffix.
    '100 N RM 620 RD RD, AUSTIN, TX  78717': ['100', 'N', 'RM 620', 'Rd', null, null, 'AUSTIN', '78717'],
    '100 MAPLE AVE AVE, GEORGETOWN, TX  78633': ['100', null, 'MAPLE', 'Ave', null, null, 'GEORGETOWN', '78633'],
    '100 MAPLE RD RD, UNIT #210, LIBERTY HILL, TX  78642': ['100', null, 'MAPLE', 'Rd', null, '210', 'LIBERTY HILL', '78642'],
    '100 MAPLE DR RM 620, AUSTIN, TX  78717': ['100', null, 'MAPLE', 'Dr', null, 'RM 620', 'AUSTIN', '78717'],
    // The city stands behind the street without a comma, or TX is left out.
    '100 MAPLE ST W ROUND ROCK, TX 78664': ['100', null, 'MAPLE', 'St', 'W', null, 'ROUND ROCK', '78664'],
    '100 MAPLE ST, HUTTO  78634': ['100', null, 'MAPLE', 'St', null, null, 'HUTTO', '78634'],
    '100 MAPLE DR': ['100', null, 'MAPLE', 'Dr', null, null, null, null],
    '100 MAPLE DR, TAYLOR, TX  7/574': ['100', null, 'MAPLE', 'Dr', null, null, 'TAYLOR', null],
    // The type of a numbered road stands behind its number.
    '100 243 FM N BURNET, TX 78611': ['100', null, 'FM 243', null, 'N', null, 'BURNET', '78611'],
    '0 CR 380, GRANGER, TX  76530': [null, null, 'CR 380', null, null, null, 'GRANGER', '76530'],
    '100 17TH W ST, TAYLOR, TX  76574': ['100', null, '17TH', 'St', 'W', null, 'TAYLOR', '76574'],
    // S can belong to the name.
    '100 LAZY S RD, TAYLOR, TX  76574': ['100', null, null, null, null, null, 'TAYLOR', '76574'],
    '100 MAPLE DR, UNIT #233, DRIVE B, TAYLOR, TX  76574': ['100', null, 'MAPLE', 'Dr', null, '233', 'TAYLOR', '76574'],
    '100 S MAPLE BLVD #21 GARAGE, TAYLOR, TX  76574': ['100', 'S', 'MAPLE', 'Blvd', null, '21 GARAGE', 'TAYLOR', '76574'],
    '100A/B MAPLE DR, TAYLOR, TX  76574': ['100', null, 'MAPLE', 'Dr', null, null, 'TAYLOR', '76574'],
    '100 MAPLE DR A&B, TAYLOR, TX  76574': ['100', null, 'MAPLE', 'Dr', null, null, 'TAYLOR', '76574'],
  }
  for (const [line, expected] of [...Object.entries(cases), [undefined, none]])
    for (const [group, captures] of Object.entries({
      county_wcad: { parcel: layer({ siteaddress: line }) },
      tax_wcad: { certified: roll({ situsaddress: line }) },
      sales_history_wcad: { parcel: layer({ siteaddress: line }), sales: deeds({ deeddate: '2020-05-01T00:00:00.000' }) },
    })) {
      const { files: { normalized_address: a } } = await transform(group, captures)
      assert.deepEqual([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text,
        a.unit_identifier, a.city_name, a.postal_code], expected, group + ' ' + line)
    }
})

test('address parts that the roll states differently stay unknown', async () => {
  const at = async (more) => {
    const { files: { normalized_address: a } } = await transform('tax_wcad', { certified: roll(more) })
    return [a.street_number, a.street_name, a.city_name, a.postal_code]
  }
  assert.deepEqual(await at({ streetnumber: '100', city: 'ROUND ROCK', zip: '78664' }), ['100', 'MAPLE', 'ROUND ROCK', '78664'])
  assert.deepEqual(await at({ streetnumber: '200' }), [null, null, 'ROUND ROCK', '78664'])
  assert.deepEqual(await at({ city: 'TAYLOR' }), ['100', 'MAPLE', null, '78664'])
  assert.deepEqual(await at({ zip: '76574' }), ['100', 'MAPLE', 'ROUND ROCK', null])
})

test('an unreadable amount costs only that amount', async () => {
  const amounts = async (more) => {
    const { files: { tax } } = await transform('tax_wcad', { certified: roll(more) })
    return [tax.property_market_value_amount, tax.property_land_amount, tax.property_building_amount, tax.property_assessed_value_amount]
  }
  assert.deepEqual(await amounts({}), [30, 10, 20, 30])
  assert.deepEqual(await amounts({ totalimpmktvalue: '-5' }), [30, 10, null, 30])
  assert.deepEqual(await amounts({ totalpropmktvalue: undefined }), [undefined, 10, 20, 30])
  assert.deepEqual(await amounts({ totalassessedvalue: '' }), [30, 10, 20, undefined])
  // The parts do not add up to the total.
  assert.deepEqual(await amounts({ totalimpmktvalue: '25' }), [30, null, null, 30])
})

test('an account without a row on the certified roll has no tax record', async () => {
  assert.deepEqual(await transform('tax_wcad', { parcel: layer({}) }), { kind: 'skip', reason: 'NO_APPRAISAL' })
})

test('an unusable boundary costs only the point', async () => {
  for (const geometry of [undefined, { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] }]) {
    const { files } = await transform('county_wcad', { parcel: layer({ geometry }) })
    assert.deepEqual([files.normalized_address.street_name, files.location.latitude, files.geometry], ['MAPLE', undefined, undefined])
    assert.equal((await transform('tax_wcad', { certified: roll({}), parcel: layer({ geometry }) })).files.location.latitude, undefined)
  }
})

test('the sale date stands in for an unreadable deed date', async () => {
  const dates = async (...entries) => {
    const result = await transform('sales_history_wcad', { parcel: layer({}), sales: deeds(...entries) })
    return result.files ? Object.values(result.files).map((x) => x.ownership_transfer_date).filter(Boolean) : result.reason
  }
  const dated = { deeddate: '20-5-1', saledate: '2020-06-01T00:00:00.000' }, bad = { deeddate: '20-5-1' }, good = { deeddate: '2010-05-01T00:00:00.000' }
  assert.deepEqual(await dates(good, dated), ['2020-06-01', '2010-05-01'])
  assert.deepEqual(await dates(dated), ['2020-06-01'])
  assert.deepEqual(await dates(bad, good), ['2010-05-01'])
  assert.deepEqual(await dates(good, bad), ['2010-05-01'])
  assert.equal(await dates(bad), 'NO_QUALIFYING_SALE')
})

test('the row of another account is refused', async () => {
  assert.equal((await transform('county_wcad', { parcel: layer({ parcelid: 'R000002' }) })).reason, 'INVALID_SOURCE_EVIDENCE')
  assert.equal((await transform('tax_wcad', { certified: roll({ quickrefid: 'R000002' }) })).reason, 'INVALID_SOURCE_EVIDENCE')
  assert.equal((await transform('sales_history_wcad', { parcel: layer({}), sales: deeds({ quickrefid: 'R000002', deeddate: '2020-05-01T00:00:00.000' }) })).reason, 'INVALID_SOURCE_EVIDENCE')
})

const version = { permitid: '1', adhoctaxyear: '2025', permitnumber: 'P-1', quickrefid: 'R000001', issuedate: '2025-01-02T00:00:00.000',
  permittypecode: 'REM', permitdesc: 'REMODEL', permitstatuscode: 'A', amount: '5', situsaddress: '100 MAPLE DR, TAYLOR, TX  76574' }
const permitOf = (...versions) => runHandler('TX/Williamson/transforms/property_improvement_permits', { permit: {
  request: { method: 'GET', url: 'https://data.wcad.org/resource/fqhf-gyjx.json', multiValueQueryString: { permitid: ['1'] } },
  body: versions.map((v) => ({ ...version, ...v })) } }, { captures: { request_identifier: '1' } })

test('a permit without a real number keeps its other facts', async () => {
  for (const permitnumber of ['.', 'SEP', '0000', 'conv-null', undefined]) {
    const { files } = await permitOf({ permitnumber, issuingagencydescription: 'EXAMPLE CITY' })
    assert.equal(files.property_improvement.permit_number, null)
    assert.equal(files.property_improvement.permit_issue_date, '2025-01-02')
    assert.equal(files.file.name, 'WCAD Building Permits - EXAMPLE CITY')
  }
})

test('a fact on which the versions of a permit disagree is left out', async () => {
  const facts = async (...versions) => {
    const { files } = await permitOf(...versions)
    const p = files.property_improvement
    return [p.permit_number, p.permit_issue_date, p.improvement_action, files.parcel?.parcel_identifier, files.normalized_address.street_name]
  }
  const all = ['P-1', '2025-01-02', 'Alteration', 'R000001', 'MAPLE']
  const without = (i) => all.map((v, at) => (at === i ? [null, null, null, undefined, null][i] : v))
  const both = async (change, expected) => {
    assert.deepEqual(await facts({}, change), expected)
    assert.deepEqual(await facts(change, {}), expected)
  }
  await both({}, all)
  await both({ permitnumber: 'P-2' }, without(0))
  await both({ issuedate: '2025-01-03T00:00:00.000' }, without(1))
  await both({ permittypecode: 'NS' }, without(2))
  await both({ quickrefid: 'R000002' }, without(3))
  await both({ situsaddress: '100 OAK DR, TAYLOR, TX  76574' }, without(4))
  // Nothing of these is published.
  await both({ amount: '6', permitstatuscode: 'I' }, all)
  // The newest year states the address.
  await both({ adhoctaxyear: '2024', situsaddress: '100 OAK DR, TAYLOR, TX  76574' }, all)
  await assert.rejects(facts({}, { permitid: '2' }))
})

test('a permit of a business account has no parcel', async () => {
  const { files, links } = await permitOf({ quickrefid: 'P000001' })
  assert.deepEqual([files.parcel, links.some((l) => l.includes('parcel')), files.property_improvement.permit_number], [undefined, false, 'P-1'])
})

test('a permit is written with the part of its address that can be read', async () => {
  for (const [situsaddress, expected] of Object.entries({
    '100 MAPLE DR, TAYLOR, TX  76574': ['100', 'MAPLE', 'Dr', null, null, 'TAYLOR', '76574'],
    '100 MAPLE DR, TAYLOR, TX': ['100', 'MAPLE', 'Dr', null, null, 'TAYLOR', null],
    '100 1/2 MAPLE DR, TAYLOR, TX  76574': ['100 1/2', 'MAPLE', 'Dr', null, null, 'TAYLOR', '76574'],
    '7TH/8TH ST E, TAYLOR, TX  76574': [null, null, null, null, null, 'TAYLOR', '76574'],
    '458/459 CR COUPLAND, TX 78615': [null, null, null, null, null, 'COUPLAND', '78615'],
    '100 MAPLE AVE AVE, GEORGETOWN, TX  78633': ['100', 'MAPLE', 'Ave', null, null, 'GEORGETOWN', '78633'],
    '332 LP, LIBERTY HILL, TX  78642': [null, 'LP 332', null, null, null, 'LIBERTY HILL', '78642'],
    '243 FM N BURNET, TX 78611': [null, 'FM 243', null, 'N', null, 'BURNET', '78611'],
    'EXAMPLE MALL, TAYLOR, TX  76574': [null, null, null, null, null, 'TAYLOR', '76574'],
    'HIGH MAPLE, TAYLOR, TX  76574': [null, 'HIGH MAPLE', null, null, null, 'TAYLOR', '76574'],
    'PR 901, TAYLOR, TX  76574': [null, 'PR 901', null, null, null, 'TAYLOR', '76574'],
    '100 PARK, HUTTO, TX  78634': ['100', 'PARK', null, null, null, 'HUTTO', '78634'],
    '100 183 HWY S, LEANDER, TX  78641': ['100', 'HWY 183', null, 'S', null, 'LEANDER', '78641'],
    '100 MAPLE DR TAYLOR, TX 76574': ['100', 'MAPLE', 'Dr', null, null, 'TAYLOR', '76574'],
    '100 LAZY S RD, TAYLOR, TX  76574': ['100', null, null, null, null, 'TAYLOR', '76574'],
    '100 MAPLE DR #E-89, TAYLOR, TX  76574': ['100', 'MAPLE', 'Dr', null, 'E-89', 'TAYLOR', '76574'],
    '100 MAPLE DR, UNIT #204,  DRIVE B, TAYLOR, TX  76574': ['100', 'MAPLE', 'Dr', null, '204', 'TAYLOR', '76574'],
    '100 MAPLE DR, HNGR #F6, TAYLOR, TX  76574': ['100', 'MAPLE', 'Dr', null, 'HNGR F6', 'TAYLOR', '76574'],
    '100 MAPLE DR, UNIT #3-A,4-B, TAYLOR, TX  76574': ['100', 'MAPLE', 'Dr', null, null, 'TAYLOR', '76574'],
  })) {
    // The description names a unit, but the line names several.
    const { files: { normalized_address: a } } = await permitOf({ situsaddress, permitdesc: situsaddress.includes('3-A') ? 'STE 115 - SIGN' : 'REMODEL' })
    assert.deepEqual([a.street_number, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier, a.city_name, a.postal_code],
      expected, situsaddress)
  }
  assert.equal((await permitOf({ situsaddress: undefined })).files.normalized_address.street_name, null)
})
