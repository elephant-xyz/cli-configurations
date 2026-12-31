import test from 'node:test'
import assert from 'node:assert/strict'
import { list, fetch } from '../states/FL/Lake/sources/clermont_permits/prepare/handler.js'
import { assemble } from '../states/FL/Lake/assemblers/clermont_permits/handler.js'
import { handler } from '../states/FL/Lake/transforms/clermont_permit/handler.js'

const site = 'https://etrakit.clermontfl.org/eTRAKiT3/Search/permit.aspx'
const roll = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query'

function page(values = {}) {
  const v = {
    number: '26-0001', subtype: '', description: 'Shingle re-roof', type: 'ROOF/REROOF', status: 'FINALED', applied: '6/1/2026 7:51:46 AM', issued: '6/2/2026', finaled: '6/30/2026',
    address: '3420 SHALLOW CV CLERMONT FL 34', place: 'CLERMONT, FL, 34711', parcel: '3800001', contractor: 'SAMPLE ROOFING- CCC1234567', ...values,
  }
  const label = (id, text) => `<span id="cplMain_ctl09_lbl${id}" class="x">${text}</span>`
  return `<a href="parcel.aspx">Search Property</a><span id="cplMain_lblPermitNo">${v.number}</span>` + label('PermitType', v.type) + label('PermitSubtype', v.subtype) + label('PermitDesc', v.description) +
    label('PermitStatus', v.status) + label('PermitAppliedDate', v.applied) + label('PermitIssuedDate', v.issued) +
    label('PermitFinaledDate', v.finaled) + `<a id="cplMain_ctl10_hlSiteAddress" title="Map">${v.address}</a>` + label('SiteCityStateZip', v.place) +
    (v.parcel ? `<a title="Go" href="parcel.aspx?activityNo=1">${v.parcel}</a>` : '') +
    `<tr><td>OWNER</td><td>PAT PRIVATE</td><td>555-0100</td></tr><tr><td>CONTRACTOR</td><td>${v.contractor}</td><td>555-0101</td></tr><div id="cplMain_RadPageViewFees">`
}
const csv = rows => '\ufeff"PERMIT_NO","ISSUED","Permit Type","AK NUMBER","SITE_ADDR"\r\n' +
  rows.map(([number, issued, parcel = '']) => `"${number}","${issued}","FENCE","${parcel}","1 A ST"\r\n`).join('')

