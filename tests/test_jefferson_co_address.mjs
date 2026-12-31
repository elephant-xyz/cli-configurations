// Offline tests for the address of a Jefferson, CO parcel in the downloads and all three groups.
// Parcel numbers are invented. Street names appear only where the script lists them.
import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateSync } from 'node:zlib'
import { runHandler } from './run_handler.mjs'

const ROOT = '../states/CO/Jefferson/'
const id = '99-999-99-999'
const keys = { ain: id, pin: '300000001', uniquePropertyId: 'key-1' }

const ok = data => ({ success: true, responseStatus: 200, ...data })
const year = '2024 payable 2025'

// The assessor's answers by path. The treasurer has the same first two.
function answers(street) {
  const place = { propertyAddress: street, propertyCityStateZip: 'SAMPLEVILLE, CO 80000' }
  const row = { ...keys, propertyAddress: street, city: 'SAMPLEVILLE', postalCode: '80000', tagShortDescription: '0001' }
  return {
    ain: ok({ uri: 'api/ain?ain=' + id, totalCount: 1, filteredCount: 1, items: [row] }),
    property: ok({ propertyDetails: { ...keys, ...place, addressNumber: parseInt(street, 10), taxYear: 2025, hasHistory: false, ownerList: [] } }),
    legalDescription: ok({ legalDescriptionDetailsList: [{ pin: keys.pin, legalDescription: 'SAMPLE SUB LOT 1' }] }),
    transfer: ok({ transferDetailsList: [{ pin: keys.pin, docNumber: '2000000001', docDate: '2015-05-05T00:00:00', deedTypeDescription: 'Warranty Deed', consideration: 200000 }] }),
    inventoryImprovement: ok({ inventoryImprovementDetailsList: [] }),
    inventoryExtraFeature: ok({ inventoryExtraFeatureDetailsList: [] }),
    value: ok({ valueDetailsList: [{ pin: keys.pin, taxYear: year, totalActual: 2, landActual: 1, improvementActual: 1, totalAssessed: 2, landAssessed: 1, improvementAssessed: 1 }] }),
    authorityMillLevy: ok({ authorityMillLevyDetailsList: [{ taxYearText: year, totalMillLevy: 'TBD', districtTaxYearDetailsList: [{ tagShortDescription: '0001', authorityMillLevyAuthorityDetailsList: [] }] }] }),
  }
}
async function download(source, street) {
  const { fetch } = await import(new URL(ROOT + 'sources/' + source + '/prepare/handler.js', import.meta.url))
  const all = answers(street)
  const captures = {}
  const http = { request: async request => {
    const body = all[/\/api\/(\w+)/.exec(request.url)[1]]
    return { status: body ? 200 : 404, json: () => body, request, body }
  } }
  const save = async (name, { request, body }) => { captures[name] = { request, body } }
  const error = await fetch({ input: { parcel_id: id }, tools: { http, capture: { save } } }).then(() => null, e => e.message)
  return { error, captures }
}
async function refusal(street) {
  const assessor = (await download('propertysearch', street)).error
  // Past the address the treasurer asks for the charges, which this test does not have.
  const treasurer = (await download('treasurerpropertysearch', street)).error
  assert.equal(treasurer, assessor ?? 'charges HTTP 404', street)
  return assessor
}
async function address(street) {
  assert.equal(await refusal(street), null, street)
  const { captures } = await download('propertysearch', street)
  const parts = []
  for (const group of ['county_propertysearch', 'sales_history_propertysearch']) {
    const { files } = await runHandler('CO/Jefferson/transforms/' + group, captures, { captures: { request_identifier: id } })
    const a = files.normalized_address
    parts.push([a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier])
  }
  assert.deepEqual(parts[0], parts[1])
  return parts[0]
}

test('reads a unit without a mark after the street type', async () => {
  for (const unit of ['B', '5', '202', '12B', 'B4', 'B-306', '5-206', 'A-101'])
    assert.deepEqual(await address('100 S SAMPLE ST ' + unit), ['S', 'SAMPLE', 'St', null, unit])
  assert.deepEqual(await address('100 SAMPLE ST'), [null, 'SAMPLE', 'St', null, null])
  assert.deepEqual(await address('100 SAMPLE ST UNIT 5'), [null, 'SAMPLE', 'St', null, '5'])
})

