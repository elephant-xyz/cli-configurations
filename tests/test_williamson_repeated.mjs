// All names, addresses and numbers here are made up.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { assemble } from '../states/TX/Williamson/assemblers/repeated_accounts/handler.js'
import { fetch } from '../states/TX/Williamson/sources/wcad_repeated/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const roll = (quickrefid, more) => ({ quickrefid, propertyid: '1', propertytypekey: 'RP', propertystatuscode: 'A', tax_year: '2025',
  situsaddress: '100 MAPLE DR, TAYLOR, TX  76574', legaldescription: 'S1000 - EXAMPLE OAKS, BLOCK A, LOT 2', totalpropmktvalue: '30',
  totallandmktvalue: '10', totalimpmktvalue: '20', totalassessedvalue: '30', ...more })
const layer = (parcelid) => ({ parcelid, propertyid: '1', siteaddress: '100 MAPLE DR, TAYLOR, TX  76574' })

// Answers like the open data site, from rows in memory.
function site(tables) {
  const asked = [], saved = []
  const request = async (request) => {
    const table = request.url.split('/').at(-1).slice(0, -5), q = request.multiValueQueryString
    asked.push([table, q.$where[0]])
    const key = table === 'an3x-cnmw' ? 'parcelid' : 'quickrefid'
    const ids = q.$where[0].match(/R\d{6}/g)
    let rows = tables[table].filter((row) => !ids || ids.includes(row[key]))
    if (q.$group) rows = [...new Set(rows.map((row) => row[key]))].map((id) => ({ quickrefid: id, n: String(rows.filter((row) => row[key] === id).length) })).filter((row) => row.n > 1)
    return { status: 200, request, json: () => rows }
  }
  return { asked, saved, tools: { http: { request }, capture: { save: async (name, response) => { saved.push({ name, request: response.request, rows: response.json() }) } } } }
}
const once = { only_missing_from_first_join: true }
async function join(saved, params = once) {
  const records = []
  await assemble({
    sources: { wcad_repeated: [{ captures: saved }] }, params,
    tools: { readText: (capture) => JSON.stringify(capture.rows) }, emit: async (record) => { records.push(record) },
  })
  return records
}

const tables = {
  'ai3c-c9pf': [
    roll('R000001'),
    roll('R000002'), roll('R000002'),
    roll('R000003'), roll('R000003'), roll('R000003'),
    roll('R000004'), roll('R000004'), // a home without a parcel of its own
    roll('R000005'), roll('R000005', { totalpropmktvalue: '31' }), // two different statements
    roll('R000006'), roll('R000006'), // two parcels
  ],
  'an3x-cnmw': ['R000001', 'R000002', 'R000003', 'R000005', 'R000006', 'R000006'].map(layer),
}
const ids = ['R000002', 'R000003', 'R000004', 'R000005', 'R000006']

test('only accounts that the roll repeats are asked for', async () => {
  const { asked, saved, tools } = site(tables)
  await fetch({ params: {}, tools })
  const some = `in (${ids.map((id) => `'${id}'`).join(',')})`
  assert.deepEqual(asked, [['ai3c-c9pf', "quickrefid like 'R______'"], ['ai3c-c9pf', 'quickrefid ' + some], ['an3x-cnmw', 'parcelid ' + some]])
  assert.deepEqual(saved.map((capture) => [capture.name, capture.rows.length]), [['certified-0001', 11], ['parcels-0001', 5]])
})

test('a roll that changes while it is read is read again', async () => {
  const { tools } = site(tables)
  const ask = tools.http.request
  let n = 0
  tools.http.request = async (request) => { const answer = await ask(request); return n++ === 1 ? { ...answer, json: () => answer.json().slice(1) } : answer }
  await assert.rejects(fetch({ params: {}, tools }), /changed/)
})

test('an account is joined when its equal rows were the only reason that it has no tax record', async () => {
  const { saved, tools } = site(tables)
  await fetch({ params: { verification_ids: ids }, tools })
  const records = await join(saved, { ...once, verification_ids: ids })
  assert.deepEqual(records.map((r) => [r.record_key, r.parcel.parcel_identifier, r.captures.map((c) => [c.name, c.json.length])]), [
    ['R000002', 'R000002', [['certified', 1], ['parcel', 1]]], ['R000003', 'R000003', [['certified', 1], ['parcel', 1]]],
  ])
  const { captures, parcel } = records[0]
  const { files } = await runHandler('TX/Williamson/transforms/tax_wcad_repeated', Object.fromEntries(captures.map((c) =>
    [c.name, { request: c.provenance.from.request, body: c.json }])), { parcel })
  assert.deepEqual([files.tax.property_market_value_amount, files.normalized_address.street_name], [30, 'MAPLE'])
})

// Such a county has these tax records from by_account.
test('a county without the one-time setting gets nothing', async () => {
  const { saved, tools } = site(tables)
  await fetch({ params: {}, tools })
  for (const params of [undefined, {}, { verification_ids: ids }, { only_missing_from_first_join: 'true' }])
    assert.deepEqual(await join(saved, params ?? null), [])
})

test('other accounts than the ones without a tax record stop the join', async () => {
  const { saved, tools } = site(tables)
  await fetch({ params: {}, tools })
  const digest = createHash('sha256').update('R000002\nR000003').digest('hex')
  await assert.rejects(join(saved), new RegExp('2 accounts.*' + digest))
})

test('an account that the roll states once is never joined', async () => {
  const { saved, tools } = site(tables)
  await fetch({ params: {}, tools })
  saved[0].rows = tables['ai3c-c9pf'].slice(0, 3)
  await assert.rejects(join(saved, { ...once, verification_ids: ids }), /R000001/)
})

// The CLI gives a transform no file but its own, so this one is a copy.
test('the tax of these accounts is read like that of all others', () => {
  const [one, other] = ['tax_wcad', 'tax_wcad_repeated'].map((id) => readFileSync(new URL(`../states/TX/Williamson/transforms/${id}/handler.js`, import.meta.url), 'utf8'))
  assert.equal(other, one)
})
