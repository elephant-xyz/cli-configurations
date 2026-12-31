import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const APN = '00100200300000'
const base = 'https://assessorparcelviewer.saccounty.gov/GISWebService/api/gisapps/parcels/'

function parcel(transform, line, { unit = null, structure = 0, year = 2026 } = {}) {
  return runHandler('CA/Sacramento/transforms/' + transform, {
    parcel: {
      request: { method: 'GET', url: base + 'public/' + APN },
      body: {
        APN, SitusAddress1: line, FullAddress: line, SitusAddress2: 'SACRAMENTO, CA 95814', Unit: unit,
        City: 'SACRAMENTO', SitusZip: '95814', GISType: 'Parcels', Lot: '1', TaxRollStatus: 'ACTIVE', LastRollYear: '2026',
        DocumentTypeDescription: 'GRANT DEED', DocumentDate: '2020-01-02T00:00:00', DocumentBook: '20200102', DocumentPage: '10',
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

  test('Sacramento ' + transform + ': only land without a building may lack a house number', async () => {
    const land = await parcel(transform, ' SAMPLE OAK RD')
    assert.equal(land.files.property.property_type, 'LandParcel')
    assert.equal(land.files.normalized_address.street_number, null)
    assert.equal(land.files.normalized_address.street_name, 'SAMPLE OAK')
    // The assessment only shows that the land is vacant; no address value is read from it.
    assert.ok(!land.links.includes('normalized_address > source_http_request_assessment'))
    assert.equal((await parcel(transform, ' 24TH ST')).files.normalized_address.street_name, '24TH')
    assert.equal((await parcel(transform, ' 100 SAMPLE OAK RD')).files.normalized_address.street_number, '100')
    assert.equal((await parcel(transform, '100 STATE HWY 99', { unit: '0' })).files.normalized_address.street_name, 'STATE HWY 99')
    for (const [line, options] of [
      [' SAMPLE OAK RD', { structure: 5 }], [' SAMPLE OAK RD', { structure: null }], ['SAMPLE OAK RD', {}],
      [' SAMPLE OAK', {}], [' RD', {}], [' 100-110 SAMPLE OAK RD', {}], [' 100SAMPLE OAK RD', {}], [' UNKNOWN RD', {}],
      [' US HWY', {}], [' LOT5 SAMPLE RD', {}], [' N 0 SAMPLE RD', {}], [' N OF LAKE SAMPLE RD', {}], [' SAMPLE AND OAK RD', {}],
      [' SAMPLE OAK RD', { year: 2025 }], ['100 SAMPLE OAK RD UNIT 3.5', { unit: '0' }], ['100 SAMPLE MALL 500', { unit: '0' }],
      ['100 SAMPLE HWY 500', { unit: '0' }], ['100 - 110 SAMPLE MALL', { unit: '0' }],
    ]) assert.equal((await parcel(transform, line, options)).kind, 'reject', line)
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
    for (const line of [' COLLECTOR B', '  NO  NAME', ' S P R R', ' E ST', ' SAMPLE CRK', ' SAMPLE S CANAL'])
      assert.equal((await parcel(transform, line)).kind, 'reject', line)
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
    // the lexicon refuses E, N, S and W as the name of a street
    for (const line of ['100 SAMPLE LN E 2', '100 E ST', '100 W E ST', '100 SAMPLE N CIR', '100 SAMPLE NE OAK LN'])
      assert.equal((await parcel(transform, line)).reason, 'AMBIGUOUS_STREET_NAME', line)
  })

  test('Sacramento ' + transform + ': unclear units stay rejected', async () => {
    assert.equal((await parcel(transform, '100 SAMPLE OAK WAY   # IRRMTR', { unit: '0' })).kind, 'reject')
    assert.equal((await parcel(transform, '100 SAMPLE OAK WAY   # IRRMTR', { unit: '131' })).kind, 'reject')
    assert.equal((await parcel(transform, '100 SAMPLE OAK WAY   #   12')).files?.normalized_address.unit_identifier, '12')
    assert.equal((await parcel(transform, '100 STATE HWY    99', { unit: '0' })).files?.normalized_address.street_name, 'STATE HWY 99')
  })
}

const services1 = address => runHandler('CA/Sacramento/transforms/permits_services1', {
  permit: {
    request: {
      method: 'GET', multiValueQueryString: { where: ['OBJECTID=1'] },
      url: 'https://services1.arcgis.com/5NARefyPVtAeuJPU/arcgis/rest/services/Permits/FeatureServer/0/query',
    },
    body: { features: [{ attributes: {
      OBJECTID: 1, Application: 'P-1', Parcel_Number: APN, ISSUED_DATE: Date.UTC(2020, 1, 3, 12),
      Address: address + ', SACRAMENTO, CA 95814',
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
      ['100 SAMPLE OAK WAY 25101', '25101'], ['100 R ST 7', '7'],
    ]) {
      const { files } = await permit(line)
      assert.equal(files?.normalized_address.unit_identifier, unit, line)
      assert.equal(files.normalized_address.street_number, '100', line)
      assert.match(files.normalized_address.street_name, /^(?:SAMPLE OAK|R)$/, line)
    }
    for (const line of [
      '100 SAMPLE OAK WAY, APT# 4,5,6', '100 SAMPLE OAK WAY, APT# 101/201', '100 SAMPLE OAK WAY, BLDG#', '100 SAMPLE OAK WAY, BLDG# 14 UNITS',
      '100 E ST', '100 E ST 8', '100 COUNTY RD 19', '100 AVE 26', '100 - 110 SAMPLE MALL, UNIT# 19',
      '100 SAMPLE OAK WAY 95815', '100 SAMPLE OAK WAY 958151234', '100 SAMPLE OAK WAY, APT# 3.5',
    ]) assert.equal((await permit(line)).kind, 'reject', line)
  })
}
