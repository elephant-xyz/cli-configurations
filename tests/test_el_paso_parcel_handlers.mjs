import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const ID = '1234567890'
const run = (transform, situs, { impmarket = '$0', buildings = [[], []], more = [], valued = ID, legalText = 'TR A SAMPLE SUB FIL NO 1' } = {}) => {
  const captures = { card: {
    request: { method: 'GET', url: 'https://property.spatialest.com/co/elpaso/api/v1/recordcard/' + ID },
    body: { id: ID, active: true, parcel: { header: { par: ID, header_address: JSON.stringify([situs]) }, sections: {
      0: [[{ id: ID, address_list: JSON.stringify([situs]), legalText }],
        [{ id: valued, landmarket: '$1,000', impmarket, TotMkt: '$1,000', TotAssd_NonSchool: '$100' }, ...more]],
      1: [[{ id: ID, CountyUseDescription: 'VACANT RESIDENTIAL LOTS' }]], 2: buildings,
      4: [[{ par: ID, id: 1, name: 'EL PASO COUNTY', entityyear: 2025, parcellevy: '60.5' }]],
    } } },
  } }
  return runHandler('CO/El_Paso/transforms/' + transform, captures)
}

for (const transform of ['county', 'tax'])
  test('El Paso ' + transform + ': land without a building needs no house number', async () => {
    for (const [situs, number, pre, name, suffix] of [
      ['N SAMPLE OAK RD', null, 'N', 'SAMPLE OAK', 'Rd'], ['100 SAMPLE OAK RD', '100', null, 'SAMPLE OAK', 'Rd'],
      ['E COUNTY LINE RD', null, 'E', 'COUNTY LINE', 'Rd'], ['HIGHWAY 94', null, null, 'HIGHWAY 94', null], ['US HWY 24', null, null, 'US HWY 24', null], ['5TH ST', null, null, '5TH', 'St'],
      ['SAMPLE EXPY', null, null, 'SAMPLE', 'Expy'], ['SAMPLE LP', null, null, 'SAMPLE', 'Loop'], ['N SAMPLE WY', null, 'N', 'SAMPLE', 'Way'], ['100 SAMPLE WY', '100', null, 'SAMPLE WY', null],
    ]) {
      const { files, reason } = await run(transform, situs)
      const address = files?.normalized_address
      assert.deepEqual([address?.street_number, address?.street_pre_directional_text, address?.street_name, address?.street_suffix_type, files?.property.property_type],
        [number, pre, name, suffix, 'LandParcel'], situs + ' ' + reason)
    }
    assert.equal((await run(transform, '100 SAMPLE OAK RD', { impmarket: '$5,000', buildings: [[{ id: ID }], []] })).files.normalized_address.street_number, '100')
    for (const [situs, evidence] of [
      ['SAMPLE OAK RD', { impmarket: '$5,000' }], ['SAMPLE OAK RD', { impmarket: null }], ['SAMPLE OAK RD', { buildings: [[{ id: ID }], []] }],
      ['SAMPLE OAK RD', { buildings: [[], [{ id: ID }]] }], ['SAMPLE OAK RD', { buildings: null }], ['SAMPLE OAK RD', { more: [{ id: ID, impmarket: '$5,000' }] }], ['SAMPLE OAK RD UNIT 5'], ['VIA SAMPLE'], ['SAMPLE OAK RD', { valued: '1234567891' }], ['SAMPLE DR OR OAK RD'], ['TRACT A SAMPLE RD'], ['TR A SAMPLE RD'], ['TR5 SAMPLE RD'], ['PARCEL A SAMPLE RD'], ['SAMPLE DR AKA OAK RD'], ['NORTH SIDE SAMPLE RD'], ['N SIDE SAMPLE RD'], ['UNNAMED RD'],
      ['0 SAMPLE OAK RD'], ['SAMPLE AND OAK RD'], ['SAMPLE DR - OAK RD'], ['SAMPLE DR-OAK RD'], ['SAMPLE DR TO OAK RD'], ['PUBLIC WAY'], ['100-29 SAMPLE DR'], ['LOT5 SAMPLE DR'], ['US HWY'], ['PUBLIC RIGHT OF WAY'], ['10-13-65'], ['SAMPLE LP', { impmarket: '$5,000' }], ['PUBLIC WY'],
    ]) assert.equal((await run(transform, situs, evidence)).reason, 'NO_HOUSE_NUMBER', situs + ' ' + JSON.stringify(evidence))
    assert.equal((await run(transform, '100 N')).reason, 'INVALID_SITUS_STREET')
  })

const sales = {
  request: { method: 'GET', url: 'https://api.spatialest.com/v1/co/elpaso/sales-history/' + ID }, body: { payload: { table: {
    headers: ['Sale Date', 'Sale Price', 'Sale Type', 'Reception'],
    body: [{ row: ['01/02/2020', '$1,000', 'Arms-Length Sale', '220000001'], subdata: [{ title: 'Schedule No', value: ID }] }],
  } } } }