test('reads a last N, S, E or W as a unit, but as a direction on the streets that have one', async () => {
  for (const letter of ['N', 'S', 'E', 'W']) assert.deepEqual(await address('100 W SAMPLE AVE ' + letter), ['W', 'SAMPLE', 'Ave', null, letter])
  for (const [street, name, type] of [['MONTANE DR', 'MONTANE', 'Dr'], ['48TH AVE', '48TH', 'Ave'], ['I-70 FRONTAGE RD', 'I-70 FRONTAGE', 'Rd'], ['KINGS VALLEY', 'KINGS VALLEY', null], ['POMONA DR', 'POMONA', 'Dr'], ['PROMENADE DR', 'PROMENADE', 'Dr'], ['SIDNEY RD', 'SIDNEY', 'Rd'], ['CONIFER TOWN CENTER DR', 'CONIFER TOWN CENTER', 'Dr'], ['HAMPDEN AVE FRONTAGE RD', 'HAMPDEN AVE FRONTAGE', 'Rd']]) {
    assert.deepEqual(await address(`100 ${street} E`), [null, name, type, 'E', null])
    assert.deepEqual(await address(`100 ${street} E 5`), [null, name, type, 'E', '5'])
  }
  assert.deepEqual(await address('100 MONTANE DR B'), [null, 'MONTANE', 'Dr', null, 'B'])
})

test('reads numbered roads and names that hold a street type', async () => {
  for (const road of ['STATE HWY 1', 'US HWY 1', 'COUNTY HWY 1', 'COUNTY RD 1', 'HWY 1A']) {
    assert.deepEqual(await address('100 ' + road), [null, road, null, null, null])
    assert.deepEqual(await address(`100 ${road} 5`), [null, road, null, null, '5'])
  }
  for (const kind of ['FRONTAGE', 'ACCESS']) assert.deepEqual(await address(`100 US HWY 1 ${kind} RD`), [null, 'US HWY 1 ' + kind, 'Rd', null, null])
  assert.deepEqual(await address('100 AVENUE B'), [null, 'AVENUE B', null, null, null])
  assert.deepEqual(await address('100 FS ROAD 5'), [null, 'FS ROAD 5', null, null, null])
  assert.deepEqual(await address('100 1ST AVE DR'), [null, '1ST AVE', 'Dr', null, null])
  assert.deepEqual(await address('100 SAMPLE 5'), [null, 'SAMPLE', null, null, '5'])
  assert.deepEqual(await address('100 SAMPLE PASS E'), [null, 'SAMPLE', 'Pass', null, 'E'])
  assert.deepEqual(await address('100 PARK SAMPLE RD'), [null, 'PARK SAMPLE', 'Rd', null, null])
  assert.deepEqual(await address('100 SAMPLE PROMENADE 203'), [null, 'SAMPLE PROMENADE', null, null, '203'])
  assert.deepEqual(await address('100 W 1ST'), ['W', '1ST', null, null, null])
})

// The mailing address of an owner can be in any state. An unclear one is left out.
async function mailing(street) {
  const { captures } = await download('propertysearch', '100 SAMPLE ST')
  Object.assign(captures.card.body.propertyDetails, { mailPropertyAddress: street, mailPropertyCityStateZip: 'EXAMPLETON, TX 70000', ownerList: [{ displayName: 'SAMPLE HOLDINGS LLC' }] })
  const { files } = await runHandler('CO/Jefferson/transforms/county_propertysearch', captures, { captures: { request_identifier: id } })
  assert.ok(files.company_0)
  const a = files.normalized_address_mail
  return a && [a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]
}

test('reads mailing addresses of other places without the rules of this county', async () => {
  assert.deepEqual(await mailing('100 SAMPLE ST 202'), [null, 'SAMPLE', 'St', null, '202'])
  // Elsewhere a last W is a direction, as before.
  assert.deepEqual(await mailing('100 SAMPLE ST W'), [null, 'SAMPLE', 'St', 'W', null])
  assert.deepEqual(await mailing('100 W LOOP S'), ['W', 'LOOP', null, 'S', null])
  assert.deepEqual(await mailing('100 PARK'), [null, 'PARK', null, null, null])
  assert.deepEqual(await mailing('100 STATE RD 7'), [null, 'STATE RD 7', null, null, null])
  assert.deepEqual(await mailing('100 SAMPLE PROMENADE 203'), [null, 'SAMPLE PROMENADE 203', null, null, null])
  for (const road of ['COUNTY RD F', 'OLD HWY 81', 'RANCH RD 620', 'CO RD 126', 'FOREST RD 12', 'INTERSTATE HWY 35', 'OLD US HWY 40', 'SAMPLE HWY 5', 'SAMPLE ST OAK AVE', 'SAMPLE AVE TRAILER PARK'])
    assert.equal(await mailing('100 ' + road), undefined, road)
})

