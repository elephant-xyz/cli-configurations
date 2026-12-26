// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const id = '00000000-0000-4000-8000-000000000001'
const root = 'https://claytoncountyga-energovweb.tylerhost.net/apps/selfservice/api/energov/'
const permit = (address, printed, more = {}, fees = {}) => {
  const capture = (route, Result) => ({
    request: { method: 'POST', url: root + route, json: { EntityId: id, ModuleId: 1 } },
    body: { Success: true, StatusCode: 200, TotalFound: 0, Result },
  })
  return runHandler('GA/Clayton/transforms/property_improvement_claytoncountyga_energovweb', {
    permit: capture('permits/permitdetail', {
      PermitId: id, PermitNumber: '1500001234', PermitType: 'Residential Building', PermitStatus: 'Complete',
      WorkClassName: 'New', Description: '', Issued: true, IssueDate: '2015-03-02T12:00:00Z',
      MainAddress: printed + ' \r\nJONESBORO, GA 30236',
      MainAddressInfo: {
        AddressType: 'Property Location', AddressProtected: false, IsDeleted: false, GeneralDelivery: false,
        City: 'JONESBORO', State: 'GA', PostalCode: '30236', AddressLine3: '', ...address,
      },
      ...more,
    }),
    fees: capture('entity/fees/search/summary', { TotalFee: 10, TotalPaidFee: 10, TotalUnpaidFee: 0, ...fees }),
    contacts: capture('entity/contacts/search/search', []),
    inspections: capture('entity/inspections/search/search', []),
  })
}
const read = async (address, printed) => {
  const { files, reason } = await permit(address, printed)
  if (!files) return reason
  const a = files.normalized_address
  return [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]
    .map((x) => x ?? '-').join('|')
}

test('separate address fields are read as before', async () => {
  assert.equal(
    await read({ AddressLine1: '12', PreDirection: 'N', AddressLine2: 'MAPLE', StreetType: 'ST', UnitOrSuite: 'APT 4' }, '12 N MAPLE ST Unit/Suite: APT 4'),
    '12|N|MAPLE|St|-|4',
  )
})

