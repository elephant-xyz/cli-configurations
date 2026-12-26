import test from 'node:test'
import assert from 'node:assert/strict'
import { fetch } from '../states/FL/Volusia/sources/state_roll/prepare/handler.js'
import { handler } from '../states/FL/Volusia/transforms/state_roll/handler.js'

const id = '123400000010'
const row = {
  CO_NO: 74, PARCEL_ID: id, PARCELNO: id, FILE_T: 'R', ASMNT_YR: 2026, DOR_UC: '001',
  NO_BULDNG: 1, NO_RES_UNT: 1, ACT_YR_BLT: 1980, EFF_YR_BLT: 1990, LND_SQFOOT: 6000,
  S_LEGAL: 'LOT 1 BLK 2 SAMPLE OAKS', TWN: '16S', RNG: '31E', SEC: '5',
  PHY_ADDR1: '100 SAMPLE OAK DR', PHY_ADDR2: ' ', PHY_CITY: 'DAYTONA BEACH', PHY_ZIPCD: 32114,
}
const ring = [[-81, 29], [-81, 29.1], [-81.1, 29.1], [-81, 29]]
const body = (change = {}, features) => ({
  spatialReference: { wkid: 4326 },
  features: features ?? [{ attributes: { ...row, ...change }, geometry: { rings: [ring] } }],
})

async function prepare(input, data, status = 200) {
  const calls = []
  const saved = []
  const response = { status, json: () => data }
  await fetch({
    input,
    params: {},
    tools: {
      http: { request: async (r) => (calls.push(r), response) },
      capture: { save: async (...a) => void saved.push(a) },
    },
  })
  return { calls, saved }
}

async function transform(change, { data = body(change), asked = null, alter = () => {} } = {}) {
  const { calls } = await prepare({ request_identifier: id }, body())
  const capture = { name: 'roll', request: calls[0] }
  alter(capture)
  const written = {}
  const links = []
  const outcome = []
  const stop = (kind) => (reason) => void outcome.push(kind, reason)
  await handler({
    input: { captures: { request_identifier: asked, captures: [capture] }, capture_documents: { roll: 'doc' } },
    readCapture: async () => JSON.stringify(data),
    writeJson: async (key, value) => void (written[key] = value),
    writeRelationship: async ({ type, from, to }) => void links.push([type, from, to].join(' ')),
    reject: stop('reject'),
  })
  return { written, links, outcome }
}

test('state_roll asks for one parcel without owner columns', async () => {
  const { calls, saved } = await prepare({ parcel_id: id }, body())
  assert.equal(calls.length, 1)
  assert.equal(calls[0].multiValueQueryString.where[0], `CO_NO=74 AND PARCEL_ID='${id}'`)
  assert.doesNotMatch(calls[0].multiValueQueryString.outFields[0], /\*|OWN_|FIDU/)
  assert.equal(saved[0][0], 'roll')
})

test('state_roll refuses other selectors and incomplete answers', async () => {
  for (const input of [{}, { parcel_id: '1' }, { parcel_id: '000000000000' }, { parcel_id: "1234' OR 1=1" }, { parcel_id: id, x: id }, { parcel_id: 123400000010 }])
    await assert.rejects(prepare(input, body()))
  await assert.rejects(prepare({ parcel_id: id }, body(), 500))
  for (const data of [{ error: { code: 400 } }, body({}, []), body({}, [{}, {}]), body({ PARCEL_ID: '123400000011' }), { ...body(), exceededTransferLimit: true }])
    await assert.rejects(prepare({ parcel_id: id }, data))
})

test('writes the parcel, its land and its building', async () => {
  const { written, links, outcome } = await transform()
  assert.deepEqual(outcome, [])
  assert.deepEqual(written.property, {
    parcel_identifier: id,
    property_legal_description_text: 'LOT 1 BLK 2 SAMPLE OAKS',
    property_type: 'Building',
    property_usage_type: 'Residential',
    build_status: 'Improved',
    number_of_units: 1,
    property_structure_built_year: 1980,
    property_effective_built_year: 1990,
  })
  assert.equal(written.lot.lot_area_sqft, 6000)
  assert.equal(written.structure.number_of_buildings, 1)
  assert.deepEqual(written.location, { township: '16', range: '31', section: '5', block: null, lot: null })
  assert.equal(written.geometry.polygon.length, 4)
  assert.ok(links.includes('property_has_address property normalized_address'))
  assert.ok(links.includes('parcel_has_geometry parcel geometry'))
  assert.ok(links.includes('source_http_request_has_source_document source_http_request doc'))
})

