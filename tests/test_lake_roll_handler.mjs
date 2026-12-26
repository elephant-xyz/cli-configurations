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

const at = files => {
  const a = files.normalized_address
  return [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier, a.city_name, a.postal_code]
}

test('Lake roll_property: the address forms of the roll', async () => {
  for (const [line, number, pre, name, suffix, unit = null] of [
    ['SAMPLE OAK RD', null, null, 'SAMPLE OAK', 'Rd'], ['US HIGHWAY 27', null, null, 'US HIGHWAY 27', null], ['5TH ST', null, null, '5TH', 'St'],
    ['100 SAMPLE OAK RD', '100', null, 'SAMPLE OAK', 'Rd'], ['100-A SAMPLE OAK RD', '100-A', null, 'SAMPLE OAK', 'Rd'],
    ['100 SAMPLE OAK RD 96', '100', null, 'SAMPLE OAK', 'Rd', '96'], ['100 SAMPLE OAK RD B5', '100', null, 'SAMPLE OAK', 'Rd', 'B5'],
    ['100 SAMPLE OAK RD # # 5D', '100', null, 'SAMPLE OAK', 'Rd', '5D'], ['100 SAMPLE OAK RD UNIT', '100', null, 'SAMPLE OAK', 'Rd'],
    ['SAMPLE OAK RD LOT 5', null, null, 'SAMPLE OAK', 'Rd', '5'], ['SAMPLE OAK', null, null, 'SAMPLE OAK', null],
    // The number of a road is not a unit.
    ['100 W OLD US HWY 441', '100', 'W', 'OLD US HWY 441', null], ['100 US HIGHWAY 27/441', '100', null, 'US HIGHWAY 27/441', null],
    ['E ST', null, null, 'E', 'St'], ['100 E ST', '100', null, 'E', 'St'], ['100 AVENUE E', '100', null, 'AVENUE E', null], ['100 E MAIN', '100', 'E', 'MAIN', null], ['100 CO RD 44', '100', null, 'CO RD 44', null], ['100 CO. RD 44', '100', null, 'CO. RD 44', null], ['100 COX RD 102', '100', null, 'COX', 'Rd', '102'], ['VACANT', null, null, null, null], ['NOT ASSIGNED', null, null, null, null],
    ['100 SAMPLE NO 3 RD', '100', null, 'SAMPLE NO 3', 'Rd'], ["100 SAM'S RD", '100', null, "SAM'S", 'Rd'],
  ]) for (const NO_BULDNG of [0, 1, null]) {
    const { files } = await roll({ PHY_ADDR1: line, NO_BULDNG })
    assert.equal(files?.property.property_type, 'LandParcel', line)
    assert.deepEqual(at(files), [number, pre, name, suffix, unit, 'CLERMONT', '34711'], line)
  }
})

test('Lake roll_property: without a clear street only the city and ZIP are written', async () => {
  for (const line of ['', '0 SAMPLE OAK RD', '100-110SAMPLE OAK RD', 'SAMPLE NE OAK RD', 'UNKNOWN RD', 'UNNAMED RD', 'UNNAMED DIRT RD', 'RD',
    'LOT 5 SAMPLE RD', 'LOT5 SAMPLE RD', 'N 0 SAMPLE RD', 'N OF LAKE SAMPLE RD', 'OFF SAMPLE RD', 'US HWY', 'SAMPLE AVE AND OAK RD', '100 SAMPLE A & B'])
    assert.deepEqual(at((await roll({ PHY_ADDR1: line })).files), [null, null, null, null, null, 'CLERMONT', '34711'], line)
  // Only a unit of the second line belongs to the street.
  for (const [PHY_ADDR2, unit] of [['UNIT 5', '5'], ['SAMPLE PLAZA', null], ['STEEL BUILDING', null]])
    assert.deepEqual(at((await roll({ PHY_ADDR1: '100 SAMPLE OAK RD', PHY_ADDR2 })).files), ['100', null, 'SAMPLE OAK', 'Rd', unit, 'CLERMONT', '34711'])
  const none = { PHY_CITY: ' ', PHY_ZIPCD: 0 }
  assert.equal((await roll({ PHY_ADDR1: '', ...none })).reason, 'NO_LOCAL_ADDRESS')
  assert.deepEqual(at((await roll({ PHY_ADDR1: '100 SAMPLE OAK RD', ...none })).files), ['100', null, 'SAMPLE OAK', 'Rd', null, null, null])
})

test('Lake roll_property: the unit is the one of the address, not of the legal description', async () => {
  const condo = row => roll({ PHY_ADDR1: '100 SAMPLE OAK RD', DOR_UC: '004', S_LEGAL: 'SAMPLE CONDOMINIUM UNIT 102', ...row })
  assert.equal((await condo()).files.normalized_address.unit_identifier, null)
  assert.equal((await condo({ PHY_ADDR1: '100 SAMPLE OAK 102' })).files.normalized_address.unit_identifier, '102')
  assert.equal((await condo({ PHY_ADDR1: '100 SAMPLE OAK RD UNIT 7' })).files.normalized_address.unit_identifier, '7')
})

test('Lake roll_property: a cooperative home without a unit goes without the estate type', async () => {
  const estate = async row => (await roll({ PHY_ADDR1: '100 SAMPLE OAK RD', NO_BULDNG: 1, ...row })).files.property.ownership_estate_type
  assert.equal(await estate({ DOR_UC: '005' }), undefined)
  assert.equal(await estate({ DOR_UC: '005', PHY_ADDR1: '100 SAMPLE OAK RD # 5' }), 'Cooperative')
  assert.equal(await estate({ DOR_UC: '004' }), 'Condominium')
})
