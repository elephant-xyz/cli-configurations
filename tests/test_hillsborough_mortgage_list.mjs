import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch, list } from '../states/FL/Hillsborough/sources/clerk/prepare/handler.js'

// A made-up mortgage: no real person, address or instrument.
const record = (ID) => ({
  Instrument: 2026000001, RecordDate: Date.parse('2026-07-01T16:00:00Z') / 1000, UUID: 'made-up-uuid', ID,
  DocType: '(MTG) MORTGAGE', BookNum: null, PageNum: null, BookType: 'O', PageCount: 12,
  PartiesOne: ['SAMPLE BORROWER'], PartiesTwo: ['SAMPLE BANK'], SalesPrice: 100000, Legal: 'LOT 1 SAMPLE ACRES',
})
// The clerk gives the same record another ID in every search.
const clerk = () => {
  let searches = 0
  const calls = []
  return {
    calls,
    request: async ({ url }) => {
      calls.push(url)
      if (url.includes('/OverlayWatermark/')) return { status: 503, body: Buffer.from('') }
      return { status: 200, body: Buffer.from(JSON.stringify({ Success: true, ResultList: [record('rotated-' + ++searches)] })) }
    },
  }
}
const day = (http) => ({ from: '2026-07-01', to: '2026-07-01', tools: { http } })
const OLD = { documentKey: 'rotated-0', capturedAt: '2026-07-02T00:00:00.000Z' }

test('a mortgage is listed as the same row by every search', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-07-02T00:00:00Z') })
  const http = clerk()
  const first = await list(day(http))
  t.mock.timers.tick(86400000)
  const second = await list(day(http))
  assert.equal(first.rows.length, 1)
  assert.equal(JSON.stringify(second.rows), JSON.stringify(first.rows))
})

test('rows with and without the key and time of their search download with the new ID', async () => {
  const { rows: [row] } = await list(day(clerk()))
  const { documentKey, capturedAt, ...source } = row.source
  for (const listed of [source, { ...source, ...OLD }]) {
    const http = clerk()
    // The row itself passes: what stops the download is the answer for the PDF.
    await assert.rejects(fetch({ input: { ...row, source: listed }, tools: { http, capture: {} } }), /Expected clerk PDF, got HTTP 503/)
    assert.match(http.calls.at(-1), /\/Watermark\/rotated-1$/)
  }
})

test('a row that disagrees with the clerk is refused', async () => {
  const { rows: [row] } = await list(day(clerk()))
  const { documentKey, capturedAt, ...source } = row.source
  const old = { ...source, ...OLD }
  for (const changed of [
    { source: { ...source, uuid: 'another-uuid' } }, { source: { ...old, uuid: 'another-uuid' } },
    { source: { vendor: source.vendor } }, { source: { ...source, extra: 1 } },
    { source: { ...old, documentKey: '' } }, { source: { ...old, documentKey: null } },
    { source: { ...source, capturedAt: OLD.capturedAt } },
    { source, pageCount: 13 }, { source, extra: 1 },
  ])
    await assert.rejects(fetch({ input: { ...row, ...changed }, tools: { http: clerk(), capture: {} } }),
      /Listed mortgage disagrees with clerk lookup/, JSON.stringify(changed))
})
