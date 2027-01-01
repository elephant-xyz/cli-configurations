// Offline tests for deeds listed twice, years without a value, earlier addresses and lot areas in Jefferson, CO. All parcels, numbers and prices are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const id = '99-999-99-999'
const keys = { ain: id, pin: '300000001', uniquePropertyId: 'key-1' }
const place = { propertyAddress: '100 SAMPLE ST', propertyCityStateZip: 'SAMPLEVILLE, CO 80000' }
const ok = data => ({ success: true, responseStatus: 200, ...data })
const value = year => ({ pin: keys.pin, taxYear: year + ' payable ' + (year + 1), totalActual: 2, landActual: 1, improvementActual: 1, totalAssessed: 2, landAssessed: 1, improvementAssessed: 1 })
const levy = (year, history = '') => ({ taxYearText: year + ' payable ' + (year + 1), totalMillLevy: 'TBD', [`districtTaxYear${history}DetailsList`]: [{ tagShortDescription: '0001', [`authorityMillLevyAuthority${history}DetailsList`]: [] }] })
let serial = 0
const deed = (docNumber, docDate, consideration = 0, deedTypeDescription = 'Warranty Deed', more) =>
  ({ $id: String(++serial), transferId: 1000 + serial, pin: keys.pin, docNumber, docDate, deedTypeDescription, consideration, officialDocId: 0, ...more })

// Download a home with these deeds and these values of earlier years.
async function download(deeds, earlier = {}, values = [value(2025)], past = {}) {
  const answers = {
    ain: ok({ uri: 'api/ain?ain=' + id, totalCount: 1, filteredCount: 1, items: [{ ...keys, propertyAddress: place.propertyAddress, city: 'SAMPLEVILLE', postalCode: '80000', tagShortDescription: '0001' }] }),
    property: ok({ propertyDetails: { ...keys, ...place, addressNumber: 100, taxYear: 2025, hasHistory: true, ownerList: [] } }),
    legalDescription: ok({ legalDescriptionDetailsList: [{ pin: keys.pin, lot: '1' }] }),
    transfer: ok({ transferDetailsList: deeds }),
    inventoryImprovement: ok({ inventoryImprovementDetailsList: [] }),
    inventoryExtraFeature: ok({ inventoryExtraFeatureDetailsList: [] }),
    value: ok({ valueDetailsList: values }),
    propertyHistory: ok({ propertyHistoryDetails: { ...keys, ...place, ...past, assessmentYears: Object.keys(earlier).map(y => ({ value: Number(y), name: y })) } }),
    valueHistory: path => ok({ valueHistoryDetailsList: earlier[path.at(-1)] }),
    authorityMillLevy: ok({ authorityMillLevyDetailsList: [levy(2025)] }),
    authorityMillLevyHistory: path => ok({ authorityMillLevyHistoryDetailsList: [levy(Number(path.at(-1)), 'History')] }),
  }
  const { fetch } = await import('../states/CO/Jefferson/sources/propertysearch/prepare/handler.js')
  const captures = {}
  const http = { request: async request => {
    const path = request.url.split('/api/')[1].split('/')
    const body = typeof answers[path[0]] === 'function' ? answers[path[0]](path) : answers[path[0]]
    return { status: body ? 200 : 404, json: () => structuredClone(body), request, body }
  } }
  await fetch({ input: { parcel_id: id }, tools: { http, capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } } } })
  return captures
}
const run = (group, captures) => runHandler('CO/Jefferson/transforms/' + group, captures, { captures: { request_identifier: id } })
const [SALES, COUNTY] = ['sales_history_propertysearch', 'county_propertysearch']
async function home(...answers) {
  const captures = await download(...answers)
  return [await run(SALES, captures), await run(COUNTY, captures)]
}
// The saved pages with one answer replaced, as if the download had let it through.
const swap = (captures, name, body) => ({ ...captures, [name]: { ...captures[name], body: ok(body) } })
const named = ({ files }, type) => Object.entries(files).filter(([name]) => new RegExp('^' + type + '_\\d+$').test(name)).map(([, data]) => data)
const sales = result => named(result, 'sales_history').map(s => [s.ownership_transfer_date, s.purchase_price_amount])

test('Jefferson County: a deed listed twice is one transfer', async () => {
  for (const [deeds, expected] of [
    [[deed('2015000001', '2015-05-05T00:00:00', 200000), deed('2015000001', '2015-05-05T00:00:01', 200000)], [['2015-05-05', 200000]]],
    [[deed('2015000001', '2015-05-05T00:00:00'), deed('2015000001', '2015-05-05T00:00:00'), deed('2015000001', '2015-05-05T00:00:02')], [['2015-05-05', undefined]]],
    // Two deeds of one day with their own numbers are two transfers.
    [[deed('2015000001', '2015-05-05T00:00:00', 200000), deed('2015000002', '2015-05-05T00:00:01', 200000)], [['2015-05-05', 200000], ['2015-05-05', 200000]]],
  ]) for (const result of await home(deeds)) assert.deepEqual(sales(result), expected)
})

test('Jefferson County: the second of two listed deeds is not cited', async () => {
  const [history] = await home([deed('2015000001', '2015-05-05T00:00:00', 200000), deed('2015000001', '2015-05-05T00:00:01', 200000), deed('2001000001', '2001-01-01T00:00:00', 100000)])
  assert.deepEqual(history.mapped.filter(m => m.field === 'purchase_price_amount').map(m => m.selector), [['transferDetailsList', 0, 'consideration'], ['transferDetailsList', 2, 'consideration']])
})

