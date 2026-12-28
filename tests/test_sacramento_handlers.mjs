import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const APN = '00100200300000'
const base = 'https://assessorparcelviewer.saccounty.gov/GISWebService/api/gisapps/parcels/'

// What the source prints of an address that names no clear street.
const local = {
  street_number: null, street_pre_directional_text: null, street_post_directional_text: null, street_name: null, street_suffix_type: null,
  route_number: null, unit_identifier: null, city_name: 'SACRAMENTO', county_name: 'Sacramento', state_code: 'CA', country_code: 'US',
  postal_code: '95814', plus_four_postal_code: null,
}

function parcel(transform, line, { unit = null, structure = 0, year = 2026, ...change } = {}) {
  return runHandler('CA/Sacramento/transforms/' + transform, {
    parcel: {
      request: { method: 'GET', url: base + 'public/' + APN },
      body: {
        APN, SitusAddress1: line, FullAddress: line, SitusAddress2: 'SACRAMENTO, CA 95814', Unit: unit,
        City: 'SACRAMENTO', SitusZip: '95814', GISType: 'Parcels', Lot: '1', TaxRollStatus: 'ACTIVE', LastRollYear: '2026',
        DocumentTypeDescription: 'GRANT DEED', DocumentDate: '2020-01-02T00:00:00', DocumentBook: '20200102', DocumentPage: '10', ...change,
      },
    },
    assessment: {
      request: { method: 'GET', url: base + APN + '/assessmentvaluescurrentyear' },
      body: { ParcelNumber: APN, RollYear: year, Total: 100, Land: 100, Structure: structure, Fixtures: 0, PersonalProperty: 0 },
    },
  })
}

