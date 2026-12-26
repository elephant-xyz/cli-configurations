// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch } from '../states/GA/Forsyth/sources/forsythsearch/prepare/handler.js'
import { assemble } from '../states/GA/Forsyth/assemblers/forsythsearch/handler.js'
import { runHandler } from './run_handler.mjs'

const id = '999   032A'
const row = (more) => ({
  ParcelNumber: id, ParcelID: 1, ParcelInfoID: 2, PhysAddress: '12 MAPLE WY', FullName: 'MADE {UP} "NAME"', Account: '100001', BillNum: '3',
  tyYEAR: 2026, tyYEAR_BILLING: 2026, TotalTax: 123.45, BalanceDue: 0, AmountPaid: 123.45, PropertyType: 'Real', TaxType: 'REAL', ...more,
})
const request = {
  method: 'POST', url: 'https://forsythproperty.assurancegov.com/Property/Search',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: 'PropertySearchYear=2026&PropertySearchType=parcel&SearchCriteria.Criteria1=99%25',
}
const start = (rows) => '<script>x({"schema":{"errors":"Errors"},"data":{"Data":' + JSON.stringify(rows)
const page = (rows, end = ',"Total":' + rows.length + '}') => start(rows) + end + '},"width":"100%"});</script>'

async function download(html) {
  const saved = []
  await fetch({
    input: { prefix: '99', tax_year: '2026' }, params: {},
    tools: {
      http: { request: async (asked) => (assert.deepEqual(asked, request), { status: 200, body: Buffer.from(html) }) },
      capture: { save: async (name) => saved.push(name) },
    },
  })
  return saved
}
async function split(html, params = {}) {
  const records = []
  const captures = [{ name: 'search', request, html }]
  await assemble({ sources: { forsythsearch: [{ captures }] }, params, tools: { readText: (c) => c.html }, emit: async (r) => records.push(r) })
  return records
}
const transform = async (group, more) => {
  const [{ record_key, captures: [{ json, provenance }] }] = await split(page([row(more)]))
  return runHandler('GA/Forsyth/transforms/' + group + '_forsythsearch', {
    search: { request, body: json, provenance: { source_id: 'forsythsearch', selector: provenance.selector } },
  }, { parcel: { parcel_identifier: record_key } })
}

test('a complete answer gives one record per parcel, without the owner', async () => {
  const html = page([row(), row({ ParcelNumber: '999   033' })])
  assert.deepEqual(await download(html), ['search'])
  const records = await split(html)
  assert.deepEqual(records.map((r) => r.record_key), [id, '999   033'])
  assert.doesNotMatch(JSON.stringify(records.map((r) => r.captures[0].json)), /MADE/)
  assert.deepEqual((await split(html, { published_ids: [id] })).map((r) => r.record_key), ['999   033'])
  assert.equal((await split(page([row()], ',"Total":1,"Errors":null}'))).length, 1)
})

test('an incomplete or failed answer is refused by the source and the assembler', async () => {
  const one = [row()]
  for (const html of [
    start(one) + ',"Total":1,', start(one) + ',"Total":1', start(one), start(one).slice(0, -20), page(one).replace('"data":', '"other":'), '<html>', '',
    page(one, ',"Total":1,"Errors":{"message":"timeout"}}'), page(one, ',"Total":1,"Errors":"timeout"}'),
    page(one, ',"Errors":{"message":"timeout"},"Total":1}'), page(one, ',"Total":2}'), page(one, ',"Total":"1"}'), page(one, '}'), page([]),
  ])
    for (const read of [download, split]) await assert.rejects(read(html), (e) => !/MADE|MAPLE/.test(e.message), html.slice(-60))
})

for (const group of ['county', 'tax'])
  test(group + ': a parcel number is not an address', async () => {
    const { files } = await transform(group)
    assert.equal(files.normalized_address.street_name, 'MAPLE')
    if (group === 'tax') assert.equal(files.tax.yearly_tax_amount, 123.45)
    for (const PhysAddress of [id, '999 032A', ''])
      assert.deepEqual(await transform(group, { PhysAddress }), { kind: 'reject', reason: 'INVALID_SITUS_ADDRESS' })
  })

test('tax: the account must have the format of the per-parcel source', async () => {
  for (const Account of [' ', '', null, '10 01', 'a1'])
    assert.deepEqual(await transform('tax', { Account }), { kind: 'reject', reason: 'INVALID_TAX' })
})
