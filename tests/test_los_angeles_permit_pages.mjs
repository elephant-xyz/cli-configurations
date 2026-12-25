import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as list from '../states/CA/Los_Angeles/sources/permits/prepare/handler.js'
import { assemble } from '../states/CA/Los_Angeles/assemblers/permit_rows/handler.js'
import { handler } from '../states/CA/Los_Angeles/transforms/building_permit_rows/handler.js'

// Each trade has its own source, dataset and transform, and three datasets of the city: until 2009, until 2019, since 2020.
const trades = {
  building: ['e67z-kt2n', 'dyxf-7hc4', 'pi9x-tg5x'],
  electrical: ['h8me-eag6', 'yaaf-cyfa', 'ysqd-apz7'],
  mechanical: ['mcip-sa6g', '5m3t-xjex', '67is-svtd'],
}
const sources = Object.fromEntries(await Promise.all(Object.keys(trades).map(async trade =>
  [trade, (await import(`../states/CA/Los_Angeles/sources/${trade}_permit_pages/prepare/handler.js`)).fetch])))

const permit = extra => ({
  permit_nbr: '01234-56789-01234', primary_address: '100 N SAMPLE AVE', zip_code: '90001', apn: '9900000010', permit_group: 'Building',
  permit_type: 'Bldg-Alter/Repair', submitted_date: '2005-01-02T00:00:00.000', issue_date: '2005-01-03T00:00:00.000',
  status_desc: 'Permit Finaled', status_date: '2005-02-01T00:00:00.000', work_desc: 'Re-roof "A"\nwith comp', solar: '', ...extra })
const columns = Object.keys(permit())
const cell = value => !value || /^\d{4}-\d\d-\d\dT/.test(value) ? value : '"' + value.replaceAll('"', '""') + '"'
const csv = rows => [columns.map(c => `"${c}"`), ...rows.map(r => columns.map(c => cell(r[c])))].map(r => r.join()).join('\n') + '\n'

// The CLI fetches the pages, calls the assembler, then the transform once for every emitted record.
async function download(answer, trade = 'building') {
  const captures = []
  await sources[trade]({ params: {}, tools: {
    http: { request: async request => {
      const query = Object.fromEntries(Object.entries(request.multiValueQueryString).map(([k, [v]]) => [k, v]))
      const text = answer(/resource\/(.{9})\.csv/.exec(request.url)[1], query)
      return { status: 200, request, text: () => text }
    } },
    capture: { save: async (name, response) => { captures.push({ name, request: response.request, text: response.text() }) } },
  } })
  return captures
}
const count = (n, time = '2026-12-21T16:00:00.000Z') => `"count","max_updated_at"\n"${n}","${time}"\n`
// Every dataset has at least one permit. The tests look at the ones of the first dataset.
const others = d => [permit({ permit_nbr: '00000-00000-' + parseInt(d.slice(0, 3), 36).toString().padStart(5, '0') })]
const pages = (rows, total = rows.length) => (d, q) => {
  const mine = d === 'e67z-kt2n'
  return /count/.test(q.$select) ? count(mine ? total : 1) : csv(mine ? rows : others(d))
}
async function run(rows, total) {
  const captures = await download(pages(rows, total))
  const results = []
  await assemble({ sources: { building_permit_pages: [{ captures }] }, tools: { readText: c => c.text }, emit: async record => {
    const [capture] = record.captures
    const out = { key: record.record_key, capture: capture.name, links: [] }
    await handler({
      input: { captures: { captures: [{ name: capture.name, request: capture.provenance.from.request }] }, capture_documents: { [capture.name]: 'document' } },
      readCapture: async () => JSON.stringify(capture.json),
      writeJson: async (name, value) => { out[name] = value },
      writeRelationship: async ({ type, from, to }) => { out.links.push([type, from, to].join(' ')) },
      reject: reason => { out.rejected = reason },
    })
    results.push(out)
  } })
  assert.equal(results.length, rows.length + 2)
  return results.filter(r => r.capture === 'e67z-kt2n')
}
const one = async extra => (await run([permit(extra)]))[0]

