import test from 'node:test'
import assert from 'node:assert/strict'
import { assemble } from '../states/FL/Volusia/assemblers/permits_by_parcel/handler.js'
import { handler } from '../states/FL/Volusia/transforms/county_permits/handler.js'

const url = 'https://vcpa.vcgov.org/files/database/CAMA_DATA_EXPORT.zip'
const PAGE = 4096
const wide = (s) => Buffer.from(s, 'utf16le')
const narrow = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'latin1')])
const serial = (day) => Date.parse(day) / 86400000 + 25569

// Writes just enough of an Access file: definitions, rows, one page of long texts.
const schema = {
  MSysObjects: 'Id:4 Name:10 DateCreate:8',
  VCPA_CAMA_PERMITS:
    'PARID:4 TAXYR:4 NUM:10 PERMDT:8 ISSUED_BY:10 STATUS:10 FLAG:10 WHY:10 SUB_TYPE:10 WORK_TYPE:10 WORK_DESC:12 CONTRACTOR:10 AMOUNT:7 OCC_CERT_NBR:10 OCC_DATE:8 COMPL_DATE:8',
  VCPA_CAMA_PARCEL: 'PARID:4 ROLLTYPE:10 ALT_ID:10 LUC:10 APRBLDG:7 LIVUNIT:4',
  VCPA_CAMA_SITUS:
    'PARID:4 OWNSEQ:4 ADRNO:4 ADRADD:10 ADRDIR:10 ADRSTR:10 ADRSUF:10 ADRSUF2:10 UNITNO:10 CITYNAME:10 ZIP1:10',
}
const sizes = { 4: 4, 7: 8, 8: 8 }
function columnsOf(table) {
  let fixed = 0
  let variable = 0
  return schema[table].split(' ').map((c, number) => {
    const [name, t] = c.split(':')
    const type = Number(t)
    const column = { name, type, number, fixed, variable: sizes[type] ? null : variable++ }
    fixed += sizes[type] ?? 0
    return column
  })
}
function definition(table, rows) {
  const page = Buffer.alloc(PAGE)
  const columns = columnsOf(table)
  page[0] = 2
  page.writeUInt32LE(rows, 16)
  page.writeUInt16LE(columns.filter((c) => c.variable !== null).length, 43)
  page.writeUInt16LE(columns.length, 45)
  let at = 63
  for (const c of columns) {
    page[at] = c.type
    page.writeUInt16LE(c.number, at + 5)
    page.writeUInt16LE(c.variable ?? 0, at + 7)
    page[at + 15] = c.variable === null ? 1 : 0
    page.writeUInt16LE(c.fixed, at + 21)
    page.writeUInt16LE(sizes[c.type] ?? 0, at + 23)
    at += 25
  }
  for (const { name } of columns) {
    page.writeUInt16LE(name.length * 2, at)
    wide(name).copy(page, at + 2)
    at += 2 + name.length * 2
  }
  return page
}
function encode(table, record) {
  const columns = columnsOf(table)
  const head = Buffer.alloc(2 + columns.reduce((n, c) => n + (sizes[c.type] ?? 0), 0))
  const nulls = Buffer.alloc(Math.ceil(columns.length / 8))
  head.writeUInt16LE(columns.length)
  const texts = []
  for (const c of columns) {
    const v = record[c.name]
    if (v != null) nulls[c.number >> 3] |= 1 << (c.number & 7)
    if (c.variable !== null)
      texts.push(v == null ? Buffer.alloc(0) : Buffer.isBuffer(v) ? v : wide(v))
    else if (v != null)
      c.type === 4
        ? head.writeInt32LE(v, 2 + c.fixed)
        : head.writeDoubleLE(c.type === 8 ? serial(v) : v, 2 + c.fixed)
  }
  let end = head.length
  const offsets = [end, ...texts.map((t) => (end += t.length))].reverse()
  const tail = Buffer.alloc(offsets.length * 2 + 2)
  offsets.forEach((o, i) => tail.writeUInt16LE(o, i * 2))
  tail.writeUInt16LE(texts.length, offsets.length * 2)
  return Buffer.concat([head, ...texts, tail, nulls])
}
function dataPage(owner, rows, deleted = -1) {
  const page = Buffer.alloc(PAGE)
  page[0] = 1
  page.writeUInt32LE(owner, 4)
  page.writeUInt16LE(rows.length, 12)
  let end = PAGE
  rows.forEach((row, i) => {
    end -= row.length
    row.copy(page, end)
    page.writeUInt16LE(end | (i === deleted ? 0x8000 : 0), 14 + i * 2)
  })
  return page
}
const inline = (s) => {
  const b = Buffer.alloc(12)
  b.writeUInt32LE((0x80000000 | (s.length * 2)) >>> 0)
  return Buffer.concat([b, wide(s)])
}
const longText = (s, page, row) => {
  const b = Buffer.alloc(12)
  b.writeUInt32LE((0x40000000 | (s.length * 2)) >>> 0)
  b.writeUInt32LE(page * 256 + row, 4)
  return b
}

