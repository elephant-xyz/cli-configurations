// All numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { config, fetch } from '../states/TX/Fort_Bend/sources/esearch/prepare/handler.js'

const closed = { status: 302, headers: { location: '/' } }
const cells = { PropertyID: 'R7', GILegalDescription: 'EXAMPLE OAKS, BLOCK 1, LOT 2', PropertyAddress: '100 Maple LN' }
const open = { status: 200, text: () => '' }
const load = () => (selector) => ({ length: 1, text: () => cells[/_View_td(\w+)/.exec(selector)[1]] ?? '' })
async function run(t, answers) {
  const waits = [], saved = []
  t.mock.method(globalThis, 'setTimeout', (go, ms) => { waits.push(ms); go() })
  const http = { get: async () => answers.shift() }
  const result = fetch({ input: { parcel_id: 'R7' }, tools: { http, cheerio: { load }, capture: { save: async (name) => saved.push(name) } } })
  return { error: await result.then(() => null, (e) => e.message), waits, saved }
}

test('waits while the site is closed at night', async (t) => {
  assert.deepEqual(await run(t, [closed, closed, open]), { error: null, waits: [75000, 75000], saved: ['appraisal'] })
  assert.deepEqual((await run(t, [open])).waits, [])
})

test('gives up in time, and at once on any other answer', async (t) => {
  const { error, waits } = await run(t, [closed, closed, closed, closed])
  assert.equal(error, 'Fort Bend CAD HTTP 302')
  assert.ok(waits.reduce((a, b) => a + b) < config.timeoutMs)
  const refused = await run(t, [{ status: 403 }])
  assert.deepEqual([refused.error, refused.waits], ['Fort Bend CAD HTTP 403', []])
})
