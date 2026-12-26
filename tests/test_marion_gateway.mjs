// All parcels, names, addresses and amounts here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const url = 'https://gateway.ifionline.org/public/download.aspx'
const parcel = '490101100001000999', id = '49-01-01-100-001.000-999'
const base = { parcel, local_parcel: '1000001', street: '12 N MAPLE ST', city: 'INDIANAPOLIS', zip: '46201-0000' }
const run = (transform, source, member, name, row) => runHandler('IN/Marion/transforms/' + transform,
  { [name]: { request: { method: 'POST', url }, body: row, provenance: { source_id: source, member, selector: 'parcel=' + row.parcel } } },
  { parcel: { parcel_identifier: id }, captures: { request_identifier: id } })
const county = row => run('county_gateway', 'gateway_real', 'RealParcel_Marion_49_2025P2026.txt', 'parcel', {
  ...base, property_class: '510', owner: 'DOE, JANE', owner_street: '12 N MAPLE ST', owner_city: 'INDIANAPOLIS', owner_state: 'IN',
  owner_zip: '46201', owner_country: '', transferred: '', land: '000000010000', improvements: '000000020000', total: '000000030000',
  acreage: '', legal: 'MAPLE ADD L1', current_land: '', current_improvements: '', current_total: '', ...row })
const tax = row => run('tax_gateway', 'gateway_tax', 'TAXDATA_MARION_49_2025p2026.txt', 'bill', {
  parcel, local_parcel: base.local_parcel, type: 'R', street: base.street, city: base.city, zip: base.zip,
  land: '000000010000', improvements: '000000020000', total: '000000030000', gross: '000000030000', due: '00000000012345', ...row })
const line = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]
  .map(v => v ?? '-').join('|')

for (const [name, read] of [['County', county], ['Tax', tax]]) {
  test(name + ': land without a street keeps the record, with an empty street', async () => {
    for (const [street, expected] of [
      ['12 N MAPLE ST', '12|N|MAPLE|St|-|-'],
      ['E 96TH ST', '-|E|96TH|St|-|-'],
      ['', '-|-|-|-|-|-'],
      ['COMMON AREA', '-|-|-|-|-|-'],
      ['COMMON AREA 12', '-|-|-|-|-|-'],
      ['1200 COMMON PROPERTY', '1200|-|-|-|-|-'],
      ['00000', '-|-|-|-|-|-'],
      ['R/R', '-|-|-|-|-|-'],
      // A place on the county's grid is not a house number and a street.
      ['9300N 6600W', '-|-|-|-|-|-'],
      ['4790 N 5500 W', '-|-|-|-|-|-'],
      ['8140 MAPLEWALK # A DR', '8140|-|MAPLEWALK|Dr|-|A'],
    ]) {
      const { files, reason } = await read({ street })
      assert.ok(files, street + ': ' + reason)
      assert.equal(line(files.normalized_address), expected, street)
      assert.equal(files.property.parcel_identifier, id)
    }
  })
  test(name + ': an unknown city stays empty', async () => {
    const { files } = await read({ city: 'UNKNOWN' })
    assert.equal(files.normalized_address.city_name, null)
    assert.equal(line(files.normalized_address), '12|N|MAPLE|St|-|-')
  })
  test(name + ': the row of another parcel is refused', async () => {
    assert.equal((await read({ parcel: '490101100001000998' })).kind, 'reject')
  })
}

test('a mailing address without a street or state is left out, the owner stays', async () => {
  for (const row of [{ owner_street: 'COMMON AREA' }, { owner_street: '12 N MAPLE N DR S' }, { owner_state: '' }]) {
    const { files } = await county(row)
    assert.equal(files.person_1.last_name, 'Doe')
    assert.equal(files.normalized_address_mailing, undefined)
  }
})

test('an unusual tax amount does not cost the parcel its record', async () => {
  const written = async row => {
    const { tax: t } = (await tax(row)).files
    return [t.property_land_amount, t.property_building_amount, t.property_assessed_value_amount, t.yearly_tax_amount]
  }
  assert.deepEqual(await written({}), [10000, 20000, 30000, 123.45])
  assert.deepEqual(await written({ total: '000000030001' }), [10000, 20000, 30001, 123.45])
  assert.deepEqual(await written({ gross: '' }), [10000, 20000, 30000, 123.45])
  assert.deepEqual(await written({ land: '', due: '' }), [null, 20000, 30000, null])
})
