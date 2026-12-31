import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const LAYERS = 'https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/ArcGIS/rest/services/'
const get = (url, query) => ({ method: 'GET', url, multiValueQueryString: query })

// An invented permit for 100 S Sample St.
const ID = '2023-RESCON-0000001'
const PERMIT = {
  PERMIT_NUM: ID, DATE_ISSUED: Date.UTC(2023, 5, 1), DATE_RECEIVED: Date.UTC(2023, 4, 1), FINAL_DATE: null, CANCEL: null, CLASS: 'REPAIR/REPLACE',
  ADDRESS: '100 S SAMPLE ST', ADDRESS_NUMBER: 100, ADDRESS_STREETDIR: 'S', ADDRESS_STREETNAME: 'SAMPLE', ADDRESS_STREETTYPE: 'ST',
  ADDRESS_UNITTYPE: '', ADDRESS_UNIT: '', LOCATION: null, PERMIT_FEE: 100, CONTRACTOR_NAME: null, SCHEDNUM: '0123456789012',
}
const permit = change => runHandler('CO/Denver/transforms/property_improvement_services1_property_improvement', {
  permit: {
    request: get(LAYERS + 'ODC_DEV_RESIDENTIALCONSTPERMIT_P/FeatureServer/316/query', { where: ["PERMIT_NUM='" + ID + "' AND DATE_ISSUED = DATE '2023-06-01'"], outFields: ['*'] }),
    body: { features: [{ attributes: { ...PERMIT, ...change } }] },
  },
}, { captures: { request_identifier: ID } })
const place = (ADDRESS, dir, name, type, unitType = '', unit = '', LOCATION = null) => permit({
  ADDRESS, ADDRESS_STREETDIR: dir, ADDRESS_STREETNAME: name, ADDRESS_STREETTYPE: type, ADDRESS_UNITTYPE: unitType, ADDRESS_UNIT: unit, LOCATION,
})
const parts = ({ files: { normalized_address: a } }) =>
  [a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier]

test('Denver permits: a direction or street type typed twice is read once', async () => {
  for (const [args, expected] of [
    [['100 S SAMPLE ST', 'S', 'SAMPLE', 'ST'], ['S', 'SAMPLE', 'St', null]],
    [['100 S S SAMPLE ST', 'S', 'S SAMPLE', 'ST'], ['S', 'SAMPLE', 'St', null]],
    [['100 S S SAMPLE ST ST', 'S', 'S SAMPLE ST', 'ST'], ['S', 'SAMPLE', 'St', null]],
    [['100 S S. Sample St. ST', ' S', ' S. Sample St.', ' ST'], ['S', 'SAMPLE', 'St', null]],
    [['100 E E. 17th Avenue AVE', 'E', 'E. 17th Avenue', 'AVE'], ['E', '17TH', 'Ave', null]],
    [['100 E E Old Sample Rd RD', 'E', 'E Old Sample Rd', 'RD'], ['E', 'OLD SAMPLE', 'Rd', null]],
    [['100 S S SAMPLE BLVD BLVD 6-K', 'S', 'S SAMPLE BLVD', 'BLVD', '', '6-K'], ['S', 'SAMPLE', 'Blvd', '6-K']],
    [['100 S SAMPLE ST ST', 'S', 'SAMPLE ST', 'ST'], ['S', 'SAMPLE', 'St', null]],
    [['100 S South Sample ST', 'S', 'South Sample', 'ST'], ['S', 'SAMPLE', 'St', null]],
    [['100 S S SAMPLE AV AVE', 'S', 'S SAMPLE AV', 'AVE'], ['S', 'SAMPLE', 'Ave', null]],
    [['100 S S SAMPLE TERRACE TER', 'S', 'S SAMPLE TERRACE', 'TER'], ['S', 'SAMPLE', 'Ter', null]],
    // The county's own line leaves out the second type.
    [['100 N Sample DR', 'N', 'Sample Drive', 'DR'], ['N', 'SAMPLE', 'Dr', null]],
    [['100 N Sample ST', ' N', ' Sample Street', ' ST'], ['N', 'SAMPLE', 'St', null]],
    [['100 E 1st AVE', ' E', ' 1st ave', ' AVE'], ['E', '1ST', 'Ave', null]],
    [['100 E E 26th AVE', ' E', ' E 26th Ave', ' AVE'], ['E', '26TH', 'Ave', null]],
    [['100 S South Sample ST', ' S', ' South Sample Street', ' ST'], ['S', 'SAMPLE', 'St', null]],
    [['100 N St Sample ST', ' N', ' St Sample Street', ' ST'], ['N', 'ST SAMPLE', 'St', null]],
    [['100 Sample CT', '', ' Sample ct', ' CT'], [null, 'SAMPLE', 'Ct', null]],
  ]) assert.deepEqual(parts(await place(...args)), expected, args[0])
})

