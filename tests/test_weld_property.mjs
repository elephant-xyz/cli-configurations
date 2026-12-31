// Offline tests for the Weld property tables. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'
import { fetch as fetchParcel } from '../states/CO/Weld/sources/services/prepare/handler.js'
import { fetch as fetchSales } from '../states/CO/Weld/sources/services_sales_history/prepare/handler.js'

const id = '100000000001'
const account = 'R0000001'
const parcel = {
  PARCEL: id, ACCOUNTNO: account, NAME: 'SAMPLE ROBIN', STREETNO: '100', STREETDIR: ' ', STREETNAME: 'SAMPLE', STREETSUF: 'ST',
  STREETALP: ' ', MHSPACE: ' ', AddressPre: ' ', LOCCITY: 'SAMPLEVILLE', SITUS: '100 SAMPLE ST  SAMPLEVILLE', LEGAL: 'SAMPLE SUB L2 B1',
  SUBNAME: 'SAMPLE SUB', BLOCK: '1', LOT: '2', TOWNSHIP: '05', RANGE: '65', SECTION: '10', AREAID: '0001', latitude: 40.4, longitude: -104.7,
  LANDACT: 40000, IMPACT: 160000, TOTALACT: 200000,
}
const point = {
  PARCELNO: id, ACCOUNTNO: account, PROPERTYADDRESS: '100 SAMPLE ST', PROPERTYCITY: 'SAMPLEVILLE', AcctType: 'Residential', PROPERTYTYPE: 'Residential',
  SUBDIVISIONNAME: 'SAMPLE SUB', BLOCK: '1', LOT: '2', TOWNSHIP: '5', RANGE: '65', SECTION: '10', LANDNETACRECOUNT: 0.2, LANDNETSF: 8712,
  IMPCOUNT: 1, GLA: 1200, BEDROOMCOUNT: 2, BATHCOUNT: 1, BLTASYEARBUILT: 1990, BLTASDESCRIPTION: 'Ranch 1 Story', IMPEXTERIOR: 'Frame Siding',
  OCCCODEDESCRIPTION1: 'Single Family Residential', BasementSF: null, BasementFinRes: null,
}
const house = {
  ACCOUNTNO: account, BLDGID: 1, PROPTYPE: 'Residential', SF: 1200, YRBLT: '1990', BEDROOMS: 2, BATHS: 1, EXTERIOR: 'Frame Siding',
  OCCUPANCY: 'Single Family Residential', BLTASDESC: 'Ranch 1 Story', MULTIBLTASFLAG: 'NO', STORIES: 1,
}
const shed = { ...house, BLDGID: 2, PROPTYPE: 'Out Building', OCCUPANCY: 'Shed', SF: 80, BEDROOMS: null }
const owner = {
  PARCEL: id, accountno: account, ownername1: 'SAMPLE ROBIN', primaryowner: 1, Taxyear: '2025', SITUS: '100 SAMPLE ST SAMPLEVILLE', Legal: parcel.LEGAL,
  Taxarea: '0001', Totalmilllevy: 90, Actualval: 200000, Assessedval: 13000, mailaddress1: '100 SAMPLE ST', mailcity: 'SAMPLEVILLE', mailstate: 'CO', mailzipcode: '80000',
}

// Prepare and transform read the tables with the same rules: run both, as the node does.
async function publish({ p = {}, a = {}, o = {}, accounts, owners, inventory = [house], asked = account } = {}) {
  const tables = {
    Parcels_open_data: [{ ...parcel, ...p }],
    Account_Point_open_data: accounts ?? [{ ...point, ...a }],
    Mobile_Parcel_View: owners ?? [{ ...owner, ...o }],
    Imps_CurrentInvntry: inventory,
  }
  const captures = {}
  await fetchParcel({ input: { parcel_id: id }, tools: {
    http: { request: async ({ url, method, multiValueQueryString }) => {
      const rows = tables[url.split('/services/')[1].split('/')[0]]
      const body = { spatialReference: { wkid: 4326 }, features: rows.map(attributes => ({ attributes })) }
      return { status: 200, json: () => body, body, request: { url, method, multiValueQueryString } }
    } },
    capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } },
  } })
  captures.inventory.request.multiValueQueryString.where = [`ACCOUNTNO='${asked}'`]
  return runHandler('CO/Weld/transforms/county_services', captures)
}
const read = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier, a.route_number, a.city_name]
const place = (parts, line, city = 'SAMPLEVILLE', a) => {
  const p = { STREETNO: '100', STREETDIR: '', STREETNAME: '', STREETSUF: '', STREETALP: '', LOCCITY: city, ...parts }
  p.SITUS ??= [p.STREETNO, p.STREETDIR, p.STREETNAME, p.STREETSUF, p.post, p.STREETALP, city].filter(Boolean).join(' ')
  return publish({ p, a: { PROPERTYADDRESS: line, PROPERTYCITY: city, ...a }, o: { SITUS: '' } })
}

