import test from 'node:test'
import assert from 'node:assert/strict'
import { list } from '../states/FL/Pinellas/sources/legistar/prepare/handler.js'

const YEARS = ['All Years', 'This Year', 'Last Year', '2026', '2025', '2016', '2015']

// Stands in for the search page: only the two selectors read before the search.
function tools(years, viewState = 'x') {
  const requests = []
  const wrap = items => ({
    each: fn => items.forEach((item, i) => fn(i, item)),
    toArray: () => items,
  })
  const $ = target => {
    if (target === 'input[name]') {
      return wrap(viewState ? [{ type: 'hidden', name: '__VIEWSTATE', value: viewState }] : [])
    }
    if (target === '#ctl00_ContentPlaceHolder1_lstYears_DropDown li') return wrap(years)
    return { attr: name => target[name], text: () => ' ' + target + ' ' }
  }
  return {
    requests,
    http: { request: async request => { requests.push(request.method); return { status: request.method === 'GET' ? 200 : 503, text: () => '' } } },
    cheerio: { load: () => $ },
  }
}
const day = (date, t) => list({ from: date, to: date, tools: t })

test('a year before the oldest offered year has no matters', async () => {
  const t = tools(YEARS)
  assert.deepEqual(await day('1985-03-01', t), [])
  assert.deepEqual(await day('2014-12-31', t), [])
  assert.deepEqual(t.requests, ['GET', 'GET'])
})

test('an offered year is searched', async () => {
  const t = tools(YEARS)
  await assert.rejects(day('2015-01-01', t), /HTTP 503/)
  assert.deepEqual(t.requests, ['GET', 'POST'])
})

test('a page without its form or its years is an error, not an empty day', async () => {
  await assert.rejects(day('1985-03-01', tools([])), /unavailable/)
  await assert.rejects(day('1985-03-01', tools(['All Years', 'This Year'])), /unavailable/)
  await assert.rejects(day('1985-03-01', tools(YEARS, '')), /unavailable/)
})

test('a missing year inside or after the offered years is an error', async () => {
  await assert.rejects(day('2020-01-01', tools(YEARS)), /unavailable/)
  await assert.rejects(day('2027-01-01', tools(YEARS)), /unavailable/)
})
