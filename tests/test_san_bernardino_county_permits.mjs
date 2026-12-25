import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const county = 'CA/San_Bernardino'
const { list, fetch } = await import(`../states/${county}/sources/county_permits/prepare/handler.js`)
const { assemble } = await import(`../states/${county}/assemblers/county_permits/handler.js`)
const site = 'https://ezpermits.sbcounty.gov/SBC/Cap/'

// The site, with pages of two records. A page is an object here, and load knows the few selectors the handler asks for.
const node = (values = {}, inside = {}) => ({
  length: 1, text: () => values.text ?? '', attr: name => values[name], closest: () => ({ find: name => inside[name] ?? { length: 0, text: () => '' } }),
})
function load(text) {
  const page = JSON.parse(text)
  const label = name => '[id$="_lbl' + name + '"]'
  const found = {
    'input[type="hidden"][name]': [node({ name: '__VIEWSTATE', value: 'state' })],
    'input[id="RecordId"]': (page.rows ?? []).map(({ key, number, type, day, link }) => node({ value: key }, {
      [label('UpdatedTime')]: node({ text: day }), [label('Type')]: node({ text: type }),
      ...(link === false ? { [label('PermitNumber')]: node({ text: number }) }
        : { 'a[id$="_hlPermitNumber"]': node(), [label('PermitNumber1')]: node({ text: number }) }),
    })),
    a: page.next ? [node({ text: ' Next > ', href: "javascript:__doPostBack('pager','" + page.next + "')" })] : [],
  }
  const $ = selector => typeof selector !== 'string' ? selector ?? node()
    : selector.startsWith('#') ? node({ text: page[selector.slice(-6)] }) : { get: () => found[selector] }
  $.text = () => page.text ?? ''
  return $
}
function tools(records, { total = {}, dates = '<table>' } = {}) {
  const saved = []
  const head = key => ({ Number: records.find(r => r.key === key).number, itType: records.find(r => r.key === key).type })
  const answer = (page, status = 200, headers) => ({ status, headers, text: () => JSON.stringify(page), json: () => page })
  return {
    saved, cheerio: { load }, capture: { save: async (name, response) => { saved.push([name, response.json()]) } },
    http: { request: async ({ method, url, body }) => {
      if (url.endsWith('/GetProcessingData')) return answer({ d: dates })
      if (method === 'GET') return answer(url.includes('capID1') ? head(/capID1=(\w+)&capID2=(\w+)&capID3=(\w+)&/.exec(url).slice(1).join('-')) : {})
      const form = Object.fromEntries(body.split('&').map(pair => pair.split('=').map(decodeURIComponent)))
      assert.equal(form.__VIEWSTATE, 'state')
      const day = form['ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate']
      const rows = records.filter(record => record.day === day)
      if (!rows.length) return answer({ text: 'Your search returned no results. Please modify' })
      if (rows.length === 1) return answer({}, 302, { location: '/SBC/Cap/CapDetail.aspx?Module=Building&capID1=' + rows[0].key.replace('-', '&capID2=').replace('-', '&capID3=') + '&agencyCode=SBC' })
      const at = Number(form.__EVENTARGUMENT)
      return answer({ rows: rows.slice(at, at + 2), next: at + 2 < rows.length ? String(at + 2) : null, text: `Showing ${at + 1}-${at + 2} of ${total[day] ?? rows.length} ` })
    } },
  }
}
const record = (key, number, type, day) => ({ key: '26CAP-00000-' + key, number, type, day })
const records = [
  record('001AA', 'ELEC-2026-000001', 'Electrical', '12/08/2026'), record('001AB', 'ADDRN-2026-00001', 'Addressing - New', '12/08/2026'),
  { ...record('001AC', '26TMP-051091', 'Pool and Spa', '12/08/2026'), link: false }, record('001AD', 'ROOF-2026-00001', 'ReRoof', '12/08/2026'),
  record('001AE', 'SFR-2026-00001', 'Residential New Construction', '12/10/2026'),
]

test('San Bernardino County: lists all permits of each day, without addressing and applications not sent in', async () => {
  assert.deepEqual(await list({ from: '2026-12-08', to: '2026-12-10', tools: tools(records) }), [
    { request_identifier: 'ELEC-2026-000001', record_key: '26CAP-00000-001AA' },
    { request_identifier: 'ROOF-2026-00001', record_key: '26CAP-00000-001AD' },
    { request_identifier: 'SFR-2026-00001', record_key: '26CAP-00000-001AE' },
  ])
})

