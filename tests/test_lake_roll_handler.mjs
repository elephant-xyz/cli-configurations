import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const fields = 'OBJECTID,PARCELNO,PARCEL_ID,CO_NO,ASMNT_YR,FILE_T,S_LEGAL,PHY_ADDR1,PHY_ADDR2,PHY_CITY,PHY_ZIPCD,ALT_KEY,NO_BULDNG,NO_RES_UNT,ACT_YR_BLT,EFF_YR_BLT,LND_VAL,JV,AV_NSD,TV_NSD,TV_SD,LND_SQFOOT,TWN,RNG,SEC,DOR_UC,STATE_PAR_,CENSUS_BK'
const id = '012345000100000100'

function roll(row) {
  const where = 'CO_NO = 45 AND OBJECTID BETWEEN 1 AND 9'
  return runHandler('FL/Lake/transforms/roll_property', { roll: {
    request: {
      method: 'GET', url: 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query',
      multiValueQueryString: {
        f: ['json'], where: [where], outFields: [fields], orderByFields: ['OBJECTID ASC'],
        resultType: ['standard'], resultRecordCount: ['10000'], returnGeometry: ['false'],
      },
    },
    body: {
      ...Object.fromEntries(fields.split(',').map(key => [key, null])),
      OBJECTID: 1, PARCELNO: '01-23-45-0001-000-00100', PARCEL_ID: '01-23-45-0001-000-00100', CO_NO: 45, ASMNT_YR: 2026, FILE_T: 'R',
      S_LEGAL: 'SAMPLE ESTATES LOT 1', PHY_CITY: 'CLERMONT', PHY_ZIPCD: 34711, ALT_KEY: '1234567', NO_BULDNG: 0,
      LND_VAL: 1, JV: 1, AV_NSD: 1, TV_NSD: 1, TV_SD: 1, TWN: '23S', RNG: '45E', SEC: 1, DOR_UC: '000', STATE_PAR_: 'C45-1', ...row,
    },
  } }, { captures: { request_identifier: id }, parcel: { parcel_identifier: id } })
}

test('Lake roll_property: only land without a building may lack a house number', async () => {
  for (const [line, name, suffix] of [
    ['SAMPLE OAK RD', 'SAMPLE OAK', 'Rd'], ['US HIGHWAY 27', 'US HIGHWAY 27', null], ['5TH ST', '5TH', 'St'],
  ]) {
    const { files } = await roll({ PHY_ADDR1: line })
    assert.equal(files?.property.property_type, 'LandParcel', line)
    assert.equal(files.normalized_address.street_number, null)
    assert.equal(files.normalized_address.street_name, name)
    assert.equal(files.normalized_address.street_suffix_type, suffix)
  }
  for (const [line, buildings] of [
    ['SAMPLE OAK RD', 1], ['SAMPLE OAK RD', null], ['SAMPLE OAK', 0], ['', 0], ['0 SAMPLE OAK RD', 0], ['100-110SAMPLE OAK RD', 0],
    ['SAMPLE OAK RD LOT 5', 0], ['SAMPLE N OAK RD', 0], ['UNKNOWN RD', 0], ['UNNAMED RD', 0], ['UNNAMED DIRT RD', 0], ['RD', 0],
    ['LOT 5 SAMPLE RD', 0], ['LOT5 SAMPLE RD', 0], ['N 0 SAMPLE RD', 0], ['N OF LAKE SAMPLE RD', 0], ['OFF SAMPLE RD', 0], ['US HWY', 0], ['SAMPLE AVE AND OAK RD', 0],
  ]) assert.equal((await roll({ PHY_ADDR1: line, NO_BULDNG: buildings })).reason, 'INVALID_SITUS_ADDRESS', line)
  for (const row of [{ S_LEGAL: 'SAMPLE CONDOMINIUMS UNIT A' }, { DOR_UC: '004', S_LEGAL: 'SAMPLE VILLAS UNIT 102' }])
    assert.equal((await roll({ PHY_ADDR1: 'SAMPLE OAK RD', ...row })).reason, 'INVALID_SITUS_ADDRESS')
  assert.equal((await roll({ PHY_ADDR1: '100 SAMPLE OAK RD', NO_BULDNG: 1 })).files.normalized_address.street_number, '100')
})

test('Lake roll_property: a cooperative home without a unit goes without the estate type', async () => {
  const estate = async row => (await roll({ PHY_ADDR1: '100 SAMPLE OAK RD', NO_BULDNG: 1, ...row })).files.property.ownership_estate_type
  assert.equal(await estate({ DOR_UC: '005' }), undefined)
  assert.equal(await estate({ DOR_UC: '005', PHY_ADDR1: '100 SAMPLE OAK RD # 5' }), 'Cooperative')
  assert.equal(await estate({ DOR_UC: '004' }), 'Condominium')
})
