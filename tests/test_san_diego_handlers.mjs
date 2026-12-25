import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const parcel = (transform, fields) => runHandler('CA/San_Diego/transforms/' + transform, { parcel: {
  request: {
    method: 'GET', url: 'https://geo.sandag.org/server/rest/services/Hosted/Parcels/FeatureServer/0/query',
    multiValueQueryString: { where: ["apn='1234567800'"], outSR: ['4326'] },
  },
  body: { spatialReference: { wkid: 4326 }, features: [{ centroid: { x: -117, y: 33 }, attributes: {
    apn: '1234567800', apn_8: '12345678', situs_address: 100, situs_street: 'SAMPLE OAK', situs_suffix: 'DR',
    situs_community: 'VISTA', situs_zip: '92083     ', asr_impr: 0, total_lvg_area: 0, unitqty: 0,
    doctype: '1', docnmbr: '123456', docdate: '010220', ...fields,
  } }] },
} })

for (const transform of ['county', 'sales_history']) {
  test('San Diego ' + transform + ': only land without a building may lack a house number', async () => {
    const { files } = await parcel(transform, { situs_address: 0 })
    assert.equal(files.normalized_address.street_number, null)
    assert.equal(files.property.property_type, 'LandParcel')
    for (const fields of [
      { asr_impr: 5 }, { asr_impr: null }, { total_lvg_area: 500 }, { unitqty: 1 }, { unitqty: null }, { situs_suffix: '' },
      { situs_street: '' }, { situs_community: '' }, { situs_suite: '5' }, { nucleus_situs_thru_nbr: 40 }, { situs_address: null },
      { situs_street: 'UNNAMED DIRT' }, { situs_street: 'SAMPLE & OAK' }, { situs_street: 'LOT 5 SAMPLE' }, { situs_street: 'OFF SAMPLE' }, { situs_street: 'US', situs_suffix: 'HWY' },
    ]) assert.equal((await parcel(transform, { situs_address: 0, ...fields })).reason, 'INVALID_SITUS_ADDRESS', JSON.stringify(fields))
  })

  test('San Diego ' + transform + ': a missing city or ZIP is null, a wrong one is an error', async () => {
    const { files } = await parcel(transform, { situs_community: '', situs_zip: '          ', situs_juris: 'VS' })
    assert.deepEqual([files.normalized_address.city_name, files.normalized_address.postal_code], [null, null])
    for (const fields of [{ situs_zip: '10001' }, { situs_zip: '9208' }, { situs_community: 'UNKNOWN' }])
      assert.equal((await parcel(transform, fields)).kind, 'reject', JSON.stringify(fields))
  })

  test('San Diego ' + transform + ': keeps the number range of the source', async () => {
    const range = (from, thru) => parcel(transform, { nucleus_situs_from_nbr: from, nucleus_situs_thru_nbr: thru })
    assert.equal((await range(100, 104)).files.normalized_address.street_number, '100-104')
    assert.equal((await range(100, 100)).files.normalized_address.street_number, '100')
    assert.equal((await range(100, 0)).files.normalized_address.street_number, '100')
    assert.equal((await range(100, 90)).kind, 'reject')
    assert.equal((await range(90, 104)).kind, 'reject')
  })
}

test('San Diego sales_history: a two-digit year is never in the future', async () => {
  const transferred = async docdate => (await parcel('sales_history', { docdate })).files?.sales_history.ownership_transfer_date
  assert.equal(await transferred('051399'), '1999-05-13')
  assert.equal(await transferred('051305'), '2005-05-13')
  assert.equal(await transferred('051349'), undefined)
  assert.equal(await transferred('023099'), undefined)
})

test('San Diego permits: reads fractions and trailing units', async () => {
  const id = 'PDS2020-RESALT-000001'
  const permit = street_address => runHandler('CA/San_Diego/transforms/permits', { permits: {
    request: { method: 'GET', url: 'https://data.sandiegocounty.gov/resource/red2-qccu.json', multiValueQueryString: {
      record_id: [id], record_type: ['Building'],
      $select: ['record_id,parcel_number,record_type,record_category,primary_scope_code,record_status,open_date,issued_date,street_address,city,state,zip_code'],
      $limit: ['101'],
    } },
    body: [{ record_id: id, record_type: 'Building', parcel_number: '123-456-78-00', open_date: '2020-01-02T00:00:00.000',
      street_address, city: 'VISTA', zip_code: '92083' }],
  } }, { captures: { request_identifier: id } })
  for (const [line, number, unit] of [
    ['100 SAMPLE OAK DR 42', '100', '42'], ['100 1/2 SAMPLE OAK ROAD 6', '100 1/2', '6'], ['100 1/2 SAMPLE OAK DR ADU', '100 1/2', 'ADU'], ['100 1/2 SAMPLE OAK DR', '100 1/2', null],
  ]) {
    const { files } = await permit(line)
    assert.equal(files?.normalized_address.street_number, number, line)
    assert.equal(files.normalized_address.unit_identifier, unit)
    assert.equal(files.normalized_address.street_name, 'SAMPLE OAK')
  }
  for (const line of ['100 E ST', '100 E ST 5', '100 SAMPLE OAK E WAY', '100 SAMPLE OAK DR 2ND DU', '100 SAMPLE OAK DR 92083', '100 SAMPLE OAK DR 920831234', '100 1/2 SAMPLE OAK PL 92083', '100 1/2 SAMPLE OAK ST A', '100 1/2 SAMPLE OAK ST ADU #2', '100 COUNTY RD 12', 'NO ADDRESS'])
    assert.equal((await permit(line)).kind, 'reject', line)
})