test('Jefferson County: one number for two different deeds, or a broken deed, is refused', async () => {
  const first = deed('2015000001', '2015-05-05T00:00:00', 200000)
  for (const second of [deed('2015000001', '2015-05-06T00:00:00', 200000), deed('2015000001', '2015-05-05T00:00:00', 0), deed('2015000001', '2015-05-05T00:00:00', 200000, 'Quit Claim Deed'),
    deed('2015000001', '2015-05-05T00:00:00', 200000, 'Warranty Deed', { officialDocId: 7 }), deed('', '2015-05-05T00:00:00'), deed('2015000002', '2015-02-30T00:00:00'), deed('2015000002', '2015-05-05T00:00:00', -1)])
  {
    await assert.rejects(download([first, second]), /Invalid or duplicate transfer/, JSON.stringify(second))
    const pages = swap(await download([first]), 'transfers', { transferDetailsList: [first, second] })
    for (const group of [SALES, COUNTY]) await assert.rejects(run(group, pages), /Invalid or duplicate transfer/, group + JSON.stringify(second))
  }
})

test('Jefferson County: a listed year without a value is left out, the other years are published', async () => {
  const deeds = [deed('2015000001', '2015-05-05T00:00:00', 200000)]
  const years = async earlier => Object.values((await home(deeds, earlier))[1].files).map(f => f.tax_year).filter(Boolean).sort()
  const all = await years({ 2024: [value(2024)], 2023: [value(2023)] })
  const less = await years({ 2024: [value(2024)], 2023: [] })
  assert.equal(all.length, 3)
  assert.deepEqual(less, all.slice(1))
})

test('Jefferson County: a year with the value of another year or two values, or no current value, is refused', async () => {
  const deeds = [deed('2015000001', '2015-05-05T00:00:00', 200000)]
  const good = await download(deeds, { 2023: [value(2023)] })
  for (const values of [[value(2022)], [value(2023), value(2023)]]) {
    await assert.rejects(download(deeds, { 2023: values }), /Assessment year mismatch/)
    await assert.rejects(run(COUNTY, swap(good, 'value2023', { valueHistoryDetailsList: values })), /Assessment year mismatch/)
  }
  await assert.rejects(download(deeds, { 2024: [value(2024)] }, []), /Invalid assessment roll/)
  await assert.rejects(run(COUNTY, swap(good, 'values', { valueDetailsList: [] })), /Invalid assessment roll/)
})

test('Jefferson County: the history may keep an earlier address, the published one is current', async () => {
  const deeds = [deed('2015000001', '2015-05-05T00:00:00', 200000)]
  const usual = (await home(deeds, { 2024: [value(2024)] }))[1]
  for (const past of [{ propertyAddress: 'VACANT LAND', propertyCityStateZip: ', CO ' }, { propertyAddress: '700 SAMPLE ST' }, { propertyCityStateZip: 'OTHERVILLE, CO 80001' }]) {
    const result = (await home(deeds, { 2024: [value(2024)] }, undefined, past))[1]
    assert.equal(result.files.normalized_address.street_number, '100')
    assert.deepEqual(result.files.normalized_address, usual.files.normalized_address)
    assert.deepEqual(named(result, 'tax'), named(usual, 'tax'))
    assert.deepEqual(result.links, usual.links)
  }
})

test('Jefferson County: a history without the numbers of this parcel is refused', async () => {
  const deeds = [deed('2015000001', '2015-05-05T00:00:00', 200000)]
  const good = await download(deeds, { 2024: [value(2024)] })
  for (const key of Object.keys(keys)) for (const [other, reason] of [[null, /History property conflict/], ['other', /Conflicting parcel identifier/]]) {
    await assert.rejects(download(deeds, { 2024: [value(2024)] }, undefined, { [key]: other }), reason)
    const history = { ...good.rolls.body.propertyHistoryDetails, [key]: other }
    await assert.rejects(run(COUNTY, swap(good, 'rolls', { propertyHistoryDetails: history })), reason)
  }
})

test('Jefferson County: a lot area is written in whole square feet', async () => {
  const good = await download([deed('2015000001', '2015-05-05T00:00:00', 200000)])
  const lot = async land => {
    const { files, mapped } = await run(COUNTY, swap(good, 'legal', { legalDescriptionDetailsList: [{ ...good.legal.body.legalDescriptionDetailsList[0], ...land }] }))
    return files.lot && [files.lot.lot_area_sqft, files.lot.lot_size_acre, files.lot.lot_type, mapped.some(m => m.field === 'lot_area_sqft')]
  }
  assert.deepEqual(await lot({ landSquareFeet: 1542459.6, landAcres: 35.41 }), [1542460, 35.41, 'GreaterThanOneQuarterAcre', true])
  assert.deepEqual(await lot({ landSquareFeet: 8000, landAcres: 0.184 }), [8000, 0.184, 'LessThanOrEqualToOneQuarterAcre', true])
  for (const landSquareFeet of [0, 0.4, null, undefined]) assert.deepEqual(await lot({ landSquareFeet, landAcres: 1 }), [null, 1, 'GreaterThanOneQuarterAcre', false])
  // A quarter acre is 10,890 square feet.
  const size = async land => (await lot(land))[2].startsWith('Greater')
  assert.deepEqual([await size({ landSquareFeet: 10890, landAcres: 0.25 }), await size({ landSquareFeet: 10891, landAcres: 0.25 })], [false, true])
  assert.deepEqual([await size({ landSquareFeet: null, landAcres: 0.25 }), await size({ landSquareFeet: null, landAcres: 0.26 })], [false, true])
  assert.equal(await lot({ landSquareFeet: 0, landAcres: 0 }), undefined)
})
