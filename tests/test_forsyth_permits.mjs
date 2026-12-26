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
    MainAddress: [a.AddressLine1, a.PreDirection, a.AddressLine2, a.StreetType, a.PostDirection, a.UnitOrSuite && 'Unit/Suite: ' + a.UnitOrSuite,
      a.City && a.City + ',', a.State, a.PostalCode].filter(Boolean).join(' '),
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
const PARTS = ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type', 'street_post_directional_text', 'unit_identifier']
const parts = async (r) => {
  const { files } = await transform(r)
  assert.equal(files.property_improvement.permit_number, r.PermitNumber)
  return PARTS.map((k) => files.normalized_address[k])
}
const NOTHING = [null, null, null, null, null, null]
const noAddress = async (r) => {
  assert.deepEqual(await parts(r), NOTHING)
  const { city_name, state_code, postal_code } = (await transform(r)).files.normalized_address
  assert.deepEqual([city_name, state_code, postal_code], [null, 'GA', null])
}
// The source does not store these permits. A stored one is written without the address.
const refused = async (r) => {
  await assert.rejects(prepare(r), /missing public location/)
  await noAddress(r)
}
const site = (address, more) =>
  record({ PermitNumber: 'BLDGRES-21-0123', IssueDate: '2021-07-01T17:00:00Z', ...more }, { AddressType: 'Location', ...address })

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
})