test('refuses what does not name one place', async () => {
  for (const street of ['100 SAMPLE ST 1/2', '100 SAMPLE ST NORTH', '100 SAMPLE ST B 5', '100 SAMPLE E ST', '100 AVE D', '100 SAMPLE ST REAR', '100 SAMPLE ST OAK AVE', '100 SAMPLE ST OAK PARK 5', '100 SAMPLE ST STE-200', '100 OLD HWY 81'])
    assert.equal(await refusal(street), 'Ambiguous street or unit', street)
  assert.notEqual(await refusal('VACANT LAND'), null)
})

// One page of a tax statement as the county prints it: a compressed list of texts.
function statement(place) {
  const texts = ['REAL PROPERTY', 'TAX STATEMENT', 'PIN:', keys.pin, 'AIN:', id, 'Property Address:', place, 'Tax Year / Payable', '2026', '2025', 'TAG:', '0002']
  const page = deflateSync(Buffer.from(texts.map(t => `(${t}) Tj`).join('\n')))
  return Buffer.concat([Buffer.from(`%PDF-1.4\n<< /Length ${page.length} /Filter [ /FlateDecode ] >> stream\n`), page, Buffer.from('\nendstream\n%%EOF\n')])
}
async function tax(street, place) {
  const all = {
    ...answers(street),
    taxChargeAndPayment: ok({ taxChargeAndPaymentDetails: { fullOriginalBill: 100, fullAbatement: 0, tagShortDescription: '0001' } }),
    taxAllocation: ok({ taxAllocationDetailsList: [] }),
    taxPayment: ok({ showTaxStatementLink: true, taxChargeSummaryByYearId: 1 }),
    taxStatement: statement(place),
    propertyHistory: ok({ propertyHistoryDetails: { ...keys, ...answers(street).property.propertyDetails, taxYears: [] } }),
  }
  const { fetch } = await import(new URL(ROOT + 'sources/treasurerpropertysearch/prepare/handler.js', import.meta.url))
  const captures = {}
  const http = { request: async request => {
    const body = all[/\/api\/(\w+)/.exec(request.url)[1]]
    return { status: 200, json: () => body, request, body }
  } }
  await fetch({ input: { parcel_id: id }, tools: { http, capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } } } })
  return runHandler('CO/Jefferson/transforms/tax_treasurerpropertysearch', captures, { captures: { request_identifier: id } }).then(() => null, e => e.message)
}

test('knows the address of the tax page on a statement that marks the unit', async () => {
  // The other district shows that the script got past the address. It does not read further.
  for (const [street, place] of [['100 SAMPLE ST B', '100 SAMPLE ST Unit B'], ['100 SAMPLE ST E', '100 SAMPLE ST Unit E'], ['100 SAMPLE ST 5-206', '100 SAMPLE ST Unit 5-206'], ['100 SAMPLE ST', '100 SAMPLE ST']])
    assert.equal(await tax(street, place), 'Statement district mismatch', place)
  for (const [street, place] of [['100 SAMPLE ST B', '100 SAMPLE ST Unit C'], ['100 SAMPLE ST B', '100 SAMPLE ST'], ['100 SAMPLE ST', '100 SAMPLE ST Unit B'], ['100 SAMPLE ST B', '102 SAMPLE ST Unit B']])
    assert.equal(await tax(street, place), 'Statement property or year mismatch', place)
})

test('all five scripts read the address in the same way', async () => {
  const { readFile } = await import('node:fs/promises')
  const read = async path => /function site\([\s\S]*?\n}\n/.exec(await readFile(new URL(ROOT + path + '/handler.js', import.meta.url), 'utf8'))[0]
  const first = await read('sources/propertysearch/prepare')
  for (const path of ['sources/treasurerpropertysearch/prepare', 'transforms/county_propertysearch', 'transforms/sales_history_propertysearch', 'transforms/tax_treasurerpropertysearch'])
    assert.equal(await read(path), first, path)
})
