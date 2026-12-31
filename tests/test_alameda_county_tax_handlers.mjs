// Offline tests for the Alameda parcel map and secured rolls. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const root = 'https://services5.arcgis.com/ROBnTHSNjoZ2Wm1P/arcgis/rest/services/', years = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]
const id = '900-1-1'
const home = { SitusStreetNumber: '100', SitusStreetName: 'SAMPLE ST', SitusUnit: '', SitusCity: 'SAMPLEVILLE', SitusZip: '94500', SitusZip_4: '' }
const mapRow = {
  APN: id, APN_SORT: '900 000100100', SortParcel: '900 000100100', PrintParcel: id, BOOK: '900', PAGE: '1', PARCEL: '1', SUB_PARCEL: null, UseCode: '1100', Land: 100000, Imps: 200000, Shape__Area: 500, ...home,
}
// `rolls` names the years with another address, or null for a year without a roll. `map` changes the parcel map.
function pages({ rolls = {}, map = {}, features } = {}) {
  const captures = {}, attributes = { ...mapRow, ...map }, a = attributes
  attributes.SitusAddress = [a.SitusStreetNumber, a.SitusStreetName, a.SitusUnit, a.SitusCity, a.SitusZip].join(' ')
  const ring = [[-122, 37.5], [-122, 37.501], [-121.999, 37.501], [-121.999, 37.5], [-122, 37.5]]
  captures.parcel = {
    request: { method: 'GET', url: root + 'Parcels/FeatureServer/0/query', multiValueQueryString: { where: [`APN='${attributes.APN}'`], outFields: ['*'], returnGeometry: ['true'], returnCentroid: ['true'], outSR: ['4326'], f: ['json'] } },
    body: { spatialReference: { wkid: 4326 }, features: features ?? [{ attributes, geometry: { rings: [ring] }, centroid: { x: -121.9995, y: 37.5005 } }] },
  }
  for (const year of years) {
    const s = { ...home, ...rolls[year] }
    const row = {
      Print_Parcel: id, Sort_Parcel: '900 000100100', Use_Code: '1100', Land: 100000, Imps: 200000, HOEX: 0, OTEX: 0, Total_Net_Value: 300000,
      Situs_Street_Number: s.SitusStreetNumber, Situs_Street_Name: s.SitusStreetName, Situs_Unit: s.SitusUnit, Situs_City: s.SitusCity, Situs_Zip: s.SitusZip, Situs_Zip___4: s.SitusZip_4,
    }
    captures['roll' + year] = {
      request: { method: 'GET', url: `${root}Assessor_Office_Secured_Tax_Roll_${year}_to_${year + 1}/FeatureServer/${year === 2026 ? 6 : year === 2021 ? 1 : 0}/query`, multiValueQueryString: { where: [`Print_Parcel='${id}'`], outFields: ['*'], returnGeometry: ['false'], f: ['json'] } },
      body: { features: rolls[year] === null ? [] : [{ attributes: row }] },
    }
  }
  return captures
}
const run = (group, options) => runHandler(`CA/Alameda/transforms/${group}_services5`, pages(options))
const place = ({ files: { normalized_address: a } }) => [a.street_number, a.street_name, a.unit_identifier, a.postal_code]

test('reads the address that all rolls and the map show', async () => {
  for (const group of ['county', 'tax']) assert.deepEqual(place(await run(group)), ['100', 'SAMPLE', null, '94500'])
  // The rolls agree: the map is not needed.
  for (const options of [{ map: { SitusStreetNumber: '102' } }, { features: [] }]) assert.deepEqual(place(await run('tax', options)), ['100', 'SAMPLE', null, '94500'])
})

