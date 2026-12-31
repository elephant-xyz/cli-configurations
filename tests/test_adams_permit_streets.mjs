// Offline tests for the street and the parcel number of Adams permits. All names and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const id = '0100000000001'

async function permit(direction, name, suffix, changes = {}) {
  const attributes = {
    RecordID_: 'BDP18-1234', ApplicationStatus: 'Permit Issued', REC_STATUS: 'A', Year: '2018', CaseOpened: Date.parse('2018-05-05T00:00:00Z'),
    HouseNumber: 100, StreetDirection: direction, StreetName: name, StreetSuffix: suffix, Parcel_: id,
    CombinedAddress: ['100', direction, name, suffix].filter(Boolean).join(' '), ...changes,
  }
  const request = { url: 'https://services3.arcgis.com/4PNQOtAivErR7nbT/ArcGIS/rest/services/Building_Permits_Eye_On_Adams/FeatureServer/0/query', method: 'GET', multiValueQueryString: { where: ["RecordID_='BDP18-1234'"] } }
  const { files, mapped } = await runHandler('CO/Adams/transforms/property_improvement_services3_property_improvement', { permit: { request, body: { features: [{ attributes }] } } }, { captures: { request_identifier: 'BDP18-1234' } })
  // The work ledger names the column that each part of the address was read from.
  const columns = Object.fromEntries(mapped.filter(x => x.entity === 'normalized_address').map(x => [x.field, x.selector[3]]))
  for (const field of ['street_pre_directional_text', 'street_suffix_type', 'street_post_directional_text', 'unit_identifier']) assert.equal(field in columns, files.normalized_address[field] !== null, field)
  return { ...files, columns }
}
async function street(...columns) {
  const { normalized_address: a } = await permit(...columns)
  assert.equal(a.street_number, '100')
  return [a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]
}
const refused = (...columns) => assert.rejects(permit(...columns), /Missing or conflicting permit situs/, columns.join('|'))

test('keeps a street that has its own columns', async () => {
  assert.deepEqual(await street(null, 'Sample', 'ST'), [null, 'SAMPLE', 'St', null, null])
  assert.deepEqual(await street('NE', '1ST', 'AVE'), ['NE', '1ST', 'Ave', null, null])
  // Only the last word is a type, and `Lane Street` is a street with the name Lane.
  assert.deepEqual(await street(null, 'Sample Lane', 'ST'), [null, 'SAMPLE LANE', 'St', null, null])
  assert.deepEqual(await street(null, 'Court', 'CT'), [null, 'COURT', 'Ct', null, null])
  assert.deepEqual(await street(null, 'East', 'ST'), [null, 'EAST', 'St', null, null])
})

test('reads the direction and the type inside the street name', async () => {
  assert.deepEqual(await street(null, 'E 1st Ave', null), ['E', '1ST', 'Ave', null, null])
  assert.deepEqual(await street(null, 'west 1st place', null), ['W', '1ST', 'Pl', null, null])
  assert.deepEqual(await street('N', '1ST COURT', ' '), ['N', '1ST', 'Ct', null, null])
  assert.deepEqual(await street(null, 'East St', null), [null, 'EAST', 'St', null, null])
  const types = { AV: 'Ave', AVE: 'Ave', AVENUE: 'Ave', BLVD: 'Blvd', BOULEVARD: 'Blvd', CIR: 'Cir', CIRCLE: 'Cir', COURT: 'Ct', CRT: 'Ct', CT: 'Ct', DR: 'Dr', DRIVE: 'Dr', LANE: 'Ln', LN: 'Ln', PKWY: 'Pkwy', PL: 'Pl', PLACE: 'Pl', RD: 'Rd', ROAD: 'Rd', ST: 'St', STREET: 'St', WAY: 'Way' }
  for (const [type, suffix] of Object.entries(types)) assert.deepEqual(await street(null, 'Sample ' + type, null), [null, 'SAMPLE', suffix, null, null], type)
  for (const [word, direction] of [['N', 'N'], ['North', 'N'], ['S', 'S'], ['South', 'S'], ['East', 'E'], ['W', 'W']]) assert.deepEqual(await street(null, word + ' Sample Rd', null), [direction, 'SAMPLE', 'Rd', null, null], word)
})

test('reads the dots of short words', async () => {
  assert.deepEqual(await street(null, 'Sample St.', null), [null, 'SAMPLE', 'St', null, null])
  assert.deepEqual(await street(null, 'E. 1st Ave.', null), ['E', '1ST', 'Ave', null, null])
  assert.deepEqual(await street('E', 'E.1st Dr', 'DR'), ['E', '1ST', 'Dr', null, null])
  await refused(null, 'Road Q.5', 'RD')
})