test('reads roads, units and directions that the two tables print differently', async () => {
  for (const [parts, line, expected] of [
    [{ STREETNAME: 'SAMPLE', STREETSUF: 'ST' }, '100 SAMPLE ST', ['100', null, 'SAMPLE', 'St', null, null, null]],
    [{ STREETDIR: 'W', STREETNAME: '9TH', STREETSUF: 'ST', STREETALP: 'B' }, '100 W 9TH ST UNIT B', ['100', 'W', '9TH', 'St', null, 'B', null]],
    [{ STREETNAME: 'SAMPLE', STREETSUF: 'ST', STREETALP: 'E' }, '100 SAMPLE ST UNIT E', ['100', null, 'SAMPLE', 'St', null, 'E', null]],
    [{ STREETNAME: 'SAMPLE', STREETSUF: 'CIR', STREETALP: '8-AA' }, '100 SAMPLE CIR UNIT 8-AA', ['100', null, 'SAMPLE', 'Cir', null, '8-AA', null]],
    [{ STREETNAME: 'SAMPLE', STREETSUF: 'CIR', post: 'S' }, '100 SAMPLE CIR S', ['100', null, 'SAMPLE', 'Cir', 'S', null, null]],
    [{ STREETNAME: 'CR 44' }, '100 COUNTY ROAD 44', ['100', null, 'COUNTY ROAD 44', null, null, null, '44']],
    [{ STREETNAME: 'CR 18 1/2', STREETALP: '7' }, '100 COUNTY ROAD 18 1/2 UNIT 7', ['100', null, 'COUNTY ROAD 18 1/2', null, null, '7', '18 1/2']],
    [{ STREETNAME: 'HWY 392' }, '100 HIGHWAY 392', ['100', null, 'HIGHWAY 392', null, null, null, '392']],
  ]) assert.deepEqual(read((await place(parts, line)).files.normalized_address), [...expected, 'SAMPLEVILLE'], line)
})

// Every line as the account and the sales tables print it, with the seven address fields.
const streets = [
  ['100 SAMPLE', '100', null, 'SAMPLE', null, null, null, null],
  ['100 N SAMPLE BAY', '100', 'N', 'SAMPLE BAY', null, null, null, null],
  ['100 STREET B', '100', null, 'STREET B', null, null, null, null],
  ['100 BOULEVARD D', '100', null, 'BOULEVARD D', null, null, null, null],
  ['100 W 9TH STREET UNIT 5', '100', 'W', '9TH', 'St', null, '5', null],
  ['100 9TH AVENUE', '100', null, '9TH', 'Ave', null, null, null],
  ['100 SAMPLE AV', '100', null, 'SAMPLE', 'Ave', null, null, null],
  ['100 9TH STREET RD', '100', null, '9TH STREET', 'Rd', null, null, null],
  ['100 SAMPLE HBR', '100', null, 'SAMPLE', 'Hbr', null, null, null],
  ['100 HIGHWAY 44 SPUR', '100', null, 'HIGHWAY 44', 'Spur', null, null, null],
  ['100 1/2 SAMPLE ST', '100 1/2', null, 'SAMPLE', 'St', null, null, null],
  ['100-A SAMPLE ST', '100-A', null, 'SAMPLE', 'St', null, null, null],
  ['100A SAMPLE ST', '100A', null, 'SAMPLE', 'St', null, null, null],
  ['100 COUNTY ROAD 44.5', '100', null, 'COUNTY ROAD 44.5', null, null, null, '44.5'],
]
const unclear = ['100', '100 E ST', '100 STREET E', '100 BOULEVARD N', '100 9TH', '100 SAMPLE ROAD', '100 SAMPLE ST REAR', '100 B', '100 STREET 12', '100N SAMPLE ST', ...['CIRCLE', 'PLACE', 'TRAIL', 'PARKWAY', 'DRIVE', 'LANE', 'COURT', 'BOULEVARD', 'WY', 'STT', 'DT', 'REAR', 'BLDG 3', 'CR'].map(w => '100 SAMPLE ' + w), '100 US HIGHWAY 44', '100 AVENUE B', '100-1 SAMPLE ST', '0 SAMPLE', '100 1/2', '100 UNKNOWN', '100 COUNTY ROAD 44.']

