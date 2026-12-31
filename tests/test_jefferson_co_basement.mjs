// Offline tests for the basement of a Jefferson, CO home. Parcel numbers and areas are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const id = '99-999-99-999'
const keys = { ain: id, pin: '300000001', uniquePropertyId: 'key-1' }
const year = '2024 payable 2025'
const ok = data => ({ success: true, responseStatus: 200, ...data })
const row = { pin: keys.pin, improvementNumber: '1-1' }

// The assessor's answers by path for a ranch house of 1,200 square feet.
function answers(total, finish) {
  const place = { propertyAddress: '100 SAMPLE ST', propertyCityStateZip: 'SAMPLEVILLE, CO 80000' }
  const areas = { 'First Floor': 1200, ...(total !== undefined && { 'Basement Total': total }) }
  return {
    ain: ok({ uri: 'api/ain?ain=' + id, totalCount: 1, filteredCount: 1, items: [{ ...keys, propertyAddress: place.propertyAddress, city: 'SAMPLEVILLE', postalCode: '80000', tagShortDescription: '0001' }] }),
    property: ok({ propertyDetails: { ...keys, ...place, addressNumber: 100, taxYear: 2025, hasHistory: false, ownerList: [] } }),
    legalDescription: ok({ legalDescriptionDetailsList: [{ pin: keys.pin, legalDescription: 'SAMPLE SUB LOT 1' }] }),
    transfer: ok({ transferDetailsList: [{ pin: keys.pin, docNumber: '2000000001', docDate: '2015-05-05T00:00:00', deedTypeDescription: 'Warranty Deed', consideration: 200000 }] }),
    inventoryImprovement: ok({ inventoryImprovementDetailsList: [{ ...row, inventoryImprovementId: 1, propertyTypeDescription: '201 Single Family', designDescription: '011 1 Story/Ranch', constructionClass: 'Brick', grossArea: 1200, yearBuilt: 2001, percentComplete: 100 }] }),
    inventoryExtraFeature: ok({ inventoryExtraFeatureDetailsList: [] }),
    improvementSubArea: ok({ improvementSubAreaDetailsList: Object.entries(areas).map(([subAreaDescription, area]) => ({ ...row, subAreaDescription, area })) }),
    improvementStructuralArea: ok({ improvementStructuralAreaDetailsList: finish.map(([structuralAreaDescription, area]) => ({ ...row, structuralAreaDescription, area })) }),
    improvementStructuralUnit: ok({ improvementStructuralUnitDetailsList: [{ ...row, structuralUnitDescription: 'Bedroom (Above Grade)', units: 2 }] }),
    value: ok({ valueDetailsList: [{ pin: keys.pin, taxYear: year, totalActual: 2, landActual: 1, improvementActual: 1, totalAssessed: 2, landAssessed: 1, improvementAssessed: 1 }] }),
    authorityMillLevy: ok({ authorityMillLevyDetailsList: [{ taxYearText: year, totalMillLevy: 'TBD', districtTaxYearDetailsList: [{ tagShortDescription: '0001', authorityMillLevyAuthorityDetailsList: [] }] }] }),
  }
}
async function home(total, ...finish) {
  const { fetch } = await import('../states/CO/Jefferson/sources/propertysearch/prepare/handler.js')
  const all = answers(total, finish)
  const captures = {}
  const http = { request: async request => {
    const body = all[/\/api\/(\w+)/.exec(request.url)[1]]
    return { status: body ? 200 : 404, json: () => body, request, body }
  } }
  await fetch({ input: { parcel_id: id }, tools: { http, capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } } } })
  const { files } = await runHandler('CO/Jefferson/transforms/county_propertysearch', captures, { captures: { request_identifier: id } })
  const { finished_basement_area: finished, unfinished_basement_area: unfinished, foundation_type: foundation, exterior_wall_material_primary: wall } = files.structure
  const layouts = Object.entries(files).filter(([name]) => name.startsWith('layout_')).map(([, l]) => l)
  const basement = layouts.filter(l => l.space_type === 'Basement').map(l => [l.size_square_feet, l.is_finished])
  // The rest of the house is there in every case.
  assert.deepEqual([wall, layouts.map(l => l.space_type).filter(t => t !== 'Basement')], ['Brick', ['Building', 'Floor', 'Bedroom', 'Bedroom']])
  return [finished, unfinished, foundation, basement]
}
const none = [undefined, undefined, null, []]

test('Jefferson County: a finished part that fits into the basement', async () => {
  assert.deepEqual(await home(1000, ['Bsmt Finish', 600]), [600, 400, 'Partial Basement', [[600, true], [400, false]]])
  assert.deepEqual(await home(1200, ['Bsmt Finish W/O 2', 1200]), [1200, 0, 'Full Basement', [[1200, true]]])
  assert.deepEqual(await home(1000), [undefined, undefined, 'Partial Basement', []])
  // Larger than the first floor: the type of foundation is not clear.
  assert.deepEqual(await home(1500, ['Bsmt Finish', 600]), [600, 900, null, [[600, true], [900, false]]])
  assert.deepEqual(await home(), none)
})

test('Jefferson County: a finished part larger than the basement, or without a total, leaves the basement out', async () => {
  assert.deepEqual(await home(1000, ['Bsmt Finish', 1001]), none)
  assert.deepEqual(await home(1200, ['Bsmt Finish W/O 2', 1300]), none)
  assert.deepEqual(await home(undefined, ['Bsmt Finish', 600]), none)
})

test('Jefferson County: a figure that is no area, or more than one finished part, is refused', async () => {
  for (const total of [1000, undefined]) for (const area of [-1, null, undefined, '600', 0.5])
    await assert.rejects(home(total, ['Bsmt Finish', area]), /Invalid basement area/, total + ' ' + area)
  await assert.rejects(home(1000, ['Bsmt Finish', 300], ['Bsmt Finish W/O 2', 300]), /Invalid basement area/)
  for (const total of [-5, '1000']) for (const finish of [[], [['Bsmt Finish', 0]]]) await assert.rejects(home(total, ...finish), /Invalid basement area/, String(total))
})
