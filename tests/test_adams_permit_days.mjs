// Offline tests for listing Adams permits day by day. All numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch, list } from '../states/CO/Adams/sources/services3_property_improvement/prepare/handler.js'

const permit = (RecordID_, opened = '2018-05-05T08:00:00', more) => ({ RecordID_, CaseOpened: Date.parse(opened + 'Z'), ApplicationStatus: 'Permit Issued', REC_STATUS: 'A', CombinedAddress: '100 Sample St', ...more })
// The county's server: at most 2,000 rows in an answer, and each different row once when asked for that.
function county(...permits) {
  const asked = []
  const http = { request: async ({ multiValueQueryString: q }) => {
    asked.push(q)
    const id = q.where[0].match(/^RecordID_='([^']+)'$/)?.[1]
    const [from, to] = [...q.where[0].matchAll(/DATE '([^']+)'/g)].map(m => Date.parse(m[1]))
    let rows = permits.filter(p => id ? p.RecordID_ === id : p.CaseOpened >= from && p.CaseOpened < to)
    if (q.outFields[0] !== '*') rows = rows.map(p => Object.fromEntries(q.outFields[0].split(',').map(name => [name, p[name]])))
    if (q.returnDistinctValues?.[0] === 'true') rows = [...new Map(rows.map(row => [JSON.stringify(row), row])).values()]
    return { status: 200, json: () => ({ exceededTransferLimit: rows.length > 2000, features: rows.slice(0, 2000).map(attributes => ({ attributes })) }) }
  } }
  return { asked, tools: { http, capture: { save: async () => {} } } }
}
const days = async (permits, from = '2018-05-05', to = from) => (await list({ from, to, tools: county(...permits).tools })).map(r => r.request_identifier + ' ' + r.case_opened)
const get = (permits, request_identifier) => fetch({ input: { request_identifier, case_opened: '2018-05-05' }, tools: county(...permits).tools })

test('a permit with two addresses does not hide the other permits of its day', async () => {
  const permits = [permit('BDP18-0001'), permit('BDP18-0002'), permit('BDP18-0002', undefined, { CombinedAddress: '102 Sample St' }), permit('BDP18-0003', '2018-05-06T00:00:00')]
  assert.deepEqual(await days(permits), ['BDP18-0001 2018-05-05', 'BDP18-0002 2018-05-05'])
  assert.deepEqual(await days(permits, '2018-05-05', '2018-05-06'), ['BDP18-0001 2018-05-05', 'BDP18-0002 2018-05-05', 'BDP18-0003 2018-05-06'])
  await get(permits, 'BDP18-0001')
  await assert.rejects(get(permits, 'BDP18-0002'), /Missing or duplicate permit/)
})

test('a permit repeated thousands of times does not hide the other permits of its day', async () => {
  const permits = [...Array(2500).fill(permit('BDP18-0002')), permit('BDP18-0001')]
  assert.deepEqual(await days(permits), ['BDP18-0001 2018-05-05', 'BDP18-0002 2018-05-05'])
  await get(permits, 'BDP18-0001')
  await assert.rejects(get(permits, 'BDP18-0002'), /Invalid or incomplete building permit response/)
})

test('a number with two opening times, or an answer that is cut, is refused', async () => {
  await assert.rejects(days([permit('BDP18-0001'), permit('BDP18-0001', '2018-05-05T09:00:00')]), /Conflicting permit day or duplicate ID/)
  await assert.rejects(days(Array.from({ length: 2001 }, (_, i) => permit('BDP18-' + i))), /Invalid or incomplete building permit response/)
})

test('only the list asks for different rows; the permit itself is asked for with every row', async () => {
  const { asked, tools } = county(permit('BDP18-0001'))
  await list({ from: '2018-05-05', to: '2018-05-05', tools })
  await fetch({ input: { request_identifier: 'BDP18-0001', case_opened: '2018-05-05' }, tools })
  assert.deepEqual(asked.map(q => q.returnDistinctValues), [['true'], undefined])
})
