import test from 'node:test'
import assert from 'node:assert/strict'
import { assemble } from '../states/FL/Polk/assemblers/permit_rows/handler.js'
import { handler } from '../states/FL/Polk/transforms/permit_file/handler.js'

const PERMIT = 'PARCEL_ID ID AGENCY_NAME PERMIT_NUM STATUS STATUS_DSCR DSCR PERMIT_TYPE ISSUE_DT FINAL_DT YR EST_VAL CO_DT SITE_NUM SITE_PFX SITE_STR SITE_TP SITE_APT'.split(' ')
const SITE = 'PARCEL_ID LN_NUM BLD_NUM STR STR_PFX STR_NUM STR_NUM_SFX STR_SFX STR_SFX_DIR STR_UNIT ZIP CITY'.split(' ')
const NONE = '1899-12-30 00:00:00'
const parcel = '990000000000000010'
const csv = (columns, rows) => [columns, ...rows.map(r => columns.map(c => r[c] ?? ''))]
  .map(r => '"' + r.join('","') + '"').join('\r\n') + '\r\n'
const permit = extra => ({
  PARCEL_ID: parcel, ID: '1', AGENCY_NAME: 'POLK COUNTY', PERMIT_NUM: 'BR-2020-4556', STATUS_DSCR: 'Complete',
  DSCR: 'NEW SFR', PERMIT_TYPE: 'RES NEW', ISSUE_DT: '2020-06-11 00:00:00', FINAL_DT: NONE, CO_DT: NONE,
  SITE_NUM: '100', SITE_PFX: '  ', SITE_STR: 'SAMPLE OAK ', SITE_TP: 'DR  ', ...extra })
const site = extra => ({ PARCEL_ID: parcel, STR: 'SAMPLE OAK', STR_NUM: '100', STR_SFX: 'DR', ZIP: '33849-1234', CITY: 'KATHLEEN', ...extra })

// The CLI calls the assembler, then the transform once for every emitted record.
async function run(permits, sites = [site()]) {
  const files = { permit: csv(PERMIT, permits), site: csv(SITE, sites) }
  const captures = Object.keys(files).map(name => ({ name, request: { method: 'GET',
    url: 'https://www.polkflpa.gov/FTPPage/downloader.ashx',
    multiValueQueryString: { filename: ['ftp_' + name + '.zip'], dir: ['\\AppraisalData\\'] } } }))
  const tools = {
    openLines: ({ capture }) => files[capture.name].split('\n').slice(0, -1).map((text, i) => ({ line: i + 1, text: text.replace(/\r$/, '') })),
    createSpillStore: () => { const rows = []; return { bucketCount: 1, put: (key, value) => rows.push(JSON.parse(JSON.stringify({ key, value }))), readBucket: () => rows, close() {} } },
  }
  const records = []
  await assemble({ sources: { permit_file: [{ captures }] }, params: {}, tools, emit: async r => { records.push(r) } })
  const results = []
  for (const record of records) {
    assert.equal(record.captures.length, 1)
    const [capture] = record.captures
    assert.match(capture.name, /^[a-z0-9][a-z0-9_-]{0,127}$/)
    const out = { capture: capture.name, key: record.record_key, links: [] }
    await handler({
      input: {
        captures: { request_identifier: record.record_key, captures: [{ name: capture.name, request: capture.provenance.from.request }] },
        capture_documents: { [capture.name]: 'document' },
      },
      readCapture: async () => JSON.stringify(capture.json),
      writeJson: async (name, value) => { out[name] = value },
      writeRelationship: async ({ type, from, to }) => { out.links.push([type, from, to].join(' ')) },
      map: () => {},
      reject: reason => { out.rejected = reason },
    })
    results.push(out)
  }
  return results
}

test('a permit keeps its number, date, parcel and the site address of its parcel', async () => {
  const [r] = await run([permit()])
  assert.equal(r.property_improvement.permit_number, 'BR-2020-4556')
  assert.equal(r.property_improvement.permit_issue_date, '2020-06-11')
  assert.equal(r.property_improvement.improvement_type, 'ResidentialConstruction')
  assert.equal(r.property_improvement.improvement_status, 'Permitted')
  assert.equal(r.parcel.parcel_identifier, parcel)
  assert.deepEqual([r.normalized_address.street_number, r.normalized_address.street_name, r.normalized_address.street_suffix_type, r.normalized_address.city_name, r.normalized_address.postal_code, r.normalized_address.plus_four_postal_code],
    ['100', 'SAMPLE OAK', 'Dr', 'KATHLEEN', '33849', '1234'])
  assert.ok(r.links.includes('normalized_address_has_source_http_request normalized_address site_request'))
})

