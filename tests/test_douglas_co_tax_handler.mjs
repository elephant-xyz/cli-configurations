// Offline tests for the Douglas, CO assessment history. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const id = '100000000001'
const row = (taxYear, abstractCode, abstractCodeDescription, actualValue, assessedValue) => ({
  taxYear, abstractCode, abstractCodeDescription, actualValue, assessedValue, millLevy: 80, taxDollars: assessedValue * 0.08,
  alternateAssessedValue: 0, alternateMillLevy: 0, alternateTaxDollars: 0,
})
const history = (tax_year, actual_value, assessed_value) => ({ tax_year, actual_value, assessed_value, taxable_value: actual_value, taxable_assessed_value: assessed_value })

function publish(value_history, actual_value_sum = 300000) {
  const account = {
    state_parcel_number: id, account_number: 'R0000001', account_status: 'Active', account_type: 'Residential', tax_district_number: '0001', legal_description: 'LOT 1 BLK 2 SAMPLE SUB',
    land_survey: { county: 'Douglas', state: 'Colorado', township: '6', range: '67', section: '1' }, tax_authority_ids: [1], actual_value_sum, value_history,
    primary_address: { address_number: '100', street_name: 'SAMPLE', street_type: 'ST', street_address: '100 SAMPLE ST', city: 'SAMPLEVILLE', zip_code: '80100' },
  }
  const card = {
    isPrivate: false, stateParcelNumber: id, accountNumber: 'R0000001', accountType: 'Residential', taxDistrictNumber: '0001', legalDescription: account.legal_description,
    addresses: [{ isPrimary: true, street: '100 SAMPLE ST', city: 'SAMPLEVILLE', state: 'CO', zipCode: '80100' }], latitude: 39.4, longitude: -104.9, township: '6', range: '67', section: '1',
    taxAuthorities: [{ id: 1, name: 'Douglas County Government' }],
    valuesByAbstractCode: [row(2024, '1', 'IMPROVED RESIDENTIAL LAND', 90000, 6000), row(2024, '2', 'SINGLE FAMILY RES - IMPS', 160000, 11000), row(2025, '1', 'IMPROVED RESIDENTIAL LAND', 100000, 7000), row(2025, '2', 'SINGLE FAMILY RES - IMPS', 200000, 13000)],
  }
  return runHandler('CO/Douglas/transforms/tax_apps', {
    account: { request: { method: 'POST', url: 'https://apps.douglas.co.us/assessor/account-query', json: { query: { term: { state_parcel_number: id } }, size: 2 } }, body: { timed_out: false, _shards: { failed: 0 }, hits: { total: 1, hits: [{ _id: 'R0000001', _source: account }] } } },
    card: { request: { method: 'GET', url: 'https://apps.douglas.co.us/realware/DATA/2025/detail/R0000001.json' }, body: card },
  })
}
const values = ({ files }) => [2024, 2025].map(y => files['tax_' + y]).map(t => [t.property_market_value_amount, t.property_assessed_value_amount, t.property_taxable_value_amount])

test('publishes the values that both pages show', async () => {
  assert.deepEqual(values(await publish([history(2024, 250000, 17000), history(2025, 300000, 20000)])), [[250000, 17000, 17000], [300000, 20000, 20000]])
})

test('reads a history that counts every value twice, without its taxable value', async () => {
  assert.deepEqual(values(await publish([history(2024, 500000, 34000), history(2025, 600000, 40000)])), [[250000, 17000, undefined], [300000, 20000, undefined]])
})

test('refuses values that conflict in another way', async () => {
  for (const [rows, sum] of [
    [[history(2024, 250000, 17000), history(2025, 600000, 40000)]], // only the newest year is double
    [[history(2024, 500000, 34000), history(2025, 300000, 20000)]], // only the older year is double
    [[history(2024, 500000, 34000), history(2025, 600000, 20000)]], // the assessed value is not double
    [[history(2024, 500000, 34000), history(2025, 600000, 40000)], 600000], // the page's own total is not the card's
    [[history(2024, 750000, 51000), history(2025, 900000, 60000)]],
    [[history(2024, 250000, 17000), history(2025, 300001, 20000)]],
  ]) await assert.rejects(publish(rows, sum), /Assessment conflict/, JSON.stringify(rows))
})