for (const transform of ['county', 'tax', 'sales_history']) {
  test('Sacramento ' + transform + ': Unit 0 means no unit', async () => {
    const plain = await parcel(transform, '100 SAMPLE OAK WAY', { unit: '0', structure: 5 })
    assert.equal(plain.files.normalized_address.street_number, '100')
    assert.equal(plain.files.normalized_address.unit_identifier, null)
    const condo = await parcel(transform, '100 SAMPLE OAK WAY   UNIT 82', { unit: '0' })
    assert.equal(condo.files.normalized_address.unit_identifier, '82')
    const named = await parcel(transform, '100 SAMPLE OAK WAY', { unit: 'PH-A' })
    assert.equal(named.files.normalized_address.unit_identifier, 'PH-A')
  })

  test('Sacramento ' + transform + ': a street without a house number', async () => {
    for (const [line, options] of [[' SAMPLE OAK RD'], ['SAMPLE OAK RD'], [' SAMPLE OAK RD', { structure: 5 }]]) {
      const { files } = await parcel(transform, line, options)
      assert.equal(files.property.property_type, 'LandParcel')
      assert.deepEqual(files.normalized_address, { ...local, street_name: 'SAMPLE OAK', street_suffix_type: 'Rd' })
    }
    assert.equal((await parcel(transform, ' 24TH ST')).files.normalized_address.street_name, '24TH')
    assert.equal((await parcel(transform, ' 100 SAMPLE OAK RD')).files.normalized_address.street_number, '100')
    assert.equal((await parcel(transform, '100 STATE HWY 99', { unit: '0' })).files.normalized_address.street_name, 'STATE HWY 99')
  })

  test('Sacramento ' + transform + ': an address without a clear street keeps its city and ZIP', async () => {
    for (const [line, options] of [
      [null], [' '], [' SAMPLE OAK'], [' RD'], [' 100-110 SAMPLE OAK RD'], [' 100SAMPLE OAK RD'], [' UNKNOWN RD'], [' US HWY'],
      [' LOT5 SAMPLE RD'], [' N 0 SAMPLE RD'], [' N OF LAKE SAMPLE RD'], [' SAMPLE AND OAK RD'], ['100 SAMPLE OAK RD UNIT 3.5', { unit: '0' }],
      ['100 SAMPLE MALL 500', { unit: '0' }], ['100 SAMPLE HWY 500', { unit: '0' }], ['100 - 110 SAMPLE MALL', { unit: '0' }],
      ['100 SAMPLE LN E 2'], ['100 SAMPLE N CIR'], ['100 SAMPLE NE OAK LN'], ['100 E'],
      ['100 SAMPLE OAK WAY   # IRRMTR', { unit: '0' }], ['100 SAMPLE OAK WAY   # IRRMTR', { unit: '131' }],
      [' COLLECTOR B'], ['  NO  NAME'], [' S P R R'], [' SAMPLE CRK'], [' SAMPLE S CANAL'],
    ]) assert.deepEqual((await parcel(transform, line, options)).files?.normalized_address, local, line)
    // One empty field does not contradict the others.
    assert.equal((await parcel(transform, null, { FullAddress: '100 SAMPLE OAK WAY' })).files.normalized_address.street_name, 'SAMPLE OAK')
    assert.equal((await parcel(transform, '100 SAMPLE OAK WAY', { City: null })).files.normalized_address.city_name, null)
    assert.equal((await parcel(transform, 'SAMPLE OAK WAY', { FullAddress: '100 SAMPLE OAK WAY' })).files.normalized_address.street_number, '100')
    for (const change of [{ SitusZip: null, SitusAddress2: 'SACRAMENTO, CA' }, { City: null, SitusAddress2: ', CA 95814' }])
      assert.equal((await parcel(transform, '100 SAMPLE OAK WAY', change)).kind, 'completed')
    assert.equal((await parcel(transform, '100 SAMPLE OAK WAY', { FullAddress: '102 SAMPLE OAK WAY' })).reason, 'CONFLICTING_SITUS_ADDRESS')
    assert.equal((await parcel(transform, '100 SAMPLE OAK WAY', { SitusAddress2: 'SACRAMENTO, CA 95815' })).reason, 'CONFLICTING_LOCALITY')
    assert.equal((await parcel(transform, ' ', { City: null, SitusZip: '00000', SitusAddress2: null })).reason, 'NO_LOCAL_ADDRESS')
    assert.equal((await parcel(transform, ' ', { City: null, SitusZip: null, SitusAddress2: null })).reason, 'NO_LOCAL_ADDRESS')
  })

  test('Sacramento ' + transform + ': the streets named E, N, S and W', async () => {
    for (const [line, ...street] of [['100 E ST', '100', null, 'E'], ['100 W E ST', '100', 'W', 'E'], [' N ST', null, null, 'N']]) {
      const at = (await parcel(transform, line)).files.normalized_address
      assert.deepEqual([at.street_number, at.street_pre_directional_text, at.street_name, at.street_suffix_type], [...street, 'St'], line)
    }
  })

  test('Sacramento ' + transform + ': the short forms on land without a number', async () => {
    for (const [line, ...street] of [
      [' SAMPLE OAK WY', null, 'SAMPLE OAK', 'Way'], ['  5TH AV', null, '5TH', 'Ave'], [' W SAMPLE BL', 'W', 'SAMPLE', 'Blvd'],
      [' SAMPLE CR', null, 'SAMPLE', 'Cir'], [' SAMPLE  PWY', null, 'SAMPLE', 'Pkwy'], [' SAMPLE PW', null, 'SAMPLE', 'Pkwy'],
      [' SAMPLE BYP', null, 'SAMPLE', 'Byp'], [' BROADWAY', null, 'BROADWAY', null], [' INTERSTATE 5', null, 'INTERSTATE 5', null],
      [' U S HIGHWAY 50', null, 'U S HIGHWAY 50', null], [' HWY 160', null, 'HWY 160', null],
    ]) {
      const { files } = await parcel(transform, line, { unit: '0' })
      const at = files?.normalized_address ?? {}
      assert.deepEqual([at.street_number, at.street_pre_directional_text, at.street_name, at.street_suffix_type], [null, ...street], line)
    }
  })

  test('Sacramento ' + transform + ': the unit of the address, not the unit of the condominium plan', async () => {
    for (const [line, unit, expected] of [
      ['100 SAMPLE OAK WAY   # 110', '  A-2', '110'], ['100 SAMPLE OAK WAY   APT L3', '  131', 'L3'],
      ['100 SAMPLE OAK WAY     2', null, '2'], ['100 SAMPLE OAK WAY     4103', ' 4103', '4103'],
    ]) assert.equal((await parcel(transform, line, { unit })).files?.normalized_address.unit_identifier, expected, line)
    assert.equal((await parcel(transform, '100 SAMPLE OAK WAY     2')).files.normalized_address.street_name, 'SAMPLE OAK')
  })

  test('Sacramento ' + transform + ': initials and half numbers', async () => {
    assert.equal((await parcel(transform, '100 SAM S OAK LN')).files?.normalized_address.street_name, 'SAM S OAK')
    assert.equal((await parcel(transform, '308 1/2 SAMPLE ST')).files?.normalized_address.street_number, '308 1/2')
  })

  test('Sacramento ' + transform + ': signs before a unit and a road number', async () => {
    assert.equal((await parcel(transform, '100 SAMPLE OAK WAY   #   12')).files?.normalized_address.unit_identifier, '12')
    assert.equal((await parcel(transform, '100 STATE HWY    99', { unit: '0' })).files?.normalized_address.street_name, 'STATE HWY 99')
  })
}