const roll = (transform, LOCATION, fields) => runHandler('CO/El_Paso/transforms/' + transform, { ...(transform === 'sales_history' ? { sales } : {}), roll: {
  request: { method: 'GET', url: 'https://epc-assets.elpasoco.com/wp-content/uploads/sites/4/Data/EPC-Parcel-Data-20260102.zip' },
  provenance: { member: 'EPC Parcel Data.txt', source_id: 'epc_roll' },
  body: { PARCEL: ID, LastUpdate: '1/2/2026', LOCATION, PARTIALLEGAL: 'TR A SAMPLE SUB FIL NO 1', ZONING: 'A-35', LANDCODEDESCR: 'VACANT RESIDENTIAL LOTS', Acreage: '5',
    IMPCOUNT: ' ', IMPLOCALDESCR: ' ', IMPSTATEDESCR: ' ', Beds: ' ', YearBlt: ' ', UNITS: ' ', RESSTYLE: ' ', TotalBSMT: ' ', FinishedBSMT: ' ', MARKETVALUE: '1000', ASSESSEDVALUE_NONSCHOOL: '100', ...fields },
} }, { parcel: { parcel_identifier: ID }, captures: { request_identifier: ID } })
for (const transform of ['roll_county', 'sales_history']) test('El Paso ' + transform + ': land without a building needs no house number', async () => {
  for (const [line, number, pre, name, suffix, fields] of [
    ['N SAMPLE OAK RD', null, 'N', 'SAMPLE OAK', 'Rd'], ['HIGHWAY 94', null, null, 'HIGHWAY 94', null],
    ['100 SAMPLE OAK RD', '100', null, 'SAMPLE OAK', 'Rd'], ['100 SAMPLE OAK RD', '100', null, 'SAMPLE OAK', 'Rd', { IMPCOUNT: '1' }],
    ['SAMPLE EXPY', null, null, 'SAMPLE', 'Expy'], ['SAMPLE LP', null, null, 'SAMPLE', 'Loop'], ['N SAMPLE Wy', null, 'N', 'SAMPLE', 'Way'], ['100 SAMPLE WY', '100', null, 'SAMPLE WY', null],
  ]) {
    const { files, reason } = await roll(transform, line, fields)
    const address = files?.normalized_address
    assert.deepEqual([address?.street_number, address?.street_pre_directional_text, address?.street_name, address?.street_suffix_type, files?.property.property_type],
      [number, pre, name, suffix, 'LandParcel'], line + ' ' + reason)
  }
  for (const [line, fields] of [
    ['SAMPLE OAK RD', { IMPCOUNT: '1' }], ['SAMPLE WY', { IMPCOUNT: '1' }], ['SAMPLE OAK RD UNIT 5'], ['VIA SAMPLE'], ['10-13-65'], ['SEC 10-13-65 RD'], ['SAMPLE AND OAK RD'], ['100-29 SAMPLE DR'], ['PRIVATE ACCESS'], [' '],
  ]) assert.equal((await roll(transform, line, fields)).reason, 'NO_HOUSE_NUMBER', line)
  assert.equal((await roll(transform, '100 N')).reason, 'INVALID_SITUS_STREET')
})

for (const transform of ['county', 'tax', 'roll_county', 'sales_history']) test('El Paso ' + transform + ': keeps a range of house numbers, not a number with a unit', async () => {
  const situs = (line, legal, building = false) => ['county', 'tax'].includes(transform)
    ? run(transform, line, { ...(legal && { legalText: legal }), ...(building && { impmarket: '$5,000', buildings: [[{ id: ID }], []] }) })
    : roll(transform, line, { ...(legal && { PARTIALLEGAL: legal }), ...(building && { IMPCOUNT: '1' }) })
  for (const [line, number, pre, name, suffix] of [
    ['100-104 SAMPLE OAK RD', '100-104', null, 'SAMPLE OAK', 'Rd'], ['11-17 N SAMPLE ST', '11-17', 'N', 'SAMPLE', 'St'],
    ['10995-11005 SAMPLE WY', '10995-11005', null, 'SAMPLE WY', null],
  ]) for (const building of [false, true]) {
    const { files, reason } = await situs(line, null, building)
    const address = files?.normalized_address
    assert.deepEqual([address?.street_number, address?.street_pre_directional_text, address?.street_name, address?.street_suffix_type, address?.unit_identifier],
      [number, pre, name, suffix, null], line + ' ' + reason)
  }
  for (const [line, legal] of [
    ['104-100 SAMPLE DR'], ['100-100 SAMPLE DR'], ['100-4 SAMPLE DR'], ['20-302 SAMPLE DR'], ['995-1005 SAMPLE DR'], ['100-A SAMPLE DR'], ['100A-104A SAMPLE DR'],
    ['100-104-108 SAMPLE DR'], ['100-104 SAMPLE DR UNIT 5'], ['HIGHWAY 85-87'], ['100-204 SAMPLE DR', 'CONDOMINIUM UNIT 204 BLDG 1 SAMPLE CONDOS'], ['100-204 SAMPLE DR', 'RESIDENTIAL UNIT 204, SAMPLE WEST'],
  ]) assert.equal((await situs(line, legal, true)).reason, 'NO_HOUSE_NUMBER', line)
})
