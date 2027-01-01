// Offline tests for Weld parcels without a sale on the map. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'
import { fetch as fetchSales } from '../states/CO/Weld/sources/services_sales_history/prepare/handler.js'

const id = '100000000001'
const at = day => Date.parse(day + 'T00:00:00Z')
const home = {
  PARCELNO: id, ACCOUNTNO: 'R0000001', AcctType: 'Residential', PROPERTYTYPE: 'Residential', PROPERTYADDRESS: '100 SAMPLE ST', PROPERTYCITY: 'SAMPLEVILLE',
  SUBDIVISIONNAME: 'SAMPLE SUB', BLOCK: '1', LOT: '2', TOWNSHIP: '05', RANGE: '65', SECTION: '10', IMPCOUNT: 1, BLTASYEARBUILT: 1990,
}
const mobile = { ...home, ACCOUNTNO: 'M0000001', PROPERTYADDRESS: '100 SAMPLE ST UNIT 5' }
const deed = {
  accountno: 'R0000001', recptno: '3000000', saledt: at('1985-05-05'), salep: 50000, deedtype: 'WD', grantor: 'OWNER ONE', grantee: 'OWNER TWO', excludereason: null,
}
const mapped = { ...home, RECEPTIONNO: deed.recptno, SALEDATE: deed.saledt, SALEPRICE: deed.salep, DEEDCODE: 'WD', AccountsInSale: 1 }
const gift = { ...deed, recptno: '4000000', saledt: at('2018-08-08'), salep: null, deedtype: 'QCN' }

// Prepare and transform read the same tables: run both, as the node does.
async function publish({ points = [], accounts = [home], ledger = [deed], covered = { 3000000: 1 }, change } = {}) {
  const captures = {}
  const asked = []
  const rows = attributes => ({ features: attributes.map(a => ({ attributes: a })) })
  await fetchSales({ input: { parcel_id: id }, tools: {
    http: { request: async request => {
      const table = request.url.split('/').at(-4)
      asked.push(request)
      const body = table === 'Sales_Point_open_data' ? { spatialReference: { wkid: 4326 }, features: points.map(a => ({ attributes: a, geometry: { x: -104.7, y: 40.4 } })) }
        : table === 'Account_Point_open_data' ? { spatialReference: { wkid: 4326 }, features: accounts.map(a => ({ attributes: a, geometry: { x: -104.7, y: 40.4 } })) }
        : request.multiValueQueryString.outStatistics ? rows(Object.entries(covered).map(([recptno, n]) => ({ recptno, accounts: n })))
        : rows(ledger)
      return { status: 200, json: () => body, body, request }
    } },
    capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } },
  } })
  change?.(captures)
  const result = await runHandler('CO/Weld/transforms/sales_history_services_sales_history', captures)
  return { ...result, captures, asked }
}
const sales = ({ files }) => Object.entries(files)
  .filter(([name]) => /^sales_history(?:_\d+)?$/.test(name))
  .map(([, s]) => [s.ownership_transfer_date, s.purchase_price_amount])

test('publishes the ledger of a parcel that has no sale on the map', async () => {
  const result = await publish({ ledger: [deed, gift] })
  assert.deepEqual(sales(result), [['2018-08-08', undefined], ['1985-05-05', 50000]])
  assert.deepEqual(Object.keys(result.captures), ['account', 'ledger', 'receptions'])
  const { files, links } = result
  assert.deepEqual([files.normalized_address.street_number, files.normalized_address.street_name, files.normalized_address.city_name], ['100', 'SAMPLE', 'SAMPLEVILLE'])
  assert.deepEqual([files.location.latitude, files.location.longitude, files.location.lot], [40.4, -104.7, '2'])
  assert.equal(files.property.parcel_identifier, id)
  assert.equal(files.property.property_usage_type, 'Residential')
  // The account of today does not say which building was sold.
  assert.equal(files.property.property_structure_built_year, undefined)
  assert.deepEqual(Object.keys(files).filter(name => name.startsWith('file_')), ['file_ledger'])
  assert.ok(links.includes('sales_history > file_ledger'))
  // The price rests on the ledger and on the count of accounts.
  assert.equal(links.filter(l => l.startsWith('sales_history_1 > source_http_request')).length, 2)
  assert.equal(links.filter(l => l.startsWith('sales_history > source_http_request')).length, 1)
})