const permit = { TAXYR: 2027, FLAG: 'C' }
const long = 'REPLACE 3 WINDOWS SIZE FOR SIZE'
function database({
  missing = 0,
  memoRow = 1,
  damage = (row) => row,
  situsTable = { Id: 5, Name: 'VCPA_CAMA_SITUS' },
} = {}) {
  const permits = [
    {
      ...permit,
      PARID: 1000001,
      NUM: narrow('B-2'),
      PERMDT: '2004-05-06',
      WHY: 'ROOF',
      CONTRACTOR: 'Sample Roofing Inc.',
      AMOUNT: 9000.5,
      COMPL_DATE: '2004-06-01',
    },
    {
      ...permit,
      PARID: 1000001,
      NUM: 'B-1',
      PERMDT: '1999-01-02',
      WORK_DESC: longText(long, 9, memoRow),
    },
    { ...permit, PARID: 1000001, NUM: 'GONE' },
    { ...permit, PARID: 1000001, WORK_DESC: inline('MISCELLANEOUS') },
    { ...permit, PARID: 1000009, NUM: 'X1', PERMDT: '1990-01-01' },
    { ...permit, PARID: 1000009, NUM: 'X2', PERMDT: '1989-01-01' },
  ]
  const parcels = [
    { PARID: 1000001, ROLLTYPE: 'REAL', ALT_ID: '123400000010', LUC: '0100', APRBLDG: 5 },
    { PARID: 1000002, ROLLTYPE: 'REAL', ALT_ID: '123400000020', LUC: '0000', APRBLDG: 0 },
  ]
  const situs = [
    { PARID: 1000001, ADRNO: 8, ADRSTR: 'NOT NUMBERED' },
    { PARID: 1000001, OWNSEQ: 2, ADRNO: 9, ADRSTR: 'OTHER' },
    {
      PARID: 1000001,
      OWNSEQ: 1,
      ADRNO: 100,
      ADRSTR: 'SAMPLE OAK',
      ADRSUF: 'TR',
      CITYNAME: 'COUNTY',
      ZIP1: '32114',
    },
  ]
  const names = [
    { Id: 3, Name: 'VCPA_CAMA_PERMITS', DateCreate: '2026-12-20' },
    { Id: 4, Name: 'VCPA_CAMA_PARCEL' },
    situsTable,
    { Id: -5, Name: 'VCPA_CAMA_SITUS' },
  ]
  const head = Buffer.alloc(PAGE)
  head.write('Standard ACE DB', 4, 'latin1')
  const rows = (table, list) => list.map((r) => encode(table, r))
  return Buffer.concat([
    head,
    Buffer.alloc(PAGE),
    definition('MSysObjects', names.length),
    definition('VCPA_CAMA_PERMITS', permits.length - 1 + missing),
    definition('VCPA_CAMA_PARCEL', parcels.length),
    definition('VCPA_CAMA_SITUS', situs.length),
    dataPage(2, rows('MSysObjects', names)),
    dataPage(3, rows('VCPA_CAMA_PERMITS', permits).map(damage), 2),
    dataPage(4, rows('VCPA_CAMA_PARCEL', parcels)),
    dataPage(0x4c41564c, [wide('OTHER'), wide(long)]),
    dataPage(5, rows('VCPA_CAMA_SITUS', situs)),
  ])
}