test('San Bernardino County: a list that differs from the count of the site fails', async () => {
  const run = total => list({ from: '2026-12-08', to: '2026-12-08', tools: tools(records, { total: { '12/08/2026': total } }) })
  await assert.rejects(run(5), /Incomplete/)
  await assert.rejects(run('100+'), /Incomplete/)
  const hidden = records.map(record => ({ ...record, link: false }))
  await assert.rejects(list({ from: '2026-12-08', to: '2026-12-08', tools: tools(hidden) }), /No link to the permit ELEC-2026-000001/)
})

test('San Bernardino County: fetch saves the page and its dates, and refuses another permit', async () => {
  const row = { request_identifier: 'ELEC-2026-000001', record_key: '26CAP-00000-001AA' }
  const good = tools(records)
  await fetch({ input: row, tools: good })
  assert.deepEqual(good.saved.map(([name]) => name), ['permit', 'progress'])
  await assert.rejects(fetch({ input: { ...row, request_identifier: 'ELEC-2026-000002' }, tools: tools(records) }), /another permit/)
  await assert.rejects(fetch({ input: row, tools: tools(records, { dates: 'Error' }) }), /No processing status/)
})

const step = (result, day) => `<td class='ACA_ALeft' width='30%'>Assigned to <span style="x">SAMPLE CLERK</span><br>Marked as <span style="x">${result}</span> on <span style="x">${day}</span> by <span style="x">SAMPLE CLERK</span></td>`
const stage = (name, ...steps) => `<td class='ACA_ALeft' width='770px' >${name}</td></tr>` + steps.join('')
const issued = stage('Permit Issuance', step('Ready to Issue', '05/12/2019'), step('Issued', '05/14/2019'))
const inspected = stage('Inspections', step('Final', '05/17/2019'))

async function run({ number = 'PLMB-2019-00001', type = 'Plumbing', status = 'Final', street = '14881 SAMPLE OAK RD', place = 'VICTORVILLE CA 92392',
  parcels = ['3092051010000'], steps = issued + inspected, description = 'REPIPE' } = {}) {
  const page = `<span id="ctl00_PlaceHolderMain_lblPermitNumber" dir="ltr">${number}</span>:<span id="ctl00_PlaceHolderMain_lblPermitType" class="x">${type}</span>
    <span id="ctl00_PlaceHolderMain_lblRecordStatus">${status}</span><span>Project Description:</span></h1><table><td>SAMPLE PERSON 555-0100 person@example.com<br/> ${description}</td></table>
    <td class='NotBreakWord'><span class='fontbold'> ${street}</span><br/> ${place} <Span style = 'color:blue';>*</Span><br/> </td>` +
    parcels.map(parcel => `<div class='x'>Parcel Number:${parcel}<Span style='color:blue';> *</Span></div>`).join('')
  const emitted = []
  await assemble({
    sources: { county_permits: [{ captures: [{ name: 'permit', text: page }, { name: 'progress', text: JSON.stringify({ d: steps }) }] }] },
    tools: { readText: ({ text }) => text }, emit: async record => { emitted.push(record) },
  })
  assert.doesNotMatch(JSON.stringify(emitted.map(({ captures }) => captures.map(({ json }) => json))), /SAMPLE (?:PERSON|CLERK)|555-|@/)
  const [{ record_key, captures }] = emitted
  const requests = { permit: { method: 'GET', url: site + 'CapDetail.aspx' }, progress: { method: 'POST', url: site + 'CapDetail.aspx/GetProcessingData' } }
  return runHandler(county + '/transforms/county_permit', Object.fromEntries(captures.map(({ name, json }) => [name, { request: requests[name], body: json }])),
    { captures: { request_identifier: record_key } })
}

test('San Bernardino County: a record has the permit, its dates, site and parcel, and no names', async () => {
  const { files, links } = await run()
  assert.deepEqual(files.property_improvement, {
    permit_number: 'PLMB-2019-00001', permit_issue_date: '2019-05-14', completion_date: '2019-05-17', improvement_type: 'Plumbing',
    improvement_status: 'Completed', improvement_action: null, contractor_type: null,
  })
  assert.equal(files.parcel_1.parcel_identifier, '309205101')
  assert.ok(links.includes('parcel_1 > property_improvement') && links.includes('permit_request > document_permit'))
})

