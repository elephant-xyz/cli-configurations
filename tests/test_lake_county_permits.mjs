import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fetch } from '../states/FL/Lake/sources/county_permits/prepare/handler.js'
import { parse, assemble } from '../states/FL/Lake/assemblers/county_permits/handler.js'
import { handler } from '../states/FL/Lake/transforms/county_permit/handler.js'

const page = 'https://c.lakecountyfl.gov/offices/building_services/permit_activity_reports/permits_issued_by_type.aspx'
const columns = readFileSync(new URL('../states/FL/Lake/assemblers/county_permits/handler.js', import.meta.url), 'utf8')
  .match(/const header = ([\s\S]*?)\nconst/)[1].replace(/[^A-Z0-9_,]/g, '')
const sample = {
  PERMIT_NBR: '2015070001', TYPE: 'RFR', STATUS: 'COED', APPL_DATE: '7/1/2015 12:00:00 AM', ISSD_DATE: '7/2/2015 3:33:30 PM',
  FINL_DATE: '8/3/2015 12:00:00 AM', JOB_DESC: 'REROOF CALL 352-555-0100', APPL_TYPE: 'CN', APPL_NAME: 'PAT SAMPLE', PHONE: '3525550100',
  NAME: 'PAT SAMPLE', DBA: 'SAMPLE ROOFING INC', ADDR: '15705  ACORN CR  ', FOLIO_NBR: '01-17-28-0100-000-00300', ALT_KEY: '1234567',
  SECTION: '01', JOB_VALUE: '1852.00',
}
const csv = (...rows) => [columns, ...rows.map(r => columns.split(',').map(c => {
  const v = { ...sample, ...r }[c] ?? ''
  return v.includes(',') ? '"' + v.replaceAll('"', '\\"') + '"' : v
}).join(','))].join('\r\n') + '\r\n'

