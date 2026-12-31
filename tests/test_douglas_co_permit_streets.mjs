// Offline tests for the streets of Douglas, CO permits. All numbers and most names are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'
import { fetch } from '../states/CO/Douglas/sources/services/prepare/handler.js'

const at = day => Date.parse(day + 'T00:00:00Z')
const permit = {
  PERMIT_NUMBER: 'B0000001', ISSUED_DATE: at('2020-02-02'), APPLIED_DATE: at('2020-02-01'), COMPLETED_DATE: null, STATUS_CURRENT: 'ISSUED', JURISDICTION: 'Douglas County',
  ORIGINAL_STATE: 'CO', ORIGINAL_ADDRESS_1: '100 SAMPLE ST', ORIGINAL_ADDRESS_2: null, ORIGINAL_CITY: 'SAMPLEVILLE', ORIGINAL_ZIP: '80100',
  PERMIT_JOB_TYPE: 'Roofing', CONSTRUCTION_CATEGORY: 'Residential', DESCRIPTION: 'Tile', SCOPE_OF_WORK: 'New',
}

// Prepare and transform read the address with the same rules: run both, as the node does.
async function address(line, second = null) {
  const captures = {}
  const body = { features: [{ attributes: { ...permit, ORIGINAL_ADDRESS_1: line, ORIGINAL_ADDRESS_2: second } }] }
  await fetch({ input: { request_identifier: 'B0000001', issue_date: '2020-02-02' }, tools: {
    http: { request: async request => ({ status: 200, json: () => body, body, request }) },
    capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } },
  } })
  const { files } = await runHandler('CO/Douglas/transforms/property_improvement_services', captures)
  const a = files.normalized_address
  return [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]
}
const reads = async (line, ...expected) => assert.deepEqual(await address(line), expected, line)

test('reads streets that have a type as before', async () => {
  await reads('100 SAMPLE ST', '100', null, 'SAMPLE', 'St', null, null)
  await reads('100A E SAMPLE CREEK PKWY UNIT 5', '100A', 'E', 'SAMPLE CREEK', 'Pkwy', null, '5')
  await reads('100 SAMPLE DR S', '100', null, 'SAMPLE', 'Dr', 'S', null)
  await reads('100 5TH AVE', '100', null, '5TH', 'Ave', null, null)
  await reads('100 9J RD', '100', null, '9J', 'Rd', null, null)
  assert.deepEqual(await address('100 SAMPLE ST', 'STE 7'), ['100', null, 'SAMPLE', 'St', null, '7'])
})

test('keeps the whole name of a street without a type', async () => {
  for (const name of ['SAMPLE', 'TIGER SAMPLE', 'TIGER RUN', 'SAMPLE WALK', 'SAMPLE PATH', 'SAMPLE COVE', 'OAK TERRACE', 'MILKY WAY'])
    await reads('100 ' + name, '100', null, name, null, null, null)
  await reads('100 S SAMPLE CHASE # 5', '100', 'S', 'SAMPLE CHASE', null, null, '5')
})

test('reads numbered roads', async () => {
  for (const name of ['US HIGHWAY 1', 'STATE HIGHWAY 1', 'COUNTY HIGHWAY 1', 'HIGHWAY 1', 'HIGHWAY E470', 'INTERSTATE 1', 'COUNTY ROAD 1', 'COUNTY ROAD 1A'])
    await reads('100 ' + name, '100', null, name, null, null, null)
  await reads('100 STATE HIGHWAY 1 UNIT B', '100', null, 'STATE HIGHWAY 1', null, null, 'B')
})

test('reads a direction once when the permit repeats it', async () => {
  await reads('100 SOUTH SAMPLE DR SOUTH', '100', null, 'SAMPLE', 'Dr', 'S', null)
  await reads('100 EAST SAMPLE WAY EAST', '100', null, 'SAMPLE', 'Way', 'E', null)
  await reads('100 SAMPLE DR NORTH', '100', null, 'SAMPLE', 'Dr', 'N', null)
  // A single direction in front can belong to the name.
  await reads('100 WEST SAMPLE DR', '100', null, 'WEST SAMPLE', 'Dr', null, null)
})

test('reads written types', async () => {
  for (const [word, type] of Object.entries({ AVENUE: 'Ave', BOULEVARD: 'Blvd', CIRCLE: 'Cir', COURT: 'Ct', DRIVE: 'Dr', LANE: 'Ln', PARKWAY: 'Pkwy', PLACE: 'Pl', ROAD: 'Rd', STREET: 'St', TRAIL: 'Trl' }))
    await reads('100 SAMPLE ' + word, '100', null, 'SAMPLE', type, null, null)
})

test('takes a letter behind the house number as part of it', async () => {
  await reads('100 A SAMPLE RD', '100A', null, 'SAMPLE', 'Rd', null, null)
  await reads('100 B STATE HIGHWAY 1', '100B', null, 'STATE HIGHWAY 1', null, null, null)
  await reads('100 C SOUTH SAMPLE DR SOUTH', '100C', null, 'SAMPLE', 'Dr', 'S', null)
  for (const letter of ['N', 'S', 'E', 'W']) await reads(`100 ${letter} SAMPLE RD`, '100', letter, 'SAMPLE', 'Rd', null, null)
  // A direction that is written out as well leaves the letter to the number.
  await reads('100 E SOUTH SAMPLE DR SOUTH', '100E', null, 'SAMPLE', 'Dr', 'S', null)
  // These streets are called Y Camp and J Morgan.
  await reads('100 Y CAMP RD', '100', null, 'Y CAMP', 'Rd', null, null)
  await reads('100 J MORGAN BLVD', '100', null, 'J MORGAN', 'Blvd', null, null)
})

test('refuses what does not name one place', async () => {
  for (const line of ['SAMPLE ST', '0 SAMPLE ST', '100', '100 A', '100A B SAMPLE ST', '100 5A SAMPLE ST', '100 101 SAMPLE CIR', '100 SAMPLE 5', '100 SAMPLE RUN B', '100 SAMPLE CT 5',
    '100 SAMPLE CT TIGER CHASE', '100 SAMPLE NORTH', '100 SAMPLE N', '100 E STATE HIGHWAY 1', '100 PB SOUTH SAMPLE DR SOUTH', '100 A E SOUTH SAMPLE DR SOUTH', '100 COUNTY ROAD', '100 SAMPLE HIGHWAY', '100 UNIT 5', '100 SAMPLE CHASE LOT 5', '100 COUNTY ROAD F'])
    await assert.rejects(address(line), /Ambiguous street or unit|Missing or invalid|Missing Douglas/, line)
  await assert.rejects(address('100 SAMPLE CHASE UNIT 5', 'UNIT 6'), /Ambiguous/)
  await assert.rejects(address('100 SAMPLE CHASE', 'REAR'), /Ambiguous/)
})
