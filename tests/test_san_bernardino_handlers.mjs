import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const APN = '012345678'
const bulk = ({ number = 100, name = 'SAMPLE OAK', type = 'RD', zip = '92311', use = '000', value = '0', city = 'BARSTOW' }) =>
  runHandler('CA/San_Bernardino/transforms/property_bulk', { parcel: {
    request: {
      method: 'GET',
      url: 'https://services.arcgis.com/aA3snZwJfFkVyDuP/arcgis/rest/services/Internal_SB_County_Parcels_ForPublicView/FeatureServer/0/query',
      multiValueQueryString: {
        where: ['1=1'], outFields: ['*'], orderByFields: ['OBJECTID ASC'], resultType: ['standard'], resultRecordCount: ['10000'],
        returnGeometry: ['false'], returnCentroid: ['true'], outSR: ['4326'], f: ['json'],
      },
    },
    body: { spatialReference: { wkid: 4326 }, features: [{ centroid: { x: -117, y: 34 }, attributes: {
      APN, OBJECTID: 1, SITUS_NBR: number, SITUS_NAME: name, SITUS_TYPE: type, SITUS_CITY: city, SITUS_ZIP: zip,
      SITUS_ADDRESS: [number, name, type, city, 'CA', zip].filter(x => x != null).join(' '), TYPEUSE: use, IMPR_VALUE: value,
    } }] },
  } }, { captures: { request_identifier: APN }, parcel: { parcel_identifier: APN } })

const report = transform => ({ number = 100, name = 'SAMPLE OAK', type = 'RD', zip = '92311', use = '000', value = '0', unit = '', legal = '', city = 'BARSTOW' }) => {
  const apn = APN + '0000'
  const year = (rvh_RollYear, rvh_ImprovementValue) => ({ rvh_ParcelNumber: apn, rvh_Supplement: 'NO', rvh_RollYear, rvh_ImprovementValue, rvh_TotalValue: '9', rvh_NetValue: '9' })
  return runHandler('CA/San_Bernardino/transforms/' + transform, { report: {
    request: { method: 'POST', url: 'https://arcportal.sbcounty.gov:2031/api/SQLData/SQLGatherParcelReportDataFromAPN', json: { apn } },
    body: {
      parcelMainData: [{
        f_PARCEL_NBR: apn, f_ADDR_TYPE: 'ST', f_STATE: 'CA', f_STREET_NBR: String(number || ''), f_STREET_NAME: name, f_STREET_SUFF: type ?? '',
        f_STREET_QUAL: unit, f_CITY: city, f_ZIP_CODE: zip === '00000' ? '' : zip, p_LEGL_LOT: '1', p_LEGL_UNIT: legal,
        p_USE_CODE: { '000': '0000 | VACANT', '530': '0530 | CONDO', '536': '0536 | DET CONDO' }[use] ?? '0510 | SFR',
      }],
      // A building in any roll year is no proof of vacant land.
      rollValueHistoryList: [year('2020', '0'), year('2026', value)],
      parcelHistoryList: [{ ph_ParcelNumber: apn, ph_EventGroup: 'TOT', ph_TableData: 'TRANSFER - SAMPLE', ph_EventDate: '01-02-2020' }],
    },
  } })
}

