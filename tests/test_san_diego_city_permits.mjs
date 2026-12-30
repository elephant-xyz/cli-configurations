import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const { fetch } = await import('../states/CA/San_Diego/sources/city/prepare/handler.js')
const { assemble } = await import('../states/CA/San_Diego/assemblers/split_city_permits/handler.js')
const pds = await import('../states/CA/San_Diego/sources/pds/prepare/handler.js')

const url = 'https://seshat.datasd.org/development_permits/approvals_issued_datasd.csv'
const permit = (fields) => ({
  APPROVAL_ID: 'PMT-1', APPROVAL_TYPE: 'Combination Building Permit', APPROVAL_STATUS: 'Completed',
  APPROVAL_SCOPE: 'New deck', APPROVAL_CREATE_DATE: '2020-01-02', APPROVAL_ISSUE_DATE: '2020-02-03',
  APPROVAL_CLOSE_DATE: '2020-05-06', GIS_ADDRESS: '100 Sample Oak Av, San Diego, CA 92101',
  GIS_APN: '1234567800', JOB_BC_CODE_DESCRIPTION: '', APPROVAL_PERMIT_HOLDER: 'SAMPLE HOLDER', ...fields,
})

function csv(rows) {
  const names = ['DEVELOPMENT_ID', ...Object.keys(permit())]
  const cell = (text) => (/[",\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text)
  return '\ufeff' + [names, ...rows.map((row) => names.map((name) => row[name] ?? ''))]
    .map((cells) => cells.map(cell).join(',') + '\r\n').join('')
}

async function split(text) {
  const records = []
  const from = { name: 'permits', request: { method: 'GET', url } }
  await assemble({
    sources: { city: [{ captures: [from] }] },
    tools: { openLines: () => text.replace(/\r?\n$/, '').split('\n').map((line, i) => ({ line: i + 1, text: line.replace(/\r$/, '') })) },
    emit: async (record) => { records.push(record) },
  })
  return records
}

const transform = (json) => runHandler('CA/San_Diego/transforms/city_permits',
  { permit: { request: { method: 'GET', url }, body: json } }, { captures: { request_identifier: json.APPROVAL_ID } })
const run = async (fields) => transform((await split(csv([permit(fields)])))[0].captures[0].json)

test('San Diego city: downloads the whole file once', async () => {
  const saved = []
  await fetch({ tools: { capture: { download: async (...args) => { saved.push(args) } } } })
  assert.deepEqual(saved, [['permits', { url }]])
})

test('San Diego city: one record per construction permit, without the holder', async () => {
  const records = await split(csv([
    permit({ APPROVAL_SCOPE: 'Two\nlines, "quoted"\n\nand more' }),
    permit({ APPROVAL_ID: '22', APPROVAL_TYPE: 'Plumbing Permit ' }),
    ...['Traffic Control Permit', 'Construction Change - Building', 'Deferred Fire Approval', 'Agreement', 'Right Of Way Permit-Const Plan', 'Damage Appraisal - Bldg']
      .map((APPROVAL_TYPE, i) => permit({ APPROVAL_ID: 'PMT-9' + i, APPROVAL_TYPE })),
    permit(), // listed again for a second job
    permit({ APPROVAL_ID: '33', GIS_ADDRESS: '100 OAK ST ' }), permit({ APPROVAL_ID: '33', GIS_ADDRESS: '300 OAK ST ' }),
  ]))
  assert.deepEqual(records.map((r) => r.record_key), ['PMT-1', '22'])
  assert.ok(!JSON.stringify(records).includes('SAMPLE HOLDER'))
  assert.equal(records[0].captures[0].provenance.row, 2)
})

test('San Diego city: a permit entered again in the new system is one permit', async () => {
  const pair = (former, current) => split(csv([permit({ APPROVAL_ID: '7', ...former }), permit({ APPROVAL_ID: 'PMT-7', APPROVAL_STATUS: 'Closed', ...current })]))
  const records = await pair()
  assert.deepEqual(records.map((r) => [r.record_key, r.captures[0].json.APPROVAL_STATUS]), [['PMT-7', 'Closed']])
  for (const other of [{ APPROVAL_ISSUE_DATE: '2024-06-03' }, { GIS_APN: '1234567900' }, { GIS_ADDRESS: '102 Sample Oak Av' }])
    await assert.rejects(pair({}, other), /No San Diego/)
})

test('San Diego city: a cut off or changed file fails', async () => {
  await assert.rejects(split(csv([permit(), permit({ APPROVAL_ID: '2' })]).slice(0, -40)), /Broken/)
  await assert.rejects(split(csv([permit({ APPROVAL_SCOPE: 'a "b"' })]).slice(0, -90)), /Broken/)
  await assert.rejects(split(csv([permit()]).replace('SAMPLE HOLDER', 'SAMPLE HOLDER,x"y"')), /Broken/)
  await assert.rejects(split(csv([permit()]).replace('GIS_ADDRESS', 'ADDRESS')), /Missing/)
  await assert.rejects(split(csv([])), /No San Diego/)
})

test('San Diego city: publishes the permit, its address and its parcel', async () => {
  const { files, links } = await run()
  assert.deepEqual(files.property_improvement, {
    permit_number: 'PMT-1', improvement_type: 'GeneralBuilding', improvement_status: 'Completed',
    application_received_date: '2020-01-02', permit_issue_date: '2020-02-03', permit_close_date: '2020-05-06',
    completion_date: null, contractor_type: null,
  })
  const { street_number, street_name, street_suffix_type, city_name, postal_code } = files.normalized_address
  assert.deepEqual([street_number, street_name, street_suffix_type, city_name, postal_code], ['100', 'SAMPLE OAK', 'Ave', 'SAN DIEGO', '92101'])
  assert.equal(files.parcel.parcel_identifier, '1234567800')
  assert.ok(links.includes('parcel > property_improvement'))
  assert.equal((await run({ GIS_APN: '1234' })).files.parcel, undefined)
})

test('San Diego city: closing a permit is not completing the work', async () => {
  for (const [APPROVAL_STATUS, status] of [['Closed', null], ['Cancelled', 'Cancelled'], ['Cancelled Utilization Not Met', 'Cancelled'], ['Issued', 'Permitted'], ['Completed', 'Completed']]) {
    const { property_improvement: p } = (await run({ APPROVAL_STATUS })).files
    assert.deepEqual([p.improvement_status, p.permit_close_date, p.completion_date], [status, '2020-05-06', null], APPROVAL_STATUS)
  }
  assert.equal((await run({ APPROVAL_CLOSE_DATE: '2020-01-05' })).reason, 'INCONSISTENT_PERMIT_DATES')
  assert.equal((await run({ APPROVAL_ISSUE_DATE: '2020-13-01' })).reason, 'INCONSISTENT_PERMIT_DATES')
})

test('San Diego city: improvement types', async () => {
  for (const [APPROVAL_TYPE, expected, JOB_BC_CODE_DESCRIPTION] of [
    ['Approval - Construction - Electrical Pmt - PV Combo', 'Solar'], ['Photovoltaic - SB 379', 'Solar'], ['Electrical Pmt', 'Electrical'],
    ['No-Plan - Nonresidential/Multifamily - Mechanical', 'MechanicalHVAC'], ['No-Plan - Residential - Combination Mech/Elec/Plum', null],
    ['Fire Permit - Alarm', 'FireProtectionSystem'], ['Demolition Permit', 'Demolition'], ['Sign Permit', null],
    ['Building Permit', 'GeneralBuilding', 'Pool or Spa/1 or 2 Family'], ['Combination Building Permit', 'ResidentialConstruction', 'One Family Detached'],
    ['Building Permit', 'Demolition', 'Demo of 1 Family Houses'], ['Plumbing Permit ', 'Plumbing', 'One Family Detached'],
    ['Grading Permit', 'SiteDevelopment'], ['Building Permit', 'GeneralBuilding', 'Add/Alt 1 or 2 Fam, No Chg DU'],
  ]) assert.equal((await run({ APPROVAL_TYPE, JOB_BC_CODE_DESCRIPTION: JOB_BC_CODE_DESCRIPTION ?? '' })).files.property_improvement.improvement_type, expected, APPROVAL_TYPE)
})

test('San Diego city: addresses', async () => {
  const read = async (GIS_ADDRESS) => {
    const { files, reason } = await run({ GIS_ADDRESS })
    const a = files?.normalized_address
    return a ? [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier, a.city_name, a.postal_code] : reason
  }
  assert.deepEqual(await read('904   05TH AV '), ['904', null, '5TH', 'Ave', null, null, null, null])
  assert.deepEqual(await read('110 W A ST'), ['110', 'W', 'A', 'St', null, null, null, null])
  assert.deepEqual(await read('4790 RANCHO DEL MAR TL [Pending]'), ['4790', null, 'RANCHO DEL MAR', 'Trl', null, null, null, null])
  assert.deepEqual(await read('5117 1/2 BRIGHTON AV Unit # 7 '), ['5117 1/2', null, 'BRIGHTON', 'Ave', null, '7', null, null])
  assert.deepEqual(await read('2020 CAMINO DEL RIO NORTH Unit STE. 900 [Pending]'), ['2020', null, 'CAMINO DEL RIO NORTH', null, null, '900', null, null])
  assert.deepEqual(await read('100 SANTALUZ VILLAGE GREEN E Unit Bldg. 4'), ['100', null, 'SANTALUZ VILLAGE GREEN', null, 'E', 'BLDG 4', null, null])
  assert.deepEqual(await read('100 Sample Oak St, Unit 5, San Diego, CA 92101-1234'), ['100', null, 'SAMPLE OAK', 'St', null, '5', 'SAN DIEGO', '92101'])
  assert.deepEqual(await read('100 EVENING CREEK N DR'), ['100', null, 'EVENING CREEK', 'Dr', 'N', null, null, null])
  assert.deepEqual(await read('4365 Sample Oak Dr, Suite 925, San Diego, CA'), ['4365', null, 'SAMPLE OAK', 'Dr', null, '925', 'SAN DIEGO', null])
  assert.deepEqual(await read("628 O'MEARA ST"), ['628', null, "O'MEARA", 'St', null, null, null, null])
  assert.deepEqual(await read('1122 BROADWAY Unit 2nd flr. '), ['1122', null, 'BROADWAY', null, null, '2ND FLR', null, null])
  assert.equal((await read('100 N 05TH AV'))[2], '5TH')
  assert.deepEqual(await read('5106 Sample Oak Dr 92114 [Pending]'), ['5106', null, 'SAMPLE OAK', 'Dr', null, null, null, '92114'])
  assert.deepEqual(await read('5106 Sample Oak Dr, Unit 3B 92109'), ['5106', null, 'SAMPLE OAK', 'Dr', null, '3B', null, '92109'])
  assert.deepEqual(await read('600 8TH AVENUE Unit Ste1'), ['600', null, '8TH', 'Ave', null, '1', null, null])
  assert.deepEqual(await read('5106 Sample Oak Dr, #H27, San Diego, CA 92109'), ['5106', null, 'SAMPLE OAK', 'Dr', null, 'H27', 'SAN DIEGO', '92109'])
  // A dot after the street type, "SP" for a space, and a middle initial that is no direction.
  assert.deepEqual(await read('100 Sample Oak Blvd., Unit 5B, La Jolla, CA 92037'), ['100', null, 'SAMPLE OAK', 'Blvd', null, '5B', 'LA JOLLA', '92037'])
  for (const unit of ['SP#93', 'SP. #93', 'SP #93']) assert.equal((await read('100 SAMPLE OAK RD Unit ' + unit))[5], 'SP 93', unit)
  assert.deepEqual(await read('100 CESAR E CHAVEZ E PY'), ['100', null, 'CESAR E CHAVEZ', 'Pkwy', 'E', null, null, null])
  // Remarks are no part of the address; a unit next to one is kept.
  for (const line of ['100 tp OAK ST', '100 tp1 OAK ST', '100 TPP OAK ST', '100 TMP OAK ST', '100 HOA OAK ST', '100 OAK ST Unit TP', '100 OAK ST Unit TP 2 [Pending]', '100 OAK ST Unit Tem Pole',
    '100 OAK ST Unit HOA', '100 OAK ST Unit 8-plex', '100 OAK ST Unit - 7-plex'])
    assert.deepEqual(await read(line), ['100', null, 'OAK', 'St', null, null, null, null], line)
  assert.deepEqual(await read('100 Oak St, #TP-1, San Diego, CA 92101'), ['100', null, 'OAK', 'St', null, null, 'SAN DIEGO', '92101'])
  assert.deepEqual(await read('100 HOA Oak St, Unit 5, San Diego, CA'), ['100', null, 'OAK', 'St', null, '5', 'SAN DIEGO', null])
  assert.deepEqual(await read('100 1/2 TP W OAK ST Unit #A'), ['100 1/2', 'W', 'OAK', 'St', null, 'A', null, null])
  // A South Bay street can have the name of another one, so it needs its ZIP code.
  assert.deepEqual(await read('100 Oak (Sb) St, Unit 5, San Diego, CA 92154'), ['100', null, 'OAK', 'St', null, '5', 'SAN DIEGO', '92154'])
  assert.deepEqual(await read('100 ALCALA PARK (USD)'), ['100', null, 'ALCALA PARK', null, null, null, null, null])
  assert.deepEqual(await read('100 TOWN & COUNTRY WY'), ['100', null, 'TOWN & COUNTRY', 'Way', null, null, null, null])
  for (const line of ['100 OAK (SB) ST, San Diego, CA', '100 OAK (SB) ST, San Diego, CA 92101', '100 OAK ST (USD)', '100 TP ST', '100 HOA E ST', '100 OAK & ELM ST', '100 OAK ST Unit HM', '100 OAK ST Unit 8 units', '100 TP OAK ST Unit 1-4',
    '100 SAMPLE E OAK E PY', '100 E ST.', '100 OAK ST Unit SP#9&10', '', '  ', '100 OAK ST Unit P9-P11', '100 Oak St, #45/47, San Diego, CA 92109', '77117717 OAK ST', '5726 7 OAK ST', '100 OAK SUITE H', '100 OAK ST Unit 101-320', '100 OAK ST Unit D1-2', '100 OAK ST Unit A-H', '100 OAK ST Unit A - H', '100 OAK ST Unit 1to4', '100 OAK ST Unit BLG2 A-D', '100 OAK ST Unit SEESCOPE', '100 OAK 104 ST', '100 OAK TP ST',
    '100 OAK ST Unit No suite', '100 OAK ST Unit 1thru 8', '100 OAK ST Unit Flrs 1', '100 OAK ST Unit 9Units', 'TEXAS 92116', ', San Diego, CA', '1381 PALM (SB) AV', '0 OAK ST', '100 E ST', '100 ST', '100 OAK ST Unit 7 & 8', '100 OAK ST Unit & 102',
    '100 OAK ST Unit 105/ 106', '100 OAK ST Unit #101,102', '100 OAK ST, SAN DIEGO 92101', '100 OAK ST/ELM ST', '100 OAK ST Unit #', '100 OAK ST Unit', '100 OAK ST Unit 1 thru 4', '100 OAK N E ST', '100 OAK ST Unit 7 [Other]', '100 OAK ST, San Diego, NV 92101'])
    assert.equal(await read(line), 'INVALID_SITUS_ADDRESS', line)
})

test('San Diego County: a permit with different rows is saved, so that its transform can reject it', async () => {
  const id = 'PDS2020-RESALT-000001'
  const rows = [{ record_id: id, record_type: 'Building', record_status: 'Issued' }, { record_id: id, record_type: 'Building', record_status: 'Completed' }]
  const saved = []
  const tools = { http: { request: async () => ({ status: 200, json: () => rows }) }, capture: { save: async (name) => { saved.push(name) } } }
  await pds.fetch({ input: { request_identifier: id }, tools })
  assert.deepEqual(saved, ['permits'])
})