test('an old billing address must be a street address in Georgia', async () => {
  for (const address of [{ POBox: '12' }, { State: 'FL' }, { AddressLine3: 'ATTN OFFICE' }, { AddressLine1: 'PO BOX 12' }])
    await noAddress(record({}, address))
  assert.equal((await transform(record({}, { AddressProtected: true }))).reason, 'INVALID_SOURCE_EVIDENCE')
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

test('a street type that the lexicon has no code for is part of the name', async () => {
  for (const [address, ...expected] of [
    [{ StreetType: 'Ovlk' }, '12', null, 'MAPLE OVERLOOK', null, null, null],
    [{ StreetType: 'Overlook', PostDirection: 'E' }, '12', null, 'MAPLE OVERLOOK', null, 'E', null],
    [{ StreetType: 'Chse' }, '12', null, 'MAPLE CHASE', null, null, null],
    [{ StreetType: 'Vale' }, '12', null, 'MAPLE VALE', null, null, null],
    [{ AddressLine2: 'Georgia Highway', StreetType: '400', UnitOrSuite: 'Suite L' }, '12', null, 'GEORGIA HIGHWAY 400', null, null, 'L'],
    [{ StreetType: 'Pte' }, '12', null, 'MAPLE', 'Pt', null, null],
    [{ StreetType: 'Lane' }, '12', null, 'MAPLE', 'Ln', null, null],
    [{ AddressLine2: 'Maple Cir', StreetType: 'E', UnitOrSuite: '703' }, '12', null, 'MAPLE', 'Cir', 'E', '703'],
    [{ AddressLine2: 'Maple Gables', StreetType: 'E', PostDirection: 'E' }, '12', null, 'MAPLE GABLES', null, 'E', null],
    [{ AddressLine2: 'Maple Road', StreetType: 'Rd', State: '', City: '', PostalCode: '' }, '12', null, 'MAPLE', 'Rd', null, null],
  ])
    assert.deepEqual(await parts(site(address)), expected, JSON.stringify(address))
})

test('a street in another field, or without a number, is still a street', async () => {
  const all = (AddressLine1) => ({ AddressLine1, AddressLine2: '', StreetType: '' })
  for (const [address, ...expected] of [
    [all('12 Maple Parkway'), '12', null, 'MAPLE', 'Pkwy', null, null],
    [all('12 N Maple St'), '12', 'N', 'MAPLE', 'St', null, null],
    [all('12 Maple Dr.'), '12', null, 'MAPLE', 'Dr', null, null],
    [{ ...all('12 Maple'), StreetType: 'Way' }, '12', null, 'MAPLE', 'Way', null, null],
    [{ ...all(''), AddressLine2: '12 Georgia Highway 400' }, '12', null, 'GEORGIA HIGHWAY 400', null, null, null],
    [{ AddressLine1: '12 Maple Trail, Cumming, GA. 30041', AddressLine2: 'Maple Trail', StreetType: 'Trl' }, '12', null, 'MAPLE', 'Trl', null, null],
    [{ AddressLine1: '12 Maple Road', AddressLine2: '12 Maple RD', StreetType: '' }, '12', null, 'MAPLE', 'Rd', null, null],
    [{ AddressLine1: '12 D', AddressLine2: 'N. Maple' }, '12D', 'N', 'MAPLE', 'Dr', null, null],
    [{ AddressLine2: 'N. Maple' }, '12', 'N', 'MAPLE', 'Dr', null, null],
    [{ AddressLine2: 'Maple St STE-A106', StreetType: '', UnitOrSuite: 'A 106' }, '12', null, 'MAPLE', 'St', null, 'A 106'],
    [{ AddressLine1: '' }, null, null, 'MAPLE', 'Dr', null, null],
    [{ AddressLine1: '0' }, null, null, 'MAPLE', 'Dr', null, null],
    [{ AddressLine1: '12, 14' }, null, null, 'MAPLE', 'Dr', null, null],
    [{ AddressLine1: '12/14', UnitOrSuite: 'BLDG A&B' }, null, null, 'MAPLE', 'Dr', null, null],
    [{ AddressLine1: '12 & 14' }, null, null, 'MAPLE', 'Dr', null, null],
    [{ AddressLine1: '12 & 14', StreetType: '' }, null, null, 'MAPLE', null, null, null],
    [all('12 and 14 Maple Dr'), null, null, 'MAPLE', 'Dr', null, null],
    [all('12 thru 18 Maple Dr'), null, null, 'MAPLE', 'Dr', null, null],
    [{ AddressLine1: 'E911: 371' }, null, null, 'MAPLE', 'Dr', null, null],
    [{ PostalCode: '300400', UnitOrSuite: '224-226A' }, '12', null, 'MAPLE', 'Dr', null, null],
    // No street, or two.
    [all('12'), '12', null, null, null, null, null],
    [{ AddressLine1: 'Oak Hwy', StreetType: 'Hwy' }, ...NOTHING],
    [{ ...all(''), AddressLine2: 'Maple Ct Roundabout' }, ...NOTHING],
    [{ AddressLine1: '', AddressLine2: 'Maple Pkwy & Stoney Oak', StreetType: 'Rd' }, ...NOTHING],
    [{ AddressLine2: 'Maple Pkwy & Stoney Oak', StreetType: 'Rd' }, ...NOTHING],
    [all('Maple St / Oak Rd'), ...NOTHING],
    [all('Maple St @ Oak Rd'), ...NOTHING],
    [all('Maple St and Oak Rd'), ...NOTHING],
    // One street with such a name.
    [{ AddressLine2: 'C & C Farm' }, '12', null, 'C & C FARM', 'Dr', null, null],
    [{ AddressLine2: 'Rose and Crown' }, '12', null, 'ROSE AND CROWN', 'Dr', null, null],
  ])
    assert.deepEqual(await parts(site(address)), expected, JSON.stringify(address))
})

test('several units are not one unit', async () => {
  // The first form has every part in its own field, the second has the street in the first one.
  for (const address of [{}, { AddressLine1: '12 Maple Dr', AddressLine2: '', StreetType: '' }])
    for (const [UnitOrSuite, unit] of [
      ['600/700', null], ['600 / 700', null], ['A&B', null], ['A, B', null], ['600 and 700', null], ['600-700', null], ['224-226A', null],
      ['A-C', null], ['600 thru 700', null], ['600 700', null],
      ['600', '600'], ['C-12', 'C-12'], ['A 106', 'A 106'], ['BLDG A', 'BLDG A'], ['Suite L', 'L'], ['', null],
    ])
      assert.equal((await parts(site({ ...address, UnitOrSuite }))).at(-1), unit, JSON.stringify([address, UnitOrSuite]))
})

test('a building with its suite is one unit', async () => {
  const same = ['BLDG 900, SUITE 904', 'BLDG 100, STE 150', 'BUILDING C, SUITE A', 'BLDG300/SUITE 101', '150/BLDG 1100', '1100 4TH FLOOR']
  for (const unit of same) assert.equal((await parts(site({ UnitOrSuite: unit })))[5], unit)
  for (const unit of ['BLDG B & C', 'BLDG. A- SUITE A & B', 'BLDG 1000C/1000B', 'BLDG 900, SUITE 904, 905', 'BLDG 900, SUITE 904-906'])
    assert.equal((await parts(site({ UnitOrSuite: unit })))[5], null, unit)
})

test('what a permit says it does not do is not its work', async () => {
  const work = async (more) => {
    const { improvement_type, improvement_action } = (await transform(site({}, more))).files.property_improvement
    return [improvement_type, improvement_action]
  }
  const commercial = { PermitType: 'Building (Commercial) - Other' }
  assert.deepEqual(await work({
    PermitType: 'Building (Commercial) - Change of Use / No Alteration', WorkClassName: 'Change of Use / No Alteration',
    Description: 'Change of use to storage. There will be no alteration.',
  }), ['CommercialConstruction', null])
  for (const [Description, action] of [
    ['New sign, no replacement of the pole', null], ['Paint without additional rooms', null], ['Wiring - not an upgrade', null],
    // The negation ends with its clause.
    ['VOID-Permit not required-Panel replacement', 'Replacement'], ['No payment--HVAC replacement', 'Replacement'],
    ['Not doing the project anymore Replace one window', 'Replacement'],
    ['Work includes but is not limited to the replacement of millwork', 'Replacement'],
    // A date without a space after it.
    ['D.O.D.- 09/30/2030replace sign on canopy. Remove 2 others and not replace those', 'Replacement'],
    ['Replace deck, no stairs', 'Replacement'], ['No stairs. Replace deck', 'Replacement'], ['Service upgrade', 'Alteration'],
  ])
    assert.deepEqual(await work({ ...commercial, Description }), ['CommercialConstruction', action], Description)
  assert.deepEqual(await work({ ...commercial, Description: 'New roof, no solar panels' }), ['CommercialConstruction', null])
  assert.deepEqual(await work({ ...commercial, WorkClassName: 'Remodel/Renovation' }), ['CommercialConstruction', 'Alteration'])
})

test('no kind of film permit is an improvement', async () => {
  for (const PermitType of ['Film Permit', 'Film Permit - Student', 'FILM PERMIT-Commercial'])
    assert.deepEqual(await transform(site({}, { PermitType })), { kind: 'skip', reason: 'NOT_AN_IMPROVEMENT' })
})

test('the town of a typed address is no part of its street', async () => {
  const place = async (address) => {
    const { street_name, street_suffix_type, city_name, state_code, postal_code } = (await transform(site(address))).files.normalized_address
    return [street_name, street_suffix_type, city_name, state_code, postal_code]
  }
  const nowhere = { AddressLine2: '', StreetType: '', City: '', State: '', PostalCode: '' }
  for (const AddressLine1 of ['12 Maple Road Cumming GA 30041', '12 Maple Road, Cumming, Ga. 30041'])
    assert.deepEqual(await place({ ...nowhere, AddressLine1 }), ['MAPLE', 'Rd', 'CUMMING', 'GA', '30041'])
  assert.deepEqual(await place({ City: 'Cumming, GA', PostalCode: '300400' }), ['MAPLE', 'Dr', 'CUMMING', 'GA', null])
  assert.deepEqual(await place({ City: '', State: '', PostalCode: '' }), ['MAPLE', 'Dr', null, 'GA', null])
})

test('a permit is linked to its parcel only when the parcel is clear', async () => {
  for (const MainParcelNumber of ['058   330 B', '012   345 678'])
    assert.equal((await transform(site({}, { MainParcelNumber }))).files.parcel.parcel_identifier, MainParcelNumber)
  for (const r of [site({}, { MainParcelNumber: 'SEE PLANS' }), site({ ParcelNumber: '012   346' })]) {
    const { files } = await transform(r)
    assert.equal(files.normalized_address.street_name, 'MAPLE')
    assert.equal(files.parcel, undefined)
  }
})

test('the page of another permit is refused', async () => {
  assert.equal((await transform(site({}, { PermitId: id.replace('1', '2') }))).reason, 'INVALID_SOURCE_EVIDENCE')
})