test('one permit number on two lines gives two records, never one identity', async () => {
  const records = await run([permit(), permit({ ID: '2' }), permit({ PARCEL_ID: '990000000000000020', AGENCY_NAME: 'BARTOW' })])
  assert.equal(new Set(records.map(r => r.capture)).size, 3)
})

test('one line of a Lakeland number shares its identity with the city list', async () => {
  const lakeland = extra => permit({ AGENCY_NAME: 'LAKELAND', ...extra })
  const names = (await run([lakeland({ PERMIT_NUM: 'BLD15-00001' }), lakeland({ ID: '2', PERMIT_NUM: 'BLD15-00002' }),
    lakeland({ ID: '3', PERMIT_NUM: 'BLD15-00002' }), permit({ ID: '4', AGENCY_NAME: '', PERMIT_NUM: 'BLD15-00003' })])).map(r => r.capture)
  assert.deepEqual(names, ['permit', 'permit', 'permit-' + parcel + '-3', 'permit'])
})

test('a permit is a line with an agency number, not the work the appraiser logs for himself', async () => {
  const kept = async rows => (await run(rows.map((row, i) => permit({ ID: String(i + 1), ...row })))).map(r => r.property_improvement.permit_number)
  const inspection = PERMIT_NUM => ({ PERMIT_TYPE: 'RES INSP', AGENCY_NAME: '', PERMIT_NUM })
  assert.deepEqual(await kept([{ PERMIT_NUM: '2020-FC' }, { PERMIT_NUM: '' }, { PERMIT_NUM: 'NONE' },
    { PERMIT_NUM: '2011 RECHECK' }, { PERMIT_NUM: 'RINS-1282020' }, { PERMIT_NUM: '2026-INSP' }, { PERMIT_NUM: 'LND2022' }, { PERMIT_NUM: 'TRIM 2014' }, { PERMIT_NUM: 'DE 2012' }, { PERMIT_NUM: 'SPLITS 2025', PERMIT_TYPE: 'SPLITS' },
    { PERMIT_NUM: 'AGPM-9122022', PERMIT_TYPE: 'AG LND' }, ...['2011-1', '2011', '2017-FWO', '2001-1 (CS)', 'TRIM 2002'].map(inspection),
    { PERMIT_NUM: '2008', DSCR: 'RECHECK VALUE (BA)' }, { PERMIT_NUM: '2008-1', DSCR: 'CK FOR NEW RES' }, { PERMIT_NUM: '2005-1' }]), ['2005-1'])
  const numbers = ['243211', '191805', '58997-1-1', '2012-3-1', '2003-125', 'L 51527-1-1', 'BP-05-00887', 'HC 1083', '65-2-1', '2007-00000008', '2064']
  assert.deepEqual(await kept(numbers.map(inspection)), numbers)
  // A void line counts when no other line has the permit. The appraiser's word does not say what became of the work.
  const voided = await run([permit({ STATUS_DSCR: 'Void', PERMIT_NUM: 'BR-11' }), permit({ ID: '2', PERMIT_NUM: 'BR-11' }),
    permit({ ID: '3', STATUS_DSCR: 'Void', PERMIT_NUM: 'BR-22' }), permit({ ID: '4', STATUS_DSCR: 'Void', PERMIT_NUM: 'BR-33', CO_DT: '2020-10-03 00:00:00' })])
  assert.deepEqual(voided.map(r => [r.property_improvement.permit_number, r.property_improvement.improvement_status]),
    [['BR-11', 'Permitted'], ['BR-22', null], ['BR-33', 'Completed']])
})

test('unescaped quotes and a line feed in a description do not shift a line', async () => {
  const records = await run([permit({ PERMIT_TYPE: 'RES ADDN', DSCR: 'REBUILD SEAWALL 18",WATER\nWARD "OLD"' }), permit({ ID: '2' })])
  assert.deepEqual(records.map(r => r.property_improvement.improvement_type), ['DockAndShore', 'ResidentialConstruction'])
})

