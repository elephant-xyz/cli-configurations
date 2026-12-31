import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from '../states/FL/Volusia/transforms/tax/handler.js'

const HEADER = [
  'PARID', 'TAXYR', 'ROLL', 'ALT_ID', 'DORPID', 'SECTION', 'TOWNSHIP', 'RANGE',
  'SUBDIVISION', 'BLOCK', 'LOT', 'TAXDIST', 'MKTAREA', 'NBHD', 'NBHD_DESC',
  'PC', 'PC_DESC', 'CRA', 'LANDJUST', 'IMPRJUST', 'TOTJUST', 'LANDCLASS',
  'ADRPRE', 'ADRNO', 'ADRDIR', 'ADRSTR', 'ADRSUF', 'UNITNO', 'CITYNAME',
  'STATECODE', 'ZIP1', 'ADDRFULL', 'CLASS', 'LOC2', 'BLDGCOUNT', 'LIVUNIT',
  'RES_BEDROOM', 'RES_BATHROOM', 'RES_TOTAL_SFLA', 'RES_MAX_STORIES',
  'COM_BLDGCOUNT', 'COM_MAX_STORIES', 'COM_BUSLA', 'COM_TOTALAREA', 'CALCACRES',
  'HXFLAG', 'LASTSALEDT', 'LASTSALEPRICE', 'OWNER1', 'OWNER2', 'CAREOF',
  'MAILADDR1', 'MAILADDR2', 'MAILADDR3', 'MAILCITY', 'MAILSTATE', 'MAILZIP',
  'POSTALCODE', 'MAILCOUNTRY', 'SUBDIV', 'LEGAL1', 'LEGAL2', 'LEGAL3',
  'DATECREATE', 'LANDCOUNT', 'LANDACRES', 'LANDSQFT', 'MISCCOUNT',
  'STXBL', 'NSTXBL', 'COTXBL', 'CITXBL',
]

function makeRow(overrides = {}) {
  return {
    PARID: '1234567',
    TAXYR: '2027',
    ROLL: 'REAL',
    ALT_ID: '123400000010',
    SECTION: '10',
    TOWNSHIP: '15',
    RANGE: '32',
    BLOCK: '01',
    LOT: '0005',
    PC: '0100',
    LANDJUST: '50000',
    IMPRJUST: '200000',
    TOTJUST: '250000',
    ADRNO: '100',
    ADRSTR: 'SAMPLE OAK',
    ADRSUF: 'DR',
    CITYNAME: 'DAYTONA BEACH',
    STATECODE: 'FL',
    ZIP1: '32114',
    ADDRFULL: '100 SAMPLE OAK DR',
    BLDGCOUNT: '1',
    LIVUNIT: '1',
    SUBDIV: 'SAMPLE ESTATES',
    LEGAL1: 'LOT 5 BLK 1 SAMPLE ESTATES',
    LEGAL2: 'PER OR 1000 PG 200',
    LEGAL3: 'CONT 100 FT',
    STXBL: '225000',
    COTXBL: '200000',
    CITXBL: '200000',
    ...overrides,
  }
}

function makeCsv(rowObj, columns = HEADER) {
  const hdrLine = columns.map((k) => `"${k}"`).join(',')
  const valLine = columns.map((k) => `"${rowObj[k] ?? ''}"`).join(',')
  return `${hdrLine}\n${valLine}\n`
}

async function runVolusiaTax(csvText, parcelId = '123400000010') {
  const written = {}
  let outcome = null
  await handler({
    input: {
      captures: {
        request_identifier: parcelId,
        captures: [
          {
            name: 'roll',
            request: {
              method: 'POST',
              url: 'https://vcpa.vcgov.org/api/export/parcel',
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
              body: `search_type=rpc&short_parcel_id=${parcelId}`,
            },
          },
        ],
      },
      capture_documents: { roll: 'source_doc_roll' },
    },
    readCapture: async (name) => {
      assert.equal(name, 'roll')
      return csvText
    },
    writeJson: async (key, data) => {
      written[key] = data
    },
    writeRelationship: async () => {},
    map: () => {},
    skip: (reason) => {
      outcome = { kind: 'skip', reason }
    },
    reject: (reason) => {
      outcome = { kind: 'reject', reason }
    },
    block: (reason) => {
      outcome = { kind: 'block', reason }
    },
  })
  return { written, outcome }
}

test('parses VCPA working roll CSV when LEGAL3 contains unescaped interior double quotes', async () => {
  const csv = makeCsv(
    makeRow({
      LEGAL3: 'S 89D 15\' 30" E 50 FT TO "TR 12" COR',
    }),
  )
  const { written, outcome } = await runVolusiaTax(csv)
  assert.equal(outcome, null)
  assert.equal(written.property.parcel_identifier, '123400000010')
  assert.equal(written.tax.tax_year, 2027)
  assert.equal(written.tax.property_market_value_amount, 250000)
  assert.equal(
    written.property.property_legal_description_text,
    'LOT 5 BLK 1 SAMPLE ESTATESPER OR 1000 PG 200S 89D 15\' 30" E 50 FT TO "TR 12" COR',
  )
})