test('reads the sales of the land, not those of a mobile home on it', async () => {
  const moved = { ...mapped, ...mobile, RECEPTIONNO: '6000000', SALEDATE: at('2020-02-02'), SALEPRICE: 9000 }
  // Sales of both on the map, in any order: only the land has its sale published.
  for (const points of [[moved, mapped], [mapped, moved]]) {
    const result = await publish({ points })
    assert.deepEqual([Object.keys(result.captures), sales(result)], [['sales', 'ledger'], [['1985-05-05', 50000]]])
    assert.equal(result.files.normalized_address.unit_identifier, null)
    assert.deepEqual([...new Set(result.mapped.filter(m => m.capture === 'sales').map(m => m.selector[1]))], [points.indexOf(mapped)])
  }
  // Only the home was sold on the map: the ledger of the land counts.
  const result = await publish({ points: [moved], accounts: [mobile, home] })
  assert.deepEqual([Object.keys(result.captures), sales(result)], [['account', 'ledger', 'receptions'], [['1985-05-05', 50000]]])
  assert.deepEqual([...new Set(result.mapped.filter(m => m.capture === 'account').map(m => m.selector[1]))], [1])
  // Two accounts of land stay unclear, and so does a page with homes alone.
  await assert.rejects(publish({ points: [mapped, { ...mapped, ACCOUNTNO: 'R0000002', RECEPTIONNO: '7000000' }] }), /Ambiguous sales account/)
  const alone = captures => { for (const f of captures.sales.body.features) f.attributes = { ...moved } }
  await assert.rejects(publish({ points: [mapped], change: alone }), /Missing or ambiguous account/)
})

test('publishes no price of the land that may include the home', async () => {
  const home = (day, price) => ({ ...mapped, ...mobile, RECEPTIONNO: '6000000', SALEDATE: at(day), SALEPRICE: price })
  const read = async (points, ledger = [deed]) => sales(await publish({ points, ledger, covered: { 3000000: 2 } }))
  // One deal, two receptions, the same price: the date stays, the price goes.
  for (const day of ['1985-05-05', '1985-04-01', '1985-07-04']) assert.deepEqual(await read([mapped, home(day, 50000)]), [['1985-05-05', undefined]], day)
  // Another price, or the same price long after, is another deal.
  for (const [day, price] of [['1985-05-05', 9000], ['1985-07-05', 50000], ['1985-03-05', 50000]]) assert.deepEqual(await read([mapped, home(day, price)]), [['1985-05-05', 50000]], day)
  // One reception for both, as the map or the count of the ledger says.
  assert.deepEqual(await read([{ ...mapped, AccountsInSale: 2 }, { ...home('1985-05-05', 50000), RECEPTIONNO: '3000000' }]), [['1985-05-05', undefined]])
  assert.deepEqual(sales(await publish({ points: [home('1985-05-05', 50000)], accounts: [{ ...mapped }], covered: { 3000000: 2 } })), [['1985-05-05', undefined]])
  // A price that only the ledger has is not counted on the map: left out next to a home.
  const older = { ...deed, recptno: '2000000', saledt: at('1980-01-02'), salep: 30000 }
  assert.deepEqual(await read([mapped, home('2020-02-02', 9000)], [deed, older]), [['1985-05-05', 50000], ['1980-01-02', undefined]])
  assert.deepEqual(await read([mapped], [deed, older]), [['1985-05-05', 50000], ['1980-01-02', 30000]])
})

test('publishes no price that covers several accounts or that the county excludes', async () => {
  assert.deepEqual(sales(await publish({ covered: { 3000000: 2 } })), [['1985-05-05', undefined]])
  assert.deepEqual(sales(await publish({ ledger: [{ ...deed, excludereason: 'WOL' }] })), [['1985-05-05', undefined]])
})

test('reads the number the county gives an old deed without a reception', async () => {
  const old = { ...deed, recptno: 'X0000001', saledt: at('1984-04-03'), salep: 40000 }
  assert.deepEqual(sales(await publish({ ledger: [deed, old], covered: { 3000000: 1 } })), [['1985-05-05', 50000], ['1984-04-03', undefined]])
  const only = await publish({ ledger: [old] })
  assert.deepEqual([Object.keys(only.captures), sales(only)], [['account', 'ledger'], [['1984-04-03', undefined]]])
  assert.deepEqual(sales(await publish({ points: [mapped], ledger: [deed, old] })), [['1985-05-05', 50000], ['1984-04-03', undefined]])
  for (const recptno of ['Y0000001', 'X', '1X2', '', null])
    await assert.rejects(publish({ ledger: [{ ...old, recptno }] }), /Conflicting account ledger/, recptno)
  await assert.rejects(publish({ ledger: [{ ...old, recptno: 'Y0000001', salep: null }] }), /Conflicting account ledger/)
})

