// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const PARTS = ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type', 'street_post_directional_text', 'unit_identifier']
const parts = ({ files }) => PARTS.map((k) => files.normalized_address[k])
const NOTHING = [null, null, null, null, null, null]
const service = 'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/'

const id = '9990000001'
function parcel(group, more, mainMore = {}) {
  const address = more.PropertyAddress ?? '12 MAPLE DR'
  const [, number, street] = /^(?:(\d+)[^ ]* +)?([^,]*)/.exec(address)
  const p = {
    TAXMAPID: id, ParcelID: id, AprAccNum: 7, LegalDescription: 'LOT 5', LandUseDesc: 'RESIDENTIAL VACANT', LotNumber: '5', ...more, PropertyAddress: address,
  }
  const main = { PropertyID: 7, ParcelID: id, FormattedAddress: address, LocationStartNumber: number ? Number(number) : null, StreetName: street.trim(), ...mainMore }
  const rows = { PropMain: [main], DeedHistory: [{ propertyid: 7, OBJECTID: 1, SaleDate: 1652832000000, SalePrice: 10, Book: '1', Page: '2' }] }
  const captures = {}
  for (const table of ['Parcels', 'PropMain', 'Ownership', 'Land', 'Buildings', 'BuildingSketchArea', 'Sfyi', 'DeedHistory']) {
    const parcels = table === 'Parcels'
    const field = parcels ? 'AprAccNum' : { DeedHistory: 'propertyid', BuildingSketchArea: 'Propertyid' }[table] ?? 'PropertyID'
    captures[table.toLowerCase()] = {
      request: {
        method: 'GET', url: service + (parcels ? table : 'Patriot_YCGIS_' + table) + '/FeatureServer/0/query',
        multiValueQueryString: { where: [field + ' > 0'], outFields: ['*'], orderByFields: [field + ' ASC,OBJECTID ASC'] },
      },
      body: { features: parcels ? [{ attributes: p, geometry: { rings: [[[1, 2]], [[3, 4]]] } }] : (rows[table] ?? []).map((attributes) => ({ attributes })) },
    }
  }
  return runHandler('SC/York/transforms/' + group + '_services1', captures, { parcel: { parcel_identifier: id }, captures: { request_identifier: id } })
}

for (const group of ['county', 'sales_history']) {
  test(group + ': a parcel without a street keeps its record', async () => {
    assert.deepEqual(parts(await parcel(group, {})), ['12', null, 'MAPLE', 'Dr', null, null])
    for (const PropertyAddress of ['UNKNOWN ', '', 'MAPLE RD 5 OAK RD 7'])
      assert.deepEqual(parts(await parcel(group, { PropertyAddress })), NOTHING, PropertyAddress)
    assert.deepEqual(parts(await parcel(group, { PropertyAddress: '12 UNKNOWN ' })), ['12', null, null, null, null, null])
  })

  test(group + ': small typing errors do not hide the street', async () => {
    for (const [PropertyAddress, mainMore, ...expected] of [
      ['12` MAPLE AVE', {}, '12', null, 'MAPLE', 'Ave', null, null],
      ['A C LN ', {}, null, null, 'A C', 'Ln', null, null],
      ['12 E E MAPLE ST, Unit 406', { StreetName: 'E MAPLE ST' }, '12', 'E', 'MAPLE', 'St', null, '406'],
      ['12 MAPLE ST , Unit 1/2', {}, '12', null, 'MAPLE', 'St', null, '1/2'],
    ])
      assert.deepEqual(parts(await parcel(group, { PropertyAddress }, mainMore)), expected, PropertyAddress)
  })

  test(group + ': the unit is the one of the address, the unit of the plan only fills a gap', async () => {
    for (const [PropertyAddress, LegalDescription, unit] of [
      ['12 MAPLE DR, Unit 102', 'UNIT 1 BLDG G MAPLE EST', '102'],
      ['12 MAPLE DR, Unit A', 'UNIT B BLDG 8', 'A'],
      ['12 MAPLE DR', 'UNIT 7 MAPLE EST', '7'],
    ])
      assert.equal(parts(await parcel(group, { PropertyAddress, LegalDescription })).at(-1), unit, PropertyAddress)
  })

  test(group + ': the row of another parcel is refused', async () => {
    assert.equal((await parcel(group, { ParcelID: '9990000002' })).kind, 'reject')
  })
}
test('county: the assessor account of another parcel is refused', async () => {
  assert.equal((await parcel('county', {}, { ParcelID: '9990000002' })).kind, 'reject')
})

function permit(RoadLocation, more) {
  const attributes = {
    OBJECTID: 5, PermitNumber: '06-001', DateApproved: Date.UTC(2006, 2, 3), STATUS: 'APPROVED', RoadLocation, TaxmapIDVerified: id,
    DateReceived: null, FinGradPermit: null, FeeDue: null, ...more,
  }
  return runHandler('SC/York/transforms/property_improvement_services1_property_improvement', {
    permit: {
      request: {
        method: 'GET', url: service + 'Stormwater%20Permits/FeatureServer/0/query',
        multiValueQueryString: { where: ["OBJECTID=5 AND DateApproved >= DATE '2006-03-03' AND DateApproved < DATE '2006-03-04'"] },
      },
      body: { features: [{ attributes }] },
    },
  })
}

