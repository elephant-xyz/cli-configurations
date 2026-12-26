// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const site = 'https://prod-container.trueprodigyapi.com/public/property/'
const row = {
  pid: 7, geoID: '1', pYear: '2026', active: 'Yes', valueReady: 1, webSuppression: 0, confidential: 0, propType: 'R', primarySitus: 1,
  streetNum: '100', streetName: 'MAPLE', streetSuffix: 'LN', streetPrimary: '100 MAPLE LN', city: 'AUSTIN', state: 'TX', zip: '78701',
  fullSitus: '100 MAPLE LN, AUSTIN, TX, 78701', legalDescription: 'LOT 2 BLK A EXAMPLE OAKS', lot: '2', block: 'A',
  name: 'DOE JOHN', deedDt: '2020-05-01 00:00:00', landValue: 10, improvementValue: 20, appraisedValue: 30, marketValue: 30,
}
const deed = (deedID, day, more) => ({ deedID, pid: 7, deedDt: day + ' 00:00:00', deedType: 'WD', deedDescription: 'WARRANTY DEED', ...more })
const portal = (group, deeds, more, earlier = []) => {
  const results = [{ ...row, ...more }, ...earlier.map((x, i) => ({ ...row, ...x, pYear: String(2025 - i) }))]
  return runHandler('TX/Travis/transforms/' + group + '_prod_container', {
    roll: { request: { method: 'POST', url: site + 'search', json: { pid: { operator: '=', value: '7' } } },
      body: { results, totalProperty: { propertyCount: results.length } } },
    deeds: { request: { method: 'GET', url: site + '7/deeds' }, body: { results: deeds } },
  })
}
const people = ({ files }) => Object.values(files).filter((x) => x.last_name).map((x) => [x.first_name, x.middle_name, x.last_name].filter(Boolean).join(' ')).sort()
const first = deed(1, '2020-05-01')

test('a deed name counts only when its order is certain', async () => {
  const named = async (buyer, more, earlier) => people(await portal('county', [{ ...first, buyer }], more, earlier))
  // Surname first on the roll, or with the initial at the end.
  assert.deepEqual(await named('ROE RICHARD PAUL', {}, [{ name: 'ROE RICHARD PAUL' }]), ['John Doe', 'Richard Paul Roe'])
  assert.deepEqual(await named('ROE RITA B'), ['John Doe', 'Rita B Roe'])
  // Nothing says which word is the surname.
  assert.deepEqual(await named('RITA ROE'), ['John Doe'])
  assert.deepEqual(await named('ROE J RICHARD'), ['John Doe'])
  assert.deepEqual(await named('DE LA ROE RITA', {}, [{ name: 'DE LA ROE RITA' }]), ['John Doe'])
  // The second owner of an earlier roll, given name first.
  const earlier = [{ name: 'DOE JOHN &', nameSecondary: 'JANE MARY DOE' }]
  assert.deepEqual(await named('JANE MARY DOE', {}, earlier), ['John Doe'])
  // The same name can move up to the first line of the current roll.
  assert.deepEqual(await named('DOE JOHN', { name: 'JANE MARY DOE' }, earlier), ['John Doe'])
})

test('an owner whom the roll calls a trustee is no plain person on a deed', async () => {
  const more = { name: 'ROE RITA B', nameSecondary: 'DECLARATION OF TRUST' }
  assert.deepEqual(people(await portal('county', [{ ...first, buyer: 'ROE RITA B' }], more)), [])
})

test('deed types, and deeds that transferred nothing', async () => {
  const deeds = [
    deed(1, '2020-05-01', { deedDescription: 'QUIT CLAIM DEED' }),
    deed(2, '2019-05-01', { deedDescription: 'EXECUTOR DEED' }),
    deed(3, '2018-05-01', { deedDescription: 'CORRECTION DEED' }),
    deed(4, '2017-05-01', { deedType: 'DELETED' }),
    deed(5, '2016-05-01', { deedDescription: 'DELETED TRANSFER' }),
  ]
  const county = await portal('county', deeds)
  assert.deepEqual(Object.values(county.files).map((x) => x.deed_type).filter(Boolean), ['Quitclaim Deed', 'Personal Representative Deed'])
  const sales = await portal('sales_history', deeds)
  assert.deepEqual(Object.values(sales.files).map((x) => x.ownership_transfer_date).filter(Boolean), ['2020-05-01', '2019-05-01'])
})

