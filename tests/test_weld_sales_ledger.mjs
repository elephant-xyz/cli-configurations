// Offline tests for the Weld sales ledger. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const ROOT = 'https://services.arcgis.com/ewjSqmSyHJnkfBLL/ArcGIS/rest/services/'
const request = (path, where, extra) => ({
  method: 'GET',
  url: ROOT + path + '/query',
  multiValueQueryString: { where: [where], outFields: ['*'], ...extra },
})
const at = day => Date.parse(day + 'T00:00:00Z')
const sale = {
  PARCELNO: '100000000001', ACCOUNTNO: 'R0000001', RECEPTIONNO: '3000000', SALEDATE: at('2015-05-05'),
  SALEPRICE: 200000, DEEDCODE: 'WD', AccountsInSale: 1, PROPERTYADDRESS: '100 SAMPLE ST',
  PROPERTYCITY: 'SAMPLEVILLE', SUBDIVISIONNAME: 'SAMPLE SUB', BLOCK: '1', LOT: '2', TOWNSHIP: '05',
  RANGE: '65', SECTION: '10', PROPERTYTYPE: 'Residential', IMPCOUNT: 1, BLTASYEARBUILT: 1990,
}
const mapped = {
  accountno: 'R0000001', recptno: '3000000', saledt: sale.SALEDATE, salep: 200000, deedtype: 'WD',
  grantor: 'OWNER ONE', grantee: 'OWNER TWO', excludereason: null,
}
const row = (deedtype, more) => ({
  ...mapped, recptno: '4000000', saledt: at('2018-08-08'), salep: null, deedtype,
  grantor: 'OWNER TWO', grantee: 'OWNER THREE', ...more,
})
const publish = (...rows) => replay(mapped, ...rows)
async function run(...rows) {
  const { files } = await publish(...rows)
  return Object.entries(files)
    .filter(([name]) => /^sales_history(?:_\d+)?$/.test(name))
    .map(([, s]) => [s.ownership_transfer_date, s.purchase_price_amount])
}
function replay(...ledger) {
  return runHandler('CO/Weld/transforms/sales_history_services_sales_history', {
    sales: {
      request: request('Sales_Point_open_data/FeatureServer/1', "PARCELNO='100000000001'", { outSR: ['4326'] }),
      body: { spatialReference: { wkid: 4326 }, features: [{ attributes: sale, geometry: { x: -104.7, y: 40.4 } }] },
    },
    ledger: {
      request: request('Sales2/FeatureServer/18', "accountno='R0000001'"),
      body: { features: ledger.map(attributes => ({ attributes })) },
    },
  })
}
const before = ['2015-05-05', 200000]

test('publishes the deeds of a public trustee, a trustee and a special warranty', async () => {
  for (const code of ['PTD', 'PTDE', 'TRUN', 'DN', 'WDN', 'WDE', 'QCNE', 'SWDNE'])
    assert.deepEqual(await run(row(code)), [['2018-08-08', undefined], before], code)
  for (const code of ['SPWD', 'TRU', 'D'])
    assert.deepEqual(await run(row(code, { salep: 300000 })), [['2018-08-08', 300000], before], code)
  // An excluded price is not published, the transfer is.
  assert.deepEqual(await run(row('SPWD', { salep: 300000, excludereason: 'Business' })), [['2018-08-08', undefined], before])
})

test('leaves out papers that are no deed', async () => {
  for (const code of ['PLT', 'AFFD', 'AFFDE', 'DTHC'])
    assert.deepEqual(await run(row(code)), [before], code)
  assert.deepEqual(await run(row('AFFD', { saledt: at('1900-01-01') })), [before])
  for (const code of ['SURV', 'BN', 'MHN', 'RE'])
    assert.deepEqual(await run(row(code, { grantee: 'Owner  Two' })), [before], code)
})

test('still publishes a deed between the same names', async () => {
  assert.deepEqual(await run(row('QCN', { grantee: 'OWNER TWO' })), [['2018-08-08', undefined], before])
})

test('refuses a code it cannot explain', async () => {
  const refused = (...rows) => assert.rejects(run(...rows), /Unrecognized ledger instrument/)
  for (const code of ['CON', 'OTH', 'SURV', 'BN', 'MHTL', 'TRD', 'WDEN', 'PTDX', null]) await refused(row(code))
  // Without names nobody can tell whether the owner stayed the same.
  await refused(row('SURV', { grantor: null, grantee: null }))
  // A price speaks for a sale.
  await refused(row('SURV', { grantee: 'OWNER TWO', salep: 1000 }))
  await refused(row('AFFD', { salep: 1000 }))
})

test('links every deed, not a newer paper that is no deed', async () => {
  const { files, links } = await publish(row('PTD'), row('DTHC', { recptno: '5000000', saledt: at('2020-02-02') }))
  assert.equal(files.sales_history.ownership_transfer_date, '2018-08-08')
  const linked = links.filter(l => /^property > sales_history|^sales_history(?:_\d+)? > file/.test(l))
  assert.deepEqual(linked, ['property > sales_history', 'property > sales_history_1', 'sales_history_1 > file_sales', 'sales_history > file_ledger'])
})

test('refuses a mapped sale that the ledger does not call a deed', async () => {
  for (const code of ['PLT', 'AFFD', 'DTHC'])
    await assert.rejects(replay({ ...mapped, deedtype: code, salep: null }), /Conflicting sale date/, code)
})