test('parses VCPA working roll CSV when a field ends with an unescaped double quote', async () => {
  const csv = makeCsv(
    makeRow({
      LEGAL2: 'N 45D 00\' 15"',
      LEGAL3: 'E 20 FT TO LOT "B"',
    }),
  )
  const { written, outcome } = await runVolusiaTax(csv)
  assert.equal(outcome, null)
  assert.equal(
    written.property.property_legal_description_text,
    'LOT 5 BLK 1 SAMPLE ESTATESN 45D 00\' 15"E 20 FT TO LOT "B"',
  )
})

test('preserves RFC-4180 doubled quotes when present in VCPA CSV', async () => {
  const csv = makeCsv(
    makeRow({
      LEGAL3: 'LOT ""A"" SECTION 1',
    }),
  )
  const { written, outcome } = await runVolusiaTax(csv)
  assert.equal(outcome, null)
  assert.equal(
    written.property.property_legal_description_text,
    'LOT 5 BLK 1 SAMPLE ESTATESPER OR 1000 PG 200LOT "A" SECTION 1',
  )
})

test('still blocks UNEXPECTED_ROLL_COLUMNS when required column is missing or body is unquoted', async () => {
  const missingCols = HEADER.filter((c) => c !== 'TOTJUST')
  const res1 = await runVolusiaTax(makeCsv(makeRow(), missingCols))
  assert.deepEqual(res1.outcome, { kind: 'block', reason: 'UNEXPECTED_ROLL_COLUMNS' })

  const res2 = await runVolusiaTax('<html><body>Service Unavailable</body></html>')
  assert.deepEqual(res2.outcome, { kind: 'block', reason: 'UNEXPECTED_ROLL_COLUMNS' })
})

test('rejects AMBIGUOUS_ROLL_MATCH if a literal quote-comma-quote shifts column count', async () => {
  const csv = makeCsv(makeRow({ LEGAL3: 'PART "A","B" END' }))
  const { outcome } = await runVolusiaTax(csv)
  assert.deepEqual(outcome, { kind: 'reject', reason: 'AMBIGUOUS_ROLL_MATCH' })
})

test('preserves RFC-4180 decoding on valid fields in the same row as an unescaped quote field', async () => {
  const csv = makeCsv(
    makeRow({
      LEGAL1: 'LOT ""A"" ',
      LEGAL2: 'PER OR 1000 PG 200 ',
      LEGAL3: 'S 89D 15" E',
    }),
  )
  const { written, outcome } = await runVolusiaTax(csv)
  assert.equal(outcome, null)
  assert.equal(
    written.property.property_legal_description_text,
    'LOT "A" PER OR 1000 PG 200 S 89D 15" E',
  )
})

test('preserves RFC-4180 escaped quote-comma-quote when the CSV is valid RFC-4180', async () => {
  const csv = makeCsv(makeRow({ LEGAL2: 'REF ""X"",""Y"" ' }))
  const { written, outcome } = await runVolusiaTax(csv)
  assert.equal(outcome, null)
  assert.equal(
    written.property.property_legal_description_text,
    'LOT 5 BLK 1 SAMPLE ESTATESREF "X","Y" CONT 100 FT',
  )
})

test('rejects ambiguous merge-and-split quote boundaries instead of corrupting legal fields', async () => {
  const csv = makeCsv(
    makeRow({
      LEGAL1: 'S 15"',
      LEGAL2: '"E',
      LEGAL3: 'PART "A","B" END',
    }),
  )
  const { outcome } = await runVolusiaTax(csv)
  assert.deepEqual(outcome, { kind: 'reject', reason: 'AMBIGUOUS_ROLL_MATCH' })
})

test('rejects missing opening quote in numeric column even when paired with split quote-comma-quote', async () => {
  const csv = makeCsv(
    makeRow({
      LEGAL3: 'PART "A","B" END',
      MISCCOUNT: '1',
      STXBL: '225000',
      NSTXBL: '12345',
    }),
  ).replace('"225000","12345"', '"225000",12345"')
  const { outcome } = await runVolusiaTax(csv)
  assert.notEqual(outcome, null)
})

test('parses VCPA working roll CSV when LEGAL3 contains an unescaped quote followed by comma-space', async () => {
  const csv = makeCsv(makeRow({ LEGAL3: 'S 89D 15", E 50 FT' }))
  const { written, outcome } = await runVolusiaTax(csv)
  assert.equal(outcome, null)
  assert.equal(
    written.property.property_legal_description_text,
    'LOT 5 BLK 1 SAMPLE ESTATESPER OR 1000 PG 200S 89D 15", E 50 FT',
  )
})

test('decodes mixed escaped and unescaped quotes within a single data field', async () => {
  const csv = makeCsv(makeRow({ LEGAL3: 'LOT ""A"" S 89D 15" E' }))
  const { written, outcome } = await runVolusiaTax(csv)
  assert.equal(outcome, null)
  assert.equal(
    written.property.property_legal_description_text,
    'LOT 5 BLK 1 SAMPLE ESTATESPER OR 1000 PG 200LOT "A" S 89D 15" E',
  )
})

test('still blocks UNEXPECTED_ROLL_COLUMNS when an optional header contains an unescaped quote', async () => {
  const badCols = HEADER.map((c) => (c === 'LEGAL1' ? 'LE"GAL1' : c))
  const row = makeRow()
  row['LE"GAL1'] = row.LEGAL1
  const { outcome } = await runVolusiaTax(makeCsv(row, badCols))
  assert.deepEqual(outcome, { kind: 'block', reason: 'UNEXPECTED_ROLL_COLUMNS' })
})
