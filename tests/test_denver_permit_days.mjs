// Offline tests for listing and reading Denver, CO, permits day by day. All permits and addresses are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch, list } from '../states/CO/Denver/sources/services1_property_improvement/prepare/handler.js'
import { runHandler } from './run_handler.mjs'

const at = text => Date.parse(text + 'Z')
const permit = (PERMIT_NUM, issued = '2013-05-06T00:00:00', more) => ({
  PERMIT_NUM, DATE_ISSUED: at(issued), DATE_RECEIVED: null, FINAL_DATE: null, CANCEL: null, CLASS: 'NEW BUILDING', CONTRACTOR_NAME: 'SAMPLE BUILDERS LLC', PERMIT_FEE: 10, SCHEDNUM: null,
  ADDRESS: '100 N SAMPLE ST', LOCATION: null, ADDRESS_NUMBER: 100, ADDRESS_STREETDIR: 'N', ADDRESS_STREETNAME: 'SAMPLE', ADDRESS_STREETTYPE: 'ST', ADDRESS_UNITTYPE: null, ADDRESS_UNIT: null, ...more,
})
// A city server with these permits. It understands the conditions that the scripts send, and nothing else.
function city(...permits) {
  const saved = {}
  const http = { request: async request => {
    const code = { 316: 'RESCON', 317: 'COMMCON', 318: 'DEMO' }[request.url.match(/(\d+)\/query$/)[1]]
    const [where] = request.multiValueQueryString.where
    const tests = where.split(' AND ').map(part => {
      const number = part.match(/^PERMIT_NUM='([^']+)'$/)
      if (number) return p => p.PERMIT_NUM === number[1]
      const [, sign, day] = part.match(/^DATE_ISSUED (>=|<|=) DATE '(\d{4}-\d\d-\d\d)'$/)
      return p => sign === '=' ? p.DATE_ISSUED === Date.parse(day) : sign === '<' ? p.DATE_ISSUED < Date.parse(day) : p.DATE_ISSUED >= Date.parse(day)
    })
    const body = { features: permits.filter(p => (p.layer ?? p.PERMIT_NUM.split('-')[1]) === code && tests.every(f => f(p))).map(attributes => ({ attributes })) }
    return { status: 200, json: () => structuredClone(body), request, body }
  } }
  return { tools: { http, capture: { save: async (name, { request, body }) => { saved[name] = { request, body } } } }, saved }
}
const days = async (permits, from = '2013-05-06', to = from) => (await list({ from, to, tools: city(...permits).tools })).rows.map(r => r.request_identifier + ' ' + r.issue_date)
async function download(p, issue_date = new Date(p.DATE_ISSUED).toISOString().slice(0, 10), all = [p]) {
  const { tools, saved } = city(...all)
  await fetch({ input: { request_identifier: p.PERMIT_NUM, issue_date }, tools })
  return saved
}
const run = (saved, id) => runHandler('CO/Denver/transforms/property_improvement_services1_property_improvement', saved, { captures: { request_identifier: id } })
const read = async p => run(await download(p), p.PERMIT_NUM)
const street = ({ files: { normalized_address: a } }) => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier]

test('Denver: a day with permits stamped by the office clock is listed whole', async () => {
  const permits = [permit('2013-RESCON-0000001'), permit('2013-RESCON-0000002', '2013-05-06T04:08:55'), permit('2013-COMMCON-0000003', '2013-05-06T23:59:59'),
    permit('2013-DEMO-0000004', '2013-05-07T00:00:00'), permit('2013-DEMO-0000005', '2013-05-05T12:30:00')]
  assert.deepEqual(await days(permits), ['2013-RESCON-0000001 2013-05-06', '2013-RESCON-0000002 2013-05-06', '2013-COMMCON-0000003 2013-05-06'])
  assert.equal((await days(permits, '2013-05-05', '2013-05-07')).length, 5)
})

test('Denver: numbers with an A or a long year are listed', async () => {
  assert.equal((await days([permit('2014-RESCON-A0000001'), permit('2015-COMMCON-A0000002'), permit('222017-RESCON-0000003')])).length, 3)
})

