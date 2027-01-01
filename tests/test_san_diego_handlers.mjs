import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'
import { fetch as fetchAssessment } from '../states/CA/San_Diego/sources/arcc/prepare/handler.js'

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

  test('San Diego ' + transform + ': reads a ZIP+4 with a space and half a house number', async () => {
    const read = async fields => {
      const { files, reason } = await parcel(transform, fields)
      const a = files?.normalized_address
      return a ? [a.street_number, a.postal_code, a.plus_four_postal_code] : reason
    }
    assert.deepEqual(await read({ situs_zip: '92083 1234' }), ['100', '92083', '1234'])
    assert.deepEqual(await read({ situs_zip: '92083-1234' }), ['100', '92083', '1234'])
    assert.deepEqual(await read({ situs_fraction: '1/2' }), ['100 1/2', '92083', null])
    for (const fields of [
      { situs_zip: '92083 123' }, { situs_zip: '920831234' }, { situs_zip: '85001 1234' }, { situs_fraction: '1' }, { situs_fraction: 'A' },
      { situs_fraction: '1/2', nucleus_situs_thru_nbr: 104 }, { nucleus_situs_thru_fractn: '1/2' }, { situs_fraction: '1/2', situs_address: 0 },
    ]) assert.equal(await read(fields), 'INVALID_SITUS_ADDRESS', JSON.stringify(fields))
  })
}

test('San Diego sales_history: a two-digit year is never in the future', async () => {
  const transferred = async docdate => (await parcel('sales_history', { docdate })).files?.sales_history.ownership_transfer_date
  assert.equal(await transferred('051399'), '1999-05-13')
  assert.equal(await transferred('051305'), '2005-05-13')
  assert.equal(await transferred('051349'), undefined)
  assert.equal(await transferred('023099'), undefined)
})

const countyPermit = (street_address, fields) => {
  const id = 'PDS2020-RESALT-000001'
  return runHandler('CA/San_Diego/transforms/permits', { permits: {
    request: { method: 'GET', url: 'https://data.sandiegocounty.gov/resource/red2-qccu.json', multiValueQueryString: {
      record_id: [id], record_type: ['Building'],
      $select: ['record_id,parcel_number,record_type,record_category,primary_scope_code,record_status,open_date,issued_date,street_address,city,state,zip_code'],
      $limit: ['101'],
    } },
    body: [{ record_id: id, record_type: 'Building', parcel_number: '123-456-78-00', open_date: '2020-01-02T00:00:00.000',
      street_address, city: 'VISTA', zip_code: '92083', ...fields }],
  } }, { captures: { request_identifier: id } })
}

test('San Diego permits: reads fractions and trailing units', async () => {
  for (const [line, number, unit] of [
    ['100 SAMPLE OAK DR 42', '100', '42'], ['100 1/2 SAMPLE OAK ROAD 6', '100 1/2', '6'], ['100 1/2 SAMPLE OAK DR ADU', '100 1/2', 'ADU'], ['100 1/2 SAMPLE OAK DR', '100 1/2', null],
    ['100 SAMPLE OAK DR 2ND D.U.', '100', '2ND DU'], ['100 1/2 SAMPLE OAK DR 2ND DU', '100 1/2', '2ND DU'], ['100 SAMPLE OAK WAY 8-F', '100', '8-F'],
  ]) {
    const { files } = await countyPermit(line)
    assert.equal(files?.normalized_address.street_number, number, line)
    assert.equal(files.normalized_address.unit_identifier, unit)
    assert.equal(files.normalized_address.street_name, 'SAMPLE OAK')
  }
  for (const line of ['100 E ST', '100 E ST 5', '100 SAMPLE OAK E WAY', '100 SAMPLE OAK DR 3RD DU', '100 SAMPLE OAK DR 5 - 8', '100 SAMPLE OAK DR 1-21', '100 SAMPLE OAK DR 20 B', '100 SAMPLE OAK DR A & B', '100 SAMPLE OAK DR 92083', '100 SAMPLE OAK DR 920831234', '100 1/2 SAMPLE OAK PL 92083', '100 1/2 SAMPLE OAK ST A', '100 1/2 SAMPLE OAK ST ADU #2', '100 COUNTY RD 12', 'NO ADDRESS'])
    assert.equal((await countyPermit(line)).kind, 'reject', line)
})