async function download({ count = n => n, rows = 2, status = 200 } = {}) {
  const posts = []
  const saved = {}
  const response = (text, code = 200) => ({ status: code, text: () => text })
  // Enough of cheerio for this form
  const load = html => selector => selector[0] === '#'
    ? { text: () => html.match(/id="lblNumResults">([^<]*)/)?.[1] ?? '' }
    : typeof selector === 'string'
      ? { get: () => [...html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map(m => ({ name: m[1], value: m[2] })) }
      : { attr: name => selector[name] }
  await fetch({
    input: {}, tools: {
      cheerio: { load },
      capture: { save: async (name, r) => { saved[name] = r.text() } },
      http: { request: async ({ method, body }) => {
        if (method === 'GET') return response('<input type="hidden" name="__VIEWSTATE" value="a/b+c=">', status)
        const form = Object.fromEntries(new URLSearchParams(body))
        posts.push(form)
        return response(form.btnSearch
          ? `<input type="hidden" name="__VIEWSTATE" value="results"><span id="lblNumResults">${count(rows).toLocaleString('en-US')}</span>`
          : csv(...Array(rows).fill({})))
      } },
    },
  })
  return { posts, saved }
}

test('Lake County permits: every application year is exported from its own search', async () => {
  const { posts, saved } = await download()
  const last = new Date().getUTCFullYear()
  assert.deepEqual(Object.keys(saved), Array.from({ length: last - 1995 }, (_, i) => 'permits-' + (1996 + i)))
  assert.deepEqual([posts[0].txtStartDate, posts[0].txtEndDate, posts[0].rblSearchBy], ['01/01/1900', '01/01/1997', 'Application Date'])
  assert.deepEqual([posts.at(-1).txtStartDate, posts.at(-1).txtEndDate], ['01/01/' + last, '01/01/' + (last + 1)])
  assert.equal(posts[0].__VIEWSTATE, 'a/b+c=')
  assert.equal(posts[1].__VIEWSTATE, 'results')
  assert.equal(posts[1].__EVENTTARGET, 'lbExcelExport')
})

test('Lake County permits: a file that differs from the count of the site fails', async () => {
  await assert.rejects(download({ count: n => n + 1200, rows: 3 }), /counts 1203 permits, its file has 3/)
  await assert.rejects(download({ count: () => '' }), /Missing result count/)
  await assert.rejects(download({ status: 403 }), /HTTP 403/)
})

async function split(files) {
  const out = []
  await assemble({
    sources: { county_permits: [{ captures: Object.entries(files).map(([name, text]) => ({ name, text })) }] },
    tools: { openLines: ({ text }) => text.split('\r\n').slice(0, -1).map((text, i) => ({ text, line: i + 1 })) },
    emit: async record => { out.push(record) },
  })
  return out
}

test('Lake County permits: a record has the permit but no private person', async () => {
  const [first, second] = await split({ 'permits-2015': csv({}, { PERMIT_NBR: '2015070002', DBA: 'SAMPLE PAT/INDIVIDUAL' }) })
  assert.equal(first.record_key, '2015070001')
  assert.equal(first.captures[0].provenance.line, 2)
  assert.equal(first.captures[0].json.DBA, 'SAMPLE ROOFING INC')
  assert.equal(second.captures[0].json.DBA, null)
  assert.doesNotMatch(JSON.stringify([first.captures[0].json, second.captures[0].json]), /PAT|0100"|555/)
})

test('Lake County permits: the test entries of the county are left out', async () => {
  const jobs = ['TEST', '***TEST*** SFR', 'Sample permit - test', 'RE-ROOF OF ANY STRUCTURE***SAMPLE PERMIT', 'testing', 'TEMP POWER FOR TESTING', 'INSTALL CELL COMMUNICATOR AND TEST SYSTEM']
  const found = await split({ 'permits-2015': csv(...jobs.map((JOB_DESC, i) => ({ JOB_DESC, PERMIT_NBR: String(i + 1) }))) })
  assert.deepEqual(found.map(r => r.record_key), ['6', '7'])
  assert.deepEqual(await split({ 'permits-2015': csv({ FCC_DESC: 'NON-PERMIT' }) }), [])
})

test('Lake County permits: the review of a master plan is marked', async () => {
  const rows = [{ FCC_DESC: 'MASTER PLAN REVIEW' }, { JOB_DESC: 'POOL MASTER PLAN' }, { JOB_DESC: 'MOVE HOME ON MASTER PLAN' }]
  const found = await split({ 'permits-2015': csv(...rows.map((row, i) => ({ ...row, PERMIT_NBR: String(i + 1) }))) })
  assert.deepEqual(found.map(r => r.captures[0].json.MASTER_PLAN), [true, true, false])
})

test('Lake County permits: a permit of January 1 comes from the file of its own year', async () => {
  const day = { PERMIT_NBR: '7', APPL_DATE: '1/1/2016 12:00:00 AM' }
  const found = await split({ 'permits-2015': csv({}, day), 'permits-2016': csv(day) })
  assert.deepEqual(found.map(r => [r.record_key, r.captures[0].provenance.from.name]), [['2015070001', 'permits-2015'], ['7', 'permits-2016']])
  const old = await split({ 'permits-1996': csv({ APPL_DATE: '12/6/1995 12:00:00 AM' }) })
  assert.equal(old.length, 1)
})

test('Lake County permits: the odd quoting of the file is read, other layouts fail', async () => {
  const line = values => csv(values).split('\r\n')[1]
  assert.equal(parse(line({ JOB_DESC: 'A 5" PIPE, 12\\' })).JOB_DESC, 'A 5" PIPE, 12\\')
  assert.equal(parse(line({ JOB_DESC: 'A 5" PIPE' })).JOB_DESC, 'A 5" PIPE')
  await assert.rejects(split({ 'permits-2015': csv({}).replace('FOLIO_NBR', 'FOLIO') }), /columns/)
  await assert.rejects(split({ 'permits-2015': csv({}).replace(',1852.00', '') }), /Unreadable permit/)
})

async function run(values = {}, request = {}) {
  const [{ captures: [{ json }] }] = await split({ 'permits-2026': csv(values) })
  const files = {}
  const links = []
  const result = await handler({
    input: {
      captures: { captures: [{ name: 'permit', request: {
        method: 'POST', url: page, multiValueQueryString: { mylakefl: ['true'] },
        body: '__VIEWSTATE=secret&listPermitType=All&__EVENTTARGET=lbExcelExport&__EVENTARGUMENT=', ...request,
      } }] },
      capture_documents: { permit: 'document' },
    },
    readCapture: async () => JSON.stringify(json),
    writeJson: async (name, data) => { files[name] = data },
    writeRelationship: async ({ type, from, to }) => { links.push([type, from, to].join(' ')) },
    map: () => {},
    reject: reason => ({ reason }),
  })
  return { ...result, files, links }
}

test('Lake County permit: dates, kind of work, status and contractor', async () => {
  const { files, links } = await run()
  assert.equal(files.parcel.parcel_identifier, '011728010000000300')
  assert.deepEqual(files.property_improvement, {
    permit_number: '2015070001', application_received_date: '2015-07-01', permit_issue_date: '2015-07-02', completion_date: '2015-08-03',
    improvement_type: 'Roofing', improvement_status: 'Completed', improvement_action: 'Replacement', contractor_type: null, is_owner_builder: null,
  })
  assert.equal(files.source_http_request.body, 'listPermitType=All&__EVENTTARGET=lbExcelExport')
  assert.ok(links.includes('property_improvement_has_contractor property_improvement company'))
  assert.equal(links.length, 5)
})

test('Lake County permit: owners, permits never issued and unknown codes', async () => {
  const owner = await run({ APPL_TYPE: 'OW', DBA: '' })
  assert.equal(owner.files.property_improvement.is_owner_builder, true)
  assert.equal(owner.files.company, undefined)
  for (const DBA of ['SAMPLE ROOFING INC', 'PAT SAMPLE']) {
    const hired = await run({ APPL_TYPE: 'OW', DBA })
    assert.equal(hired.files.property_improvement.is_owner_builder, null)
    assert.equal(hired.files.company?.name, DBA.endsWith('INC') ? DBA : undefined)
  }
  const { files } = await run({ TYPE: 'ZPS', STATUS: 'EXPIRED', ISSD_DATE: '', DBA: '' })
  assert.deepEqual([files.property_improvement.permit_issue_date, files.property_improvement.completion_date,
    files.property_improvement.improvement_type, files.property_improvement.improvement_status], [null, null, null, null])
  const plan = (await run({ TYPE: 'SF', FCC_DESC: 'MASTER PLAN REVIEW' })).files.property_improvement
  assert.deepEqual([plan.improvement_type, plan.improvement_action], [null, null])
  const odd = await run({ FINL_DATE: '6/3/2015 12:00:00 AM' })
  assert.equal(odd.files.property_improvement.completion_date, null)
  const early = await run({ ISSD_DATE: '6/3/2015 12:00:00 AM' })
  assert.equal(early.files.property_improvement.application_received_date, null)
  assert.equal(early.files.property_improvement.permit_issue_date, '2015-06-03')
  assert.equal((await run({ ADDR: '12345  TEST RD  ' })).reason, 'TEST_PERMIT')
})

test('Lake County permit: parcel numbers', async () => {
  const id = async (FOLIO_NBR, SECTION) => { const r = await run({ FOLIO_NBR, SECTION }); return r.reason ?? r.files.parcel.parcel_identifier }
  assert.equal(await id('4-23-26-0100-000-00300', '04'), '042326010000000300')
  assert.equal(await id('4-23-26-0100-000-00300', '14'), 'INVALID_PARCEL_IDENTIFIER')
  assert.equal(await id('042326010000000300', ''), '042326010000000300')
  assert.equal(await id('', ''), 'INVALID_PARCEL_IDENTIFIER')
  assert.equal(await id('11-00-00-0100-000-00300', '11'), 'INVALID_PARCEL_IDENTIFIER')
  assert.equal((await run({}, { method: 'GET' })).reason, 'INVALID_PERMIT_REQUEST')
})

test('Lake County permit: site addresses', async () => {
  const cases = {
    '15705  ACORN CR  ': ['15705', null, 'ACORN', 'Cir', null, null],
    '847  EIGHTH  ST  ': ['847', null, 'EIGHTH', 'St', null, null],
    '41521 N EMERALDA ISLAND RD  ': ['41521', 'N', 'EMERALDA ISLAND', 'Rd', null, null],
    '16250  CR 448    ': ['16250', null, 'CR 448', null, null, null],
    '1525  US HWY  27    B': ['1525', null, 'US HWY 27', null, null, 'B'],
    '1525  US HWY 27    ': ['1525', null, 'US HWY 27', null, null, null],
    '799 E 50 HY  ': ['799', 'E', '50', 'Hwy', null, null],
    '4845  CAPE HATTERAS  DR  199': ['4845', null, 'CAPE HATTERAS', 'Dr', null, '199'],
    '77  LONGSPINE TR  77': ['77', null, 'LONGSPINE TR', null, null, null],
    '2934  GRIFFIN VIEW DR  LOT 118': ['2934', null, 'GRIFFIN VIEW', 'Dr', null, '118'],
    '20005  US HIGHWAY 27 LOT 153    153': ['20005', null, 'US HIGHWAY 27', null, null, '153'],
    '20005  US HWY 27 N.  LOT 7    7': ['20005', null, 'US HWY 27', null, 'N', '7'],
    '2453  CYPRESS LOT 246 ST  LOT 246': ['2453', null, 'CYPRESS', 'St', null, '246'],
    '28229  C.R. 33 LOT 329-C    329C': ['28229', null, 'CR 33', null, null, '329C'],
    '10301  US HWY 27 (ORANGEGROVE) UNIT 3    2': ['10301', null, 'US HWY 27', null, null, null],
    '10401  US HWY. 441 SUITE 116    ': ['10401', null, 'US HWY 441', null, null, '116'],
    '5028  PLANTATION BV  CLUBHOUSE': ['5028', null, 'PLANTATION', 'Blvd', null, null],
    '36546  JEAN (EUSTIS) DR  ': ['36546', null, 'JEAN', 'Dr', null, null],
    '40017  GRAY S AIRPORT RD  ': ['40017', null, 'GRAYS AIRPORT', 'Rd', null, null],
    '3320  CALLERTON RD N ': ['3320', null, 'CALLERTON', 'Rd', 'N', null],
    '  PGA DR  ': [null, null, 'PGA', 'Dr', null, null],
    '0  RIGHT OF WAY AV  ROW': [null, null, null, null, null, null],
    '  SEE PERMITS    ': [null, null, null, null, null, null],
    '18720  TRIPLE E RD  ': [null, null, null, null, null, null],
    '      ': [null, null, null, null, null, null],
  }
  for (const [text, expected] of Object.entries(cases)) {
    const { address: a } = (await run({ ADDR: text })).files
    assert.deepEqual([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type,
      a.street_post_directional_text, a.unit_identifier], expected, text)
  }
})