test('a permit keeps its number, dates, parcel and address', async () => {
  const r = await one()
  assert.equal(r.key, '01234-56789-01234')
  assert.deepEqual(r.permit, {
    permit_number: '01234-56789-01234', permit_issue_date: '2005-01-03', application_received_date: '2005-01-02',
    improvement_type: 'Roofing', improvement_action: 'Replacement', improvement_status: 'Completed',
    permit_close_date: '2005-02-01', completion_date: null, contractor_type: null })
  assert.equal(r.parcel.parcel_identifier, '9900000010')
  assert.ok(r.links.includes('parcel_has_property_improvement parcel permit'))
  for (const apn of ['9999999***', '9999999999']) assert.equal((await one({ apn })).parcel, undefined)
})

test('dates that contradict the issue date are left out', async () => {
  const p = (await one({ submitted_date: '2005-01-04T00:00:00.000', status_date: '2004-01-01T00:00:00.000' })).permit
  assert.deepEqual([p.application_received_date, p.permit_issue_date, p.permit_close_date], [null, '2005-01-03', null])
})

test('a certificate of occupancy completes a permit, an expired permit has no status', async () => {
  const status = async status_desc => (await one({ status_desc })).permit.improvement_status
  assert.equal(await status('CofO Issued'), 'Completed')
  assert.equal(await status('Issued'), 'Permitted')
  assert.equal(await status('Permit Expired'), null)
})

test('units, ranges and names without a suffix are read as the city prints them', async () => {
  for (const [line, ...parts] of [
    ['100 1/2 N SAMPLE AVE', '100 1/2', 'N', 'SAMPLE', 'Ave', null, null],
    ['100 1/4-1/2 N SAMPLE ST', '100 1/4-1/2', 'N', 'SAMPLE', 'St', null, null],
    ['100-102 S SAMPLE ROAD 1-4', '100-102', 'S', 'SAMPLE', 'Rd', null, '1-4'],
    ['100 W SAMPLE BLVD 201,210', '100', 'W', 'SAMPLE', 'Blvd', null, '201 210'],
    ['100 W SAMPLE ST UNIT#8', '100', 'W', 'SAMPLE', 'St', null, '8'],
    ['100 W SAMPLE ST 12TH FLOOR', '100', 'W', 'SAMPLE', 'St', null, '12TH FLOOR'],
    ['100 W SAMPLE ST BLDG. D', '100', 'W', 'SAMPLE', 'St', null, 'BLDG D'],
    ['100 W SAMPLE ST TEMP', '100', 'W', 'SAMPLE', 'St', null, null],
    ['100 W SAMPLE ST TEMP POWER POLE', '100', 'W', 'SAMPLE', 'St', null, null],
    ['100 W SAMPLE ST TEMPORARY POWER POLE', '100', 'W', 'SAMPLE', 'St', null, null],
    ['100 W TEMPLE ST TPP1', '100', 'W', 'TEMPLE', 'St', null, null],
    ['100 W SAMPLE ST TEMP #1', '100', 'W', 'SAMPLE', 'St', null, null],
    ['100 W SAMPLE ST NO. 4', '100', 'W', 'SAMPLE', 'St', null, '4'],
    ['100 --102 W SAMPLE ST', '100-102', 'W', 'SAMPLE', 'St', null, null],
    ["100 W SAMPLE'S DR", '100', 'W', 'SAMPLES', 'Dr', null, null],
    ['100 S BROADWAY BASEMENT', '100', 'S', 'BROADWAY', null, null, 'BASEMENT'],
    ['100 E SAMPLE E OAK AVE', '100', 'E', 'SAMPLE E OAK', 'Ave', null, null],
    ['100 E E ST', '100', 'E', null, 'St', null, null],
    ['100 N AVENUE 99', '100', 'N', 'AVENUE 99', null, null, null],
    ['100 S AVENUE OF THE STARS # 500', '100', 'S', 'AVENUE OF THE STARS', null, null, '500'],
    ['100 S CENTURY PARK EAST 1200', '100', 'S', 'CENTURY PARK', null, 'E', '1200'],
    ['100 S CENTURY PARK EAS', '100', 'S', 'CENTURY PARK', null, 'E', null],
    ['100 E 111 PL', '100', 'E', '111', 'Pl', null, null],
    ['100 #4 N SAMPLE PL', '100', 'N', 'SAMPLE', 'Pl', null, '4'],
    ['100 1-5 W SAMPLE AVE', '100', 'W', 'SAMPLE', 'Ave', null, '1-5'],
    ['100 N AVE 41', '100', 'N', 'AVENUE 41', null, null, null],
    ['100 N AVENUE 99 K', '100', 'N', 'AVENUE 99', null, null, 'K'],
    ['100 WEST BLVD', '100', null, 'WEST', 'Blvd', null, null],
    ['100 N SAMPLE AVE E', '100', 'N', 'SAMPLE', 'Ave', null, 'E'],
    ['100 SAMPLE WAY WEST', '100', null, 'SAMPLE', 'Way', 'W', null],
  ]) {
    const a = (await one({ primary_address: line })).address
    assert.deepEqual([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type,
      a.street_post_directional_text, a.unit_identifier], parts, line)
  }
  for (const line of ['', 'N SAMPLE AVE', '100 200', '100 - 102 N SAMPLE AVE', '100 N', '100 UNKNOWN STREET NAME', 'No Primary ADDRESS for: 1'])
    assert.equal((await one({ primary_address: line })).rejected, 'INVALID_PERMIT_ADDRESS', line)
})