test('San Bernardino County: only a final permit is complete, and only after its issue', async () => {
  const dates = async values => {
    const { permit_issue_date, completion_date, improvement_status } = (await run(values)).files.property_improvement
    return [permit_issue_date, completion_date, improvement_status]
  }
  assert.deepEqual(await dates({ status: 'Expired' }), ['2019-05-14', null, null])
  assert.deepEqual(await dates({ steps: stage('Permit Issuance', step('Issued', '05/14/2019'), step('Issued', '05/16/2019')) + inspected }), [null, '2019-05-17', 'Completed'])
  assert.deepEqual(await dates({ status: 'Approved', steps: issued }), ['2019-05-14', null, 'Permitted'])
  assert.deepEqual(await dates({ status: 'Approved', steps: '' }), [null, null, 'Planned'])
  assert.deepEqual(await dates({ steps: issued }), ['2019-05-14', null, 'Completed'])
  assert.deepEqual(await dates({ status: 'Withdrawn', steps: stage('Plans Distribution', step('Issued', '05/01/2019')) }), [null, null, 'Cancelled'])
  assert.deepEqual(await dates({ steps: issued + stage('Inspections', step('Final', '05/02/2019')) }), ['2019-05-14', null, 'Completed'])
  assert.deepEqual(await dates({ steps: issued + stage('Inspections', step('Final', '05/17/2019'), step('Final', '05/20/2019')) }), ['2019-05-14', null, 'Completed'])
})

test('San Bernardino County: parcels are the nine digits of the county, and a permit without any place is left out', async () => {
  const parcels = async (...parcels) => Object.entries((await run({ parcels })).files).filter(([name]) => name.startsWith('parcel')).map(([, file]) => file.parcel_identifier)
  assert.deepEqual(await parcels('052925101Z000', '0529251010000'), ['052925101'])
  assert.deepEqual(await parcels('013517103P015', '0292071300000'), ['013517103', '029207130'])
  assert.deepEqual(await parcels('0000000000000', '12345'), [])
  assert.equal((await run({ parcels: [], street: '', place: '' })).reason, 'NO_PARCEL_OR_ADDRESS')
})

test('San Bernardino County: reads the forms of an address', async () => {
  const cases = {
    '4794 N F ST, U 1-2': '4794 N F St', '64953 THIRD ST SOUTH': '64953 THIRD St S', '1400 INCA TR': '1400 INCA Trl', '30805 HWY 58, A - B': '30805 HWY 58',
    '10431 MONTARA RD, 9': '10431 MONTARA Rd # 9', '14519 EL MOLINO ST, 14521': '14519 EL MOLINO St', '94301 *TEMP* BURRO SPRINGS RD': '94301 BURRO SPRINGS Rd',
    '61795 29 PALMS HWY': '61795 29 PALMS Hwy', '1108 TURQUOISE AVE.': '1108 TURQUOISE Ave', '2876 DUNCAN': '2876 DUNCAN', '0 BAKER BLVD': '', '864 E LN': '',
  }
  for (const [street, expected] of Object.entries(cases)) {
    const { address: a } = (await run({ street })).files
    assert.equal([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text,
      a.unit_identifier && '# ' + a.unit_identifier].filter(Boolean).join(' '), expected, street)
  }
  const places = {
    'SILVER LAKES (HELEND CA 92342': 'SILVER LAKES 92342', '29 PALMS CA 92277-1234': 'TWENTYNINE PALMS 92277 1234', 'CHINO OUTSIDE CA 91710': 'CHINO 91710',
    'WRIGHTWOOD CA': 'WRIGHTWOOD', 'LUCERNE VALLEY 92356': 'LUCERNE VALLEY 92356', 'BIG BEAR CITY CA 924315': 'BIG BEAR CITY', CA: '',
  }
  for (const [place, expected] of Object.entries(places)) {
    const { address: a } = (await run({ place })).files
    assert.equal([a.city_name, a.postal_code, a.plus_four_postal_code].filter(Boolean).join(' '), expected, place)
  }
})

test('San Bernardino County: the description only corrects the kind of work', async () => {
  const kind = async (type, description) => (await run({ type, description })).files.property_improvement.improvement_type
  assert.equal(await kind('Wall and Fence', 'RETAINING WALL'), null)
  assert.equal(await kind('Wall and Fence', "30 LF OF 6' FENCE"), 'Fencing')
  assert.equal(await kind('Mechanical', 'New hydraulic elevator'), null)
  assert.equal(await kind('Mechanical', 'NEW HVAC'), 'MechanicalHVAC')
  const action = async description => (await run({ type: 'Residential New Construction', description })).files.property_improvement.improvement_action
  assert.equal(await action('ONE STORY HOUSE (Approved Stock Plan: SFR-2024-00074)'), 'New')
  for (const text of ['CONVERT EXISTING GARAGE', 'Conversion of Recreational Cabin', 'LEGALIZE GUEST HOUSE', 'Single-story Addition', 'FINAL INSPECTION ONLY FOR EXPIRED: B1'])
    assert.equal(await action(text), null, text)
  for (const description of ['THIS IS NOT A PERMIT', 'FIELD INVESTIGATION FOR CABIN', 'garage plans to be used as a stock plan', 'ESTABLISH STANDARD PLAN', 'STOCK PLAN - One Story', 'REVISIONS TO SOLAR-2018-00015'])
    assert.equal((await run({ description })).reason, 'NOT_A_PERMIT', description)
})