test('writes a direction or a type that is printed twice once', async () => {
  assert.deepEqual(await street('W', 'W 1ST AVENUE', 'AVE'), ['W', '1ST', 'Ave', null, null])
  assert.deepEqual(await street('W', 'West 1st', 'AVE'), ['W', '1ST', 'Ave', null, null])
  assert.deepEqual(await street(null, 'Sample Ct.', 'CT'), [null, 'SAMPLE', 'Ct', null, null])
  assert.deepEqual(await street(null, 'East Street', 'ST'), [null, 'EAST', 'St', null, null])
  assert.deepEqual(await street(null, 'North Way', 'WAY'), [null, 'NORTH', 'Way', null, null])
  await refused('E', 'W 1st Ave', 'AVE')
  await refused('SE', 'E 1st Ave', 'AVE')
  await refused(null, 'W 1st Avenue', 'ST')
})

test('reads a parkway with its direction', async () => {
  assert.deepEqual(await street(null, 'SAMPLE', 'PKYN'), [null, 'SAMPLE', 'Pkwy', 'N', null])
  assert.deepEqual(await street(null, 'SAMPLE', 'PKYS'), [null, 'SAMPLE', 'Pkwy', 'S', null])
})

test('reads the unit in the street name', async () => {
  assert.deepEqual(await street('W', 'W 1ST AVE # 1-303', 'AVE'), ['W', '1ST', 'Ave', null, '1-303'])
  assert.deepEqual(await street('W', '1ST #1-303', 'AVE'), ['W', '1ST', 'Ave', null, '1-303'])
  assert.deepEqual(await street('W', 'W 1ST AVE 1-303', 'AVE'), ['W', '1ST', 'Ave', null, '1-303'])
  assert.deepEqual(await street(null, 'Sample St A108', 'ST'), [null, 'SAMPLE', 'St', null, 'A108'])
  assert.deepEqual(await street(null, 'Sample Way #5E', null), [null, 'SAMPLE', 'Way', null, '5E'])
  for (const name of ['Sample #1 #2', 'Sample #1 & 2', 'Sample unit 4', 'Sample, suite 140', 'Sample suite 140', 'Sample Building H', 'Sample Bldg I', 'Sample St lot 37']) await refused(null, name, 'ST')
})

test('knows the streets without a type', async () => {
  for (const name of ['Highway 1', 'HWY 1', 'Interstate 1', 'I-1', 'HWY E-470', 'Valley Highway', 'EXPLORADOR CALLE']) assert.deepEqual(await street(null, name, null), [null, name.toUpperCase(), null, null, null], name)
  for (const name of ['Sample', 'E Sample', 'Highway', 'Highway One', 'Sample Highway 1', 'I-1 Ramp', 'St', 'Avenue', 'E 1st', 'Sample St Sampleville', 'Sample Way Sampleville CO 80000', '-', null]) await refused(null, name, null)
})

test('refuses a street without a name, a number or the same whole address', async () => {
  for (const name of ['Unknown', 'Unassigned', 'Unavailable', 'Vacant', 'None', 'Null', 'TBD', 'No Address', 'Unnamed', 'Not Assigned', 'Sample Apt 1', 'Sample Ste 1', 'Sample Space 1']) await refused(null, name, 'ST')
  for (const name of ['1', null, '(7) Sample', '1/2 Sample']) await refused(null, name, 'ST')
  await refused(null, 'Sample St', null, { HouseNumber: 0, CombinedAddress: '0 Sample St' })
  await refused(null, 'Sample St', null, { CombinedAddress: '100 Sample Rd' })
  await refused('E', 'Sample St', null, { CombinedAddress: '100 Sample St' })
  await refused('X', 'Sample', 'ST')
  await refused(null, 'Sample', 'S-T')
})

test('reads a parcel number with spaces, and a blank one', async () => {
  for (const Parcel_ of [id, ' ' + id, id + '\t']) {
    const { parcel, property } = await permit(null, 'Sample', 'ST', { Parcel_ })
    assert.deepEqual([parcel.parcel_identifier, property.parcel_identifier], [id, id], Parcel_)
  }
  for (const Parcel_ of ['N/A', 'na', 'TBD', ' ', null, 'M0000001']) assert.equal((await permit(null, 'Sample', 'ST', { Parcel_ })).parcel, undefined, Parcel_)
  for (const Parcel_ of ['1', '80000', 'R0000001', '0000000000000', '1000-00-0-00-001', 'lot 1', 'Sample Ranch', 1000000000001]) await assert.rejects(permit(null, 'Sample', 'ST', { Parcel_ }), /Invalid permit parcel/, Parcel_)
})

test('the work ledger names the column that holds each part', async () => {
  const read = async (...columns) => (await permit(...columns)).columns
  assert.deepEqual(await read(null, 'E 1st Ave #2', null), { street_number: 'HouseNumber', street_name: 'StreetName', street_pre_directional_text: 'StreetName', street_suffix_type: 'StreetName', unit_identifier: 'StreetName' })
  assert.deepEqual(await read('E', 'E 1st Ave', 'AVE'), { street_number: 'HouseNumber', street_name: 'StreetName', street_pre_directional_text: 'StreetDirection', street_suffix_type: 'StreetSuffix' })
  assert.deepEqual(await read(null, 'Sample', 'PKYN'), { street_number: 'HouseNumber', street_name: 'StreetName', street_suffix_type: 'StreetSuffix', street_post_directional_text: 'StreetSuffix' })
})