test('takes the address from the account when the parcel table has none', async () => {
  const none = { STREETNO: ' ', STREETDIR: null, STREETNAME: ' ', STREETSUF: null, STREETALP: ' ', SITUS: null, LOCCITY: null }
  const alone = (PROPERTYADDRESS, p, o = { SITUS: '' }) => publish({ p: { ...none, ...p }, a: { PROPERTYADDRESS }, o })
  for (const [line, ...expected] of streets) assert.deepEqual(read((await alone(line)).files.normalized_address), [...expected, 'SAMPLEVILLE'], line)
  for (const line of [...unclear, '', null]) await assert.rejects(alone(line), /situs/, line)
  // The work ledger names the account table.
  const { mapped, links } = await alone('100 W SAMPLE ST UNIT B')
  assert.equal(links.filter(l => l.startsWith('normalized_address > source_http_request')).length, 1)
  const fed = mapped.filter(m => m.entity === 'normalized_address').map(m => [m.field, m.capture, m.selector.at(-1)])
  assert.deepEqual(fed, [
    ...['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type'].map(f => [f, 'account', 'PROPERTYADDRESS']),
    ['unit_identifier', 'account', 'PROPERTYADDRESS'], ['city_name', 'account', 'PROPERTYCITY'],
  ])
  // The roll may print the address too, without the word UNIT.
  assert.ok(await alone('100 SAMPLE ST UNIT B', {}, { SITUS: '100 SAMPLE ST B SAMPLEVILLE' }))
  assert.ok(await alone('100 COUNTY ROAD 44', {}, { SITUS: '100 CR 44 SAMPLEVILLE' }))
  await assert.rejects(alone('100 SAMPLE ST', {}, { SITUS: '102 SAMPLE ST SAMPLEVILLE' }), /ownership/)
  assert.ok(await alone('100 SAMPLE ST', { LOCCITY: 'SAMPLEVILLE' }))
  // Any part of an address in the parcel table must agree with the account.
  for (const p of [{ LOCCITY: 'ELSEWHERE' }, { MHSPACE: '12' }, { AddressPre: 'OLD' }, { STREETNO: '100' }, { STREETDIR: 'W' }, { STREETNAME: 'SAMPLE' }, { STREETSUF: 'ST' }, { STREETALP: 'B' }, { SITUS: 'SAMPLEVILLE' }])
    await assert.rejects(alone('100 SAMPLE ST', p), /situs/, JSON.stringify(p))
})

test('reads streets without a type and other house numbers', async () => {
  for (const [parts, line, expected] of [
    [{ STREETNAME: 'SAMPLE BAY' }, '100 SAMPLE BAY', ['100', null, 'SAMPLE BAY', null, null, null, null]],
    [{ STREETNAME: 'CR 44.5' }, '100 COUNTY ROAD 44.5', ['100', null, 'COUNTY ROAD 44.5', null, null, null, '44.5']],
    [{ STREETNO: '100 1/2', STREETNAME: 'SAMPLE', STREETSUF: 'ST' }, '100 1/2 SAMPLE ST', ['100 1/2', null, 'SAMPLE', 'St', null, null, null]],
    [{ STREETDIR: 'W', STREETNAME: '9TH STREET', STREETALP: '5' }, '100 W 9TH STREET UNIT 5', ['100', 'W', '9TH', 'St', null, '5', null]],
  ]) assert.deepEqual(read((await place(parts, line)).files.normalized_address), [...expected, 'SAMPLEVILLE'], line)
  for (const line of unclear) {
    const [STREETNO, ...name] = line.split(' ')
    const parts = { STREETNO, STREETNAME: name.join(' ').replace('COUNTY ROAD', 'CR').replace('US HIGHWAY', 'US HWY') }
    await assert.rejects(place(parts, line), name.length ? /property situs/ : /situs/, line)
  }
})

