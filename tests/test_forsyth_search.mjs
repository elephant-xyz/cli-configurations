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

const PARTS = ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type', 'street_post_directional_text', 'unit_identifier']
const parts = ({ files }) => PARTS.map((k) => files.normalized_address[k])
const NOTHING = [null, null, null, null, null, null]

for (const group of ['county', 'tax']) {
  test(group + ': an address that cannot be read costs the parcel its address, not its record', async () => {
    const { files } = await transform(group)
    assert.equal(files.normalized_address.street_name, 'MAPLE')
    if (group === 'tax') assert.equal(files.tax.yearly_tax_amount, 123.45)
    // Some rows have the parcel number in the place of the address.
    for (const PhysAddress of [id, '999 032A', '', null, '@', '1234', 'MAPLE RD / OAK DR', 'PRIVATE ROADS', 'MAPLE MOBILE HOME PARK']) {
      const record = await transform(group, { PhysAddress })
      assert.equal(record.kind, 'completed', PhysAddress)
      assert.deepEqual(parts(record), NOTHING, PhysAddress)
      assert.equal(record.files.normalized_address.county_name, 'Forsyth')
      assert.equal(record.files.property.parcel_identifier, id)
    }
  })

  test(group + ': the unit after the street is no part of its name', async () => {
    for (const [PhysAddress, ...expected] of [
      ['1450 MAPLE HW 1203', '1450', null, 'MAPLE HW', null, null, '1203'],
      ['1450 MAPLE LN 2501', '1450', null, 'MAPLE', 'Ln', null, '2501'],
      ['1450 MAPLE CIR E 603', '1450', null, 'MAPLE', 'Cir', 'E', '603'],
      ['1450 MAPLE ST APT B', '1450', null, 'MAPLE', 'St', null, 'B'],
      ['1450 MAPLE RD 12 BLD', '1450', null, 'MAPLE', 'Rd', null, 'BLDG 12'],
      // A list, a range, or a unit that the county's column cut off.
      ['1450 MAPLE DR 101,1', '1450', null, 'MAPLE', 'Dr', null, null],
      ['1450 MAPLE DR A & F', '1450', null, 'MAPLE', 'Dr', null, null],
      ['1450 MAPLE DR LOT 4', '1450', null, 'MAPLE', 'Dr', null, null],
      // Without a house number it can be either.
      ['MAPLE CT 4', null, null, 'MAPLE', 'Ct', null, null],
      ['1450 GENTRY WALK CT', '1450', null, 'GENTRY WALK', 'Ct', null, null],
      ['1450 GEORGIA HWY 400', '1450', null, 'GEORGIA HWY 400', null, null, null],
      ['1450 HWY 9 N', '1450', null, 'HWY 9', null, 'N', null],
    ])
      assert.deepEqual(parts(await transform(group, { PhysAddress })), expected, PhysAddress)
  })

  test(group + ': a street without a house number or a known type is still a street', async () => {
    for (const [PhysAddress, ...expected] of [
      ['TRAIL OF MAPLES', null, null, 'TRAIL OF MAPLES', null, null, null],
      ['MAPLE BV', null, null, 'MAPLE BV', null, null, null],
      ['0 MAPLE RD', null, null, 'MAPLE', 'Rd', null, null],
    ])
      assert.deepEqual(parts(await transform(group, { PhysAddress })), expected, PhysAddress)
  })

  test(group + ': any form of the parcel number is good, another parcel is not', async () => {
    for (const ParcelNumber of ['999 013 L01', '990 0731001', '99A 999A999', '999 330 B'])
      assert.equal((await transform(group, { ParcelNumber })).files?.property.parcel_identifier, ParcelNumber)
    const [{ captures: [{ json, provenance }] }] = await split(page([row({ ParcelNumber: '999 013 L01' })]))
    assert.deepEqual(
      await runHandler('GA/Forsyth/transforms/' + group + '_forsythsearch', {
        search: { request, body: [{ ...json[0], ParcelNumber: '999 013 L02' }], provenance: { source_id: 'forsythsearch', selector: provenance.selector } },
      }, { parcel: { parcel_identifier: '999 013 L01' } }),
      { kind: 'reject', reason: 'AMBIGUOUS_PARCEL' },
    )
  })
}

test('an equipment bill or a mobile home is no parcel', async () => {
  assert.deepEqual(await transform('county', { PropertyType: 'Personal' }), { kind: 'reject', reason: 'NOT_REAL_PROPERTY' })
})

test('tax: an unreadable account or amount stays empty', async () => {
  for (const Account of [' ', '', null, '10 01', 'a1'])
    assert.equal((await transform('tax', { Account })).files.tax_authority.authority_account_identifier, null)
  for (const TotalTax of [null, -1])
    assert.equal((await transform('tax', { TotalTax })).files.tax.yearly_tax_amount, null)
})