async function run(file, params) {
  const records = {}
  const capture = { name: 'cama', request: { method: 'GET', url } }
  await assemble({
    sources: { cama_export: [{ captures: [capture] }] },
    params,
    emit: async (record) => void (records[record.record_key] = record),
    tools: {
      listZipMembers: () => [{ name: 'CAMA.accdb', size: file.length }],
      *openChunks() {
        // Not on page borders of the buffer, as a real chunk may be a view.
        for (let at = 0; at < file.length; at += PAGE * 3)
          yield {
            bytes: Buffer.concat([Buffer.from([0]), file.subarray(at, at + PAGE * 3)]).subarray(1),
          }
      },
      createSpillStore() {
        const items = []
        return {
          bucketCount: 1,
          put: (key, value) => items.push(JSON.parse(JSON.stringify({ key, value }))),
          readBucket: () => items,
          close() {},
        }
      },
    },
  })
  return records
}

test('groups all permits of a parcel, and keeps permits of parcels no longer listed', async () => {
  const records = await run(database())
  assert.deepEqual(Object.keys(records).sort(), ['1000009-1', '1000009-2', '123400000010'])
  const { exported, parcel, situs, permits } = records['123400000010'].captures[0].json
  assert.equal(parcel.APRBLDG, 5)
  assert.equal(exported, '2026-12-20')
  assert.equal(parcel.PARID, '1000001')
  assert.deepEqual(
    situs.map((s) => s.ADRSTR),
    ['SAMPLE OAK', 'OTHER', 'NOT NUMBERED'],
  )
  assert.deepEqual(
    permits.map((p) => [p.NUM, p.PERMDT, p.WORK_DESC, p.CONTRACTOR, p.AMOUNT]),
    [
      [null, null, 'MISCELLANEOUS', null, null],
      ['B-1', '1999-01-02', long, null, null],
      ['B-2', '2004-05-06', null, 'Sample Roofing Inc.', 9000.5],
    ],
  )
  assert.equal(records['1000009-1'].captures[0].json.permits[0].NUM, 'X2')
  assert.deepEqual(records['1000009-1'].parcel, { parcel_identifier: '1000009' })
})
test('emits only the parcels asked for', async () => {
  assert.deepEqual(Object.keys(await run(database(), { verification_ids: ['123400000010'] })), [
    '123400000010',
  ])
  await assert.rejects(
    run(database(), { verification_ids: ['123400000010', '000000000000'] }),
    /1 verification_ids have no permits/,
  )
})
test('fails when a table has other rows than it says', async () => {
  await assert.rejects(run(database({ missing: 1 })), /PERMITS has 6 rows, but 5 were read/)
})
test('fails on damaged rows', async () => {
  await assert.rejects(run(database({ memoRow: 7 })), /damaged row/)
  await assert.rejects(run(database({ memoRow: 0 })), /damaged row/)
  for (const damage of [
    (row) => row.writeUInt16LE(15, 0), // one column less
    (row) => row.writeUInt16LE(9, row.length - 4), // one variable value less
    (row) => row.writeUInt16LE(row.readUInt16LE(row.length - 6) + 1, row.length - 6), // half a character
    (row) => row.writeUInt16LE(row.readUInt16LE(row.length - 6) + 2, row.length - 6), // a number without its start
    (row) => row.writeUInt16LE(row.readUInt16LE(row.length - 8) - 2, row.length - 8), // a number cut short
  ])
    await assert.rejects(
      run(database({ damage: (row, i) => (i === 1 && damage(row), row) })),
      /damaged row/,
    )
})
test('fails without one table each', async () => {
  await assert.rejects(
    run(database({ situsTable: { Id: 4, Name: 'PARCEL' } })),
    /Expected one table each/,
  )
})
test('fails on a file that is cut off', async () => {
  const file = database()
  await assert.rejects(run(file.subarray(0, file.length - 100)))
})