test('Denver permits: a direction and type that are only in the name come from there', async () => {
  const run = await place('100 S Sample Parkway', '', ' S Sample Parkway', '')
  assert.deepEqual(parts(run), ['S', 'SAMPLE', 'Pkwy', null])
  const from = field => run.mapped.filter(m => m.entity === 'normalized_address' && m.field === field).map(m => m.selector.at(-1))
  for (const field of ['street_pre_directional_text', 'street_name', 'street_suffix_type']) assert.deepEqual(from(field), ['ADDRESS_STREETNAME'])
  assert.deepEqual(parts(await place('100 N Sample', '', ' N Sample', '')), ['N', 'SAMPLE', null, null])
  const usual = (await place('100 S S SAMPLE ST', 'S', 'S SAMPLE', 'ST')).mapped
  for (const [field, key] of [['street_pre_directional_text', 'ADDRESS_STREETDIR'], ['street_suffix_type', 'ADDRESS_STREETTYPE']])
    assert.deepEqual(usual.filter(m => m.field === field).map(m => m.selector.at(-1)), [key])
})

test('Denver permits: names that are fine stay as they are', async () => {
  for (const [args, expected] of [
    [['100 S SAMPLE PARK ST', 'S', 'SAMPLE PARK', 'ST'], ['S', 'SAMPLE PARK', 'St', null]],
    [['100 N CIRCLE DRIVE DR', 'N', 'CIRCLE DRIVE', 'DR'], ['N', 'CIRCLE', 'Dr', null]],
    [['100 W SAMPLE TRAIL DR DR', 'W', 'SAMPLE TRAIL DR', 'DR'], ['W', 'SAMPLE TRAIL', 'Dr', null]],
    [['100 S GAR WAY WAY', 'S', 'GAR WAY', 'WAY'], ['S', 'GAR', 'Way', null]],
    [['100 E 6TH AVENUE PKWY PKWY', 'E', '6TH AVENUE PKWY', 'PKWY'], ['E', '6TH AVENUE', 'Pkwy', null]],
    [['100 E COURT PL PL', 'E', 'COURT PL', 'PL'], ['E', 'COURT', 'Pl', null]],
    [['100 E 6TH AVE PKWY PKWY', 'E', '6TH AVE PKWY', 'PKWY'], ['E', '6TH AVE', 'Pkwy', null]],
    [['100 S SAMPLE CRES', 'S', 'SAMPLE', 'CRES'], ['S', 'SAMPLE', 'Cres', null]],
    [['100 SAMPLE WAY', '', 'SAMPLE WAY', ''], [null, 'SAMPLE WAY', null, null]],
    [['100 E NORTH SAMPLE AVE', 'E', 'NORTH SAMPLE', 'AVE'], ['E', 'NORTH SAMPLE', 'Ave', null]],
    [['100 Sample ST #30 APT', '', ' Sample', ' ST', ' APT', ' #30', '100/3rd flr/#30'], [null, 'SAMPLE', 'St', '#30']],
  ]) assert.deepEqual(parts(await place(...args)), expected, args[0])
})