test('Denver: a day with a broken number, a repeated one or one of another layer is refused', async () => {
  for (const wrong of ['2013-RESCON-B0000001', '2013-RESCON-', '13-RESCON-0000001', '2013-RESCON-AA000001', '2222013-RESCON-0000001', '2013-RESCON-0000001 '])
    await assert.rejects(days([permit(wrong)]), /Invalid or duplicate permit on 2013-05-06/, wrong)
  await assert.rejects(days([permit('2013-RESCON-0000001'), permit('2013-RESCON-0000001', '2013-05-06T09:00:00')]), /Invalid or duplicate permit/)
  await assert.rejects(days([permit('2013-DEMO-0000001', undefined, { layer: 'RESCON' })]), /Invalid or duplicate permit/)
})

test('Denver: a permit of another day is not listed even if the city returns it', async () => {
  for (const issued of [null, at('2013-05-05T23:59:59'), at('2013-05-07T00:00:00'), at('2013-05-06T08:00:00') + 0.5]) {
    const response = { status: 200, json: () => ({ features: [{ attributes: { PERMIT_NUM: '2013-RESCON-0000001', DATE_ISSUED: issued } }] }) }
    const tools = { http: { request: async () => response }, capture: { save: async () => {} } }
    await assert.rejects(list({ from: '2013-05-06', to: '2013-05-06', tools }), /Invalid or duplicate permit/, String(issued))
    await assert.rejects(fetch({ input: { request_identifier: '2013-RESCON-0000001', issue_date: '2013-05-06' }, tools }), /Missing or conflicting permit/, String(issued))
  }
})

test('Denver: the issue date is the printed day, whatever the clock says', async () => {
  for (const [id, issued] of [['2013-RESCON-0000001', '2013-05-06T00:00:00'], ['2013-RESCON-0000001', '2013-05-06T01:10:00'], ['2014-RESCON-A0000001', '2013-05-06T12:59:59'], ['222017-DEMO-0000001', '2013-05-06T00:00:00']]) {
    const { files } = await read(permit(id, issued))
    assert.equal(files.property_improvement.permit_issue_date, '2013-05-06')
    assert.equal(files.property_improvement.permit_number, id)
    assert.match(decodeURIComponent(files.file.original_url), /DATE_ISSUED >= DATE '2013-05-06' AND DATE_ISSUED < DATE '2013-05-07'/)
  }
})

test('Denver: a permit is fetched only by its own number and day', async () => {
  const p = permit('2013-RESCON-0000001', '2013-05-06T04:08:55')
  await assert.rejects(download(p, '2013-05-07'), /Missing or conflicting permit/)
  await assert.rejects(download(p, undefined, [p, { ...p }]), /Missing or conflicting permit/)
  await assert.rejects(download(permit('2013-RESCON-B0000001')), /Expected an unchanged/)
})

test('Denver: a page is read only with the question for that permit and day', async () => {
  const p = permit('2013-RESCON-0000001', '2013-05-06T00:00:00')
  const saved = await download(p)
  const ask = where => ({ permit: { ...saved.permit, request: { ...saved.permit.request, multiValueQueryString: { ...saved.permit.request.multiValueQueryString, where } } } })
  // Pages saved by the earlier download ask for the day alone.
  assert.equal((await run(ask(["PERMIT_NUM='2013-RESCON-0000001' AND DATE_ISSUED = DATE '2013-05-06'"]), p.PERMIT_NUM)).files.property_improvement.permit_issue_date, '2013-05-06')
  for (const where of [undefined, [], ['1=1'], ["PERMIT_NUM='2013-RESCON-0000001'"], ["PERMIT_NUM='2013-RESCON-0000002' AND DATE_ISSUED = DATE '2013-05-06'"], ["PERMIT_NUM='2013-RESCON-0000001' AND DATE_ISSUED = DATE '2013-05-07'"],
    ["PERMIT_NUM='2013-RESCON-0000001' AND DATE_ISSUED >= DATE '2013-05-06' AND DATE_ISSUED < DATE '2013-05-08'"], ["PERMIT_NUM='2013-RESCON-0000002' AND DATE_ISSUED >= DATE '2013-05-06' AND DATE_ISSUED < DATE '2013-05-07'"], [...saved.permit.request.multiValueQueryString.where, '1=1']])
    await assert.rejects(run(ask(where), p.PERMIT_NUM), /Permit identifier or date mismatch/, String(where))
  await assert.rejects(run(saved, '2013-RESCON-0000002'), /Permit identifier or date mismatch/)
  const other = number => ({ permit: { ...saved.permit, body: { features: [{ attributes: { ...p, PERMIT_NUM: number } }] } } })
  for (const number of ['2013-RESCON-B0000001', '13-RESCON-0000001', '2222013-RESCON-0000001']) await assert.rejects(run(other(number), number), /Permit identifier or date mismatch/)
})