test('a sale on the map still comes from the map', async () => {
  const result = await publish({ points: [mapped] })
  assert.deepEqual(Object.keys(result.captures), ['sales', 'ledger'])
  assert.deepEqual(Object.keys(result.files).filter(name => name.startsWith('file_')), ['file_sales', 'file_ledger'])
  assert.equal(result.files.property.property_structure_built_year, 1990)
  assert.deepEqual(sales(result), [['1985-05-05', 50000]])
})

test('asks for the accounts of a reception only when there is a price', async () => {
  const { asked, captures } = await publish({ ledger: [gift], covered: {} })
  assert.equal(asked.length, 3)
  assert.deepEqual(Object.keys(captures), ['account', 'ledger'])
  const last = (await publish({ ledger: [deed, { ...deed, recptno: '3000001', saledt: at('1990-01-02') }], covered: { 3000000: 1, 3000001: 3 } }))
  assert.deepEqual(last.asked.at(-1).multiValueQueryString.where, ["recptno IN ('3000000','3000001')"])
  assert.deepEqual(sales(last), [['1990-01-02', undefined], ['1985-05-05', 50000]])
})

test('skips a parcel without a deed', async () => {
  const plat = { ...gift, deedtype: 'PLT' }
  for (const ledger of [[], [plat], [{ ...gift, deedtype: 'DTHC' }]])
    assert.deepEqual(((r) => [r.kind, r.reason])(await publish({ ledger })), ['skip', 'NO_QUALIFYING_SALE'])
})

test('leaves the account of a mobile home aside', async () => {
  assert.equal((await publish({ accounts: [mobile, home] })).files.normalized_address.unit_identifier, null)
  await assert.rejects(publish({ accounts: [mobile] }), /account/)
  await assert.rejects(publish({ accounts: [] }), /account/)
  await assert.rejects(publish({ accounts: [home, { ...home, ACCOUNTNO: 'R0000002' }] }), /account/)
})

test('refuses land without an address and a ledger it cannot trust', async () => {
  for (const PROPERTYADDRESS of [null, '', '0 SAMPLE ST', 'SAMPLE ST'])
    await assert.rejects(publish({ accounts: [{ ...home, PROPERTYADDRESS }] }), /situs/)
  await assert.rejects(publish({ covered: {} }), /receptions/)
  await assert.rejects(publish({ ledger: [{ ...deed, recptno: "1' OR '1'='1" }] }), /Conflicting account ledger/)
  await assert.rejects(publish({ ledger: [{ ...deed, accountno: 'R0000002' }] }), /mismatched ledger/)
  await assert.rejects(publish({ ledger: [deed, deed] }), /Conflicting account ledger/)
  await assert.rejects(publish({ ledger: [{ ...gift, deedtype: 'CON' }] }), /Unrecognized ledger instrument/)
})

test('refuses captures that do not belong together', async () => {
  await assert.rejects(publish({ change: c => { delete c.receptions } }), /Incomplete receptions/)
  await assert.rejects(publish({ change: c => { c.receptions.body = { features: [{ attributes: { recptno: '3000000', accounts: 0 } }] } } }), /Incomplete receptions/)
  await assert.rejects(publish({ change: c => { c.receptions.body = { ...c.receptions.body, exceededTransferLimit: true } } }), /Incomplete receptions/)
  for (const [key, value] of [['where', "recptno IN ('9')"], ['groupByFieldsForStatistics', 'accountno'], ['outStatistics', '[]']])
    await assert.rejects(publish({ change: c => { c.receptions.request.multiValueQueryString[key] = [value] } }), /Incomplete receptions/, key)
  await assert.rejects(publish({ change: c => { c.receptions.request.url = 'https://example.com/query' } }), /Incomplete receptions/)
  await assert.rejects(publish({ change: c => { c.receptions.body.features.unshift({ attributes: { recptno: '3000000', accounts: 5 } }) } }), /Incomplete receptions/)
  await assert.rejects(publish({ ledger: [], change: c => { c.ledger.request.multiValueQueryString.where = ["accountno='R0000009'"] } }), /another account/)
  const twice = c => { c.account.body.features.push({ attributes: { ...home, ACCOUNTNO: 'R0000002' } }) }
  await assert.rejects(publish({ change: twice }), /account/)
  await assert.rejects(publish({ change: c => { c.account.body = { features: c.account.body.features } } }), /WGS84/)
})