test('publishes no mailing address on a street without a type', async () => {
  const mails = async mailaddress1 => Object.entries((await publish({ o: { mailaddress1 } })).files).filter(([n]) => /^normalized_address_/.test(n)).map(([, f]) => f.street_name)
  assert.deepEqual(await mails('200 SAMPLE AVE'), ['SAMPLE'])
  assert.deepEqual(await mails('200 COUNTY ROAD 44'), ['COUNTY ROAD 44'])
  assert.deepEqual(await mails('200A 9TH STREET'), ['9TH'])
  assert.deepEqual(await mails('200 SAMPLE'), [])
})

test('leaves out a blank city and accepts land whose account has no address', async () => {
  const road = { STREETNAME: 'CR 44' }
  assert.equal((await place(road, '100 COUNTY ROAD 44', '')).files.normalized_address.city_name, null)
  assert.equal((await place(road, '100 COUNTY ROAD 44', 'WELD')).files.normalized_address.city_name, null)
  const { files } = await place(road, '', undefined, { PROPERTYCITY: null, IMPCOUNT: 0 })
  assert.deepEqual([files.normalized_address.route_number, files.normalized_address.city_name], ['44', 'SAMPLEVILLE'])
})

test('refuses an address that is missing or that the tables do not agree on', async () => {
  const street = { STREETNAME: 'SAMPLE', STREETSUF: 'ST' }
  for (const [parts, line, city, a] of [
    [{ STREETNO: '', STREETNAME: '', SITUS: '' }, '', ''], [{ STREETNO: '', ...street }, 'SAMPLE ST'], [{ STREETNAME: '' }, '100'],
    [street, '102 SAMPLE ST'], [street, '100 SAMPLE ST UNIT B'], [street, '100 SAMPLE ST S'], [street, '100 SAMPLE ST', undefined, { PROPERTYCITY: 'ELSEWHERE' }],
    [street, '100 SAMPLE ST', undefined, { PROPERTYCITY: '' }], [street, '', undefined, { PROPERTYCITY: null }], [{ ...street, STREETALP: 'TBD' }, '100 SAMPLE ST UNIT TBD'], [{ ...street, STREETALP: '0' }, '100 SAMPLE ST UNIT 0'],
    [{ ...street, STREETALP: 'B' }, '100 SAMPLE ST'], [{ ...street, SITUS: '100 SAMPLE ST REAR SAMPLEVILLE' }, '100 SAMPLE ST'],
    [{ ...street, MHSPACE: '12' }, '100 SAMPLE ST'], [{ ...street, AddressPre: 'OLD' }, '100 SAMPLE ST'],
    [{ STREETNAME: 'CR 44 CR' }, '100 COUNTY ROAD 44 CR'], [{ STREETNAME: 'UNKNOWN', STREETSUF: 'RD' }, '100 UNKNOWN RD'],
  ]) await assert.rejects(place(parts, line, city, a), /situs/, JSON.stringify([parts, line, a]))
  assert.ok(await place({ ...street, MHSPACE: '0' }, '100 SAMPLE ST'))
})