test('San Diego permits: reads a direction before the street type, remarks and a town in the ZIP column', async () => {
  const read = async (line, fields) => {
    const { files, reason } = await countyPermit(line, fields)
    const a = files?.normalized_address
    return a ? [a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier, a.city_name, a.postal_code].join('|') : reason
  }
  assert.equal(await read('100 MEADOW GLEN E WAY'), 'MEADOW GLEN|Way|E||VISTA|92083')
  assert.equal(await read('100 MEADOW GLEN W WAY 2ND D.U.'), 'MEADOW GLEN|Way|W|2ND DU|VISTA|92083')
  assert.equal(await read('100 SUNRISE E DR'), 'SUNRISE|Dr|E||VISTA|92083')
  assert.equal(await read('100 JACK N JILL LN'), 'JACK N JILL|Ln|||VISTA|92083')
  assert.equal(await read('100 M & R RANCH RD'), 'M & R RANCH|Rd|||VISTA|92083')
  for (const line of ['100 LAZY S DR', '100 GIDEON N CIR', '100 GIDEON N CRK', '100 OAK N ELM LN']) assert.equal(await read(line), 'AMBIGUOUS_STREET_NAME', line)
  for (const remark of ['/PARK', '(PARK)', '(SPRINT)']) assert.equal(await read('100 SAMPLE OAK RD ' + remark), 'SAMPLE OAK|Rd|||VISTA|92083', remark)
  for (const line of ['100 SAMPLE OAK RD (OTHER)', '100 SAMPLE OAK & ELM RD', '100 M & R RANCH RD MAIN', '0 SAMPLE OAK RD']) assert.equal(await read(line), 'INVALID_SITUS_ADDRESS', line)
  assert.equal(await read('100 SAMPLE OAK RD', { city: undefined, zip_code: 'EL CAJON' }), 'SAMPLE OAK|Rd|||EL CAJON|')
  assert.equal(await read('100 VIA PRUEBA 101A', { city: undefined, zip_code: 'EL CAJON' }), 'INVALID_SITUS_ADDRESS')
  for (const fields of [{ zip_code: 'EL CAJON' }, { city: undefined, zip_code: 'ELSEWHERE' }, { zip_code: '92083O' }]) assert.equal(await read('100 SAMPLE OAK RD', fields), 'INVALID_SITUS_ADDRESS')
})

const assessment = {
  Parcel_number: '1234567800', Assessment_year: '2026', Situs_state: 'CA', Situs_st_nbr: 100, Situs_st_name: 'SAMPLE OAK', Situs_st_type: 'DR',
  Situs_Community: 'VISTA', Situs_zip: '92083', Situs_unit_nbr: '', Situs_prfx_dir: '', Situs_sffx_dir: '', Situs_fraction: '',
  Land_Value: 100, Improvements_Value: 200, Total_assessed_value: 300, Total_exemptions_value: 0, Net_taxable_value: 300,
}

// Downloads the answer with the real source, so the transform reads what the source saves.
async function tax(body, archive) {
  const captures = {}
  await fetchAssessment({ input: { parcel_id: '1234567800' }, tools: {
    http: { get: async url => ({ status: 200, body, json: () => body, request: {
      method: 'GET', url: url.split('?')[0], multiValueQueryString: { parcelNumber: [new URL(url).searchParams.get('parcelNumber')] },
    } }) },
    capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } },
  } })
  return runHandler('CA/San_Diego/transforms/tax', captures, archive)
}

test('San Diego tax: comes from the assessor alone', async () => {
  const { files, links } = await tax([assessment])
  assert.deepEqual([files.tax.tax_year, files.tax.property_assessed_value_amount], [2026, 300])
  assert.equal(files.property.parcel_identifier, '1234567800')
  assert.deepEqual([files.normalized_address.street_number, files.normalized_address.postal_code, files.normalized_address.plus_four_postal_code], ['100', '92083', null])
  assert.ok(links.includes('normalized_address > source_http_request_assessment'))
})