test('vacant land has no building facts', async () => {
  const { written } = await transform({ DOR_UC: '000', NO_BULDNG: 0, NO_RES_UNT: 0, ACT_YR_BLT: 0, EFF_YR_BLT: 0, LND_SQFOOT: 0 })
  assert.equal(written.property.property_type, 'LandParcel')
  for (const k of ['build_status', 'number_of_units', 'property_structure_built_year', 'property_effective_built_year'])
    assert.equal(written.property[k], undefined, k)
  assert.equal(written.structure, undefined)
  assert.equal(written.lot, undefined)
})

test('writes only whole years', async () => {
  const { written } = await transform({ ACT_YR_BLT: '1980', EFF_YR_BLT: 1990.5 })
  assert.equal(written.property.property_structure_built_year, undefined)
  assert.equal(written.property.property_effective_built_year, undefined)
})

test('refuses a damaged outline and writes no empty location', async () => {
  for (const bad of [[[0, 0], [1, 1]], [...ring.slice(0, 3), [-81, 29.05]], [...ring.slice(0, 2), [null, 29], ring[3]]]) {
    const data = body()
    data.features[0].geometry.rings = [bad]
    assert.deepEqual((await transform({}, { data })).outcome, ['reject', 'INVALID_PARCEL_GEOMETRY'])
  }
  assert.equal((await transform({ TWN: null, RNG: null, SEC: null })).written.location, undefined)
})

test('a parcel in several parts keeps no geometry', async () => {
  const data = body()
  data.features[0].geometry.rings.push(ring)
  const { written, outcome } = await transform({}, { data })
  assert.deepEqual(outcome, [])
  assert.equal(written.geometry, undefined)
})