test('the pages follow the count, a change during the download fails and a missing row too', async () => {
  const offsets = []
  await download((d, q) => /count/.test(q.$select) ? count(d === 'e67z-kt2n' ? 100001 : 1) :
    (offsets.push(d + ' ' + q.$offset), csv([])))
  assert.deepEqual(offsets.filter(o => o.startsWith('e67z')), ['e67z-kt2n 0', 'e67z-kt2n 50000', 'e67z-kt2n 100000'])
  let n = 0
  await assert.rejects(download((d, q) => /count/.test(q.$select) ? count(++n) : csv([])), /changed/)
  await assert.rejects(download((d, q) => /count/.test(q.$select) ? count(1, `2026-12-21T16:00:0${++n}.000Z`) : csv([])), /changed/)
  await assert.rejects(run([permit()], 2), /Expected 2 permits of e67z-kt2n, got 1/)
  await assert.rejects(run([permit(), permit()]), /not in order/)
})

test('the trade decides the type, a description only for work on an existing building', async () => {
  const type = async (permit_group, permit_type, work_desc) => (await one({ permit_group, permit_type, work_desc })).permit.improvement_type
  assert.equal(await type('Building', 'Bldg-Alter/Repair', 'Shower pan water proofing'), 'GeneralBuilding')
  assert.equal(await type('Building', 'Bldg-Alter/Repair', 'Reroof with shingles'), 'Roofing')
  assert.equal(await type('Building', 'Bldg-Alter/Repair', 'WINDOW CHANGE-OUT (SAME SIZE)'), 'ExteriorOpeningsAndFinishes')
  assert.equal(await type('Mechanical', 'HVAC', 'Disconnect units for roofing'), 'MechanicalHVAC')
  assert.equal(await type('Mechanical', 'Elevator', 'Replace elevator doors'), null)
  assert.equal(await type('Building', 'Bldg-Relocation', ''), 'StructureMove')
  assert.equal((await one({ work_desc: 'Rehabilitation below 10% of replacement cost' })).permit.improvement_action, null)
  assert.equal((await one({ work_desc: 'WATER HEATER CHANGE OUT' })).permit.improvement_action, 'Replacement')
})

test('work that is not done and materials that are removed are no facts', async () => {
  for (const [work_desc, type, action, roof] of [
    ['Add anchor bolts; no foundation replacement', 'GeneralBuilding', null],
    ['General rehabilitation. No alteration & no structural changes.', 'GeneralBuilding', null],
    ['Remodel only. No replacement of windows or doors.', 'GeneralBuilding', 'Alteration'],
    ['Non-structural repair', 'GeneralBuilding', 'Repair'],
    ['NO STRUCTURAL CHANGE REPLACE WINDOWS', 'ExteriorOpeningsAndFinishes', 'Replacement'],
    ['Interior remodel. NO DOOR OR WINDOW CHANGE OUT', 'GeneralBuilding', 'Alteration'],
    ['WITHOUT PERMIT FOR RE-ROOFING', 'Roofing', 'Replacement'],
    ['Install line for fireplace and doors', 'GeneralBuilding', null],
    ['INSTALL COMPOSITION SHINGLES OVER EXISTING 2 LAYERS OF COMPOSITION SHINGLES', 'GeneralBuilding', null, 'Composition'],
    ['New sign for auto repair shop', 'GeneralBuilding', null],
    ['Remodel (E) repair garage', 'GeneralBuilding', 'Alteration'],
    ['REPAIR GARAGE PER ORDER', 'GeneralBuilding', 'Repair'],
    ['New window, repair garage', 'GeneralBuilding', 'Repair'],
    ['Permit to repair garage roof', 'GeneralBuilding', 'Repair'],
    ['Repair stairs', 'GeneralBuilding', 'Repair'],
    ['Replace interior doors only.', 'GeneralBuilding', 'Replacement'],
    ['Windows (12) change-out (same size)', 'ExteriorOpeningsAndFinishes', 'Replacement'],
    ['T/O (E) ROOF, INSTALL 30 YEAR COMPOSITION SHINGLES', 'GeneralBuilding', null, 'Composition'],
    ['Re-roof. Remove composition shingles and install metal roof.', 'Roofing', 'Replacement'],
  ]) {
    const r = await one({ work_desc })
    assert.deepEqual([r.permit.improvement_type, r.permit.improvement_action, r.structure?.roof_material_type],
      [type, action, roof], work_desc)
  }
})

