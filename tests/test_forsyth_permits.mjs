// All addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch } from '../states/GA/Forsyth/sources/css/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const id = '00000000-0000-4000-8000-000000000001'
const root = 'https://css.forsythco.com/EnerGov_Prod/SelfService/api/energov/'
const record = (more = {}, address = {}) => {
  const a = {
    AddressType: 'Billing', AddressProtected: false, AddressLine1: '12', PreDirection: '', AddressLine2: 'MAPLE',
    StreetType: 'DR', PostDirection: '', UnitOrSuite: '', AddressLine3: '', City: 'CUMMING', State: 'GA', PostalCode: '30040', ...address,
  }
  return {
    PermitId: id, PermitNumber: '20081234', PermitType: 'Electrical', PermitStatus: 'Complete', WorkClassName: '', Description: '',
    Issued: true, IssueDate: '2008-03-03T17:00:00Z', MainParcelNumber: '012   345',
    MainAddress: `${a.AddressLine1} ${a.AddressLine2} ${a.StreetType} ${a.City} ${a.State} ${a.PostalCode}`,
    MainAddressInfo: a, ...more,
  }
}
const prepare = async (r) => {
  const saved = []
  await fetch({
    input: { CaseId: id, CaseNumber: r.PermitNumber, IssueDate: r.IssueDate.replace('T17:00:00Z', r.IssueDate > '2020-05' ? 'T13:00:00' : 'T12:00:00') },
    tools: {
      http: { request: async ({ url }) => ({ status: 200, json: () => ({ Success: true, Result: url.includes('inspections') ? [] : r }) }) },
      capture: { save: async (name) => { saved.push(name) } },
    },
  })
  return saved
}
const transform = (r) => {
  const capture = (route, Result) => ({
    request: { method: 'POST', url: root + route, json: { EntityId: id, ModuleId: 1 } },
    body: { Success: true, StatusCode: 200, TotalFound: 0, Result },
  })
  return runHandler('GA/Forsyth/transforms/property_improvement_css', {
    permit: capture('permits/permitdetail', r),
    inspections: capture('entity/inspections/search/search', []),
  })
}
const refused = async (r) => {
  await assert.rejects(prepare(r), /missing public location/)
  assert.equal((await transform(r)).reason, 'INVALID_SOURCE_EVIDENCE')
}

test('the old system called the address of the work "Billing"', async () => {
  for (const r of [record(), record({ PermitNumber: 'GS081234' }), record({ PermitNumber: '20201234', IssueDate: '2020-05-29T17:00:00Z' })]) {
    assert.deepEqual(await prepare(r), ['permit', 'inspections'])
    const { files } = await transform(r)
    assert.equal(files.normalized_address.street_name, 'MAPLE')
    assert.equal(files.parcel.parcel_identifier, '012   345')
  }
})

test('a billing address of the new system is refused', async () => {
  await refused(record({ PermitNumber: 'BLDGRES-20-0123', IssueDate: '2020-05-29T17:00:00Z' }))
  await refused(record({ PermitNumber: '20191234', IssueDate: '2020-06-01T17:00:00Z' }))
  for (const AddressType of ['Home', 'Business', 'Owner Location', '', null]) await refused(record({}, { AddressType }))
})

test('an old billing address needs a parcel', async () => {
  for (const MainParcelNumber of [null, '', ' ']) await refused(record({ MainParcelNumber }))
  assert.equal((await transform(record({ MainParcelNumber: '012 345 678' }))).reason, 'INVALID_SOURCE_EVIDENCE')
})

test('an old billing address must be a street address in Georgia', async () => {
  for (const address of [{ POBox: '12' }, { State: 'FL' }, { AddressLine3: 'ATTN OFFICE' }, { AddressLine1: 'PO BOX 12' }, { AddressProtected: true }])
    assert.equal((await transform(record({}, address))).reason, 'INVALID_SOURCE_EVIDENCE')
})

test('the state is not part of the city', async () => {
  for (const City of ['CUMMING GA', 'CUMMING, GA'])
    assert.equal((await transform(record({}, { City }))).files.normalized_address.city_name, 'CUMMING')
  // Permits of the new system are published with the city as it is.
  const r = record({ PermitNumber: 'BLDGRES-21-0123', IssueDate: '2021-07-01T17:00:00Z' }, { AddressType: 'Location', City: 'CUMMING GA' })
  assert.equal((await transform(r)).files.normalized_address.city_name, 'CUMMING GA')
})

test('a "Location" address needs no parcel and no old number', async () => {
  const r = record({ PermitNumber: 'BLDGRES-21-0123', IssueDate: '2021-07-01T17:00:00Z', MainParcelNumber: null }, { AddressType: 'Location' })
  assert.deepEqual(await prepare(r), ['permit', 'inspections'])
  assert.equal((await transform(r)).kind, 'completed')
})