test('San Diego tax: a blank city, state or ZIP is left out as in County, a wrong one is rejected', async () => {
  const blank = { Situs_state: '  ', Situs_Community: ' ', Situs_zip: '' }
  for (const [fields, city, zip] of [
    [blank, null, null], [{ Situs_state: ' ' }, 'VISTA', '92083'], [{ Situs_Community: '' }, null, '92083'], [{ Situs_zip: ' ' }, 'VISTA', null],
  ]) {
    const { normalized_address: address } = (await tax([{ ...assessment, ...fields }])).files
    assert.deepEqual([address.street_number, address.street_name, address.city_name, address.postal_code, address.state_code], ['100', 'SAMPLE OAK', city, zip, 'CA'])
  }
  for (const [fields, reason] of [
    [{ Situs_state: 'AZ' }, 'INVALID_ASSESSMENT'], [{ Situs_state: null }, 'INVALID_ASSESSMENT'], [{ Situs_zip: '85001' }, 'INVALID_SITUS_ADDRESS'],
    [{ Situs_zip: '9208' }, 'INVALID_SITUS_ADDRESS'], [{ Situs_Community: 'UNKNOWN' }, 'INVALID_SITUS_ADDRESS'],
    [{ ...blank, Situs_st_nbr: 0 }, 'INVALID_SITUS_ADDRESS'], [{ ...blank, Situs_st_name: ' ' }, 'INVALID_SITUS_ADDRESS'],
  ]) assert.deepEqual(await tax([{ ...assessment, ...fields }]), { kind: 'reject', reason }, JSON.stringify(fields))
})

test('San Diego tax: reads half a house number', async () => {
  const read = async Situs_fraction => (await tax([{ ...assessment, Situs_fraction }])).files?.normalized_address.street_number
  assert.deepEqual([await read('1/2 '), await read(' '), await read('1'), await read('A')], ['100 1/2', '100', undefined, undefined])
})

test('San Diego: County, Sales History and Tax write the street type as the lexicon does', async () => {
  for (const [type, expected] of [
    ['TRLS', 'Trl'], ['LP', 'Loop'], ['WY', 'Way'], ['LANE', 'Ln'], ['PKY', 'Pkwy'], ['COVE', 'Cv'], ['AVE', 'Ave'], ['DR', 'Dr'], ['', null],
    ['TR', 'Tr'], // It can be a terrace or a trail, so the lexicon still refuses it.
  ]) {
    const results = [await parcel('county', { situs_suffix: type }), await parcel('sales_history', { situs_suffix: type }), await tax([{ ...assessment, Situs_st_type: type }])]
    assert.deepEqual(results.map(({ files }) => files.normalized_address.street_suffix_type), [expected, expected, expected], type)
  }
})

test('San Diego tax: a parcel without a secured assessment is skipped, several are rejected', async () => {
  assert.deepEqual(await tax([]), { kind: 'skip', reason: 'NO_SECURED_ASSESSMENT' })
  assert.deepEqual(await tax([assessment, { ...assessment, Assessment_year: '2025' }]), { kind: 'reject', reason: 'SEVERAL_ASSESSMENTS' })
})

test('San Diego tax: an archive or answer of another parcel is rejected', async () => {
  const mismatch = { kind: 'reject', reason: 'PARCEL_IDENTIFIER_MISMATCH' }
  for (const body of [[assessment], []]) {
    for (const request_identifier of [null, '1234567800', '123-456-78-00'])
      assert.notEqual((await tax(body, { captures: { request_identifier } })).reason, mismatch.reason)
    assert.deepEqual(await tax(body, { captures: { request_identifier: '1234567801' } }), mismatch)
    assert.deepEqual(await tax(body, { parcel: { parcel_identifier: '1234567801' } }), mismatch)
  }
  const request = number => ({ method: 'GET', url: 'https://www.sdarcc.gov/bin/cosd/parcel-request', multiValueQueryString: { parcelNumber: [number] } })
  const transform = (number, body) => runHandler('CA/San_Diego/transforms/tax', { assessment: { request: request(number), body } })
  assert.deepEqual(await transform(1234567800, [{ ...assessment, Parcel_number: 1234567800 }]), mismatch)
  assert.deepEqual(await transform('1234567801', [assessment]), mismatch)
  assert.deepEqual(await transform('1234567800', { error: 'down' }), mismatch)
})

test('San Diego arcc: any other answer is an error that names its shape', async () => {
  await assert.rejects(tax([{ ...assessment, Parcel_number: '1234567801' }]), /another parcel/)
  await assert.rejects(tax([assessment, { ...assessment, Parcel_number: '1234567801' }]), /another parcel/)
  await assert.rejects(tax([null]), /another parcel/)
  await assert.rejects(tax({ error: 'down' }), /error/)
  await assert.rejects(tax(null), /null/)
})