test('Denver permits: an address that contradicts itself is refused', async () => {
  for (const args of [
    ['100 S N SAMPLE ST', 'S', 'N SAMPLE', 'ST'],
    ['100 S S SAMPLE STREET CT', 'S', 'S SAMPLE STREET', 'CT'],
    ['100 E SAMPLE AVE BLDG 20', '', 'E SAMPLE AVE BLDG 20', ''],
    ['100 S Sample Way Apprx', '', 'S Sample Way Apprx', ''],
    ['100 S SAMPLE W', '', 'S SAMPLE W', ''],
    ['100 S SAMPLE NE', '', 'S SAMPLE NE', ''],
    ['100 S SAMPLE ST ANNEX', '', 'S SAMPLE ST ANNEX', ''],
    ['100 S SAMPLE BLDG', '', 'S SAMPLE BLDG', ''],
    ['100 S SAMPLE APPRX', '', 'S SAMPLE APPRX', ''],
    ['100 N Sample AVE', 'N', 'Sample Street', 'AVE'],
    ['100 S OTHER ST', 'S', 'SAMPLE', 'ST'],
    ['100 N Sample ST #30', 'N', 'Sample', 'ST', '', '#30', '100/#31'],
    ['100 N Sample ST', 'N', 'Sample', 'ST', '', '', '100/#30'],
    ['100 N SAMPLE ST GAR', 'N', 'SAMPLE', 'ST', 'GAR'],
    ['100 E 59 PL', 'E', '59', 'PL'],
    ['100 E E 59 PL', 'E', 'E 59', 'PL'],
    ['100 E 59 PL', '', 'E 59', 'PL'],
    ['100 E 59 PL', 'E', '59 Place', 'PL'],
    ['100 S UNKNOWN ST', '', 'S UNKNOWN', 'ST'],
    ['100 N Unknown ST', 'N', 'Unknown Street', 'ST'],
    ['100 S NO ADDRESS', '', 'S NO ADDRESS', ''],
    ['100 N UNKNOWN ST', 'N', 'UNKNOWN', 'ST'],
    ['100 N SAMPLE ST UNKNOWN', 'N', 'SAMPLE', 'ST', '', 'UNKNOWN'],
    ['100 E ST', '', 'E ST', ''],
    ['100 S SAMPLE STREET CT', '', 'S SAMPLE STREET CT', ''],
    ['100 S SAMPLE STREET ST', '', 'S SAMPLE STREET ST', ''],
    ['100 S SAMPLE STREET ST ST', 'S', 'SAMPLE STREET ST', 'ST'],
    ['100 S STREET ST', '', 'S STREET ST', ''],
    ['100 S CIRCLE CIR', '', 'S CIRCLE CIR', ''],
    ['100 S CIRCLE', '', 'S CIRCLE', ''],
    ['100 S 17TH 200', '', 'S 17TH 200', ''],
    ['100 S SAMPLE LOT 5A', '', 'S SAMPLE LOT 5A', ''],
    ['100 S SAMPLE GAR', '', 'S SAMPLE GAR', ''],
    ['100 S UNKNOWN TRAIL DR', '', 'S UNKNOWN TRAIL DR', ''],
    ['100 S SAMPLE ST ANNEX ST', '', 'S SAMPLE ST ANNEX ST', ''],
    ['100 S SAMPLE STREET ANNEX', '', 'S SAMPLE STREET ANNEX', ''],
    ['100 S South ST', 'S', 'South Street', 'ST'],
    ['100 S SAMPLE SUITE B', '', 'S SAMPLE SUITE B', ''],
    ['100 S SAMPLE #20', '', 'S SAMPLE #20', ''],
    ['100 S SAMPLE REAR', '', 'S SAMPLE REAR', ''],
    ['100 S SAMPLE TER ST', '', 'S SAMPLE TER', 'ST'],
    ['100 E 6TH AVE ST ST', 'E', '6TH AVE ST', 'ST'],
  ]) await assert.rejects(place(...args), /Invalid or conflicting permit address/, args[0])
})

test('Denver permits: a space after the unit mark is not another unit', async () => {
  assert.equal(parts(await place('100 N Sample ST # 30', 'N', 'Sample', 'ST', '', '# 30', '100/#30')).at(-1), '# 30')
})

test('Denver permits: money given back is not a fee', async () => {
  const fee = async PERMIT_FEE => {
    const { files, mapped } = await permit({ PERMIT_FEE })
    return [files.property_improvement.fee, mapped.filter(m => m.field === 'fee').length]
  }
  assert.deepEqual(await fee(100), [100, 1])
  assert.deepEqual(await fee(0), [0, 1])
  for (const none of [-0.5, -100, null]) assert.deepEqual(await fee(none), [undefined, 0])
})