const empty = { ADDRESS_NUMBER: null, ADDRESS_STREETDIR: null, ADDRESS_STREETNAME: null, ADDRESS_STREETTYPE: null, ADDRESS_UNITTYPE: null, ADDRESS_UNIT: null }
const typed = (ADDRESS, LOCATION, more) => permit('2013-COMMCON-0000001', '2013-05-06T09:00:00', { ...empty, ADDRESS, LOCATION, ...more })

test('Denver: an address given only as text is read', async () => {
  for (const [text, place, expected] of [
    ['100 N SAMPLE ST', '//', ['100', 'N', 'SAMPLE', 'St', null]],
    ['100 N SAMPLE ST', null, ['100', 'N', 'SAMPLE', 'St', null]],
    ['100 N SAMPLE ST', '/ROOF/', ['100', 'N', 'SAMPLE', 'St', null]],
    ['100  17TH ST 1250', '/12/1250', ['100', null, '17TH', 'St', '1250']],
    ['100 17TH ST 12-S', '2/12/ 12-S ', ['100', null, '17TH', 'St', '12-S']],
    ['100 17TH ST T5-4', '/5/T5-4', ['100', null, '17TH', 'St', 'T5-4']],
    ['100 17TH ST 1A', '//1A', ['100', null, '17TH', 'St', '1A']],
    ['100 E Sample Creek South Dr B', '//B', ['100', 'E', 'SAMPLE CREEK SOUTH', 'Dr', 'B']],
    ['100 N ST SAMPLE ST 3', '//3', ['100', 'N', 'ST SAMPLE', 'St', '3']],
    ['100 N BROADWAY', '//', ['100', 'N', 'BROADWAY', null, null]],
    ['100 N BROADWAY 108B', '/1/108B', ['100', 'N', 'BROADWAY', null, '108B']],
  ]) assert.deepEqual(street(await read(typed(text, place))), expected, text)
  for (const [short, type] of Object.entries({ AVE: 'Ave', BLVD: 'Blvd', CIR: 'Cir', CT: 'Ct', LN: 'Ln', PKWY: 'Pkwy', PL: 'Pl', RD: 'Rd', WAY: 'Way' }))
    assert.deepEqual(street(await read(typed('100 S SAMPLE ' + short, '//'))), ['100', 'S', 'SAMPLE', type, null])
})