// Without a clear street only the city and ZIP are written.
const unclear = {
  street_number: null, street_pre_directional_text: null, street_name: null, street_suffix_type: null,
  unit_identifier: null, city_name: 'DAYTONA BEACH', postal_code: '32114',
}
const land = { DOR_UC: '000', NO_BULDNG: 0 }
const condo = { DOR_UC: '004' }
for (const [line, change, expected] of [
  ['100 SAMPLE OAK DR', {}, { street_number: '100', street_name: 'SAMPLE OAK', street_suffix_type: 'Dr', unit_identifier: null, postal_code: '32114', city_name: 'DAYTONA BEACH' }],
  ['100A SAMPLE OAK DR', {}, { street_number: '100A' }],
  ['1640 SAMPLE TR 101-C', condo, { street_name: 'SAMPLE', street_suffix_type: 'Trl', unit_identifier: '101-C' }],
  ['710 3RD AVE 2', {}, { street_number: '710', street_name: '3RD', street_suffix_type: 'Ave', unit_identifier: '2' }],
  ['135 W SAMPLE AVE APT 2', {}, { street_name: 'SAMPLE', street_suffix_type: 'Ave', unit_identifier: '2' }],
  ['135 SAMPLE AVE #A', {}, { street_name: 'SAMPLE', unit_identifier: 'A' }],
  ['ST SAMPLE (PAPER) CT', land, { street_name: 'ST SAMPLE', street_suffix_type: 'Ct' }],
  ['100 N SAMPLE DR', {}, { street_pre_directional_text: 'N', street_name: 'SAMPLE' }],
  ['3RD AVE', land, { street_number: null, street_name: '3RD', street_suffix_type: 'Ave' }],
  ['S US HWY 17-92', land, { street_pre_directional_text: 'S', street_name: 'US HWY 17-92', street_suffix_type: null, unit_identifier: null }],
  ['W SR 44', land, { street_pre_directional_text: 'W', street_name: 'SR 44' }],
  ['1506 RED PLUM HOLLOW', land, { street_name: 'RED PLUM HOLLOW', street_suffix_type: null }],
  ['N CAUSEWAY', land, { street_pre_directional_text: 'N', street_name: 'CAUSEWAY' }],
  ['SAMPLE OAK DR', { ...land, PHY_CITY: 'COUNTY', PHY_ZIPCD: null }, { city_name: null, postal_code: null }],
  ['SAMPLE OAK DR', {}, { street_number: null, street_name: 'SAMPLE OAK' }],
  ['100 SAMPLE OAK DR', condo, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['SAMPLE OAK DR OFF', land, unclear],
  ['0 SAMPLE OAK DR', land, { street_number: null, street_name: 'SAMPLE OAK' }],
  ['100 W SR 44 STE 201', {}, { street_name: 'SR 44', unit_identifier: '201' }],
  ['100 SAMPLE OAK DR UNIT PH', condo, { street_name: 'SAMPLE OAK', street_suffix_type: 'Dr', unit_identifier: 'PH' }],
  ['100 SAMPLE OAK DR UNIT N', condo, { unit_identifier: 'N' }],
  ['100 SAMPLE OAK DR 2 UNIT 3', {}, unclear],
  ['100 SAMPLE OAK DR UNIT 0', condo, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['100 SAMPLE OAK DR ETAL', {}, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['100 SAMPLE OAK DR & 102', {}, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['100 SAMPLE OAK DR APT #2', {}, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: '2' }],
  [undefined, {}, { street_name: null }],
  ['', { PHY_ADDR2: 'UNITED SAMPLE BUILDING' }, { street_name: null }],
  ['100 SAMPLE OAK DR', { PHY_ADDR2: 'APT5' }, { street_name: 'SAMPLE OAK', unit_identifier: '5' }],
  ['100 SAMPLE OAK DR', { PHY_ADDR2: '# A & 3' }, { street_name: 'SAMPLE OAK', unit_identifier: 'A & 3' }],
  ['100 SAMPLE OAK DR UNIT A & 3', {}, { street_name: 'SAMPLE OAK', unit_identifier: 'A & 3' }],
  ['100 SAMPLE OAK DR UNIT N/A', {}, { street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['100 SAMPLE OAK DR UNIT UNASSIGNED', {}, { street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['100 SAMPLE OAK DR UNIT UNKNOWN', {}, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: null }],
  ['100 SAMPLE OAK DR UNIT 2 & 3', {}, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: '2 & 3' }],
  ['US HWY 17 & 92', land, unclear],
  ['100 SAMPLE OAK DR 1/2', {}, { street_number: '100', unit_identifier: '1/2' }],
  ['100 AVENUE E', {}, { street_number: '100', street_name: 'AVENUE E' }],
  ['0 SAMPLE OAK DR', {}, { street_number: null, street_name: 'SAMPLE OAK' }],
  ['NO ADDRESS', land, unclear],
  ['NOT ASSIGNED', land, unclear],
  ['0 NO STREET', land, unclear],
  ['000 NO STREET', land, unclear],
  ['100 SAMPLE DR APT 2 UNIT 3', {}, unclear],
  ['100 W SR 44 202', {}, unclear],
  ['100 US HWY 17-92 2', {}, unclear],
  ['NOT APPLICABLE', land, unclear],
  ['NA', land, unclear],
  ['135 W SAMPLE AVE UT 2 APT 3', {}, unclear],
  ['710 3RD AVE 2 REAR', {}, unclear],
  ['347 SAMPLE ALLEY A', {}, unclear],
  ['100 SAMPLE OAK DR', { PHY_CITY: 'NOT AVAILABLE' }, { street_name: 'SAMPLE OAK', city_name: null }],
  ['N US HWY 17 W OFF', land, unclear],
  ['100 SAMPLE OAK DR S', {}, unclear],
  ['100 SAMPLE OAK DR', { PHY_ADDR2: 'UNIT 1' }, { street_number: '100', street_name: 'SAMPLE OAK', unit_identifier: '1' }],
  ['100 SAMPLE OAK DR', { PHY_CITY: 'COUNTY SPLIT 022' }, { street_name: 'SAMPLE OAK', city_name: null }],
  ['100 SAMPLE OAK DR', { PHY_ZIPCD: 99999 }, { street_name: 'SAMPLE OAK', postal_code: null }],
  ['NO STREET', land, unclear],
  ['PROPERTY LOCATION IS NOT AVAIL', land, unclear],
  ['HALIFAX RIVER', land, unclear],
  [' ', land, unclear],
  ['NO STREET', { ...land, PHY_CITY: 'COUNTY', PHY_ZIPCD: null }, 'NO_LOCAL_ADDRESS'],
])
  test(`address: "${line}" ${JSON.stringify(change)}`, async () => {
    const { written, outcome } = await transform({ PHY_ADDR1: line, ...change })
    if (typeof expected === 'string') return assert.deepEqual(outcome, ['reject', expected])
    assert.deepEqual(outcome, [])
    for (const [field, value] of Object.entries(expected))
      assert.equal(written.normalized_address[field], value, field)
  })

test('refuses evidence of another parcel or another request', async () => {
  for (const change of [{ PARCEL_ID: '123400000011' }, { CO_NO: 45 }, { FILE_T: 'N' }, { NO_BULDNG: null }, { DOR_UC: '102' }, { DOR_UC: 101 }])
    assert.equal((await transform(change)).outcome[0], 'reject', JSON.stringify(change))
  for (const alter of [
    (c) => (c.name = 'other'),
    (c) => (c.request.url = 'https://example.org/'),
    (c) => (c.request.multiValueQueryString.where = ["CO_NO=74 AND PARCEL_ID='123400000011'"]),
  ])
    assert.equal((await transform({}, { alter })).outcome[0], 'reject')
  assert.equal((await transform({}, { asked: '123400000011' })).outcome[0], 'reject')
  assert.deepEqual((await transform({}, { asked: id })).outcome, [])
})