const PIN = '0123456789012'
const LAYER = LAYERS + 'ODC_PROP_PARCELS_A/FeatureServer/245'
// An invented home on W Sample Ave.
const PARCEL = {
  SCHEDNUM: PIN, MAPNUM: '01234', BLKNUM: '56', PARCELNUM: '789', APPENDAGE: '012', D_CLASS_CN: 'RESIDENTIAL-ROWHOUSE', TOT_UNITS: 1,
  SITUS_ADDRESS_LINE1: '100 W SAMPLE AV', SITUS_ADDR_NBR: '100', SITUS_STR_NAME_PRE_DIR: 'W', SITUS_STR_NAME: 'SAMPLE', SITUS_STR_NAME_POST_TYPE: 'AV',
  SITUS_CITY: 'DENVER', SITUS_STATE: 'CO', SITUS_ZIP: '80200-1234', LEGAL_DESC: 'L 1 BLK 2 SAMPLE ESTATES', RES_ORIG_YEAR_BUILT: 2001, LAND_AREA: 1000, RES_ABOVE_GRADE_AREA: 1200,
  APPRAISED_LAND_VALUE: 100000, APPRAISED_IMP_VALUE: 300000, APPRAISED_TOTAL_VALUE: 400000,
  ASSESSED_LAND_VALUE_LOCAL: 6120, ASSESSED_BLDG_VALUE_LOCAL: 18360, ASSESSED_TOTAL_VALUE_LOCAL: 24480, EXEMPT_AMT_LOCAL: 0, TAXABLE_AMT_LOCAL: 24480,
  ASSESSED_LAND_VALUE_SCH: 7050, ASSESSED_BLDG_VALUE_SCH: 21150, ASSESSED_TOTAL_VALUE_SCH: 28200, EXEMPT_AMT_SCH: 0, TAXABLE_AMT_SCH: 28200,
  SALE_DATE: Date.UTC(2020, 0, 2), SALE_MONTHDAY: '0102', SALE_YEAR: '2020', SALE_PRICE: 350000, RECEPTION_NUM: '2020000001', ASAL_INSTR: 'WD',
}
const parcel = (group, change) => runHandler('CO/Denver/transforms/' + group, {
  parcel: { request: get(LAYER + '/query', { where: ["SCHEDNUM='" + PIN + "'"], outFields: ['*'], returnGeometry: ['true'], outSR: ['4326'], f: ['json'] }),
    body: { spatialReference: { wkid: 4326 }, features: [{ attributes: { ...PARCEL, ...change }, geometry: { rings: [[[-105, 39], [-105, 39.001], [-104.999, 39.001], [-104.999, 39], [-105, 39]]] } }] } },
  receptions: { request: get(LAYER + '/query', { where: ["RECEPTION_NUM='2020000001'"], returnCountOnly: ['true'], f: ['json'] }), body: { count: 1 } },
  publication: { request: get(LAYER, { f: ['json'] }), body: { id: 245, editingInfo: { dataLastEditDate: Date.UTC(2026, 5, 1) } } },
})

for (const group of ['county_services1', 'sales_history_services1', 'tax_services1'])
  test('Denver ' + group + ': AV is an avenue', async () => {
    const type = async change => (await parcel(group, change)).files.normalized_address.street_suffix_type
    assert.equal(await type(), 'Ave')
    assert.equal(await type({ SITUS_ADDRESS_LINE1: '100 W SAMPLE AVE', SITUS_STR_NAME_POST_TYPE: 'AVE' }), 'Ave')
    assert.equal(await type({ SITUS_ADDRESS_LINE1: '100 W SAMPLE BLVD', SITUS_STR_NAME_POST_TYPE: 'BLVD' }), 'Blvd')
  })

test('Denver County: spaces and suffixes after the first name', async () => {
  const owner = async OWNER_NAME => {
    const { person } = (await parcel('county_services1', { OWNER_NAME })).files
    return person && [person.last_name, person.first_name, person.middle_name, person.suffix_name]
  }
  assert.deepEqual(await owner('SAMPLE,JANE'), ['Sample', 'Jane', null, null])
  assert.deepEqual(await owner('SAMPLE,JANE Q'), ['Sample', 'Jane', 'Q', null])
  assert.deepEqual(await owner('SAMPLE,JANE  Q'), ['Sample', 'Jane', 'Q', null])
  assert.deepEqual(await owner('SAMPLE,JANE JR'), ['Sample', 'Jane', null, 'Jr.'])
  assert.deepEqual(await owner('SAMPLE,JANE Q SR'), ['Sample', 'Jane', 'Q', 'Sr.'])
  assert.deepEqual(await owner('SAMPLE,JANE  JR'), ['Sample', 'Jane', null, 'Jr.'])
  assert.deepEqual(await owner('SAMPLE JR,JOHN'), ['Sample', 'John', null, 'Jr.'])
  assert.deepEqual(await owner('SAMPLE,JANE JR Q'), ['Sample', 'Jane', 'Q', 'Jr.'])
  for (const other of ['SAMPLE,JANE  ET  AL', 'SAMPLE,JANE TRS', 'SAMPLE,JANE TTEE', 'SAMPLE,JANE ETAL', 'SAMPLE,JR JANE', 'SAMPLE JR TEST,JOHN', 'SAMPLE JR,JOHN III', 'JR,JOHN', 'JOHN SAMPLE']) assert.equal(await owner(other), undefined, other)
  assert.deepEqual(await owner('SAMPLE,JANE  ANNA IV'), ['Sample', 'Jane', 'Anna', 'IV'])
})