const certified = (group, more) => {
  const url = 'https://traviscad.org/wp-content/largefiles/2026%20Certified%20Appraisal%20Export%20Supp%200_07182026.zip'
  const provenance = { source_id: 'certified_2026', member: 'PROP.TXT', selector: 'prop_id=7', lines: [1] }
  const body = {
    prop_id: '000000000007', prop_type_cd: 'R', prop_val_yr: '02026', sup_num: '000000000000',
    situs_num: '100', situs_street_prefx: '', situs_street: 'MAPLE', situs_street_suffix: 'LN', situs_unit: '', situs_city: 'AUSTIN', situs_zip: '78701',
    legal_desc: 'LOT 2 BLK A EXAMPLE OAKS', legal_desc2: '', legal_acreage: '0000000000001000', block: 'A', tract_or_lot: '2',
    land_hstd_val: '000000000000010', land_non_hstd_val: '000000000000000', imprv_hstd_val: '000000000000020', imprv_non_hstd_val: '000000000000000',
    appraised_val: '000000000000030', market_value: '00000000000030', ...more,
  }
  return runHandler('TX/Travis/transforms/' + group + '_roll', { certified: { request: { method: 'GET', url }, provenance, body } },
    { parcel: { parcel_identifier: '7' }, captures: { request_identifier: '7' } })
}

test('the certified roll: a cut unit from one unit of the same building', async () => {
  for (const group of ['county', 'tax']) {
    const unit = async (situs_unit, legal_desc, more) => (await certified(group, { situs_unit, legal_desc, ...more })).files.normalized_address.unit_identifier
    assert.equal(await unit('3-330', 'UNT 3-3304 EXAMPLE CONDOMINIUMS'), '3-3304')
    assert.equal(await unit('3-330', 'UNT 3-3304 BLD 3 EXAMPLE CONDOMINIUMS'), '3-3304')
    assert.equal(await unit('3-330', 'UNT 3-3304 BLD 4 EXAMPLE CONDOMINIUMS'), null)
    assert.equal(await unit('3-330', 'UNT 3-3304 & UNT 3-3305 EXAMPLE CONDOMINIUMS'), null)
    assert.equal(await unit('Q-293', 'UNT 293 BLD Q EXAMPLE CONDOMINIUMS'), 'Q-293')
    assert.equal(await unit('Q-293', 'UNT 293 BLD R EXAMPLE CONDOMINIUMS'), null)
    assert.equal(await unit('Q-293', 'UNT 293 EXAMPLE CONDOMINIUMS'), null)
    assert.equal(await unit('115-V', 'UNT 115 BLD V EXAMPLE CONDOMINIUMS'), '115-V')
    assert.equal(await unit('115-V', 'UNT 115 BLD W EXAMPLE CONDOMINIUMS'), null)
    // Without a street number the parcel is published without the unit.
    assert.equal(await unit('115-V', 'UNT 115 BLD V EXAMPLE CONDOMINIUMS', { situs_num: '' }), null)
    assert.equal(await unit('B 105', 'UNT B105 BLD B EXAMPLE CONDOMINIUMS'), 'B-105')
  }
})