test('Denver: each part of a text address cites the text', async () => {
  const cited = async p => (await read(p)).mapped.filter(m => m.entity === 'normalized_address').map(m => m.field + ' ' + m.selector.at(-1))
  assert.deepEqual(await cited(typed('100 N SAMPLE ST 3', '//3')), ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type', 'unit_identifier'].map(f => f + ' ADDRESS'))
  assert.deepEqual(await cited(permit('2013-COMMCON-0000001')), ['street_number ADDRESS_NUMBER', 'street_pre_directional_text ADDRESS_STREETDIR', 'street_name ADDRESS_STREETNAME', 'street_suffix_type ADDRESS_STREETTYPE'])
  const { mapped } = await read(typed('100 N SAMPLE ST', '//'))
  assert.ok(mapped.some(m => m.field === 'permit_issue_date' && m.selector.at(-1) === 'DATE_ISSUED'))
})

test('Denver: a text address that is unclear is refused', async () => {
  for (const [text, place] of [['100 N SAMPLE ST 3', '//'], ['100 N SAMPLE ST 3', null], ['100 N SAMPLE ST', '//3'], ['100 N SAMPLE ST 3', '//4'], ['100 N SAMPLE ST ENTRY/CANO', '/1/ENTRY/CANOPY'], ['100 N SAMPLE ST AWNINGS', '//AWNINGS'], ['100 N SAMPLE ST 23RD', '/23RD/23RD'], ['100 N SAMPLE ST 1ST', '//1ST'], ['100 N SAMPLE ST POND2', '//POND2'], ['100 N SAMPLE ST 1/2', '//1/2'],
    ['100 N SAMPLE ST 6TH & 7TH', '//6TH & 7TH FLOORS'], ['N SAMPLE ST', '//'], ['100 N SAMPLE', '//'], ['100 N ST', '//'], ['0 N SAMPLE ST', '//'], ['', '//'], [null, null], ['100 N SAMPLE ST', '3']])
    await assert.rejects(read(typed(text, place)), /Invalid or conflicting permit address/, text + ' ' + place)
  // With any part in its own column, the columns must agree with the text.
  for (const more of [{ ADDRESS_NUMBER: 100 }, { ADDRESS_STREETDIR: 'N' }, { ADDRESS_STREETNAME: 'SAMPLE' }, { ADDRESS_STREETTYPE: 'ST' }, { ADDRESS_UNIT: '3' }, { ADDRESS_UNITTYPE: 'APT' }])
    await assert.rejects(read(typed('100 N SAMPLE ST', '//', more)), /Invalid or conflicting permit address/, JSON.stringify(more))
})

test('Denver: an old permit that the city stamped again years later is refused', async () => {
  for (const [id, issued] of [['2006-RESCON-0000001', '2015-05-20T09:23:41'], ['2010-COMMCON-0000001', '2015-05-26T12:13:03'], ['222010-RESCON-0000001', '2015-05-26T12:13:03']])
    await assert.rejects(read(permit(id, issued)), /Unlikely permit issue date/, id)
  // A slow project, or a date without a clock time, is as before.
  for (const [id, issued] of [['2011-RESCON-0000001', '2015-05-20T09:23:41'], ['2010-RESCON-0000001', '2015-05-20T00:00:00']])
    assert.equal((await read(permit(id, issued))).files.property_improvement.permit_issue_date, '2015-05-20')
})

test('Denver: columns that differ from the text address, or a unit named elsewhere, are refused', async () => {
  for (const more of [{ ADDRESS: '100 N OTHER ST' }, { ADDRESS: '101 N SAMPLE ST' }, { ADDRESS: '100 N SAMPLE ST 3' }, { LOCATION: 'UNIT 3' }, { ADDRESS: '100 N SAMPLE ST 3', ADDRESS_UNIT: '3', LOCATION: '#4' }])
    await assert.rejects(read(permit('2013-RESCON-0000001', undefined, more)), /Invalid or conflicting permit address/, JSON.stringify(more))
  assert.equal(street(await read(permit('2013-RESCON-0000001', undefined, { ADDRESS: '100 N SAMPLE ST 3', ADDRESS_UNIT: '3', LOCATION: 'UNIT 3' })))[4], '3')
})

test('Denver: a permit received after its issue, or finished or cancelled before it, is refused', async () => {
  for (const more of [{ DATE_RECEIVED: at('2013-05-07T00:00:00') }, { FINAL_DATE: at('2013-05-05T00:00:00') }, { CANCEL: at('2013-05-05T00:00:00') }, { FINAL_DATE: at('2013-05-08T00:00:00'), CANCEL: at('2013-05-08T00:00:00') }])
    await assert.rejects(read(permit('2013-RESCON-0000001', '2013-05-06T09:00:00', more)), /Conflicting permit dates/, JSON.stringify(more))
  // The same day is fine, whatever the clock says.
  await read(permit('2013-RESCON-0000001', '2013-05-06T01:00:00', { DATE_RECEIVED: at('2013-05-06T09:00:00'), FINAL_DATE: at('2013-05-06T00:00:00') }))
})

test('Denver: a failed or cut answer is refused by the list, the download and the reading', async () => {
  const p = permit('2013-RESCON-0000001')
  for (const [status, body] of [[500, { features: [{ attributes: p }] }], [200, { features: [{ attributes: p }], exceededTransferLimit: true }], [200, { error: { code: 400 }, features: [{ attributes: p }] }], [200, {}]]) {
    const tools = { http: { request: async () => ({ status, json: () => body }) }, capture: { save: async () => {} } }
    await assert.rejects(list({ from: '2013-05-06', to: '2013-05-06', tools }), /Denver permit HTTP 500|Incomplete permit query/)
    await assert.rejects(fetch({ input: { request_identifier: p.PERMIT_NUM, issue_date: '2013-05-06' }, tools }), /Denver permit HTTP 500|Incomplete permit query/)
  }
  await assert.rejects(days([p], '2013-05-07', '2013-05-06'), /Expected issue dates only/)
  const { permit: saved } = await download(p)
  for (const body of [{ features: [] }, { features: [{ attributes: p }, { attributes: p }] }, { ...saved.body, exceededTransferLimit: true }, { ...saved.body, error: {} }]) await assert.rejects(run({ permit: { ...saved, body } }, p.PERMIT_NUM), /Missing or ambiguous permit/)
  for (const other of [{ method: 'POST' }, { url: saved.request.url.replace('316', '317') }]) await assert.rejects(run({ permit: { ...saved, request: { ...saved.request, ...other } } }, p.PERMIT_NUM), /Permit identifier or date mismatch/)
})
