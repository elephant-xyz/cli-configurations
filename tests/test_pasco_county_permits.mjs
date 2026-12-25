import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const county = 'FL/Pasco'
const { list, fetch } = await import(`../states/${county}/sources/county_permits/prepare/handler.js`)
const { assemble } = await import(`../states/${county}/assemblers/county_permits/handler.js`)
const site = 'https://aca-prod.accela.com/PASCO/Cap/'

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
      const rows = records.filter(record => record.day === day && url.includes('module=' + record.module + '&'))
      if (!rows.length) return answer({ text: 'Your search returned no results. Please modify' })
      if (rows.length === 1) return answer({}, 302, { location: '/PASCO/Cap/CapDetail.aspx?Module=Building&capID1=' + rows[0].key.replace('-', '&capID2=').replace('-', '&capID3=') + '&agencyCode=PASCO' })
      const at = Number(form.__EVENTARGUMENT)
      return answer({ rows: rows.slice(at, at + 2), next: at + 2 < rows.length ? String(at + 2) : null, text: `Showing ${at + 1}-${at + 2} of ${total[day]?.[at / 2] ?? total[day] ?? rows.length} ` })
    } },
  }
}
const record = (key, number, type, day, module = 'Building') => ({ key: '26CAP-00000-' + key, number, type, day, module })
const records = [
  record('001AA', 'RESELE-2026-000001', 'Residential Electrical', '12/08/2026'), record('001AB', '26CON00001', 'Add Contractor to a Permit - Building', '12/08/2026'),
  { ...record('001AC', '26TMP-051091', 'Residential New', '12/08/2026'), link: false }, record('001AD', 'RESRRF-2026-000001', 'Residential Re-Roof', '12/08/2026'),
  record('001AE', '26B00001', 'Reroof - Single Family Home', '12/08/2026', 'Permits'), record('001AF', 'RESNEW-2026-000001', 'Residential New', '12/10/2026'),
  record('001AG', 'RESNEW-2026-000001.CO01', 'Request CO/TCO/CC', '12/10/2026', 'Permits'),
]
const row = ({ number, module, key }) => ({ request_identifier: number, module, record_key: key })

test('Pasco County permits: lists the permits of each day in both modules, without requests, reviews and applications not sent in', async () => {
  assert.deepEqual(await list({ from: '2026-12-08', to: '2026-12-10', tools: tools(records) }), [records[0], records[3], records[4], records[5]].map(row))
})

test('Pasco County permits: a list that differs from the count of the site fails', async () => {
  const run = total => list({ from: '2026-12-08', to: '2026-12-08', tools: tools(records, { total: { '12/08/2026': total } }) })
  await assert.rejects(run(5), /Incomplete/)
  await assert.rejects(run(['100+', '100+']), /Incomplete/)
  await assert.rejects(run([6, 4]), /result changed/)
  await assert.rejects(run(['100+', 4]), /result changed/)
  assert.equal((await run(['3+', 4])).length, 3)
  const hidden = records.map(record => ({ ...record, link: false }))
  await assert.rejects(list({ from: '2026-12-08', to: '2026-12-08', tools: tools(hidden) }), /No link to the permit RESELE-2026-000001/)
})

test('Pasco County permits: fetch saves the page and its dates, and refuses another permit', async () => {
  const good = tools(records)
  await fetch({ input: row(records[4]), tools: good })
  assert.deepEqual(good.saved.map(([name]) => name), ['permit', 'progress'])
  await assert.rejects(fetch({ input: { ...row(records[4]), request_identifier: '26B00002' }, tools: tools(records) }), /another permit/)
  await assert.rejects(fetch({ input: { ...row(records[4]), module: 'Planning' }, tools: tools(records) }), /unchanged row/)
  await assert.rejects(fetch({ input: row(records[4]), tools: tools(records, { dates: 'Error' }) }), /No processing status/)
})