const read = path => readFileSync(new URL(`../states/CA/Los_Angeles/${path}/handler.js`, import.meta.url), 'utf8')
test('the list and the pages use the same transform, and all pages the same download', () => {
  const code = trade => read(`sources/${trade}_permit_pages/prepare`).replace(/const datasets = \[[^;]*;/, '').replace(/^\/\/ \w+/, '')
  for (const trade of Object.keys(trades)) {
    assert.equal(read(`transforms/${trade}_permit_rows`), read('transforms/permits'))
    assert.equal(code(trade), code('building'))
  }
})

test('a missing dataset fails', async () => {
  const captures = (await download(pages([permit()]))).filter(c => !c.name.startsWith('pi9x'))
  await assert.rejects(assemble({ sources: { building_permit_pages: [{ captures }] }, tools: { readText: c => c.text }, emit: async () => {} }), /three permit datasets/)
})

// Both producers publish the same permit numbers, so no issue date may belong to both.
test('the date list and the pages never return the same permit, and together they have every permit', async () => {
  const inside = (where, date) => where.match(/issue_date [<>]=? '[^']+'/g).every(c => {
    const [, op, value] = /([<>]=?) '([^']+)'/.exec(c)
    const [a, b] = [date + 'T00:00:00', value.padEnd(19, 'T00:00:00')]
    return op === '<' ? a < b : op === '>' ? a > b : op === '>=' ? a >= b : a <= b
  })
  const listed = async date => {
    const found = []
    await list.list({ from: date, to: date, tools: { http: { get: async url => {
      if (inside(new URL(url).searchParams.get('$where'), date)) found.push(/resource\/(.{9})/.exec(url)[1])
      return { status: 200, json: () => [] }
    } } } })
    return found
  }
  const dates = ['1995-06-01', '2009-12-31', '2010-01-01', '2018-12-31', '2019-01-01', '2019-12-31', '2020-01-01', '2024-01-23', '2024-01-24',
    '2026-12-11', '2026-12-12', '2027-03-01']
  for (const [trade, datasets] of Object.entries(trades)) {
    const windows = {}
    await download((d, q) => { windows[d] = q.$where; return count(1) }, trade)
    assert.deepEqual(Object.keys(windows), datasets)
    for (const date of dates) {
      const dataset = datasets[date < '2010' ? 0 : date < '2020' ? 1 : 2]
      // Of the other two, the city's own dates leave nothing on this day.
      const paged = inside(windows[dataset], date) ? [dataset] : []
      assert.deepEqual([...paged, ...(await listed(date)).filter(d => datasets.includes(d))], [dataset], date)
    }
  }
  // New permits of every trade come from the list.
  assert.deepEqual(await listed('2026-12-12'), ['pi9x-tg5x', 'ysqd-apz7', '67is-svtd'])
  assert.deepEqual(await listed('2026-12-11'), [])
})

test('the list returns a permit of a period once, also when the interval crosses a period', async () => {
  const rows = { 'dyxf-7hc4': '2019-12-31', 'pi9x-tg5x': '2020-01-01' }
  const found = await list.list({ from: '2019-12-31', to: '2020-01-01', tools: { http: { get: async url => ({ status: 200, json: () => {
    const d = /resource\/(.{9})/.exec(url)[1]
    return [{ permit_nbr: '00000-00000-0000' + (d === 'dyxf-7hc4' ? 1 : 2), issue_date: rows[d] + 'T00:00:00.000' }]
  } }) } } })
  assert.deepEqual(found.map(r => [r.dataset, r.issue_date]).sort(), Object.entries(rows).sort())
})
