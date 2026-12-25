import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const ID = '1234567890'
const run = (transform, situs, { impmarket = '$0', buildings = [[], []], more = [], valued = ID } = {}) => {
  const captures = { card: {
    request: { method: 'GET', url: 'https://property.spatialest.com/co/elpaso/api/v1/recordcard/' + ID },
    body: { id: ID, active: true, parcel: { header: { par: ID, header_address: JSON.stringify([situs]) }, sections: {
      0: [[{ id: ID, address_list: JSON.stringify([situs]), legalText: 'TR A SAMPLE SUB FIL NO 1' }],
        [{ id: valued, landmarket: '$1,000', impmarket, TotMkt: '$1,000', TotAssd_NonSchool: '$100' }, ...more]],
      1: [[{ id: ID, CountyUseDescription: 'VACANT RESIDENTIAL LOTS' }]], 2: buildings,
      4: [[{ par: ID, id: 1, name: 'EL PASO COUNTY', entityyear: 2025, parcellevy: '60.5' }]],
    } } },
  } }
  if (transform === 'sales_history') captures.sales = {
    request: { method: 'GET', url: 'https://api.spatialest.com/v1/co/elpaso/sales-history/' + ID }, body: { payload: { table: {
      headers: ['Sale Date', 'Sale Price', 'Sale Type', 'Reception'],
      body: [{ row: ['01/02/2020', '$1,000', 'Arms-Length Sale', '220000001'], subdata: [{ title: 'Schedule No', value: ID }] }],
    } } } }
  return runHandler('CO/El_Paso/transforms/' + transform, captures)
}

for (const transform of ['county', 'tax', 'sales_history'])
  test('El Paso ' + transform + ': land without a building needs no house number', async () => {
    for (const [situs, number, pre, name, suffix] of [
      ['N SAMPLE OAK RD', null, 'N', 'SAMPLE OAK', 'Rd'], ['100 SAMPLE OAK RD', '100', null, 'SAMPLE OAK', 'Rd'],
      ['E COUNTY LINE RD', null, 'E', 'COUNTY LINE', 'Rd'], ['HIGHWAY 94', null, null, 'HIGHWAY 94', null], ['US HWY 24', null, null, 'US HWY 24', null], ['5TH ST', null, null, '5TH', 'St'],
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
      ['0 SAMPLE OAK RD'], ['SAMPLE AND OAK RD'], ['SAMPLE DR - OAK RD'], ['SAMPLE DR-OAK RD'], ['SAMPLE DR TO OAK RD'], ['PUBLIC WAY'], ['100-29 SAMPLE DR'], ['LOT5 SAMPLE DR'], ['US HWY'], ['PUBLIC RIGHT OF WAY'], ['10-13-65'],
    ]) assert.equal((await run(transform, situs, evidence)).reason, 'NO_HOUSE_NUMBER', situs + ' ' + JSON.stringify(evidence))
    assert.equal((await run(transform, '100 N')).reason, 'INVALID_SITUS_STREET')
  })