test('describes a building only when the parcel has a single dwelling', async () => {
  const kinds = async input => Object.keys((await publish(input)).files).filter(n => /^(structure|layout|lot|tax|property)$/.test(n)).sort()
  const all = ['layout', 'lot', 'property', 'structure', 'tax']
  const land = ['lot', 'property', 'tax']
  assert.deepEqual(await kinds(), all)
  assert.deepEqual(await kinds({ a: { IMPCOUNT: 2 }, inventory: [shed, house] }), all)
  assert.equal((await publish({ a: { IMPCOUNT: 2 }, inventory: [shed, house] })).files.structure.number_of_buildings, 2)
  for (const [PROPERTYTYPE, use] of [['Townhouse', 'Townhouse'], ['Manufactured Hm', 'Single Family Residential']])
    assert.deepEqual(await kinds({ a: { PROPERTYTYPE, OCCCODEDESCRIPTION1: use }, inventory: [{ ...house, OCCUPANCY: use }] }), all, PROPERTYTYPE)
  for (const input of [
    { a: { IMPCOUNT: 0, GLA: null, BEDROOMCOUNT: null, BLTASYEARBUILT: null, OCCCODEDESCRIPTION1: null, AcctType: 'Vacant' }, inventory: [] },
    { inventory: [] }, { a: { IMPCOUNT: 2 } }, { a: { GLA: 1300 } }, { a: { BEDROOMCOUNT: 3 } }, { a: { BLTASYEARBUILT: 1991 } },
    { a: { BATHCOUNT: 2 } }, { a: { IMPEXTERIOR: 'Brick' } }, { a: { BLTASDESCRIPTION: 'Two Story' } }, { a: { OCCCODEDESCRIPTION1: 'Townhouse' } },
    { a: { IMPCOUNT: 2 }, inventory: [house, { ...house, BLDGID: 2 }] }, { inventory: [{ ...house, MULTIBLTASFLAG: 'YES' }] },
    { a: { PROPERTYTYPE: 'Commercial' } },
    { a: { PROPERTYTYPE: 'Duplex', OCCCODEDESCRIPTION1: 'Duplex' }, inventory: [{ ...house, OCCUPANCY: 'Duplex' }] },
  ]) assert.deepEqual(await kinds(input), land, JSON.stringify(input))
  // The validator refuses a page that nothing links to.
  // A year is published only for the one building that the inventory lists.
  const year = async input => { const { property_structure_built_year: y, build_status: s } = (await publish(input)).files.property; return [y, s] }
  assert.deepEqual(await year(), [1990, 'Improved'])
  assert.deepEqual(await year({ a: { IMPCOUNT: 2 }, inventory: [shed, house] }), [1990, 'Improved'])
  const store = { ...house, OCCUPANCY: 'Warehouse' }
  assert.deepEqual(await year({ a: { PROPERTYTYPE: 'Commercial', OCCCODEDESCRIPTION1: 'Warehouse' }, inventory: [store] }), [1990, 'Improved'])
  for (const input of [{ inventory: [] }, { inventory: [shed] }, { inventory: [{ ...store, OCCUPANCY: 'Detached Garage Wood' }] }, { inventory: [{ ...store, OCCUPANCY: 'Parking Lot *Code' }] }, { inventory: [store, { ...store, YRBLT: '1975' }] }, { a: { BLTASYEARBUILT: 1991 } }, { inventory: [{ ...house, MULTIBLTASFLAG: 'YES' }] }])
    assert.deepEqual(await year(input), [undefined, undefined], JSON.stringify(input))
  const { files, links } = await publish({ p: { NAME: 'BUYER ALEX' }, o: { Actualval: 0 }, inventory: [] })
  for (const page of Object.keys(files).filter(n => n.startsWith('source_http_request'))) assert.ok(links.some(l => l.endsWith(' > ' + page)), page)
  assert.equal(Object.keys(files).filter(n => /^(layout|utility|structure)/.test(n)).length, 0)
})

test('leaves out one story when the description says more', async () => {
  const levels = async (text, STORIES) => {
    const { number_of_stories: n, finished_base_area: area } = (await publish({ a: { BLTASDESCRIPTION: text }, inventory: [{ ...house, BLTASDESC: text, STORIES }] })).files.structure
    return [n, area]
  }
  assert.deepEqual(await levels('Ranch 1 Story', 1), [1, 1200])
  assert.deepEqual(await levels('2 Story', 2), [2, undefined])
  for (const text of ['2 Story', 'Townhouse Two Story', '1 1/2 Story Fin', 'Split Level', 'Bi Level 2 Story'])
    assert.deepEqual(await levels(text, 1), [undefined, undefined], text)
})

test('reads the account and owners of the parcel, not those of a mobile home on it', async () => {
  const home = { ACCOUNTNO: 'M0000002', PROPERTYADDRESS: '100 SAMPLE ST UNIT 3', GLA: 700 }
  const renter = { ...owner, accountno: 'M0000002', ownername1: 'OTHER ALEX', Legal: 'MOBILE HOME', Actualval: 9000 }
  const { files } = await publish({ accounts: [{ ...point, ...home }, point], owners: [renter, owner] })
  assert.equal(files.tax.property_market_value_amount, 200000)
  // Two homes: neither the house nor its year describes the parcel.
  assert.deepEqual([files.structure, files.property.property_structure_built_year], [undefined, undefined])
  assert.deepEqual(Object.values(files).filter(f => f.last_name).map(f => f.last_name), ['Sample'])
  await assert.rejects(publish({ accounts: [{ ...point, ...home }] }), /account/)
  await assert.rejects(publish({ accounts: [point, point] }), /account/)
  await assert.rejects(publish({ inventory: [], asked: 'R0000002' }), /another account/)
  await assert.rejects(publish({ accounts: [point, { ...point, ACCOUNTNO: 'R0000002' }] }), /account/)
})

