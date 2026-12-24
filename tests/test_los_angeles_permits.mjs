import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const id = '01234-56789-01234'
const permit = primary_address => runHandler('CA/Los_Angeles/transforms/permits', { 'permit-pi9x-tg5x': {
  request: { method: 'GET', url: 'https://data.lacity.org/resource/pi9x-tg5x.json', multiValueQueryString: { permit_nbr: [id] } },
  body: [{ permit_nbr: id, issue_date: '2020-01-02T00:00:00.000', primary_address, zip_code: '90001' }],
} }, { captures: { request_identifier: id } })

test('Los Angeles permits: number ranges and fractions are kept as the city prints them', async () => {
  for (const [line, number, name, suffix, unit] of [
    ['100 N SAMPLE AVE', '100', 'SAMPLE', 'Ave', null], ['100-102 N SAMPLE AVE', '100-102', 'SAMPLE', 'Ave', null],
    ['100 1/2 N SAMPLE AVE', '100 1/2', 'SAMPLE', 'Ave', null], ['100-100 1/2 N SAMPLE AVE', '100-100 1/2', 'SAMPLE', 'Ave', null],
    ['100 1/2-102 1/2 N SAMPLE AVE', '100 1/2-102 1/2', 'SAMPLE', 'Ave', null], ['100 1/2 S AVENUE 99', '100 1/2', 'AVENUE 99', null, null],
    ['100-102 N SAMPLE AVE UNIT 5', '100-102', 'SAMPLE', 'Ave', '5'],
  ]) {
    const address = (await permit(line)).files?.normalized_address
    assert.deepEqual([address?.street_number, address?.street_name, address?.street_suffix_type, address?.unit_identifier], [number, name, suffix, unit], line)
  }
})

test('Los Angeles permits: unclear numbers stay rejected', async () => {
  for (const line of [
    '102-100 N SAMPLE AVE', '100 1/2-100 N SAMPLE AVE', '100-102,104 N SAMPLE AVE', '100 1/2 - 102 N SAMPLE AVE',
    '100-102 N SAMPLE AVE & 1ST ST', '100-102 N SAMPLE AND OAK ST', '100-102 AND 104 N SAMPLE ST', '100-102 N SAMPLE ST #1,2', '00100 N SAMPLE AVE', '0-5 N SAMPLE AVE', '100 1/2-3/4 N SAMPLE AVE', '100-102-104 N SAMPLE AVE', '100 1/2 N SAMPLE DR LOT 12',
    '100-102 N SAMPLE PL BLDG 7', '100 1/2', 'N SAMPLE AVE', '',
  ]) assert.equal((await permit(line)).reason, 'INVALID_PERMIT_ADDRESS', line)
})