// lot field, block field, legal description: what is published as lot, block and subdivision
const none = [null, null, null]
const lots = [
  ['2', 'A', 'LOT 2 BLK A EXAMPLE OAKS SEC 2', '2', 'A', 'EXAMPLE OAKS SEC 2'],
  ['2A', '', 'LOT 2A OLT 26 DIV B EXAMPLE OAKS', '2A', null, 'EXAMPLE OAKS'],
  ['11', 'AAA', 'LOT 11 BLK AAA EXAMPLE OAKS', '11', 'AAA', 'EXAMPLE OAKS'],
  ['8', 'F', 'EXAMPLE OAKS (SMALL LOT) PHS 2 BLK F LOT 8', '8', 'F', null],
  ['13', '', 'TRT 13 EXAMPLE OAKS', '13', null, null],
  // The subdivision is a name: no survey, alley, outlot, block or measure.
  ['2', 'A', 'LOT 2 BLK A EXAMPLE OAKS (1-D-1)', '2', 'A', 'EXAMPLE OAKS'],
  ['2', 'A', 'LOT 2 BLK A EXAMPLE OAKS PLUS 1/2 ADJ VAC ALLEY', '2', 'A', null],
  ['3', 'I', 'LOT 3 & 10 FT OF ADJ ALLEY BLK I EXAMPLE OAKS', '3', 'I', null],
  ['4', '', 'LOT 4 (.50 AC) EXAMPLE OAKS', '4', null, null],
  ['1', '', 'LOT 1 EXAMPLE OAKS & ABS 2 SUR 17 DOE J ACR 3.319', '1', null, null],
  ['1', '', 'LOT 1 BLOCK 179 ORIGINAL CITY', '1', null, 'ORIGINAL CITY'],
  ['1', '1', 'LOT 1 BLK 1 OLT 4 DIVISION A', '1', '1', null],
  // Several lots, or a part of one.
  ['11-12', '10', 'LOTS 11-12 BLK 10 EXAMPLE OAKS', ...none],
  ['16', '', 'LOT 16 & 17 EXAMPLE OAKS', ...none],
  ['1-10; 27-52', '13', 'LOT 1-10 LOT 27-52 BLK 13 EXAMPLE OAKS', ...none],
  ['5', '', 'W PART OF LOT 5 EXAMPLE OAKS', ...none],
  ['1', '4', 'S 1/2 OF LOT 1 BLK 4 EXAMPLE OAKS', ...none],
  ['12', '4', 'W 50FT LOT 12 BLK 4 EXAMPLE OAKS', ...none],
  ['5', 'A', 'LOT 5 LESS 830 SQ FT BLK A EXAMPLE OAKS', ...none],
  ['17', '', 'LOT 17 * & PT OF ADJ RESERVE EXAMPLE OAKS', ...none],
  // The legal description says something else. The field of a condominium holds the unit and its building.
  ['45', 'I', 'LOT 5 BLK I EXAMPLE OAKS', ...none],
  ['7', 'Z', 'LOT 7 BLK G EXAMPLE OAKS', ...none],
  ['102', 'B', 'UNT 102 BLD B EXAMPLE CONDOMINIUMS PLUS 1.5 % INT IN COM AREA', ...none],
]
test('lot, block and subdivision need one whole lot in the legal description', async () => {
  for (const [lot, block, legal, ...expected] of lots) {
    const shown = ({ files: { location, property } }) => [location.lot, location.block, property.subdivision]
    for (const group of ['county', 'sales_history', 'tax']) {
      const result = await portal(group, [first], { lot, block, legalDescription: legal })
      assert.deepEqual(shown(result), expected, group + ' ' + legal)
      assert.equal(result.files.property.property_legal_description_text, legal)
    }
    for (const group of ['county', 'tax'])
      assert.deepEqual(shown(await certified(group, { tract_or_lot: lot, block, legal_desc: legal })), expected, group + ' roll ' + legal)
  }
})

test('one missing value or impossible day does not cost the parcel its record', async () => {
  const earlier = [{ landValue: null }, { landValue: null, improvementValue: null, marketValue: null, appraisedValue: null }]
  for (const group of ['county', 'tax']) {
    const { files, reason } = await portal(group, [first], {}, earlier)
    assert.ok(files, group + ': ' + reason)
    const values = ({ property_land_amount, property_building_amount, property_market_value_amount, property_assessed_value_amount }) =>
      [property_land_amount, property_building_amount, property_market_value_amount, property_assessed_value_amount]
    assert.deepEqual([files.tax_2026, files.tax_2025].map(values), [[10, 20, 30, 30], [null, 20, 30, 30]])
    assert.equal(files.tax_2024, undefined)
  }
  for (const group of ['county', 'sales_history']) {
    const { files, reason } = await portal(group, [first, deed(2, '0000-00-00'), deed(3, '1970-01-01')])
    assert.ok(files, group + ': ' + reason)
    assert.deepEqual(Object.values(files).map((x) => x.ownership_transfer_date).filter(Boolean), ['2020-05-01', '1970-01-01'])
  }
})
