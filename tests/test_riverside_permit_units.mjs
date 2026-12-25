import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const run = site_addr => runHandler('CA/Riverside/transforms/permits', { permit: {
  request: { method: 'GET', url: 'https://corstat.coronaca.gov/resource/2agx-camz.json',
    multiValueQueryString: { $where: ["site_apn='100000001' AND issued IS NOT NULL AND permit_no='B00-00001'"] } },
  body: [{ permit_no: 'B00-00001', issued: '2020-01-02', site_apn: '100000001', site_addr, site_city: 'CORONA', site_zip: '92879' }],
} })

test('Riverside permits: a number after the street type is the unit', async () => {
  for (const [line, name, type, unit] of [
    ['100 N SAMPLE OAK ST 106', 'SAMPLE OAK', 'St', '106'],
    ['100 W 10TH ST 6', '10TH', 'St', '6'],
    ['100 SAMPLE DR 2B', 'SAMPLE', 'Dr', '2B'],
    ['100 SAMPLE DR #106', 'SAMPLE', 'Dr', '106'],
    ['100 SAMPLE DR', 'SAMPLE', 'Dr', null],
  ]) {
    const address = (await run(line)).files?.normalized_address
    assert.deepEqual([address?.street_name, address?.street_suffix_type, address?.unit_identifier], [name, type, unit], line)
  }
  for (const line of ['100 SAMPLE ST 1-2', '100 SAMPLE ST 101 & 102', '100 SAMPLE ST 1/2', '100 SAMPLE ST 0', '100 COUNTY RD 5', '100 STATE RD 5', '100 N ST 5', '100 ST 5',
    '100 SAMPLE ST 5 #6', '100 SAMPLE ST 5 6', '100 SAMPLE ST 5 OAK AVE 6', '100 SAMPLE PL 5 OAK AVE 6', '100 SAMPLE ST 1.5', '100 SAMPLE ST AND OAK ST 6', '100 SAMPLE AT OAK ST 6', '100 SAMPLE ST - OAK ST 6', '100 SAMPLE ST OAK ST 6', '100 SAMPLE ST-OAK ST 6', '100 SAMPLE PKWY OAK ST 6', '100 SAMPLE-ST-OAK ST 6', '100 SAMPLE ST 92879'])
    assert.equal((await run(line)).reason, 'INVALID_SITUS_ADDRESS', line)
})