for (const [group, run] of [['property_bulk', bulk], ['sales', report('sales')], ['taxes', report('taxes')]]) {
  const address = async fields => (await run(fields)).files?.normalized_address

  test('San Bernardino ' + group + ': only vacant land may lack a house number', async () => {
    const land = await address({ number: 0 })
    assert.deepEqual([land?.street_number, land?.street_name, land?.street_suffix_type], [null, 'SAMPLE OAK', 'Rd'])
    for (const fields of [
      { value: '5' }, { use: '510' }, { name: null, type: null }, { type: null }, { name: 'LOT 5 SAMPLE' }, { name: 'US', type: 'HWY' },
      { name: 'SAMPLE AND OAK' }, { name: 'SAMPLE ST & OAK' }, { name: 'SAMPLE ST @ OAK' }, { name: 'OFF SAMPLE' }, { name: '12 SAMPLE' }, { name: 'UNKNOWN' }, { name: 'UNNAMED DIRT' },
    ]) assert.equal((await run({ number: 0, ...fields })).reason, 'MISSING_OR_AMBIGUOUS_SITUS', JSON.stringify(fields))
  })

  test('San Bernardino ' + group + ': cities and types the county writes its own way', async () => {
    const home = { use: '510', value: '5' }
    for (const [city, name] of [
      ['29 PALMS', 'TWENTYNINE PALMS'], ['TWENTYNINE PALMS', 'TWENTYNINE PALMS'],
      ['SILVER LAKES (HELEND', 'SILVER LAKES'], ['SILVER LAKES (HELENDALE)', 'SILVER LAKES'],
    ]) assert.equal((await address({ city, ...home }))?.city_name, name)
    for (const city of ['30 PALMS', '29 PALMS 5', '29', 'BARSTOW (HELEND'])
      assert.equal((await run({ city, ...home })).reason, 'MISSING_OR_AMBIGUOUS_SITUS')
    for (const [type, code] of [['TR', 'Trl'], ['TRL', 'Trl'], ['TER', 'Ter'], ['RTE', 'Rte']])
      assert.equal((await address({ type, ...home }))?.street_suffix_type, code)
    assert.equal((await run({ type: 'TX', ...home })).reason, 'MISSING_OR_AMBIGUOUS_SITUS')
    assert.equal((await run({ name: 'STATE', type: 'RTE', ...home })).reason, 'MISSING_OR_AMBIGUOUS_SITUS')
  })

  test('San Bernardino ' + group + ': an unknown ZIP is null, a wrong one is rejected', async () => {
    const home = await address({ zip: '00000', use: '510', value: '5' })
    assert.deepEqual([home?.street_number, home?.postal_code], ['100', null])
    assert.equal((await address({})).postal_code, '92311')
    for (const fields of [{ zip: '10001' }, { zip: '9231' }, { zip: '00000', type: null }, { zip: '00000', name: 'US', type: 'HWY' }])
      assert.equal((await run(fields)).reason, 'MISSING_OR_AMBIGUOUS_SITUS', JSON.stringify(fields))
  })
}

test('San Bernardino sales, taxes: the unit of the address, not of the condominium plan', async () => {
  for (const group of ['sales', 'taxes']) {
    const run = fields => report(group)({ use: '530', value: '5', ...fields })
    for (const [unit, expected, legal] of [
      ['UNIT 5', '5'], ['# 5', '5'], ['#5-B', '5-B'], ['UNIT# 5', '5'], ['STE 102', '102'], ['U-9', '9'], ['U12', '12', '12'], ['NO. 7', '7'], ['UNIT E5', 'E5'],
      ['204', '204', '21'], ['F', 'F', '18'], ['UNIT E', 'E'], ['', null],
    ]) {
      const at = (await run({ unit, legal })).files?.normalized_address
      assert.deepEqual([at?.street_number, at?.street_name, at?.unit_identifier], ['100', 'SAMPLE OAK', expected], unit)
    }
    assert.equal((await run({ use: '536', legal: '10' })).files?.normalized_address.unit_identifier, null)
    for (const fields of [
      { legal: '10' }, { unit: 'DR' }, { unit: 'ST' }, { unit: 'E' }, { unit: 'N 22' }, { unit: 'WEST' }, { unit: 'A & B' }, { unit: 'B9 #9' }, { unit: 'BLDG A' }, { unit: 'LOT 9' }, { unit: 'REAR' }, { unit: '0' }, { unit: 'UNIT 0' },
    ]) assert.equal((await run(fields)).reason, 'UNSUPPORTED_SITUS_OR_UNIT', JSON.stringify(fields))
    assert.equal((await report(group)({ number: 0, unit: 'UNIT 5' })).reason, 'MISSING_OR_AMBIGUOUS_SITUS')
  }
})
