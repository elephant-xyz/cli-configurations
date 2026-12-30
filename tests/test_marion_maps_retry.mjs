// All numbers here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch } from '../states/IN/Marion/sources/maps/prepare/handler.js'

const body = Buffer.from('%PDF-1.4\nxref\nstartxref\n9\n%%EOF')
const card = { status: 200, type: 'application/pdf', body, text: () => '' }
const failed = { status: 200, type: 'text/html', text: () => '<script>showMessageDlg()</script>' }
async function run(t, answers) {
  t.mock.method(globalThis, 'setTimeout', (go) => go())
  const saved = [], asked = []
  const tools = {
    http: { request: async ({ url }) => { asked.push(url.split('/').at(-2)); return answers.shift() ?? card } },
    capture: { save: async (name) => saved.push(name) },
  }
  await fetch({ input: { parcel_id: '1234567' }, tools })
  return { saved, asked }
}

test('a card that the proxy fails to deliver is asked for again', async (t) => {
  const { saved, asked } = await run(t, [failed, { ...failed, status: 404 }, card, failed])
  assert.deepEqual(saved, ['report', 'history'])
  assert.deepEqual(asked, ['PropertyCard', 'PropertyCard', 'PropertyCard', 'TaxHistoryReport', 'TaxHistoryReport'])
})

test('three failures and any refusal end the record', async (t) => {
  await assert.rejects(run(t, [failed, failed, failed]), /PropertyCard download unavailable, HTTP 200 text\/html/)
  for (const status of [403, 429, 503]) {
    const answers = [{ ...failed, status }]
    await assert.rejects(run(t, answers), new RegExp('HTTP ' + status))
  }
})
