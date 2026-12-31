// Offline tests for the area of the Aurora permits that belong to Arapahoe County. All permits and addresses are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch, list } from '../states/CO/Arapahoe/sources/ags/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const permit = (x, y, more) => ({ geometry: { x, y }, attributes: { Permit_: '20-1234567-000-00', FolderRSN: 1234567, IssueDate: Date.parse('2020-05-06T09:15:00Z'), InDate: null, Address: '100 S SAMPLE ST ', FolderGroupDesc: 'Building', FolderDesc: 'Permit', SubDesc: 'Fence Permit', FolderDescription: null, ...more } })
const server = (...features) => {
  const saved = {}
  const request = async request => ({ status: 200, request, body: { spatialReference: { wkid: 4326 }, features }, json: () => ({ spatialReference: { wkid: 4326 }, features }) })
  return { saved, tools: { http: { request }, capture: { save: async (name, { request, body }) => { saved[name] = { request, body } } } } }
}
const listed = async (...features) => (await list({ from: '2020-05-06', to: '2020-05-06', tools: server(...features).tools })).map(row => row.request_identifier)
const row = (more = {}) => ({ request_identifier: '20-1234567-000-00', folder_rsn: '1234567', issue_date: '2020-05-06', ...more })
const run = (saved, id = '20-1234567-000-00') => runHandler('CO/Arapahoe/transforms/property_improvement_ags', saved, { captures: { request_identifier: id } })
// The page of a permit in the middle of the county, with the point or the fields of this one.
async function page(feature) {
  const { saved, tools } = server(permit(-104.7, 39.65, { ...feature.attributes, Address: '100 S SAMPLE ST ' }))
  await fetch({ input: row({ request_identifier: feature.attributes.Permit_ }), tools })
  return { permit: { ...saved.permit, body: { ...saved.permit.body, features: [feature] } } }
}

// Pairs of points on both sides of each limit, a few metres apart or less.
const steps = [
  [39.5661, -104.8471, 39.6598], [39.6599, -104.8528, 39.6608], [39.6609, -104.8659, 39.6721],
  [39.6722, -104.8676, 39.6747], [39.6748, -104.8845, 39.6963], [39.6964, -104.8658, 39.711],
  [39.7111, -104.8704, 39.7188], [39.7189, -104.8752, 39.7277], [39.7278, -104.8845, 39.7395],
]
const inside = [
  ...steps.flatMap(([from, x, to]) => [[x, from], [x, to]]),
  [-104.7, 39.65], [-104.7, 39.5661], [-104.7, 39.7395], [-104.6601, 39.7395], [-104.6599, 39.735], [-104.5, 39.735], [-104.5, 39.65],
]
const outside = [
  ...steps.flatMap(([from, x, to]) => [[x - 0.00005, from], [x - 0.00005, to]]),
  [-104.7, 39.566], [-104.7, 39.55], [-104.7, 39.7396], [-104.7, 39.7405], [-104.6601, 39.7396], [-104.6599, 39.7351], [-104.55, 39.7351],
  [-104.4999, 39.65], [-104.95, 39.65],
  // Denver
  [-104.884, 39.65], [-104.875, 39.665], [-104.88, 39.71],
  ['NaN', 'NaN'], ['-104.7', '39.65'], ['-104.7', 39.65], [-104.7, '39.65'], [undefined, undefined], [null, null],
]
// Not listed, not downloaded and not read, although the city's page has it.
async function leftOut(feature, name) {
  assert.deepEqual(await listed(feature), [], name)
  await assert.rejects(fetch({ input: row(), tools: server(feature).tools }), /Missing or conflicting Aurora permit/, name)
  await assert.rejects(run(await page(feature)), /Missing or ambiguous Aurora permit/, name)
}

test('Arapahoe County: permits up to its borders are listed, downloaded and read', async () => {
  for (const [x, y] of inside) {
    const feature = permit(x, y)
    assert.deepEqual(await listed(feature), ['20-1234567-000-00'], x + ' ' + y)
    const { saved, tools } = server(feature)
    await fetch({ input: row(), tools })
    const { files } = await run(saved)
    assert.equal(files.normalized_address.county_name, 'Arapahoe')
    assert.equal(files.property_improvement.permit_issue_date, '2020-05-06')
  }
})

test('Arapahoe County: permits in Adams, Douglas or Denver, or without a point, are left out', async () => {
  for (const [x, y] of outside) await leftOut(permit(x, y), x + ' ' + y)
})

test('Arapahoe County: an address north of Colfax Ave is in Adams, whatever its point', async () => {
  for (const Address of ['1500 N SAMPLE ST', '6000 N SAMPLE ST', '2000B N SAMPLE ST', '10000 N SAMPLE ST', '1500  N SAMPLE ST', '15000 E 15TH AVE', '15000 E  15TH AVE', '15000 E 21ST AVE', '99999 E 23RD AVE', '15000 E 32ND AVE', '15000 E 120TH AVE'])
    await leftOut(permit(-104.7, 39.6, { Address }), Address)
  for (const Address of ['1499 N SAMPLE ST', '6000 S SAMPLE ST', '15000 E SAMPLE AVE', '15000 E 14TH AVE', '15000 E 2ND AVE']) {
    const feature = permit(-104.7, 39.6, { Address })
    assert.deepEqual(await listed(feature), ['20-1234567-000-00'], Address)
    assert.equal((await run(await page(feature))).files.normalized_address.county_name, 'Arapahoe', Address)
  }
})

test('Arapahoe County: a permit number can have a short middle part', async () => {
  for (const Permit_ of ['20-1-000-00', '20-12-000-00', '20-1234-000-00', '20-1234567-000-00']) {
    const feature = permit(-104.7, 39.65, { Permit_ })
    assert.deepEqual(await listed(feature), [Permit_])
    assert.equal((await run(await page(feature), Permit_)).files.property_improvement.permit_number, Permit_)
  }
  for (const Permit_ of ['20--000-00', '20-12345678-000-00', '3-12-000-00', '20-12-000', '20-12A-000-00']) {
    const feature = permit(-104.7, 39.65, { Permit_ })
    assert.deepEqual(await listed(feature), [], Permit_)
    await assert.rejects(fetch({ input: row({ request_identifier: Permit_ }), tools: server(feature).tools }), /unchanged Aurora permit list row/)
    const good = await page(permit(-104.7, 39.65))
    await assert.rejects(run({ permit: { ...good.permit, body: { ...good.permit.body, features: [feature] } } }, Permit_), /Missing or ambiguous Aurora permit/, Permit_)
  }
})
