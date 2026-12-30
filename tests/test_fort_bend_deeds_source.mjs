// All numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch, list } from '../states/TX/Fort_Bend/sources/ccweb/prepare/handler.js'

const HOST = 'https://ccweb.co.fort-bend.tx.us'
// A page is what each selector finds in it: enough of cheerio for this portal.
const node = (el = {}) => ({
  text: () => el.text ?? '', attr: (name) => el[name], val: () => el.value, closest: () => ({ children: () => many(el.cells ?? []) }),
})
const many = (els) => ({
  length: els.length, eq: (n) => node(els[n]), toArray: () => els, val: () => els[0]?.value, text: () => els[0]?.text ?? '', attr: (name) => els[0]?.[name],
  each: (f) => els.forEach((el, i) => f(i, el)), remove: () => {},
})
const load = (page) => (what) => (typeof what === 'string' ? many(page[what] ?? []) : node(what))
const STATE = [{ name: '__VIEWSTATE', type: 'hidden', value: 'v' }, { name: '__EVENTVALIDATION', type: 'hidden', value: 'e' },
  { name: 'cphNoMargin_f_ddcDateFiledFrom_clientState', type: 'hidden' }, { name: 'cphNoMargin_f_ddcDateFiledTo_clientState', type: 'hidden' }]
const SEARCH = { 'input[name]': STATE, 'input[type=checkbox][value=DTRUST]': [{ id: 'k', name: 'kind' }], 'label[for="k"]': [{ text: 'DEED OF TRUST' }],
  '#cphNoMargin_SearchButtons1_btnSearch': [{ name: 'go' }], form: [{ action: './SearchEntry.aspx' }] }
const deed = (n, more = {}) => {
  const number = '200700000' + n, id = 'OPR' + n
  const cells = Array.from({ length: 24 }, () => ({}))
  Object.assign(cells, { 3: { text: number }, 4: { text: number }, 5: { text: number }, 8: { text: '07/18/2007' }, 9: { text: 'DEED OF TRUST' }, 10: { text: 'DEED OF TRUST' }, 23: { text: id } })
  for (const [i, text] of Object.entries(more)) cells[i] = { text }
  return { text: number, href: './SearchResults.aspx?global_id=' + id + '&type=dtl', cells }
}
function tools(deeds, { total = deeds.length, criteria = '07/18/2007', viewer = {} } = {}) {
  const saved = [], forms = []
  const result = {
    body: [{ text: `Date Filed between ${criteria} and ${criteria};Document Type is is DEED OF TRUST; Showing Records 1 through ${total} (` }],
    '[id$="_TotalRows"]': [{ text: String(total) }], 'select[id$=ItemList]': [{ value: '1' }], 'a[href*="global_id="][href*="type=dtl"]': deeds,
  }
  const view = { '#pageList input[type=checkbox]': Array(9).fill({}), '#lblInstNum': [{ text: '2007000001' }], '#ddlItems option[selected]': [{ value: 'OPR1' }],
    '#rdoDld[value="I"][checked]:not([disabled])': [{}], '#lblFreePrint': [{ text: 'Free Unofficial copy' }], '#rdoSpecPages:not([disabled])': [{}], ...viewer }
  const pdf = Buffer.from('%PDF-1.2\n%%EOF')
  const go = (location) => ({ status: 302, headers: { location } })
  const ok = (page) => ({ status: 200, text: () => page })
  return {
    saved, forms, cheerio: { load }, capture: { save: async (name) => saved.push(name) },
    http: { request: async ({ url, body }) => {
      if (body) forms.push(decodeURIComponent(body))
      const path = url.replace(HOST, '')
      if (path === '/RealEstate/SearchEntry.aspx') return body ? go('/RealEstate/SearchResults.aspx') : forms.begun ? ok(SEARCH) : ((forms.begun = true), go('/RealEstate/SearchEntry.aspx?e=newSession'))
      if (path === '/RealEstate/SearchEntry.aspx?e=newSession') return ok(SEARCH)
      if (path === '/RealEstate/SearchResults.aspx') return ok(result)
      if (path.endsWith('&type=img')) return go('/RealEstate/SearchImage.aspx')
      if (path === '/RealEstate/SearchImage.aspx') return ok({ 'iframe[src="/Controls/LTViewer.aspx"]': [{}] })
      if (path === '/Controls/LTViewer.aspx') return body ? ok('OK:/Controls/PrintHelper.aspx?t=ond&id=5') : ok(view)
      if (path === '/Controls/PrintHelper.aspx?t=ond&id=5') return ok({ 'object[type="application/pdf"]': [{ data: 'printHelper.aspx?r=0.5' }] })
      if (path === '/Controls/printHelper.aspx?r=0.5') return { status: 200, type: 'application/pdf', body: pdf }
      throw Error('unexpected request ' + url)
    } },
  }
}
const day = { from: '2007-07-18', to: '2007-07-18' }
const row = (n) => ({ recording_date: '2007-07-18', instrument_number: '200700000' + n, global_id: 'OPR' + n, request_identifier: 'fort-bend-or:200700000' + n })

test('lists the deeds of a day, also with a book and page or an empty one', async () => {
  const t = tools([deed(1), deed(2, { 4: '2007000002 4584-1188' }), deed(3, { 4: '2007000003 0-' })])
  assert.deepEqual(await list({ ...day, tools: t }), { rows: [row(1), row(2), row(3)], listed_count: 3, portal_total: 3, truncated: false })
  assert.ok(t.forms[0].includes('kind=DTRUST') && t.forms[0].includes('2007-7-18'))
  assert.deepEqual((await list({ ...day, tools: tools([]) })).rows, [])
})

test('a row or a count that does not fit stops the day', async () => {
  for (const wrong of [{ 4: '2007000009' }, { 8: '07/17/2007' }, { 9: 'RELEASE' }, { 23: 'OPR9' }])
    await assert.rejects(list({ ...day, tools: tools([deed(1), deed(2, wrong)]) }), /Conflicting Fort Bend deed row/, JSON.stringify(wrong))
  await assert.rejects(list({ ...day, tools: tools([deed(1)], { total: 2 }) }), /Incomplete/)
  await assert.rejects(list({ ...day, tools: tools([deed(1)], { criteria: '07/17/2007' }) }), /Unconfirmed/)
  await assert.rejects(list({ ...day, from: '2007-07-19', tools: tools([]) }), /Invalid recording date range/)
})

test('saves the first four pages of the free copy of the listed deed', async () => {
  const t = tools([deed(1), deed(2)])
  await fetch({ input: row(1), tools: t })
  assert.deepEqual(t.saved, ['deed-2007000001-2007-07-18-9'])
  assert.ok(t.forms.at(-1).includes('id=OPR1&pgs=1%20-%204'), t.forms.at(-1))
  for (const viewer of [{ '#lblInstNum': [{ text: '2007000002' }] }, { '#lblFreePrint': [{ text: '$4.00' }] }, { '#pageList input[type=checkbox]': [] }])
    await assert.rejects(fetch({ input: row(1), tools: tools([deed(1)], { viewer }) }), /Missing verified free/)
  await assert.rejects(fetch({ input: row(3), tools: tools([deed(1)]) }), /disagree/)
  await assert.rejects(fetch({ input: { ...row(1), extra: 1 }, tools: tools([deed(1)]) }), /unchanged/)
})
