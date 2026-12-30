// Offline tests for the Adams permits, property and sales. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const ROOT = 'https://services3.arcgis.com/4PNQOtAivErR7nbT/ArcGIS/rest/services/'
const ACCELA = 'https://aca-prod.accela.com/ADAMSCO/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=18BDP&capID2=00000&capID3='
const id = '0100000000001'

function permit(changes) {
  const attributes = {
    RecordID_: 'BDP18-1234', StreetDirection: 'E', HouseNumber: '100', StreetName: 'SAMPLE', StreetSuffix: 'ST', CombinedAddress: '100 E SAMPLE ST',
    Subdivision: 'SAMPLE SUB', Parcel_: id, Description: '', ApplicationStatus: 'Permit Issued', TypeOfWork: 'Reroof', ClassOfWork: '', BuildingUse: 'Single Family',
    CensusCode: '', CaseOpened: Date.parse('2018-05-05T00:00:00Z'), REC_STATUS: 'A', Year: '2018', LinkToAccela: ACCELA + '01234', ...changes,
  }
  const request = { method: 'GET', url: ROOT + 'Building_Permits_Eye_On_Adams/FeatureServer/0/query', multiValueQueryString: { where: ["RecordID_='BDP18-1234'"] } }
  return runHandler('CO/Adams/transforms/property_improvement_services3_property_improvement', { permit: { request, body: { features: [{ attributes }] } } }, { captures: { request_identifier: 'BDP18-1234' } })
}

test('publishes a permit without the link when the link holds another number', async () => {
  const { files } = await permit()
  assert.equal(files.file.original_url, ACCELA + '01234')
  for (const LinkToAccela of [ACCELA + '01235', ACCELA + '1234', 'https://example.com/01234', '']) {
    const { files: other, links } = await permit({ LinkToAccela })
    assert.equal(other.file, undefined, LinkToAccela)
    assert.ok(!links.some(l => l.endsWith(' > file')))
    delete files.file
    assert.deepEqual(other, files)
  }
})

test('does not publish the account of a mobile home as a parcel', async () => {
  assert.equal((await permit()).files.parcel.parcel_identifier, id)
  const { files } = await permit({ Parcel_: 'M0000001' })
  assert.deepEqual([files.parcel, files.property, files.property_improvement.permit_number], [undefined, undefined, 'BDP18-1234'])
  for (const Parcel_ of ['M000001', 'M00000001', '1234', '100000000001', '100 Sample Drive', id + ', ' + id])
    await assert.rejects(permit({ Parcel_ }), /Invalid permit parcel/, Parcel_)
})

const fields = {
  Parcels: 'PIN,PARCELNB,SUBNAME,STREETNO,STREETDIR,STREETNAME,STREETSUF,STREETPOSTDIR,STREETALP,LOCCITY,LOCZIP,CONCATADDR1,CONCATADDR2,LEGAL',
  Addresses: 'PIN,PARCELNB,St_Num,St_Dir,St_Name,St_Type,Unit,MH_Space,ADDR_FULL',
  Property_Sales: 'pin,parcelnb,recptno,book,page,deedtype,saledt,salep',
}
function property(group, suffix, sold) {
  const PIN = id.slice(1)
  const line = '100 SAMPLE ' + suffix
  const rows = {
    Parcels: { PIN, PARCELNB: id, SUBNAME: 'SAMPLE SUB', STREETNO: '100', STREETDIR: null, STREETNAME: 'SAMPLE', STREETSUF: suffix, STREETPOSTDIR: null, STREETALP: null, LOCCITY: 'SAMPLEVILLE', LOCZIP: '80000', CONCATADDR1: line, CONCATADDR2: 'SAMPLEVILLE CO 80000', LEGAL: 'SAMPLE SUB LOT 1' },
    Addresses: { PIN, PARCELNB: id, St_Num: '100', St_Dir: null, St_Name: 'SAMPLE', St_Type: suffix, Unit: null, MH_Space: null, ADDR_FULL: line },
    Property_Sales: sold && { pin: PIN, parcelnb: id, recptno: '2000000', book: null, page: null, deedtype: 'WD', saledt: Date.parse('2015-05-05T00:00:00Z'), salep: 200000 },
  }
  const captures = {}
  for (const [layer, row] of Object.entries(rows)) {
    const place = layer !== 'Property_Sales'
    captures[layer.toLowerCase().replace('_', '-')] = {
      request: { method: 'GET', url: ROOT + layer + '/FeatureServer/0/query', multiValueQueryString: { where: [`PARCELNB='${id}'`], outFields: [fields[layer]], returnGeometry: [String(place)], ...(place && { outSR: ['4326'] }), f: ['json'] } },
      body: { ...(place && { spatialReference: { wkid: 4326 } }), features: row ? [{ attributes: row, ...(place && { geometry: { x: -104.9, y: 39.9 } }) }] : [] },
    }
  }
  const outStatistics = [JSON.stringify([{ statisticType: 'count', onStatisticField: 'parcelnb', outStatisticFieldName: 'parcels' }])]
  if (sold) captures.receptions = {
    request: { method: 'GET', url: ROOT + 'Property_Sales/FeatureServer/0/query', multiValueQueryString: { where: ["recptno IN ('2000000')"], groupByFieldsForStatistics: ['recptno'], outStatistics, returnGeometry: ['false'], f: ['json'] } },
    body: { features: [{ attributes: { recptno: '2000000', parcels: 1 } }] },
  }
  return runHandler('CO/Adams/transforms/' + group, captures)
}

test('links every page of a parcel, sold or not', async () => {
  for (const sold of [true, false]) {
    const { files, links } = await property('county_services3', 'ST', sold)
    const pages = Object.keys(files).filter(n => n.startsWith('source_http_request'))
    assert.equal(pages.length, sold ? 4 : 3)
    // The validator refuses a page that nothing links to.
    for (const page of pages) assert.ok(links.some(l => l.endsWith(' > ' + page)), page)
    assert.equal(links.includes('property > source_http_request_property_sales'), !sold)
    assert.equal(Boolean(files.sales_history_1), sold)
  }
})

test('reads LP as a loop in both groups', async () => {
  for (const group of ['county_services3', 'sales_history_services3'])
    for (const [suffix, type] of [['LP', 'Loop'], ['ST', 'St'], ['PL', 'Pl']])
      assert.equal((await property(group, suffix, true)).files.normalized_address.street_suffix_type, type, group + ' ' + suffix)
})