const step = (result, day) => `<td class='ACA_ALeft' width='30%'>assigned to <span style="x">SAMPLE CLERK</span><br>Marked as <span style="x">${result}</span> on <span style="x">${day}</span> by <span style="x">SAMPLE CLERK</span></td>`
const stage = (name, ...steps) => `<td class='ACA_ALeft' width='770px' >${name}</td></tr>` + steps.join('')
const issued = stage('Permit Issuance', step('Permit Issued', '05/14/2024'))
const inspected = stage('Inspection', step('Final Inspection Complete', '05/17/2024'), step('Final CC', '05/17/2024'))
const professional = 'SAMPLE PERSON person@example.com <br/>  SAMPLE ROOFING &amp; SONS LLC<br/>  1 PRIVATE ST<br/>  HUDSON, FL, 34667<br/><table><tr><td>Home Phone:</td><td><div>8135550100</div></td></tr></table>'

async function run({ number = 'RESPLM-2024-000001', type = 'Residential Plumbing', status = 'Closed', site = [' 12122 SAMPLE OAK WAY', 'HUDSON FL 34667', 'LATITUDE: 28.3', 'LONGITUDE: -82.6'],
  parcels = ['03 25 16 0170 01800 1040'], steps = issued + inspected, form = {}, licensed = professional } = {}) {
  const page = `<span id="ctl00_PlaceHolderMain_lblPermitNumber" dir="ltr">${number}</span>:<span id="ctl00_PlaceHolderMain_lblPermitType" class="x">${type}</span>
    <span id="ctl00_PlaceHolderMain_lblRecordStatus">${status}</span>
    <td class='NotBreakWord'><span class='fontbold'>${site[0]}</span><br/> ${site.slice(1).join('<br/> ')} <Span style = 'color:blue';>*</Span><br/> </td>
    <h1>Licensed Professional:</h1><table id='tbl_licensedps' class='x'><tr ><td class='td_child_left'></td><td>${[].concat(licensed).join("</td></tr><tr tips='x'><td class='td_child_left'>1)</td><td>")}</td></tr></table>
    <h1>Project Description:</h1><table><td>SAMPLE PERSON 813-555-0100<br/></td></table><h1>Owner:</h1><table><td>SAMPLE PERSON</td></table>` +
    parcels.map(parcel => `<div class='x'>Parcel Number:${parcel}<Span style='color:blue';> *</Span></div>`).join('') +
    Object.entries(form).map(([name, value]) => `<div class="MoreDetail_ItemCol MoreDetail_ItemColASI MoreDetail_ItemCol1"><span class="x">${name}: </span></div><div class="MoreDetail_ItemCol MoreDetail_ItemCol2"><span>${value}</span></div>`).join('')
  const emitted = []
  await assemble({
    sources: { county_permits: [{ captures: [{ name: 'permit', text: page }, { name: 'progress', text: JSON.stringify({ d: steps }) }] }] },
    tools: { readText: ({ text }) => text }, emit: async record => { emitted.push(record) },
  })
  assert.doesNotMatch(JSON.stringify(emitted.map(({ captures }) => captures.map(({ json }) => json))), /SAMPLE (?:PERSON|CLERK)|PRIVATE|555|@/)
  const [{ record_key, captures }] = emitted
  const requests = { permit: { method: 'GET', url: site_url }, progress: { method: 'POST', url: site_url + '/GetProcessingData' } }
  return runHandler(county + '/transforms/county_permit', Object.fromEntries(captures.map(({ name, json }) => [name, { request: requests[name], body: json }])),
    { captures: { request_identifier: record_key } })
}
const site_url = site + 'CapDetail.aspx'

