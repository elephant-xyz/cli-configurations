// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const land = 'https://lrcpwa.ncptscloud.com/api/'
const card = {
  id: '5', reid: '9', parcelId: '9', pin: '1234567890', pinExt: '000', formattedPin: '1234-56-7890',
  propertyDescription: 'EXAMPLE OAKS LO:2', propertyAddress1: '100 MAPLE ST', propertyAddress2: 'GREENSBORO NC 27401',
  locationAddress: '100 MAPLE ST', formattedPhysicalAddress: '100 MAPLE ST',
  physicalAddressStreetNumber: '100', physicalAddressDirectionPrefix: '', physicalAddressStreetName: 'MAPLE', physicalAddressStreetType: 'ST',
  physicalAddressDirectionSuffix: '', physicalAddressStreetMisc: null, physicalAddressCity: 'GREENSBORO', physicalAddressState: 'NC', physicalAddressZip: '27401',
  taxYear: '2026', valueApproach: 'VLAPCOST', totalPropertyValue: 300, totalLandValueAssessed: 100, totalBuildingValueAssessed: 200,
  buildings: [], sectionBuildings: [], miscImprovements: [], nonMappedParcels: [], isPending: false, landClass: 'RESIDENTIAL', acreage: 0.2,
  owners: [{ completeName: 'DOE, JANE', firstName: 'JANE', lastName: 'DOE' }],
  deeds: [{ deedPk: 1, seq: 1, deedType: 'WARRANTY DEED', deedDate: '2020-05-01T00:00:00', salePrice: 50, book: '1', page: '2', ownerName: 'DOE, JANE' }],
}
const listed = (p) => ({ results: [{ ...Object.fromEntries(['id', 'reid', 'formattedPin', 'propertyDescription', 'totalPropertyValue',
  'propertyAddress1', 'propertyAddress2', 'isPending'].map((k) => [k, p[k]])), hasNonMappedParcels: false }], totalCount: 1 })
const groups = ['county', 'tax', 'sales_history']
const run = (group, more, row) => {
  const line = more.propertyAddress1 ?? card.propertyAddress1
  const p = { ...card, locationAddress: line, formattedPhysicalAddress: line, ...more }
  const id = p.pin + '-' + p.pinExt
  return runHandler('NC/Guilford/transforms/' + group + '_lrcpwa', {
    search: { request: { method: 'GET', url: land + 'SimpleParcelSearch', multiValueQueryString: { query: [id] } }, body: row ?? listed(p) },
    parcel: { request: { method: 'GET', url: land + 'getParcelDetails', multiValueQueryString: { ParcelId: ['5'] } }, body: p },
  }, { captures: { request_identifier: '1234567890-000' } })
}
const shown = ({ files: { normalized_address: a } }) =>
  [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier, a.city_name, a.postal_code]

test('an unusual part of an address costs only that part', async () => {
  const cases = [
    [{}, ['100', null, 'MAPLE', 'St', null, 'GREENSBORO', '27401']],
    // GUILFORD alone is the county, GUILFORD AVE is a street.
    [{ propertyAddress1: '100 GUILFORD AVE', physicalAddressStreetName: 'GUILFORD', physicalAddressStreetType: 'AVE' },
      ['100', null, 'GUILFORD', 'Ave', null, 'GREENSBORO', '27401']],
    [{ propertyAddress1: '100 MAPLE ST #2', physicalAddressStreetMisc: '#2', locationAddress: '100 #2 MAPLE ST', formattedPhysicalAddress: '100 #2 MAPLE ST' },
      ['100', null, 'MAPLE', 'St', '2', 'GREENSBORO', '27401']],
    [{ propertyAddress1: '100 MAPLE ST A/B', physicalAddressStreetMisc: 'A/B' }, ['100', null, 'MAPLE', 'St', 'A/B', 'GREENSBORO', '27401']],
    [{ propertyAddress1: '0 MAPLE ST ZZ', physicalAddressStreetNumber: '0', physicalAddressStreetMisc: 'ZZ' }, [null, null, 'MAPLE', 'St', 'ZZ', 'GREENSBORO', '27401']],
    // All buildings of the parcel have addresses of their own.
    [{ buildings: [{ address: '7 OAK ST', additions: [], description: 'SFR' }, { address: '9 OAK ST', additions: [], description: 'SFR' }] },
      ['100', null, 'MAPLE', 'St', null, 'GREENSBORO', '27401']],
    [{ propertyAddress1: '', propertyAddress2: '', physicalAddressStreetNumber: null, physicalAddressStreetName: null, physicalAddressStreetType: null,
      physicalAddressCity: null, physicalAddressState: null, physicalAddressZip: null }, [null, null, null, null, null, null, null]],
    // The parts and the printed line contradict each other.
    [{ propertyAddress1: '200 OAK ST' }, [null, null, null, null, null, 'GREENSBORO', '27401']],
    [{ locationAddress: '100 OAK ST' }, [null, null, null, null, null, 'GREENSBORO', '27401']],
    [{ formattedPhysicalAddress: '100 OAK ST' }, [null, null, null, null, null, 'GREENSBORO', '27401']],
    [{ propertyAddress2: 'HIGH POINT NC 27262' }, ['100', null, 'MAPLE', 'St', null, null, null]],
  ]
  for (const group of groups)
    for (const [more, expected] of cases) assert.deepEqual(shown(await run(group, more)), expected, group + ' ' + JSON.stringify(more))
})