async function transform(json) {
  const written = {}
  const links = []
  const rejected = []
  await handler({
    input: {
      captures: {
        captures: [
          {
            name: 'permits',
            request: { method: 'GET', url },
            provenance: { source_id: 'cama_export', kind: 'extract' },
          },
        ],
      },
      capture_documents: { permits: 'document' },
    },
    readCapture: async () => JSON.stringify(json),
    writeJson: async (key, data) => void (written[key] = data),
    writeRelationship: async ({ type, from, to }) => void links.push([type, from, to].join(' ')),
    map: () => {},
    reject: (reason) => void rejected.push(reason),
  })
  return { written, links, rejected }
}
const record = (change = {}, situs = {}) => ({
  exported: '2026-12-20',
  parcel: { PARID: '1', ALT_ID: '123400000010', LUC: '0100', APRBLDG: 5, LIVUNIT: 2 },
  situs: [
    {
      PARID: '1',
      ADRNO: 100,
      ADRSTR: 'SAMPLE OAK',
      ADRSUF: 'TR',
      CITYNAME: 'COUNTY',
      ZIP1: '32114',
      ...situs,
    },
  ],
  permits: [{ PARID: '1', TAXYR: 2027, NUM: 'B-1', PERMDT: '2004-05-06', ...change }],
})