test('Pasco County permits: a record has the permit, its dates, site, parcel and company, and no private names', async () => {
  const { files, links } = await run()
  assert.deepEqual(files.property_improvement, {
    permit_number: 'RESPLM-2024-000001', permit_issue_date: '2024-05-14', completion_date: '2024-05-17', improvement_type: 'Plumbing',
    improvement_status: 'Completed', improvement_action: null, contractor_type: null,
    final_inspection_date: '2024-05-17', permit_close_date: null,
  })
  assert.equal(files.parcel_1.parcel_identifier, '03-25-16-0170-01800-1040')
  assert.equal(files.company_1.name, 'SAMPLE ROOFING & SONS LLC')
  assert.ok(links.includes('parcel_1 > property_improvement') && links.includes('permit_request > document_permit'))
  const companies = async (...licensed) => Object.entries((await run({ licensed })).files).filter(([name]) => name.startsWith('company')).map(([, { name }]) => name)
  assert.deepEqual(await companies(professional, professional, 'A PERSON <br/> 7 SAMPLE BUILDERS INC<br/> 1 PRIVATE ST<br/>CERT Building CBC1'), ['SAMPLE ROOFING & SONS LLC', '7 SAMPLE BUILDERS INC'])
  assert.deepEqual(await companies('A PERSON <br/> 1 AIR PARK RD<br/> HUDSON, FL, 34667<br/>', 'A PERSON <br/> ANOTHER PERSON<br/>', 'A PERSON <br/> FL, United States<br/>',
    'A PERSON <br/> SAMPLE AIR INC person@example.com<br/>', 'A PERSON <br/> SAMPLE AIR INC (813) 555 - 0100<br/>', 'A PERSON <br/> SAMPLE AIR INC ATTN: ANOTHER PERSON<br/>', 'A PERSON <br/> SAMPLE AIR INC person&#x40;example.com<br/>', 'A PERSON <br/> SAMPLE AIR INC C/O ANOTHER PERSON<br/>', 'A PERSON <br/> SAMPLE INSPECTIONS LLC<br/>PRIVATE PROVIDER LP PPBU1'), [])
})

test('Pasco County permits: a closed permit is complete with its final inspection only', async () => {
  const dates = async values => {
    const { permit_issue_date, completion_date, improvement_status } = (await run(values)).files.property_improvement
    return [permit_issue_date, completion_date, improvement_status]
  }
  assert.deepEqual(await dates({ steps: issued }), ['2024-05-14', null, null])
  assert.deepEqual(await dates({ steps: stage('Application Submittal', step('Issue Permit', '05/10/2024'), step('Permit Issued', '05/11/2024')) + inspected }), ['2024-05-10', '2024-05-17', 'Completed'])
  assert.deepEqual(await dates({ steps: stage('Permit Issuance', step('Permit Issued', '05/02/2023'), step('Permit Issued', '05/01/2024')) + inspected }), ['2023-05-02', '2024-05-17', 'Completed'])
  assert.deepEqual(await dates({ steps: issued + stage('Inspection', step('Final Inspection Complete', '05/17/2024'), step('Final Inspection Complete', '05/20/2024')) }), ['2024-05-14', null, null])
  assert.deepEqual(await dates({ steps: issued + inspected + stage('Closed', step('Closed', '05/16/2024')) }), ['2024-05-14', null, 'Completed'])
  assert.deepEqual(await dates({ status: 'Expired Permit' }), ['2024-05-14', null, null])
  assert.deepEqual(await dates({ status: 'Awaiting Revisions', steps: '' }), [null, null, 'Planned'])
  assert.deepEqual(await dates({ status: 'Awaiting Revisions', steps: issued }), ['2024-05-14', null, 'Permitted'])
  assert.deepEqual(await dates({ status: 'Withdrawn/Rejected', steps: '' }), [null, null, 'Cancelled'])
})