test('reads the current address of a parcel whose address changed', async () => {
  const moved = { SitusStreetNumber: '102' }, now = Object.fromEntries([2023, 2024, 2025, 2026].map(y => [y, moved]))
  for (const rolls of [now, { ...now, 2020: null }, { ...now, 2024: null }, { 2026: moved }]) {
    const result = await run('tax', { rolls, map: moved })
    assert.deepEqual(place(result), ['102', 'SAMPLE', null, '94500'])
    assert.equal(result.files.tax_2019.property_assessed_value_amount, 300000)
    assert.ok(result.links.includes('normalized_address > source_http_request_roll2026'))
  }
  // A ZIP code that two rolls show, or that comes with another street.
  const zip = { SitusZip: '94501' }, both = { ...moved, ...zip }
  assert.deepEqual(place(await run('tax', { rolls: { 2025: zip, 2026: zip }, map: zip })), ['100', 'SAMPLE', null, '94501'])
  assert.deepEqual(place(await run('tax', { rolls: { 2026: both }, map: both })), ['102', 'SAMPLE', null, '94501'])
  const plus = { SitusStreetNumber: '102', SitusZip_4: '1234' }
  assert.equal((await run('tax', { rolls: { 2026: plus }, map: { ...plus, APN_SORT: '900_0001001' } })).files.normalized_address.plus_four_postal_code, '1234')
  // One roll in between shows another ZIP code, another street or no number at all.
  for (const other of [{ SitusZip: '94501' }, { SitusStreetName: 'EXAMPLE AVE' }, { SitusStreetNumber: '' }, { SitusUnit: '5' }])
    assert.deepEqual(place(await run('tax', { rolls: { 2021: other } })), ['100', 'SAMPLE', null, '94500'])
})

test('refuses a changed address that the map does not confirm', async () => {
  const rolls = { 2019: { SitusStreetNumber: '102' } }
  for (const options of [{ map: { SitusStreetNumber: '102' } }, { map: { SitusStreetNumber: '' } }, { map: { SitusUnit: '5' } }, { map: { APN: '900-1-2' } }, { map: { PrintParcel: '900-1-2' } }, { map: { APN_SORT: '900 000100200' } }, { map: { SitusZip_4: '1234' } }, { features: [] }, { features: [{ attributes: mapRow }, { attributes: mapRow }] }])
    await assert.rejects(run('tax', { rolls, ...options }), /Conflicting situs or unit/, JSON.stringify(options))
  // Only the newest roll shows this ZIP code for the street.
  const zip = { SitusZip: '94501' }
  await assert.rejects(run('tax', { rolls: { 2026: zip }, map: zip }), /Conflicting situs or unit/)
  await assert.rejects(run('tax', { rolls: { 2019: { SitusStreetNumber: '' }, 2026: zip }, map: zip }), /Conflicting situs or unit/)
  // The newest roll must have a whole address.
  await assert.rejects(run('tax', { rolls: { 2026: { SitusStreetNumber: '' } } }), /Incomplete or placeholder/)
  await assert.rejects(run('tax', { rolls: Object.fromEntries(years.map(y => [y, null])) }), /No annual assessments/)
})

test('reads the parcel key with _ and without its last zeros', async () => {
  for (const APN_SORT of ['900 000100100', '900_000100100', '900_0001001', '900 0001001']) assert.equal((await run('county', { map: { APN_SORT } })).files.parcel.parcel_identifier, id, APN_SORT)
  const sub = { APN: '900-1-1-2', PrintParcel: '900-1-1-2', SUB_PARCEL: '2', SortParcel: '900 000100102' }
  assert.equal((await run('county', { map: { ...sub, APN_SORT: '900_000100102' } })).files.parcel.parcel_identifier, '900-1-1-2')
  const letter = { APN: '90A-1-1', PrintParcel: '90A-1-1', BOOK: '90A', SortParcel: '090A000100100' }
  assert.equal((await run('county', { map: { ...letter, APN_SORT: '090A0001001' } })).files.parcel.parcel_identifier, '90A-1-1')
  for (const map of [
    { APN_SORT: '901_0001001' }, { APN_SORT: '900_0001002' }, { APN_SORT: '900_00010010000' }, { APN_SORT: '900__001001' }, { APN_SORT: '900_00_1001' }, { APN_SORT: '9000001001' }, { APN_SORT: ' 900_0001001' }, { APN_SORT: null }, { ...sub, APN_SORT: '900_0001001' },
  ]) await assert.rejects(run('county', { map }), /parcel mismatch/, JSON.stringify(map))
  for (const map of [{ SortParcel: '900 000100200' }, { PrintParcel: null }, { PARCEL: '2' }]) await assert.rejects(run('county', { map }), /Conflicting parcel keys/, JSON.stringify(map))
})
