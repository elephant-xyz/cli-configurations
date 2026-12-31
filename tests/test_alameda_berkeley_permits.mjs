// Offline tests for the Berkeley permits in Alameda County. All places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const url = 'https://services1.arcgis.com/IYiCpZoSIq9lAxi8/arcgis/rest/services/New_Building_Permits_Jan15_May21/FeatureServer/0/query'
// `street` and `geocoder` are the two ways the page writes the street, `unit` follows the street in the full address.
const publish = ([number, name, type], geocoder, { unit = '', homes = 1, city = 'Berkeley', zip = '94700', own = 'BERKELEY, CA 94700' } = {}) =>
  runHandler('CA/Alameda/transforms/property_improvement_services1', {
    permit: {
      request: { method: 'GET', url, multiValueQueryString: { where: ["ObjectID=7 AND PermitNumber='B2019-00001'"], outFields: ['*'] } },
      body: { features: [{ attributes: {
        ObjectID: 7, PermitNumber: 'B2019-00001', Parcel_Number: '900 000100100', StreetNumber: number, StreetName: name, StreetType: type,
        FullAddress: `${[number, name, type].filter(x => x && x !== 'NULL').join(' ')}${unit && ' ' + unit}, ${own}`, Match_addr: geocoder && `${geocoder}, ${city}, California, ${zip}`,
        Issuance_Status: 'Issued', RecordStatus: 'Issued', Work_Type: 'New', SubType: 'Residential', NumberUnits: homes, ApplicationDate: Date.parse('2019-01-02'), Issuance_Date: Date.parse('2019-03-04'),
      } }] },
    },
  })
const ones = ['FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'EIGHTH', 'NINTH', 'TENTH']
const place = ({ files: { normalized_address: a } }) => [a.street_number, a.street_name, a.street_suffix_type, a.unit_identifier]

test('reads a street that the geocoder writes another way', async () => {
  for (const [street, geocoder] of [
    [['100', 'SAMPLE', 'Ave'], '100 Sample Ave'], [['100', 'SAMPLE', 'Ave'], '100 Sample Av'], [['100', 'SAMPLE', 'Way'], '100 Sample Wy'], [['100', 'SAMPLE', 'Way'], ''],
    ...['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'].map((n, i) => [['100', ones[i], 'St'], `100 ${n} St`]),
    ...['61st', '62nd', '63rd', '64th', '65th', '66th', '67th', '68th', '69th'].map((n, i) => [['100', 'SIXTY-' + ones[i], 'St'], `100 ${n} St`]),
    [['100', 'M L KING JR', 'Way'], '100 Martin Luther King Jr Way'], [['100', 'THE PLAZA', 'Dr'], '100 Plaza Dr'],
  ]) {
    // The address stays as the city writes it.
    assert.deepEqual(place(await publish(street, geocoder)), [...street, null], geocoder)
  }
  assert.deepEqual(place(await publish(['100', 'SAMPLE', 'NULL'], '100 Sample')), ['100', 'SAMPLE', null, null])
})

test('reads the unit after the street', async () => {
  for (const unit of ['B', '1', '201']) assert.deepEqual(place(await publish(['100', 'FIFTH', 'St'], '100 5th St', { unit })), ['100', 'FIFTH', 'St', unit])
  assert.deepEqual(place(await publish(['100', 'SAMPLE', 'St'], '', { unit: 'C' })), ['100', 'SAMPLE', 'St', 'C'])
  const { mapped } = await publish(['100', 'SAMPLE', 'St'], '', { unit: 'C' })
  assert.deepEqual(mapped.filter(x => x.field === 'unit_identifier').map(x => x.selector.at(-1)), ['FullAddress'])
  assert.deepEqual(place(await publish(['100', 'SAMPLE', 'St'], '100 Sample St', { unit: '1', homes: null })), ['100', 'SAMPLE', 'St', '1'])
  // A permit for a whole building is not for one unit. Without a unit it is read.
  assert.equal((await publish(['100', 'SAMPLE', 'St'], '100 Sample St', { unit: '1', homes: 50 })).kind, 'reject')
  assert.deepEqual(place(await publish(['100', 'SAMPLE', 'St'], '100 Sample St', { homes: 50 })), ['100', 'SAMPLE', 'St', null])
  // A word, a direction or more than one part is not a unit.
  for (const unit of ['VCANT', 'N', 'S', 'E', 'W', '0', '12345', 'B 2', 'REAR'])
    assert.deepEqual(await publish(['100', 'SAMPLE', 'St'], '100 Sample St', { unit }), { kind: 'reject', reason: 'INVALID_SOURCE_EVIDENCE' }, unit)
})

test('refuses a permit when the geocoder shows another place', async () => {
  const street = ['100', 'FIFTH', 'St']
  for (const args of [
    ['100 6th St'], ['102 5th St'], ['100 5th Ave'], ['5th St'], ['100 5th St', { city: 'Albany' }], ['100 5th St', { zip: '94701' }], ['100 5th St', { unit: 'B', zip: '94701' }],
  ]) await assert.rejects(publish(street, ...args), /Conflicting geocoder address/, JSON.stringify(args))
  for (const [other, geocoder] of [[['100', 'SIXTY-SECOND', 'St'], '100 2nd St'], [['100', 'SIXTY-TENTH', 'St'], '100 610th St'], [['100', 'FIFTH', 'Ave'], '100 5th Ave'], [['100', 'SAMPLE', 'St'], '100 0th St']])
    await assert.rejects(publish(other, geocoder), /Conflicting geocoder address/, geocoder)
  for (const own of ['ALBANY, CA 94700', 'BERKELEY, CA 99999']) assert.equal((await publish(street, '', { own })).kind, 'reject', own)
  assert.equal((await publish(['0', 'SAMPLE', 'St'], 'Sample St')).kind, 'reject')
})