test('the address comes from the permit when its number is not on the parcel, and never from a guess', async () => {
  const place = async (extra, sites) => {
    const [{ normalized_address: a, rejected }] = await run([permit(extra)], sites)
    return rejected ?? [a.street_number, a.street_name, a.street_suffix_type, a.city_name]
  }
  const none = { SITE_NUM: '', SITE_STR: '', SITE_TP: '' }
  assert.deepEqual(await place({ SITE_NUM: '7', SITE_TP: 'LP' }), ['7', 'SAMPLE OAK', 'Loop', null])
  assert.deepEqual(await place({ ...none, SITE_STR: '9 N PINE AVE' }), ['9', 'PINE', 'Ave', null])
  assert.deepEqual(await place({ ...none, SITE_NUM: '342', SITE_STR: 'C', SITE_TP: 'ST' }), ['342', 'C', 'St', null])
  assert.deepEqual(await place({ ...none, SITE_NUM: '5', SITE_STR: "ANGELA'S", SITE_TP: 'AVE' }), ['5', 'ANGELAS', 'Ave', null])
  assert.deepEqual(await place({ ...none, SITE_NUM: '5', SITE_STR: 'AVENUE E' }), ['5', 'AVENUE E', null, null])
  assert.deepEqual(await place({ ...none, SITE_STR: 'SAMPLE OAK', SITE_TP: 'DR' }, []), [null, 'SAMPLE OAK', 'Dr', null])
  // The site has the city, not the street.
  for (const SITE_STR of ['LOT 5', 'NO ADDRESS', 'NO STREET', 'NOT ASSIGNED', 'VACANT', 'REDACTED'])
    assert.deepEqual(await place({ ...none, SITE_STR }, [site({ STR: '', STR_NUM: '' })]), [null, null, null, 'KATHLEEN'], SITE_STR)
  assert.deepEqual(await place(none, [site({ STR: '', STR_NUM: '' })]), [null, null, null, 'KATHLEEN'])
  assert.deepEqual(await place(none), ['100', 'SAMPLE OAK', 'Dr', 'KATHLEEN'])
  assert.deepEqual(await place(none, [site(), site({ STR_NUM: '102' })]), [null, 'SAMPLE OAK', 'Dr', 'KATHLEEN'])
  assert.deepEqual(await place(none, [site(), site({ STR: 'OTHER' })]), [null, null, null, 'KATHLEEN'])
  assert.deepEqual(await place({ SITE_NUM: '100A' }, [site(), site({ STR_NUM_SFX: 'A', CITY: 'BARTOW' })]), ['100 A', 'SAMPLE OAK', 'Dr', 'BARTOW'])
  assert.deepEqual(await place({ SITE_NUM: '100A' }), ['100A', 'SAMPLE OAK', 'Dr', null])
  assert.deepEqual(await place({ SITE_NUM: '100-A' }), ['100-A', 'SAMPLE OAK', 'Dr', null])
  assert.deepEqual(await place({ SITE_NUM: '100/102' }), ['100', 'SAMPLE OAK', 'Dr', 'KATHLEEN'])
  assert.deepEqual(await place({ SITE_NUM: '100/102' }, [site(), site({ STR_NUM: '102' })]), [null, 'SAMPLE OAK', 'Dr', 'KATHLEEN'])
  // The first digits of the parcel number stand in the column of the house number.
  assert.deepEqual(await place({ SITE_NUM: '990000000', SITE_STR: '100', SITE_TP: '' }), ['100', 'SAMPLE OAK', 'Dr', 'KATHLEEN'])
  assert.equal(await place({ SITE_NUM: '990000000', SITE_STR: '100', SITE_TP: '' }, []), 'NO_LOCAL_ADDRESS')
  assert.deepEqual(await place({ SITE_PFX: 'N' }, [site({ STR_PFX: 'S' })]), ['100', 'SAMPLE OAK', 'Dr', null])
})