test('older permits have the whole street in the first field', async () => {
  for (const [line, more, printed, expected] of [
    ['12 MAPLE DRIVE', {}, '12 MAPLE DRIVE', '12|-|MAPLE|Dr|-|-'],
    ['12 MAPLE TRL', {}, '12 MAPLE TRL', '12|-|MAPLE|Trl|-|-'],
    ['12B OLD MAPLE', {}, '12B OLD MAPLE', '12B|-|OLD MAPLE|-|-|-'],
    ['12 MAPLE DRIVE', { UnitOrSuite: '3E' }, '12 MAPLE DRIVE Unit/Suite: 3E', '12|-|MAPLE|Dr|-|3E'],
    // The old system printed two street types.
    ['12 MAPLE PARKWAY OR PARKWAYS', {}, '12 MAPLE PARKWAY OR PARKWAYS', '12|-|MAPLE|Pkwy|-|-'],
    ['12 MAPLE WALK OR WALKS', {}, '12 MAPLE WALK OR WALKS', '12|-|MAPLE|Walk|-|-'],
    // The other fields repeat a part of the line.
    ['12 WEST MAPLE HILL ROAD', { PreDirection: 'WEST' }, '12 WEST MAPLE HILL ROAD WEST', '12|W|MAPLE HILL|Rd|-|-'],
    ['12 MAPLE DRIVE EAST', { PostDirection: 'EAST' }, '12 MAPLE DRIVE EAST EAST', '12|-|MAPLE|Dr|E|-'],
    ['12 HWY 999 SOUTH EAST', { PostDirection: 'SOUTH EAST' }, '12 HWY 999 SOUTH EAST SOUTH EAST', '12|-|HWY 999|-|SE|-'],
    ['12 MAPLE RD APT L98', { StreetType: 'APT', UnitOrSuite: 'L98' }, '12 MAPLE RD APT L98 APT Unit/Suite: L98', '12|-|MAPLE|Rd|-|L98'],
    ['12 MAPLE BLVD BLDG D', { StreetType: 'BLDG', UnitOrSuite: 'D' }, '12 MAPLE BLVD BLDG D BLDG Unit/Suite: D', '12|-|MAPLE|Blvd|-|BLDG D'],
    ['12 MAPLE BLVD', { AddressLine2: '12 MAPLE BLVD', UnitOrSuite: 'C04' }, '12 MAPLE BLVD 12 MAPLE BLVD Unit/Suite: C04', '12|-|MAPLE|Blvd|-|C04'],
    // Without help of the other fields.
    ['12 HIGHWAY 999 STE 6', {}, '12 HIGHWAY 999 STE 6', '12|-|HIGHWAY 999|-|-|6'],
    ['12 MAPLE TRL LOT 3', {}, '12 MAPLE TRL LOT 3', '12|-|MAPLE|Trl|-|LOT 3'],
    ['12 MAPLE HILL RD SW APT H2', { StreetType: 'APT', UnitOrSuite: 'H2' }, '12 MAPLE HILL RD SW APT H2 APT Unit/Suite: H2', '12|-|MAPLE HILL|Rd|SW|H2'],
    ['12 HIGHWAY 999 SW', {}, '12 HIGHWAY 999 SW', '12|-|HIGHWAY 999|-|SW|-'],
    ['12 MAPLE RD #4', {}, '12 MAPLE RD #4', '12|-|MAPLE|Rd|-|4'],
    ['12 MAPLE RD # 4', { UnitOrSuite: '4' }, '12 MAPLE RD # 4 Unit/Suite: 4', '12|-|MAPLE|Rd|-|4'],
    ['12 MAPLE RD APT. 4', {}, '12 MAPLE RD APT. 4', '12|-|MAPLE|Rd|-|4'],
    ['12 MAPLE RD LOT #4', { UnitOrSuite: '#4' }, '12 MAPLE RD LOT #4 Unit/Suite: #4', '12|-|MAPLE|Rd|-|LOT 4'],
    ['12 MAPLE RD BUILDING 300', {}, '12 MAPLE RD BUILDING 300', '12|-|MAPLE|Rd|-|BUILDING 300'],
    ['12 N SHELTER RD', {}, '12 N SHELTER RD', '12|N|SHELTER|Rd|-|-'],
    ['12 N SHELTER RD #4', {}, '12 N SHELTER RD #4', '12|N|SHELTER|Rd|-|4'],
    // Work on a road without a site.
    ['0 W MAPLE HILL RD', {}, '0 W MAPLE HILL RD', '-|W|MAPLE HILL|Rd|-|-'],
    ['12 MAPLE PLACE', { UnitOrSuite: '800', AddressLine3: 'BLDG 300' }, '12 MAPLE PLACE Unit/Suite: 800 BLDG 300', '12|-|MAPLE|Pl|-|BLDG 300 UNIT 800'],
  ])
    assert.equal(await read({ AddressLine1: line, ...more }, printed), expected, line)
})

