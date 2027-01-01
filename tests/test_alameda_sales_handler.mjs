// Offline tests for the Alameda ownership transfers. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const id = '900-1-1'
const at = day => Date.parse(day + 'T00:00:00Z')
const base = {
  sort_apn: '900 000100100', apn: id, use_cd: '1100', use_name: 'SAMPLE USE', street_num: '100', pre_dir: '', street_name: 'SAMPLE', street_suffix: 'ST', post_dir: '',
  unit_desig: '', unit_num: '', city_name: 'SAMPLEVILLE', state_cd: 'CA', zip_cd: '94500', zip_plus_4: '', doc_dt: at('2025-02-02'), transfer_dt: at('2025-02-02'),
  doc_prefix: '2025', doc_series: '12345', value_from_trans_tax: '500000', doc_parcel_count: '1',
}
const internal = { doc_prefix: null, doc_series: '320000', doc_dt: at('2025-05-05'), transfer_dt: at('2025-05-05'), value_from_trans_tax: '      ' }
const publish = (...rows) => runHandler('CA/Alameda/transforms/sales_history_services5_sales_history', {
  sales: {
    request: { method: 'GET', url: 'https://services5.arcgis.com/ROBnTHSNjoZ2Wm1P/arcgis/rest/services/Assessor_Office_Ownership_Transfer_List/FeatureServer/1/query', multiValueQueryString: { where: [`apn='${id}'`], outFields: ['*'] } },
    body: { features: rows.map(r => ({ attributes: { ...base, ...r } })) },
  },
})

test('publishes a transfer that has no recording year', async () => {
  // Both sides of a transfer have a row.
  const { files, links } = await publish({}, { ...internal, name_type: 'TRANSFEROR' }, { ...internal, name_type: 'TRANSFEREE' })
  assert.deepEqual(files.sales_history_2025012345, { ownership_transfer_date: '2025-02-02', purchase_price_amount: 500000 })
  assert.deepEqual(files.sales_history_0000320000, { ownership_transfer_date: '2025-05-05' })
  assert.deepEqual(links.filter(l => l.startsWith('property > sales_history')), ['property > sales_history_0000320000', 'property > sales_history_2025012345'])
  const file = files.file_0000320000
  assert.equal(file.name, 'Alameda ownership transfer 320000 of 2025-05-05, without a recording year')
  assert.equal(new URL(file.original_url).searchParams.get('where'), `apn='${id}' AND doc_prefix IS NULL AND doc_series='320000'`)
  assert.equal(files.file_2025012345.name, 'Alameda ownership transfer 2025012345 recorded 2025-02-02')
  assert.equal(new URL(files.file_2025012345.original_url).searchParams.get('where'), `apn='${id}' AND doc_prefix='2025' AND doc_series='12345'`)
})

test('refuses a transfer that cannot be identified', async () => {
  for (const row of [{ doc_prefix: '25' }, { doc_series: null }, { ...internal, doc_series: '' }, { ...internal, doc_series: 'A1' }, { ...internal, transfer_dt: null }])
    await assert.rejects(publish(row), /Unidentified transfer/, JSON.stringify(row))
  for (const row of [{ doc_prefix: '2024' }, { doc_prefix: '0000' }, { doc_prefix: '1800' }, { ...internal, doc_series: '0' }, { ...internal, transfer_dt: at('1800-01-01') }])
    await assert.rejects(publish(row), /Recording year mismatch/, JSON.stringify(row))
  await assert.rejects(publish(internal, { ...internal, transfer_dt: at('2025-05-06') }), /Conflicting transfer rows/)
})

test('calls a condo a unit only when its number is known', async () => {
  const kind = async row => { const { property: p, normalized_address: a } = (await publish(row)).files; return [p.property_type, p.property_usage_type, a.unit_identifier] }
  assert.deepEqual(await kind({ use_cd: '7300', unit_desig: '#', unit_num: '5' }), ['Unit', 'Residential', '5'])
  assert.deepEqual(await kind({ use_cd: '7300' }), ['LandParcel', 'Residential', null])
  assert.deepEqual(await kind({ unit_desig: '#', unit_num: '5' }), ['LandParcel', 'Residential', '5'])
})