test('writes every permit of a parcel', async () => {
  const json = record({ WHY: 'ROOF', CONTRACTOR: 'Sample Roofing Inc.', COMPL_DATE: '2004-06-01' })
  json.permits.push({ PARID: '1', TAXYR: 2027, NUM: null, PERMDT: null, CONTRACTOR: 'OWNER' })
  const { written, links } = await transform(json)
  assert.deepEqual(written.property_improvement_1, {
    permit_number: 'B-1',
    permit_issue_date: '2004-05-06',
    improvement_type: 'Roofing',
    improvement_status: 'Completed',
    improvement_action: null,
    completion_date: '2004-06-01',
    contractor_type: null,
    is_owner_builder: null,
  })
  assert.equal(written.property_improvement_2.permit_number, null)
  assert.equal(written.property_improvement_2.is_owner_builder, true)
  assert.equal(written.company_1.name, 'SAMPLE ROOFING INC.')
  assert.equal(written.company_2, undefined)
  assert.equal(written.property.property_type, 'Building')
  assert.equal(written.property.number_of_units, 2)
  assert.equal(written.normalized_address.street_suffix_type, 'Trl')
  assert.equal(written.normalized_address.city_name, null)
  assert.equal(links.filter((l) => l.startsWith('property_has_property_improvement')).length, 2)
  assert.equal(links.filter((l) => l.startsWith('property_improvement_has_address')).length, 1)
})
test('keeps a permit with unusable dates', async () => {
  for (const [change, issued, completed] of [
    [{ PERMDT: '1905-03-14' }, null, null],
    [{ PERMDT: '5025-07-24' }, null, null],
    [{ PERMDT: '2027-03-24', COMPL_DATE: '2024-04-08' }, null, '2024-04-08'],
    [{ PERMDT: '2004-05-06', COMPL_DATE: '2003-01-01' }, '2004-05-06', null],
    [{ PERMDT: null, COMPL_DATE: '2003-01-01' }, null, '2003-01-01'],
  ]) {
    const { property_improvement_1: p } = (await transform(record(change))).written
    assert.equal(p.permit_issue_date, issued)
    assert.equal(p.completion_date, completed)
    assert.equal(p.improvement_status, completed ? 'Completed' : 'Permitted')
  }
})
test('names the kind of work only when the source does', async () => {
  for (const [WHY, WORK_DESC, type] of [
    ['MECH', 'NEW TOWNHOUSE', 'MechanicalHVAC'],
    ['RES', 'Inground pool', 'PoolSpaInstallation'],
    ['RES', 'UNKNOWN', 'ResidentialConstruction'],
    [null, 'NEW SFR', 'ResidentialConstruction'],
    [null, 'SINGLE FAMILY-DETACH', 'ResidentialConstruction'],
    [null, 'REPLACE A/C', 'MechanicalHVAC'],
    [null, 'SCREEN POOL ENCLOSURE', 'ScreenEnclosure'],
    [null, 'INTERIOR DEMO', 'Demolition'],
    ['RES', 'IMPACT CITY', null],
    [null, 'POOL FENCE', 'Fencing'],
    [null, 'POOL SC ENCL', 'ScreenEnclosure'],
    [null, 'INGROUND SWIMMING POOL WITH SCREEN', 'PoolSpaInstallation'],
    ['RES', 'NEW BATHROOM, DEMO BY OTHERS', 'ResidentialConstruction'],
    [null, 'ROOF TOP A/C', 'MechanicalHVAC'],
    [null, 'DUMPSTER SCREEN', null],
    [null, '10X12 WOOD SHED', 'GeneralBuilding'],
    [null, 'REPLACEMENT OF EXISTING GARAGE DOOR', 'ExteriorOpeningsAndFinishes'],
    [null, 'REPLACE 3 INTERIOR DOORS', null],
    [null, 'REPLACE 3 WINDOWS', 'ExteriorOpeningsAndFinishes'],
    [null, 'WINDOWS UNDER EXISTING ROOF', 'ExteriorOpeningsAndFinishes'],
    [null, 'ROOM UNDER EXISTING ROOF', null],
    [null, 'LOW SLOPE ROOF', 'Roofing'],
    [null, 'ROOF MOUNTED SOLAR POOL HEATER', 'Solar'],
    [null, 'MISCELLANEOUS', null],
    ['SIGN', 'WALL SIGN', null],
  ]) {
    const { written } = await transform(record({ WHY, WORK_DESC }))
    assert.equal(written.property_improvement_1.improvement_type, type, WORK_DESC)
  }
})
test('does not call a cancelled permit completed', async () => {
  for (const [WORK_DESC, cancelled] of [
    ['"VOID PERMIT" REROOF', true],
    ['DEMO (VOID)', true],
    ['PERMIT VOIDED', true],
    ['NEW SFR / PERMIT CANCELLED / REPLACED WITH 1', true],
    ['ADDITION CANCELED', true],
    ['RENOVATION (VOIDED PERMIT 21-1)', false],
    ['SFR LAST PERMIT CANCELLED', false],
    ['POLYURETHANE FOR REPAIR/VOID FILL', false],
  ]) {
    const change = { WORK_DESC, COMPL_DATE: '2005-01-01' }
    const { property_improvement_1: p } = (await transform(record(change))).written
    const expected = cancelled ? ['Cancelled', null] : ['Completed', '2005-01-01']
    assert.deepEqual([p.improvement_status, p.completion_date], expected, WORK_DESC)
  }
})
test('does not take a company for a home owner', async () => {
  const { written } = await transform(record({ CONTRACTOR: "HOMEOWNER'S SAMPLE INC" }))
  assert.equal(written.property_improvement_1.is_owner_builder, null)
  assert.equal(written.company_1.name, "HOMEOWNER'S SAMPLE INC")
  const owner = await transform(record({ CONTRACTOR: 'OWNER = SAMPLE INC' }))
  assert.equal(owner.written.property_improvement_1.is_owner_builder, true)
  assert.equal(owner.written.company_1, undefined)
})
test('keeps numbers that differ only by a space apart', async () => {
  const { written } = await transform(record({ NUM: ' 3491D' }))
  assert.equal(written.property_improvement_1.permit_number, ' 3491D')
})
test('leaves a missing or malformed street empty', async () => {
  for (const situs of [
    { ADRSTR: 'NO STREET', ADRSUF: null, ADRNO: null },
    { UNITNO: 'ET AL' },
    { ADRSTR: 'AVENUE E', ADRSUF: null },
  ]) {
    const { normalized_address: a } = (await transform(record({}, situs))).written
    assert.deepEqual([a.street_number, a.street_name, a.street_suffix_type], [null, null, null])
    assert.equal(a.postal_code, '32114')
  }
})
test('links a permit without a listed parcel to the key of the appraiser', async () => {
  const { written, links } = await transform({ ...record(), parcel: null, situs: [] })
  assert.deepEqual(written.parcel, { parcel_identifier: '1' })
  assert.equal(written.property, undefined)
  assert.ok(links.includes('parcel_has_property_improvement parcel property_improvement_1'))
})
test('rejects permits of another parcel', async () => {
  const json = record()
  json.permits.push({ PARID: '2' })
  assert.deepEqual((await transform(json)).rejected, ['MISMATCHED_PERMITS'])
})