test('the unit is the one of the permit', async () => {
  const unit = async (SITE_APT, units, extra) => {
    const [{ normalized_address: a }] = await run([permit({ SITE_APT, ...extra })], units.map(STR_UNIT => site({ STR_UNIT })))
    return [a.unit_identifier, a.street_suffix_type, a.city_name]
  }
  assert.deepEqual(await unit('#12', ['12', '17']), ['12', 'Dr', 'KATHLEEN'])
  assert.deepEqual(await unit('#12', ['17']), ['12', 'Dr', null])
  assert.deepEqual(await unit('', ['17'], { SITE_STR: 'SAMPLE OAK #12' }), ['12', 'Dr', null])
  assert.deepEqual(await unit('', [''], { SITE_STR: 'SAMPLE OAK #12' }), ['12', 'Dr', 'KATHLEEN'])
  assert.deepEqual(await unit('#12', ['']), ['12', 'Dr', 'KATHLEEN'])
  assert.deepEqual(await unit('', ['12', '17']), [null, 'Dr', 'KATHLEEN'])
  assert.deepEqual(await unit('', [], { SITE_STR: 'SAMPLE OAK #12' }), ['12', 'Dr', null])
  assert.deepEqual(await unit('33881', ['']), [null, 'Dr', 'KATHLEEN'])
  assert.deepEqual(await unit('BLVD', [], { SITE_TP: '' }), [null, 'Blvd', null])
})

test('the description outranks the appraisal category when it names other work', async () => {
  const work = async (PERMIT_TYPE, DSCR) => {
    const [{ property_improvement: p }] = await run([permit({ PERMIT_TYPE, DSCR })])
    return [p.improvement_type, p.improvement_action].join()
  }
  assert.equal(await work('RES NEW', 'DEMO SFR'), 'Demolition,Remove')
  assert.equal(await work('RES NEW', 'DEMOLISH OLD STORE AND BUILD NEW ONE'), 'ResidentialConstruction,New')
  assert.equal(await work('RES NEW', 'NEW SFR WITH POOL'), 'ResidentialConstruction,New')
  assert.equal(await work('RES NEW', 'POOL'), 'PoolSpaInstallation,New')
  assert.equal(await work('RES ADDN', 'POOL ENCLOSURE'), 'ScreenEnclosure,Addition')
  assert.equal(await work('RES ADDN', 'KITCHEN REMODEL'), ',Alteration')
  assert.equal(await work('RES ADDN', 'RESIDENTIAL ADDITION/REMODEL'), 'BuildingAddition,Addition')
  assert.equal(await work('RES ADDN', 'PHOTOVOLTAIC SYSTEM'), 'Solar,Addition')
  assert.equal(await work('RES ADDN', 'A/C CHANGE OUT'), 'MechanicalHVAC,Replacement')
  assert.equal(await work('RES ADDN', 'REMOVE AND REPLACE ROOF'), 'Roofing,Replacement')
  assert.equal(await work('RES ADDN', 'REPLACE WINDOWS'), ',Replacement')
  assert.equal(await work('RES ADDN', 'FOUNDATION REPAIR'), ',Repair')
  assert.equal(await work('RES ADDN', 'INTERIOR RENOVATION'), ',Alteration')
  assert.equal(await work('RES NEW', 'REPLACE OLD HOUSE WITH NEW SFR'), 'ResidentialConstruction,New')
  assert.equal(await work('RES ADDN', ''), 'BuildingAddition,Addition')
})

test('1899, future and contradicting dates are not published', async () => {
  const [r] = await run([permit({ ISSUE_DT: '2020-06-11 00:00:00', FINAL_DT: '2019-01-01 00:00:00', CO_DT: '2021-10-12 00:00:00' })])
  assert.equal(r.property_improvement.final_inspection_date, null)
  assert.equal(r.property_improvement.completion_date, '2021-10-12')
  assert.equal(r.property_improvement.improvement_status, 'Completed')
  const [u] = await run([permit({ CO_DT: '2021-10-12 14:25:00.000000000' })])
  assert.equal(u.property_improvement.completion_date, '2021-10-12')
  const [s] = await run([permit({ ISSUE_DT: NONE })])
  assert.deepEqual([s.property_improvement.permit_issue_date, s.property_improvement.improvement_status], [null, null])
  const [t] = await run([permit({ ISSUE_DT: '2091-01-01 00:00:00' })])
  assert.equal(t.property_improvement.permit_issue_date, null)
})