test('publishes no owner after a sale and no tax for a parcel new on the roll', async () => {
  const people = files => Object.keys(files).filter(n => /^(person|company)/.test(n)).length
  const sold = (await publish({ p: { NAME: 'BUYER ALEX' } })).files
  assert.deepEqual([people(sold), sold.tax.tax_year], [0, 2025])
  assert.equal(people((await publish()).files), 1)
  assert.equal((await publish({ o: { Actualval: 0, Assessedval: 0 } })).files.tax, undefined)
  assert.ok((await publish({ o: { Taxarea: '0002' } })).files.tax)
})

test('refuses a roll or a description of another parcel', async () => {
  for (const o of [{ Legal: 'SAMPLE SUB L3 B1' }, { SITUS: '102 SAMPLE ST SAMPLEVILLE' }, { primaryowner: 0 }, { Taxyear: null }])
    await assert.rejects(publish({ o }), /ownership/, JSON.stringify(o))
  // The roll spells a county road out, the parcel does not.
  const road = SITUS => publish({ p: { STREETNAME: 'CR 44', STREETSUF: '', SITUS: '100 CR 44 SAMPLEVILLE' }, a: { PROPERTYADDRESS: '100 COUNTY ROAD 44' }, o: { SITUS } })
  assert.ok(await road('100 COUNTY ROAD 44 SAMPLEVILLE'))
  await assert.rejects(road('100 COUNTY ROAD 45 SAMPLEVILLE'), /ownership/)
  assert.ok(await publish({ a: { LOT: '02', BLOCK: '01' } }))
  assert.ok(await publish({ p: { BLOCK: 'NONE' }, a: { BLOCK: null } }))
  await assert.rejects(publish({ p: { LOT: '0' }, a: { LOT: '' } }), /mismatch/)
  for (const a of [{ LOT: '3' }, { LOT: '20' }, { BLOCK: null }, { SUBDIVISIONNAME: 'OTHER SUB' }, { SECTION: '11' }])
    await assert.rejects(publish({ a }), /mismatch|Conflicting/, JSON.stringify(a))
})

test('sales history reads the same address forms', async () => {
  const sale = async (PROPERTYADDRESS, PROPERTYCITY = 'SAMPLEVILLE') => {
    const captures = {}
    const attributes = {
      PARCELNO: id, ACCOUNTNO: account, RECEPTIONNO: '3000000', SALEDATE: Date.parse('2015-05-05T00:00:00Z'), SALEPRICE: 200000, DEEDCODE: 'WD', AccountsInSale: 1,
      PROPERTYADDRESS, PROPERTYCITY, SUBDIVISIONNAME: 'SAMPLE SUB', BLOCK: '1', LOT: '2', TOWNSHIP: '05', RANGE: '65', SECTION: '10', PROPERTYTYPE: 'Residential', IMPCOUNT: 1, BLTASYEARBUILT: 1990,
    }
    const ledger = { accountno: account, recptno: '3000000', saledt: attributes.SALEDATE, salep: 200000, deedtype: 'WD', grantor: 'OWNER ONE', grantee: 'OWNER TWO', excludereason: null }
    await fetchSales({ input: { parcel_id: id }, tools: {
      http: { request: async request => {
        const body = request.url.includes('Sales_Point') ? { spatialReference: { wkid: 4326 }, features: [{ attributes, geometry: { x: -104.7, y: 40.4 } }] } : { features: [{ attributes: ledger }] }
        return { status: 200, json: () => body, body, request }
      } },
      capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } },
    } })
    return read((await runHandler('CO/Weld/transforms/sales_history_services_sales_history', captures)).files.normalized_address)
  }
  assert.deepEqual(await sale('100 COUNTY ROAD 44', ' '), ['100', null, 'COUNTY ROAD 44', null, null, null, '44', null])
  assert.equal((await sale('100 COUNTY ROAD 44', 'WELD')).at(-1), null)
  assert.deepEqual(await sale('100 SAMPLE CIR S'), ['100', null, 'SAMPLE', 'Cir', 'S', null, null, 'SAMPLEVILLE'])
  assert.deepEqual(await sale('100 SAMPLE ST UNIT 5'), ['100', null, 'SAMPLE', 'St', null, '5', null, 'SAMPLEVILLE'])
  for (const [line, ...expected] of streets) assert.deepEqual((await sale(line)).slice(0, 7), expected, line)
  for (const line of [...unclear, '', 'UNIT 5', '100 SAMPLE ST UNIT C & D', '100 44 CR', '100 SAMPLE ST UNIT'])
    await assert.rejects(sale(line), /situs/, line)
})
