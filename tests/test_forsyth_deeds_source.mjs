// All numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch, list } from '../states/GA/Forsyth/sources/resolution/prepare/handler.js'

// A page is what each selector finds in it: enough of cheerio for this portal.
const node = (el = {}) => ({
  text: () => el.text ?? '', attr: (name) => el[name], val: () => el.value, find: () => node(el.link), children: () => many(el.cells ?? []),
})
const many = (els) => ({
  length: els.length, eq: (n) => node(els[n]), toArray: () => els, val: () => els[0]?.value, text: () => els[0]?.text ?? '',
  each: (f) => els.forEach((el, i) => f(i, el)), filter: (f) => many(els.filter((el, i) => f(i, el))),
})
const load = (page) => (what) => (typeof what === 'string' ? many(page[what] ?? []) : node(what))
const GUEST = { body: [{ text: 'Guest User' }], '#aspnetForm': [{}] }
const SEARCH = { ...GUEST, '#ctl00_cphMain_btnSearch': [{}], '#ctl00_cphMain_SrchDates1_txtFiledFrom': [{}], '#ctl00_cphMain_SrchIndexInformation1_lbKinds option': [{ text: 'SD', value: '7' }] }
const deed = (ref, pages, image = true) => {
  const cells = Array.from({ length: 14 }, () => ({}))
  Object.assign(cells, { 2: { text: 'GLR' }, 3: { text: '02/09/2026 9:00' }, 5: { text: 'SD' }, 10: { text: ref }, 13: { text: pages, link: image ? { href: 'Image$' + ref.at(-1) } : undefined } })
  return { cells }
}
function tools(rows, viewer) {
  const saved = [], result = {
    ...GUEST, body: [{ text: `Guest User Displaying records 1 - ${rows.length} of ${rows.length}` }],
    '#ctl00_srchCriteria_lblSearchCriteria .SearchCriteriaValue': [{ text: '02/09/2026' }, { text: '02/09/2026' }],
    '#ctl00_cphMain_lrrgResults_cgvResults tr': rows,
  }
  const answer = (page, url) => ({ status: 200, url, type: 'application/pdf', text: () => page })
  return {
    saved, cheerio: { load }, capture: { save: async (name) => saved.push(name) },
    http: {
      get: async (url) => answer(SEARCH, url),
      request: async ({ url, body }) => answer(!body.includes('EVENTARGUMENT') ? result
        : { '#PrintAllPages': [{}], '#ctl00_cphMain_RequestID': [{ value: '0'.repeat(36) }], '#ctl00_cphMain_IdxArray': [{ value: viewer }] }, url),
    },
  }
}
const day = { from: '2026-02-09', to: '2026-02-09' }
const row = (page, pages) => ({ date: '02/09/2026', book: '900', page, pages })

test('a deed without a page count or an image does not stop the deeds of its day', async () => {
  const t = tools([deed('900 / 1', '20'), deed('900 / 2', ''), deed('900 / 3', '0'), deed('900 / 4', '', false)])
  assert.deepEqual(await list({ ...day, tools: t }), { rows: [row('1', 20), row('2', null), row('3', null), row('4', null)], portal_total: 4, listed_count: 4, truncated: false, gaps: [] })
  for (const wrong of [deed('900', '20'), { cells: deed('900 / 2', '20').cells.with(3, { text: '02/08/2026' }) }])
    await assert.rejects(list({ ...day, tools: tools([deed('900 / 1', '20'), wrong]) }), /Inconsistent recording date or reference/)
})

test('a row of another class is left out and logged, and the other deeds of its day stay', async () => {
  const classed = (cell, text) => [deed('900 / 1', '20'), { cells: deed('900 / 2', '20').cells.with(cell, { text }) }]
  for (const [cell, kind] of [[2, 'WD/SD'], [5, 'GLR/WD']]) {
    const t = tools(classed(cell, 'WD'), '5;6;7'), logged = []
    t.logger = { info: (v) => logged.push(v) }
    assert.deepEqual((await list({ ...day, tools: t })).rows, [row('1', 20)])
    assert.equal(logged.length, 1)
    assert.ok(logged[0].includes(JSON.stringify({ [kind]: 1 })), logged[0])
    await fetch({ input: row('1', null), tools: { ...tools([deed('900 / 1', ''), classed(cell, 'WD')[1]], '5;6;7'), logger: t.logger, capture: { save: async (name) => logged.push(name) } } })
    assert.equal(logged.at(-1), 'sd-900-1-3-20260209')
    // A row without its class is a security deed, as the search asked.
    assert.deepEqual((await list({ ...day, tools: tools(classed(cell, '')) })).rows, [row('1', 20), row('2', 20)])
  }
})

test('the viewer gives the page count that the list lacks', async () => {
  const get = async (input, listed, viewer = '5;6;7') => { const t = tools([listed], viewer); await fetch({ input, tools: t }); return t.saved }
  assert.deepEqual(await get(row('1', 3), deed('900 / 1', '3')), ['sd-900-1-3-20260209'])
  assert.deepEqual(await get(row('2', null), deed('900 / 2', '')), ['sd-900-2-3-20260209'])
  assert.deepEqual(await get(row('2', null), deed('900 / 2', '3')), ['sd-900-2-3-20260209'])
  await assert.rejects(get(row('2', null), deed('900 / 2', '4')), /complete public PDF/)
  for (const viewer of ['', '5;5;7']) await assert.rejects(get(row('2', null), deed('900 / 2', ''), viewer), /complete public PDF/)
  await assert.rejects(get(row('1', 4), deed('900 / 1', '3')), /conflicting/)
  await assert.rejects(get(row('4', null), deed('900 / 4', '', false)), /no image/)
})