test('what contradicts the other fields is left out', async () => {
  for (const [line, more, printed, expected] of [
    ['12 MAPLE DRIVE', { AddressLine2: 'OAK' }, '12 MAPLE DRIVE OAK', '12|-|-|-|-|-'],
    ['12 MAPLE DRIVE EAST', { PostDirection: 'WEST' }, '12 MAPLE DRIVE EAST WEST', '12|-|MAPLE|Dr|-|-'],
    ['12 MAPLE DRIVE', { PreDirection: 'NORTH' }, '12 MAPLE DRIVE NORTH', '12|N|MAPLE|Dr|-|-'],
    ['12 MAPLE RD APT 4', { UnitOrSuite: '5' }, '12 MAPLE RD APT 4 Unit/Suite: 5', '12|-|MAPLE|Rd|-|-'],
    ['12 MAPLE', { StreetType: 'RD' }, '12 MAPLE RD', '12|-|MAPLE|Rd|-|-'],
    ['12 MAPLE DRIVE', {}, '14 MAPLE DRIVE', '-|-|-|-|-|-'],
    ['12 DRIVE', { StreetType: 'APT' }, '12 DRIVE APT', '12|-|DRIVE|-|-|-'],
    ['MAPLE DRIVE', {}, 'MAPLE DRIVE', '-|-|MAPLE|Dr|-|-'],
    ['12 999', {}, '12 999', '12|-|-|-|-|-'],
    ['12 MAPLE PKWY 100', {}, '12 MAPLE PKWY 100', '12|-|MAPLE|Pkwy|-|-'],
    ['MAPLE PKWY OFF', {}, 'MAPLE PKWY OFF', '-|-|MAPLE|Pkwy|-|-'],
    ['12 HIGHWAY 100', {}, '12 HIGHWAY 100', '12|-|HIGHWAY 100|-|-|-'],
    ['12 N', {}, '12 N', '12|-|N|-|-|-'],
    ['0 MAPLE', {}, '0 MAPLE', '-|-|MAPLE|-|-|-'],
    ['12 MAPLE RD #4', { UnitOrSuite: '5' }, '12 MAPLE RD #4 Unit/Suite: 5', '12|-|MAPLE|Rd|-|-'],
    ['12 MAPLE RD #4 REAR', {}, '12 MAPLE RD #4 REAR', '12|-|MAPLE|Rd|-|4 REAR'],
    ['12 MAPLE RD BLDG 300 #800', {}, '12 MAPLE RD BLDG 300 #800', '12|-|MAPLE|Rd|-|BLDG 300 #800'],
    ['12 MAPLE RD BUILDING 300 #800', {}, '12 MAPLE RD BUILDING 300 #800', '12|-|MAPLE|Rd|-|BUILDING 300 #800'],
    ['12 MAPLE RD BLDG 300', { AddressLine3: 'BLDG 400' }, '12 MAPLE RD BLDG 300 BLDG 400', '12|-|MAPLE|Rd|-|-'],
    ['12 MAPLE RD', { UnitOrSuite: 'UNIT 4', AddressLine3: 'BLDG 300' }, '12 MAPLE RD Unit/Suite: UNIT 4 BLDG 300', '12|-|MAPLE|Rd|-|BLDG 300 UNIT 4'],
    ['12 MAPLE PLACE', { UnitOrSuite: '800', AddressLine3: 'REAR' }, '12 MAPLE PLACE Unit/Suite: 800 REAR', '12|-|MAPLE|Pl|-|800'],
  ])
    assert.equal(await read({ AddressLine1: line, ...more }, printed), expected, line)
})

test('an unclear parcel number, fee or place does not cost the permit', async () => {
  const site = [{ AddressLine1: '12', AddressLine2: 'MAPLE', StreetType: 'ST' }, '12 MAPLE ST']
  const usual = (await permit(...site, { MainParcelNumber: '09999 001001' })).files
  assert.equal(usual.property.parcel_identifier, '09999 001001')
  assert.equal(usual.property_improvement.fee, 10)
  const { files } = await permit(...site, { MainParcelNumber: '09999001001' }, { TotalPaidFee: 5 })
  assert.equal('property' in files, false)
  assert.equal(files.property_improvement.fee, null)
  // No address here. `validate` refuses it.
  assert.equal('normalized_address' in (await permit({ ...site[0], City: 'OUT OF COUNTY' }, site[1])).files, false)
  // Only the county is known.
  assert.equal(await read({ AddressLine1: 'PO BOX 12' }, 'PO BOX 12'), '-|-|-|-|-|-')
})