test('Pasco County permits: kind of work from the type and the form', async () => {
  const kind = async (type, form) => {
    const { improvement_type, improvement_action } = (await run({ type, form })).files.property_improvement
    return [improvement_type, improvement_action].join(' ')
  }
  const work = work => ({ 'Type of Work': work })
  assert.equal(await kind('Residential Alteration', work('Doors and Windows')), 'ExteriorOpeningsAndFinishes ')
  assert.equal(await kind('Residential Alteration', work('Existing Building Remodel')), 'ResidentialConstruction Alteration')
  assert.equal(await kind('Residential Mechanical', work('A/C Changeout Only')), 'MechanicalHVAC Replacement')
  assert.equal(await kind('Residential Alternative Energy Source', work('Solar Photovoltaic Roof Mounted')), 'Solar ')
  assert.equal(await kind('Residential Alternative Energy Source', work('Generator')), 'Electrical ')
  assert.equal(await kind('Residential New', { 'Type of Residence': 'Detached (Single Family Home)' }), 'ResidentialConstruction New')
  assert.equal(await kind('Residential New', { 'Type of Residence': 'Manufactured Home (HUD Compliant)' }), 'MobileHomeRV ')
  assert.equal(await kind('Commercial Re-Roof', work('Roof over Roof')), 'Roofing ')
  assert.equal(await kind('RES - Solar Water Heaters or Solar Pool Heaters'), 'Solar ')
  assert.equal(await kind('RES - Opening Protection for Windows and Doors'), 'ShutterAwning ')
  assert.equal(await kind('Sign - Wall'), ' ')
  assert.equal(await kind('Residential Addition', work('Addition - Aluminum Structure with Screen Roof')), 'ScreenEnclosure Addition')
  assert.equal(await kind('Residential Gas', work('New Tank')), 'GasInstallation New')
  assert.equal(await kind('Residential Alternative Energy Source', { ...work('Generator'), 'New Installation or Reinstallation': 'New Installation' }), 'Electrical New')
  assert.equal(await kind('Fire', { 'Is this a New or Existing Fire System?': 'Alteration to Existing System' }), 'FireProtectionSystem Alteration')
  const { property_improvement: home } = (await run({ type: 'Residential New', licensed: 'A PERSON <br/> <br/>OIC Owner is Contractor 1', steps: issued + inspected + stage('Closed', step('Closed', '05/20/2024')), form: {
    'Is this a Replacement Structure?': 'Yes', 'Inspections Outsourced': 'Yes', 'Plans Review - Private Provider': 'No' } })).files
  assert.deepEqual([home.improvement_action, home.private_provider_inspections, home.private_provider_plan_review, home.is_owner_builder, home.permit_close_date],
    ['Replacement', true, false, true, '2024-05-20'])
  const storm = async answer => (await run({ form: { 'Is this Permit for Reconstruction as a Result of Storm Damage?': answer } })).files.property_improvement.is_disaster_recovery
  assert.deepEqual([await storm('Not Applicable'), await storm('Hurricane Milton'), await storm('')], [false, true, undefined])
})

test('Pasco County permits: reads the forms of an address, and a permit without any place is left out', async () => {
  const cases = {
    '4416 BRUCE B DOWNS BOULEVARD|SUITE 101|WESLEY CHAPEL FL 33543': '4416 BRUCE B DOWNS Blvd # 101 WESLEY CHAPEL 33543', '21632 STATE ROAD 54|LUTZ FL 33549': '21632 STATE ROAD 54 LUTZ 33549',
    '2440 DELANO PLACE|3-309|Wesley Chapel FL 33544': '2440 DELANO Pl # 3-309 WESLEY CHAPEL 33544', '7620 MARYLAND AVENUE|7|HUDSON FL 34667-1234': '7620 MARYLAND Ave # 7 HUDSON 34667 1234',
    '16518 HELEN K DRIVE|SPRING HILL FL 34610': '16518 HELEN K Dr SPRING HILL 34610', '37146 8TH AVENUE|ZEPHYRHILLS FL 33542': '37146 8TH Ave ZEPHYRHILLS 33542',
    '0 UNKNOWN ROAD|HUDSON FL 34667': 'HUDSON 34667', '100 WEST STREET|DADE CITY FL': '100 WEST St DADE CITY',
  }
  for (const [site, expected] of Object.entries(cases)) {
    const { address: a } = (await run({ site: site.split('|') })).files
    assert.equal([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text,
      a.unit_identifier && '# ' + a.unit_identifier, a.city_name, a.postal_code, a.plus_four_postal_code].filter(Boolean).join(' '), expected, site)
  }
  assert.equal((await run({ site: [''], parcels: ['NONE'] })).reason, 'NO_PARCEL_OR_ADDRESS')
})
