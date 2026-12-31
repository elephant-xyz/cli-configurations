// Offline tests for Adams permits that the county calls finished. All numbers and texts are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch, list } from '../states/CO/Adams/sources/services3_property_improvement/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const id = 'BDP18-1234'
const permit = (ApplicationStatus, more) => ({
  RecordID_: id, ApplicationStatus, REC_STATUS: 'A', Year: '2018', CaseOpened: Date.parse('2018-05-05T08:00:00Z'), HouseNumber: 100,
  StreetName: 'Sample', StreetSuffix: 'ST', CombinedAddress: '100 Sample ST', Description: 'Build a fence', ...more,
})
const house = { TypeOfWork: 'Single Family Dwelling', ClassOfWork: 'New' }
const closedHouses = "OR (ApplicationStatus='Closed' AND ClassOfWork='New' AND TypeOfWork IN ('Single Family Dwelling','Modular Home'))"
// The county's server, with the permits of one day. It answers with the statuses it was asked for.
function county(...permits) {
  const saved = {}, queries = []
  const request = async request => {
    queries.push(request.multiValueQueryString.where[0])
    const asked = request.multiValueQueryString.where[0].match(/ApplicationStatus IN \(([^)]*)\)/)?.[1].split(',').map(x => x.slice(1, -1))
    const body = { features: permits.filter(p => !asked || asked.includes(p.ApplicationStatus) || (request.multiValueQueryString.where[0].includes(closedHouses) && p.ApplicationStatus === 'Closed' && p.ClassOfWork === 'New' && ['Single Family Dwelling', 'Modular Home'].includes(p.TypeOfWork))).map(attributes => ({ attributes })) }
    return { status: 200, request, body, json: () => body }
  }
  return { saved, queries, tools: { http: { request }, capture: { save: async (name, { request, body }) => { saved[name] = { request, body } } } } }
}
const row = { request_identifier: id, case_opened: '2018-05-05' }
const read = saved => runHandler('CO/Adams/transforms/property_improvement_services3_property_improvement', saved, { captures: { request_identifier: id } })
async function page(feature) {
  const { saved, tools } = county(permit('Permit Issued'))
  await fetch({ input: row, tools })
  return { permit: { ...saved.permit, body: { features: [{ attributes: feature }] } } }
}

test('issued and finished permits are listed, downloaded and read', async () => {
  for (const [status, expected, more] of [['Permit Issued', 'Permitted'], ['Case Finaled', 'Completed'], ['C of O Issued', 'Completed'], ['CO Issued', 'Completed'], ['Closed', null, house], ['Closed', null, { ...house, TypeOfWork: 'Modular Home' }]]) {
    const { saved, queries, tools } = county(permit(status, more))
    assert.deepEqual(await list({ from: row.case_opened, to: row.case_opened, tools }), [row], status)
    assert.ok(queries[0].includes("AND (ApplicationStatus IN ('Permit Issued','Case Finaled','C of O Issued','CO Issued') " + closedHouses + ') AND'), queries[0])
    await fetch({ input: row, tools })
    const { files, mapped } = await read(saved)
    assert.equal(files.property_improvement.improvement_status, expected, status)
    // There is no date on which the work ended.
    assert.equal(files.property_improvement.completion_date, null)
    // `Closed` does not say what became of the work.
    assert.deepEqual(mapped.filter(x => x.field === 'improvement_status').map(x => x.selector[3]), expected ? ['ApplicationStatus'] : [])
  }
})

test('other permits are left out: nothing says that they were issued', async () => {
  for (const status of ['closed', 'Case Closed', 'Closed, Approved', 'In Review', 'Received', 'Approved Fees Due', 'case finaled', '', null]) {
    const { tools } = county(permit(status, house))
    assert.deepEqual(await list({ from: row.case_opened, to: row.case_opened, tools }), [], String(status))
    await assert.rejects(fetch({ input: row, tools }), /Expected an active issued or finished permit/, String(status))
    await assert.rejects(read(await page(permit(status, house))), /Permit identity, date or status mismatch/, String(status))
  }
})

test('a closed permit is left out unless it is for a new house', async () => {
  for (const more of [{ TypeOfWork: 'Garage' }, { TypeOfWork: 'Barn' }, { TypeOfWork: 'Multi Family' }, { TypeOfWork: '' }, { ClassOfWork: 'Addition' }, { ClassOfWork: null }]) {
    const { tools } = county(permit('Closed', { ...house, ...more }))
    assert.deepEqual(await list({ from: row.case_opened, to: row.case_opened, tools }), [], JSON.stringify(more))
    await assert.rejects(fetch({ input: row, tools }), /Closed permit that is not for a new house/, JSON.stringify(more))
    await assert.rejects(read(await page(permit('Closed', { ...house, ...more }))), /Closed permit that is not for a new house/, JSON.stringify(more))
  }
})

test('a finished permit whose text says that there was no work is refused', async () => {
  for (const Description of ['**WITHDRAWN** new fence', 'VOID! made by mistake', '** Void - test', 'Fence. Permit cancelled by owner', 'Permit canceled', 'DUPLICATE  PERMIT see BDP18-1235'])
    for (const status of ['Case Finaled', 'Closed'])
      await assert.rejects(read(await page(permit(status, { ...house, Description }))), /Finished permit without work/, Description)
  for (const Description of ['Fill the void under the slab', 'Old line cancelled, new line installed', 'Approved in 2015 but work was never started. New fence.', 'The old permit was never finished', 'Duplicate of the old deck', null])
    for (const [status, expected] of [['Case Finaled', 'Completed'], ['Closed', null]])
      assert.equal((await read(await page(permit(status, { ...house, Description })))).files.property_improvement.improvement_status, expected, Description)
  assert.equal((await read(await page(permit('Permit Issued', { Description: 'withdrawn' })))).files.property_improvement.improvement_status, 'Permitted')
})