/** The site with these permits, [number, issue date, parcel]. Its search and export give 100 rows at most, like the real one. */
function tools(permits, { count, lost, pages = {} } = {}) {
  const saved = {}
  let last
  const load = html => selector => {
    if (selector === 'input[type=hidden]') return { get: () => ['__VIEWSTATE'] }
    if (selector === '__VIEWSTATE') return { attr: () => selector }
    if (selector === '#cplMain_lblPermitNo') return { text: () => /lblPermitNo">([^<]*)/.exec(html)?.[1] ?? '' }
    return { length: Number(selector.startsWith('a[') ? html.includes('href="parcel.aspx?') : html.includes('_lblPermitType"')) }
  }
  return {
    saved, cheerio: { load }, capture: { save: async (name, response) => { saved[name] = response.request?.body ?? '' } },
    http: { request: async ({ method, body, multiValueQueryString: query }) => {
      const answer = text => ({ status: 200, text: () => text })
      if (method === 'GET') return answer(query ? pages[query.activityNo[0]] ?? '' : '')
      const form = Object.fromEntries(body.split('&').map(pair => pair.split('=').map(decodeURIComponent)))
      if (form['ctl00$cplMain$btnExportToExcel']) return { request: { body }, ...answer(csv(last.filter(([number]) => number !== lost))) }
      const [by, how, value] = ['ddSearchBy', 'ddSearchOper', 'txtSearchString'].map(name => form['ctl00$cplMain$' + name])
      last = permits.filter(([number, issued]) => by === 'Permit_Main.ISSUED' ? issued === value
        : how === 'AT LEAST' ? number >= value : number === value).sort().slice(0, 100)
      return answer(last.length ? `page 1 of ${count ?? Math.ceil(last.length / 20)}` +
        last.slice(0, 20).map(([number], i) => `<tr class="${i % 2 ? 'rgAltRow' : 'rgRow'}" id="${i}">\n<td>${number}</td><td>`).join('') : 'There were no results to match your search.')
    } },
  }
}

test('Clermont: the permits of every day are listed', async () => {
  const site = tools([['26-0001', '06/01/2026'], ['26-0002', '06/03/2026'], ['26-0003', '06/04/2026']])
  assert.deepEqual(await list({ from: '2026-06-01', to: '2026-06-03', tools: site }),
    [{ request_identifier: '26-0001' }, { request_identifier: '26-0002' }])
})

test('Clermont: a day with more permits than a search shows is listed in full', async () => {
  const day = Array.from({ length: 250 }, (_, i) => [String(200800500 + i * 2), '03/28/2008'])
  const others = Array.from({ length: 150 }, (_, i) => [String(200800501 + i * 20), '04/01/2008'])
  const found = await list({ from: '2008-03-28', to: '2008-03-28', tools: tools([...day, ...others]) })
  assert.deepEqual(found.map(row => row.request_identifier), day.map(([number]) => number))
})

test('Clermont: an export that differs from the page fails', async () => {
  await assert.rejects(list({ from: '2026-06-01', to: '2026-06-01', tools: tools([['26-0001', '06/01/2026']], { count: 2 }) }), /differs/)
  await assert.rejects(list({ from: '2026-06-01', to: '2026-06-01',
    tools: tools([['26-0001', '06/01/2026'], ['26-0002', '06/01/2026']], { lost: '26-0001' }) }), /differs/)
})

test('Clermont: a permit without a link to its parcel is searched for too', async () => {
  const pages = { '26-0001': page(), 200800501: page({ number: '200800501', parcel: '' }), '26-0009': page().replace('_lblPermitType', '') }
  const run = async number => {
    const site = tools([['200800501', '03/28/2008', '282226000400001900']], { pages })
    await fetch({ input: { request_identifier: number }, tools: site })
    return site.saved
  }
  assert.deepEqual(await run('26-0001'), { permit: '' })
  const { search } = await run('200800501')
  assert.match(search, /txtSearchString=200800501&/)
  // It has 320 KB on the real site.
  assert.doesNotMatch(search, /VIEWSTATE/)
  await assert.rejects(run('26-0009'), /did not return/)
  await assert.rejects(run('26-0002'), /did not return/)
})

async function records(...permits) {
  const found = []
  await assemble({
    sources: {
      clermont_permits: permits.map(captures => ({ captures })),
      gis_pages: [{ captures: [{ name: 'count', text: '' }, { name: 'page-000001', text: JSON.stringify({
        features: [{ attributes: { ALT_KEY: '3800001', PARCEL_ID: '28-22-26-0004-000-01900' } }] }) }] }],
    },
    tools: { readText: capture => capture.text }, emit: async record => { found.push(record) },
  })
  return found
}

async function run(values, search) {
  const [{ record_key: number, captures }] = await records([{ name: 'permit', text: page(values) }, ...(search ? [{ name: 'search', text: search }] : [])])
  const files = {}
  const requests = {
    permit: { method: 'GET', url: site, multiValueQueryString: { activityNo: [number] } },
    parcel: search ? { method: 'POST', url: site, body: 'txtSearchString=1' } : { method: 'GET', url: roll },
  }
  const result = await handler({
    input: {
      captures: { captures: captures.map(({ name }) => ({ name, request: requests[name] })) },
      capture_documents: { permit: 'one', parcel: 'two' },
    },
    readCapture: async name => JSON.stringify(captures.find(c => c.name === name).json),
    writeJson: async (name, data) => { files[name] = data }, writeRelationship: async () => {}, map: () => {}, reject: reason => ({ reason }),
  })
  return { files, reason: result?.reason, captures }
}

test('Clermont: a record has the permit, its parcel and the company', async () => {
  const { files, captures } = await run()
  assert.doesNotMatch(JSON.stringify(captures.map(c => c.json)), /PAT|555/)
  assert.equal(files.parcel.parcel_identifier, '282226000400001900')
  assert.equal(files.company.name, 'SAMPLE ROOFING')
  const { permit_number, application_received_date, permit_issue_date, completion_date, ...improvement } = files.property_improvement
  assert.deepEqual([permit_number, application_received_date, permit_issue_date, completion_date],
    ['26-0001', '2026-06-01', '2026-06-02', '2026-06-30'])
  assert.deepEqual(improvement, {
    improvement_type: 'Roofing', improvement_status: 'Completed', improvement_action: 'Replacement', contractor_type: null })
  assert.equal((await run({ contractor: 'PAT PRIVATE' })).files.company, undefined)
  assert.equal((await run({ contractor: 'SAMPLE HOMES (PAT)' })).files.company.name, 'SAMPLE HOMES')
})

test('Clermont: the parcel number comes from the search when the page has none', async () => {
  const { files } = await run({ number: '200800501', parcel: '' }, csv([['200800501', '03/28/2008', '282226000400001800']]))
  assert.equal(files.parcel.parcel_identifier, '282226000400001800')
  assert.equal(files.parcel_request.body, 'txtSearchString=1')
  assert.equal((await run({ parcel: '' }, csv([['26-0001', '06/02/2026']]))).reason, 'NO_PARCEL_IDENTIFIER')
  assert.equal((await run({ parcel: '3999999' })).reason, 'NO_PARCEL_IDENTIFIER')
  await assert.rejects(run({}, csv([['26-0002', '06/02/2026']])), /another permit/)
})

test('Clermont: unknown words and contradictory dates state nothing', async () => {
  const { files: { property_improvement: odd } } = await run({ type: 'SIGNS', status: 'EXPIRED', applied: '6/3/2026' })
  assert.deepEqual([odd.improvement_type, odd.improvement_status, odd.completion_date, odd.application_received_date], [null, null, null, null])
})

test('Clermont: no kind of work is stated that the type does not prove', async () => {
  const kind = async values => {
    const { improvement_type: type, improvement_action: action } = (await run(values)).files.property_improvement
    return [type, action]
  }
  assert.deepEqual(await kind({ description: 'ROOF REPAIR 11 SQ' }), ['Roofing', null])
  assert.deepEqual(await kind({ type: 'RESIDENTIAL POOL', description: 'POOL REMODEL' }), ['PoolSpaInstallation', null])
  assert.deepEqual(await kind({ type: 'FUEL TANKS', description: 'REMOVE 2 TANKS' }), [null, null])
  assert.deepEqual(await kind({ type: 'ALARMS', subtype: 'FIRE' }), ['FireProtectionSystem', null])
  assert.deepEqual(await kind({ type: 'ALARMS', subtype: 'FIRE/BURGLAR' }), [null, null])
})

test('Clermont: site addresses', async () => {
  const cases = [
    ['3420 SHALLOW CV CLERMONT FL 34', 'CLERMONT, FL, 34711', ['3420', null, 'SHALLOW', 'Cv', null, 'CLERMONT', '34711']],
    ['2750 HARTWOOD MARSH RD CLERMON', '', ['2750', null, 'HARTWOOD MARSH', 'Rd', null, null, null]],
    ['4214 HAMMERSMITH DR, CLERMONT', '', ['4214', null, 'HAMMERSMITH', 'Dr', null, 'CLERMONT', null]],
    ['756 WEST MONTROSE ST', 'FL, 34714', ['756', 'W', 'MONTROSE', 'St', null, null, '34714']],
    ['600 RIVER BIRCH CT BLDG 500 UNIT 525', 'CLERMONT, 34711', ['600', null, 'RIVER BIRCH', 'Ct', '525', 'CLERMONT', '34711']],
    ['600 RIVER BIRCH CT UNIT 525 BLDG 5', '', ['600', null, 'RIVER BIRCH', 'Ct', '525', null, null]],
    ['2609 S US HIGHWAY 27 SUITE 101 & 102', '', ['2609', 'S', 'US HIGHWAY 27', null, null, null, null]],
    ['4383 S US HWY 27 BAY C-18', '', ['4383', 'S', 'US HWY 27', null, 'C-18', null, null]],
    ['1511 BAY VISTA DR', '', ['1511', null, 'BAY VISTA', 'Dr', null, null, null]],
    ['0 UNASSIGNED', 'CLERMONT, FL, 34711', [null, null, null, null, null, 'CLERMONT', '34711']],
    ['CLERMONT FL 34711', '', [null, null, null, null, null, 'CLERMONT', null]],
    ['791 LAKE AVE UNIT 1', '', ['791', null, 'LAKE', 'Ave', '1', null, null]],
    ['1120 E HWY 50', '', ['1120', 'E', 'HWY 50', null, null, null, null]],
    ['1401 W 50 HWY 118', '', ['1401', 'W', '50', 'Hwy', '118', null, null]],
    ['2443 HWY 27 A', '', ['2443', null, 'HWY 27', null, 'A', null, null]],
    ['2561 STATE ROAD 50', '', ['2561', null, 'STATE ROAD 50', null, null, null, null]],
    ['1200 DISSTON AV 100', '', ['1200', null, 'DISSTON', 'Ave', '100', null, null]],
    ['17409 CR 455 112', '', ['17409', null, 'CR 455', null, '112', null, null]],
    ['1330 STATE ROAD 50 112', '', ['1330', null, 'STATE ROAD 50', null, '112', null, null]],
    // East or the unit E
    ['3201 SONESTA CT E', '', ['3201', null, 'SONESTA', 'Ct', null, null, null]],
    ['599 MINNEHAHA AVE EAST', '', ['599', null, 'MINNEHAHA', 'Ave', null, null, null]],
    ['238 CHESTNUT ST A & B', '', ['238', null, 'CHESTNUT', 'St', null, null, null]],
    ['16 HIGHWAY 50 F & G', '', ['16', null, 'HIGHWAY 50', null, null, null, null]],
    ['NW CORNER OF STATE ROAD 50 & 5', '', [null, null, null, null, null, null, null]],
    ['639 8TH ST SUITES 10 & 11', '', ['639', null, '8TH', 'St', null, null, null]],
    ['2901 SR 50 0', '', ['2901', null, 'SR 50', null, null, null, null]],
    ['BACK SIDE OF AIBONITO CIRCLE', '', [null, null, null, null, null, null, null]],
    ['1600 S US HWY 27 BUILDING 9', '', ['1600', 'S', 'US HWY 27', null, '9', null, null]],
    ['2200 E HWY 50 B1', '', ['2200', 'E', 'HWY 50', null, 'B1', null, null]],
    ['2757 CITRUS TOWER BLVD 2ND FLOOR', '', ['2757', null, 'CITRUS TOWER', 'Blvd', null, null, null]],
    ['1200 OAKLEY SEAVER DR 102-104', '', ['1200', null, 'OAKLEY SEAVER', 'Dr', null, null, null]],
    ['304 LAUREL COVE CT', '', ['304', null, 'LAUREL COVE', 'Ct', null, null, null]],
    ['535 533 WEST AVE', '', [null, null, null, null, null, null, null]],
    ['147 SUNNYSIDE 153 DR', '', [null, null, null, null, null, null, null]],
    ['RIGHT-OF-WAY ADDRESS', '', [null, null, null, null, null, null, null]],
    ['951 EAST AVE', '', ['951', null, 'EAST', 'Ave', null, null, null]],
    ['BEHIND AMPHITHEATER AT 3RD ST', 'CLERMONT, FL, 34711', [null, null, null, null, null, 'CLERMONT', '34711']],
    ['11449 WISHING WELL LN', 'UNINCORPORATED CLERMONT, 34711', ['11449', null, 'WISHING WELL', 'Ln', null, 'CLERMONT', '34711']],
  ]
  for (const [address, place, expected] of cases) {
    const { files: { address: a } } = await run({ address, place })
    assert.deepEqual([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier,
      a.city_name, a.postal_code], expected, address)
  }
})