test('a new parcel without a value yet keeps its record', async () => {
  const pending = { isPending: true, taxYear: '2027', totalPropertyValue: null, totalLandValueAssessed: null, totalBuildingValueAssessed: null }
  for (const group of groups) assert.equal((await run(group, pending)).files.normalized_address.street_name, 'MAPLE')
  for (const group of ['county', 'tax']) {
    const { files: { tax } } = await run(group, pending)
    assert.deepEqual([tax.tax_year, tax.property_assessed_value_amount, tax.property_land_amount, tax.property_building_amount], [2027, undefined, null, null])
  }
})

test('assessed values: a rounding difference is none, a contradiction costs the parts', async () => {
  for (const group of ['county', 'tax']) {
    const values = async (more) => {
      const { files: { tax } } = await run(group, more)
      return [tax.property_assessed_value_amount, tax.property_land_amount, tax.property_building_amount]
    }
    assert.deepEqual(await values({}), [300, 100, 200])
    assert.deepEqual(await values({ totalPropertyValue: 301 }), [301, 100, 200])
    assert.deepEqual(await values({ totalPropertyValue: 150 }), [150, null, null])
  }
})

test('an owner listed twice is one owner', async () => {
  const { links } = await run('county', { owners: [card.owners[0], card.owners[0]] })
  assert.deepEqual(links.filter((l) => l.endsWith(' > property')), ['person_0 > property'])
})

test('a parcel without a sale has no Sales History record', async () => {
  assert.deepEqual(await run('sales_history', { deeds: [] }), { kind: 'skip', reason: 'NO_QUALIFYING_SALE' })
  assert.equal((await run('county', { deeds: [] })).kind, 'completed')
})

test('an amount that cannot be read costs only that value', async () => {
  const { files: { tax } } = await run('tax', { totalPropertyValue: null })
  assert.deepEqual([tax.property_assessed_value_amount, tax.property_land_amount, tax.property_building_amount], [undefined, 100, 200])
})

test('another parcel is still refused', async () => {
  for (const group of groups) {
    assert.equal((await run(group, { pin: '1234567891', formattedPin: '1234-56-7891' })).kind, 'reject')
    assert.equal((await run(group, {}, listed({ ...card, reid: '8' }))).kind, 'reject')
  }
})

test('the download takes a new parcel, and no other one', async () => {
  const { fetch } = await import('../states/NC/Guilford/sources/lrcpwa/prepare/handler.js')
  const get = async (more, row = {}) => {
    const p = { ...card, ...more }
    const saved = []
    const answer = (body) => ({ status: 200, json: () => body })
    await fetch({ input: { parcel_id: '1234567890-000' }, tools: {
      http: { request: async ({ url }) => answer(url.includes('SimpleParcelSearch') ? listed({ ...p, ...row }) : p) },
      capture: { save: async (name) => { saved.push(name) } },
    } })
    return saved
  }
  assert.deepEqual(await get({ isPending: true }), ['search', 'parcel'])
  assert.deepEqual(await get({ propertyAddress1: '', physicalAddressState: null }), ['search', 'parcel'])
  await assert.rejects(get({ pin: '1234567891', formattedPin: '1234-56-7891' }, { formattedPin: '1234-56-7890' }), /mismatch/)
  await assert.rejects(get({}, { reid: '8' }), /mismatch/)
})