test('permits: several roads, or none, are no address', async () => {
  for (const location of [
    null, 'None', 'MAPLE LN & OAK LN', 'MAPLE LN, OAK CT', 'HWY 55 AND OAK RD', 'MAPLE DR (12), OAK DR (14, 16)', 'HWY 1 / 2 (4968)', 'MAPLE DOWNS', 'I-77',
    'NE CORNER OF MAPLE DRIVE & OAK COURT', 'MAPLE HWY. (OAK RD. TO ELM RD.) ELM RD. (MAPLE HWY TO DR OAK)', 'EAST MAPLE, ROCK HILL (1320)', '5710000197',
  ]) {
    const record = await permit(location)
    assert.deepEqual(parts(record), NOTHING, location)
    assert.equal(record.files.property_improvement.permit_number, '06-001')
    assert.equal(record.files.parcel.parcel_identifier, id)
  }
})

test('permits: one road with a remark or a list of houses is that road', async () => {
  for (const [location, ...expected] of [
    ['MAPLE DR. (12)', '12', null, 'MAPLE', 'Dr', null, null],
    ['MAPLE DR (12 )', '12', null, 'MAPLE', 'Dr', null, null],
    ['MAPLE TRAIL (12', '12', null, 'MAPLE', 'Trl', null, null],
    ['MAPLE CT (12) **SEE NOTES**', '12', null, 'MAPLE', 'Ct', null, null],
    ['12 MAPLE MILL HWY. (HWY 274)', '12', null, 'MAPLE MILL', 'Hwy', null, null],
    ['MAPLE HIGHWAY (SC 49)', null, null, 'MAPLE', 'Hwy', null, null],
    ['HWY 321 (OAK ST - OLD ELM RD.)', null, null, 'HIGHWAY 321', null, null, null],
    ['MAPLE DR (BETWEEN 1427 & 1435)', null, null, 'MAPLE', 'Dr', null, null],
    ['MAPLE RD (12, 14, 16, & 18)', null, null, 'MAPLE', 'Rd', null, null],
    ['MAPLE CT (720/728)', null, null, 'MAPLE', 'Ct', null, null],
    ['12, 14 MAPLE STREET', null, null, 'MAPLE', 'St', null, null],
    ['12 & 14 Mt. Maple Rd', null, null, 'MT MAPLE', 'Rd', null, null],
    ['HIGHWAY 160, 1816', '1816', null, 'HIGHWAY 160', null, null, null],
  ])
    assert.deepEqual(parts(await permit(location)), expected, location)
})

test('permits: another approval is refused', async () => {
  assert.equal((await permit('MAPLE DR (12)', { OBJECTID: 6 })).reason, 'STORMWATER_APPROVAL_MISMATCH')
})

// Newest bill first, as the site lists them.
function taxes(descriptions, change = (html) => html) {
  const url = 'https://www.secured-server.biz/made-up'
  const records = descriptions.map((propertyDescription, i) => ({ recordType: 'Property', receiptNumber: 'R' + i, taxYear: String(2026 - i), propertyDescription }))
  const captures = {
    search1: {
      request: {
        method: 'POST', url,
        body: 'command=SEARCH_TAX_RECORDS&searchQuery=' + id + '&page=1&pageSize=20&sortColumn=taxYear&sortDirection=DESC&yearFilter=All&typeFilter=All&statusFilter=All',
      },
      body: { success: true, totalRecords: records.length, totalPages: 1, currentPage: 1, records },
    },
  }
  records.forEach((r, i) => {
    const fields = {
      parcelNumber: '999-00-00-001', receiptNumber: r.receiptNumber, taxYear: r.taxYear, recordType: 'Property', assessedValue: '$1,000.00',
      baseTaxes: '$100.00', baseCredits: '-$10.00', propertyDescription: r.propertyDescription,
    }
    captures['bill' + (i + 1)] = {
      request: { method: 'POST', url, body: 'command=VIEW_PAGE&receiptNumber=' + r.receiptNumber },
      body: change(Object.entries(fields).map(([k, v]) => `<span id="${k}">${v}</span>`).join('')),
    }
  })
  return runHandler('SC/York/transforms/tax_secured_server', captures)
}

test('tax: a description of land is no address, and hides none', async () => {
  const record = await taxes(['4.9 ACRES LESS TRACTS 1 & 2', 'MAPLE RD', '12 MAPLE RD'])
  assert.deepEqual(parts(record), ['12', null, 'MAPLE', 'Rd', null, null])
  assert.ok(record.links.includes('normalized_address > source_http_request_bill3'))
  assert.equal(record.files.tax_1.yearly_tax_amount, 90)
})

test('tax: bills without an address keep their record', async () => {
  for (const description of ['4.9 ACRES', 'LOT 5', '', '12 MAPLE RD 5 OAK RD'])
    assert.deepEqual(parts(await taxes([description])), NOTHING, description)
})

test('tax: the newest bill says which address the parcel has', async () => {
  const record = await taxes(['LOT 5', '14 OAK ST', '12 MAPLE RD', '14 OAK ST'])
  assert.deepEqual(parts(record), ['14', null, 'OAK', 'St', null, null])
  assert.deepEqual(record.links.filter((l) => l.startsWith('normalized_address >')),
    ['normalized_address > source_http_request_bill2', 'normalized_address > source_http_request_bill4'])
  assert.equal(record.files.location.lot, '5')
  assert.equal((await taxes(['LOT 5', 'LOT 6'])).files.location.lot, null)
})

test('tax: the bill of another parcel or year is refused', async () => {
  for (const [from, to] of [['999-00-00-001', '999-00-00-002'], ['>2026<', '>2025<']])
    assert.equal((await taxes(['12 MAPLE RD'], (html) => html.replace(from, to))).reason, 'INVALID_SOURCE_EVIDENCE')
})