const services1 = (address, place = ', SACRAMENTO, CA 95814') => runHandler('CA/Sacramento/transforms/permits_services1', {
  permit: {
    request: {
      method: 'GET', multiValueQueryString: { where: ['OBJECTID=1'] },
      url: 'https://services1.arcgis.com/5NARefyPVtAeuJPU/arcgis/rest/services/Permits/FeatureServer/0/query',
    },
    body: { features: [{ attributes: {
      OBJECTID: 1, Application: 'P-1', Parcel_Number: APN, ISSUED_DATE: Date.UTC(2020, 1, 3, 12),
      Address: address + place,
    } }] },
  },
})
const services5 = (transform, layer) => address => runHandler('CA/Sacramento/transforms/' + transform, {
  permit: {
    request: {
      method: 'GET', multiValueQueryString: { where: ['OBJECTID=1'] },
      url: 'https://services5.arcgis.com/54falWtcpty3V47Z/ArcGIS/rest/services/' + layer + '/FeatureServer/0/query',
    },
    body: { features: [{ attributes: {
      OBJECTID: 1, Application: 'P-1', Parcel_No: APN, Rpt_Status: 'Issued', Status_Date: '02/03/2020', ZIP: '95814', Address: address,
    } }] },
  },
})

for (const [name, permit] of Object.entries({
  services1,
  services5: services5('permits_services5', 'BldgPermitIssued_Archive'),
  services5_current: services5('permits_services5_current', 'BldgPermitIssued_CurrentYear'),
})) {
  test('Sacramento permits ' + name + ': reads the unit forms of the source', async () => {
    for (const [line, unit] of [
      ['100 SAMPLE OAK WAY, APT# 32', '32'], ['100 SAMPLE OAK WAY, UNIT# 19-24', '19-24'], ['100 SAMPLE OAK WAY, STE# B', 'B'],
      ['100 SAMPLE OAK WAY, BLDG# 6', 'BLDG 6'], ['100 SAMPLE OAK WAY, LOT# 42', null],
      ['100 SAMPLE OAK WAY 25101', '25101'], ['100 R ST 7', '7'], ['100 E ST 8', '8'], ['100 E ST', null],
      ['100 SAMPLE OAK WAY, APT# 4,5,6', '4,5,6'], ['100 SAMPLE OAK WAY, APT# 101/201', '101/201'], ['100 SAMPLE OAK WAY, UNIT# 0', null],
    ]) {
      const { files } = await permit(line)
      assert.equal(files?.normalized_address.unit_identifier, unit, line)
      assert.equal(files.normalized_address.street_number, '100', line)
      assert.match(files.normalized_address.street_name, /^(?:SAMPLE OAK|R|E)$/, line)
    }
    const city_name = name === 'services1' ? 'SACRAMENTO' : null // the other two print no city
    for (const line of [
      '100 SAMPLE OAK WAY, BLDG#', '100 SAMPLE OAK WAY, BLDG# 14 UNITS', 'SAMPLE OAK', 'US HWY', 'UNKNOWN', '100 - 110 SAMPLE MALL, UNIT# 19',
      '100 SAMPLE OAK WAY, APT# 4, 200 OTHER ST', '100 SAMPLE OAK WAY, APT# 4, FOLSOM', '100 COUNTY RD 19', '100 AVE 26', '100 SAMPLE OAK WAY 95815', '100 SAMPLE OAK WAY 958151234',
    ]) assert.deepEqual((await permit(line)).files?.normalized_address, { ...local, city_name }, line)
    for (const line of ['E ST', 'SAMPLE OAK WAY']) assert.equal((await permit(line)).files.normalized_address.street_number, null)
    assert.equal((await permit('E ST')).files.normalized_address.street_name, 'E')
    assert.equal((await permit('100 1/2 SAMPLE OAK WAY')).files.normalized_address.street_number, '100 1/2')
  })
}

test('Sacramento permits services1: an address without a city or ZIP', async () => {
  const sample = { ...local, street_number: '100', street_name: 'SAMPLE OAK', street_suffix_type: 'Way' }
  for (const [place, city_name, postal_code] of [
    ['', null, null], [', CA', null, null], [', SACRAMENTO, CA', 'SACRAMENTO', null], [', SACRAMENTO, CA 0', 'SACRAMENTO', null], [', SACRAMENTO, CA N/A', 'SACRAMENTO', null], [', CARMICHAEL, CA 95608', 'CARMICHAEL', '95608'], [', N HIGHLANDS, CA 95660', 'N HIGHLANDS', '95660'],
  ]) assert.deepEqual((await services1('100 Sample Oak WAY', place)).files?.normalized_address, { ...sample, city_name, postal_code }, place)
  assert.deepEqual((await services1('100 Sample Oak WAY', ', UNIT A, CA')).files.normalized_address, { ...sample, unit_identifier: 'A', city_name: null, postal_code: null })
  for (const unit of ['4,5,6', '4,5,B', '19'])
    assert.equal((await services1('100 SAMPLE OAK WAY, APT# ' + unit, ', CA 95814')).files.normalized_address.unit_identifier, unit)
  assert.equal((await services1('', '')).reason, 'MISSING_SITUS_ADDRESS')
  assert.equal((await services1('UNKNOWN', '')).reason, 'NO_LOCAL_ADDRESS')
})
