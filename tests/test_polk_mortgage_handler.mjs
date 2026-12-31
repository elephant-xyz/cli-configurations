import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from '../states/FL/Polk/transforms/mortgage/handler.js'

const INSTRUMENT_NUM = '2026000001'
const RECORD_DATE = '2026-02-09'
const BOOK = 12345
const PAGE = 100

const BODY_PAGE_1 = `
THIS MORTGAGE ("Security Instrument") is given on February 5, 2026.
The mortgagor is SAMPLE BORROWER ("Borrower").
"Lender" is SAMPLE LENDING CORP. Lender is a corporation organized under the laws of Florida.
Borrower owes Lender the principal sum of $250,000.00 Dollars (U.S. $250,000.00).
This debt is evidenced by Borrower's promissory note dated February 5, 2026 ("Note"),
which provides that the debt, if not paid earlier, must be paid in full not later than March 1, 2056.
This Security Instrument secures property which currently has the address of 100 SAMPLE OAK DR, LAKELAND, FL 33801.
`

function makeMortgageIndex() {
  const base = {
    file_num: INSTRUMENT_NUM,
    doc_id: 999001,
    doc_type: 'MTG',
    rec_date: `${RECORD_DATE}T00:00:00`,
    book: BOOK,
    page: PAGE,
    doc_status: 'V',
    _total_rows: 2,
  }
  return [
    { ...base, party_code: 'D', party_name: 'BORROWER SAMPLE' },
    { ...base, party_code: 'R', party_name: 'SAMPLE LENDING CORP' },
  ]
}

async function runPolkMortgage(ocrPages, indexRows = makeMortgageIndex(), requestIdentifier = INSTRUMENT_NUM) {
  const written = {}
  let outcome = null
  await handler({
    input: {
      captures: {
        request_identifier: requestIdentifier,
        captures: [
          {
            name: 'mortgage',
            request: { method: 'POST', url: 'https://apps.polkcountyclerk.net/browserviewor/api/search' },
          },
          {
            name: 'document',
            request: { method: 'POST', url: 'https://apps.polkcountyclerk.net/browserviewor/api/pdf' },
          },
        ],
      },
      capture_documents: {
        mortgage: 'doc_mortgage',
        document: 'doc_pdf',
      },
    },
    readCapture: async (name) => {
      assert.equal(name, 'mortgage')
      return JSON.stringify(indexRows)
    },
    readCaptureBytes: (name) => {
      assert.equal(name, 'document')
      return Buffer.from('%PDF-1.4 synthetic')
    },
    ocr: () => ocrPages,
    writeJson: async (key, data) => {
      written[key] = data
    },
    writeRelationship: async () => {},
    map: () => {},
    reject: (reason) => {
      outcome = { kind: 'reject', reason }
    },
  })
  return { written, outcome }
}

test('matches Polk recording stamp when two-column OCR interleaves Prepared-By lines between stamp lines', async () => {
  const interleavedPage1 = [
    `INSTR # ${INSTRUMENT_NUM}`,
    'This Instrument Prepared By:',
    `BK ${BOOK} Pgs 0${PAGE}-0115 PG(s) 16`,
    'Sample Title Company LLC',
    'RECORDED 02/09/2026 02:34:56 PM',
    '100 Main Street Suite 200',
    'Lakeland FL 33801 SAMPLE CLERK,',
    'CLERK OF COURT POLK COUNTY',
    'After Recording Return To:',
    'Sample Mortgage Servicer',
    BODY_PAGE_1,
  ].join('\n')

  const pages = [
    { vision: interleavedPage1, livetext: interleavedPage1 },
    { vision: 'Page 2 continuation', livetext: 'Page 2 continuation' },
    { vision: 'Page 3 continuation', livetext: 'Page 3 continuation' },
    { vision: 'Page 4 continuation', livetext: 'Page 4 continuation' },
  ]

  const { written, outcome } = await runPolkMortgage(pages)
  assert.equal(outcome, null)
  assert.equal(written.loan.loan_identifier, `12105:${INSTRUMENT_NUM}`)
  assert.equal(written.loan.loan_amount, 250000)
  assert.equal(written.normalized_address.street_number, '100')
  assert.equal(written.normalized_address.street_name, 'SAMPLE OAK')
  assert.equal(written.normalized_address.city_name, 'LAKELAND')
})

test('falls back to livetext or tesseract OCR engine when vision misreads the Polk recording stamp', async () => {
  const garbledVision = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `WW ${BOOK} PGS ${PAGE}-0115 PG(s) 16`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'SAMPLE CLERK, CLERK OF COURT POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')
  const cleanStamp = [
    `INSTR = ${INSTRUMENT_NUM}`,
    `BK ${BOOK} Pgs ${PAGE}-0115 PG(s) 16`,
    '02/09/2026 02:34:56 PM',
    'SAMPLE CLERK, CLERK OF COURT POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')

  for (const engine of ['livetext', 'tesseract']) {
    const pages = [
      { vision: garbledVision, [engine]: cleanStamp },
      { vision: 'Page 2', [engine]: 'Page 2' },
      { vision: 'Page 3', [engine]: 'Page 3' },
      { vision: 'Page 4', [engine]: 'Page 4' },
    ]
    const { written, outcome } = await runPolkMortgage(pages)
    assert.equal(outcome, null)
    assert.equal(written.loan.loan_identifier, `12105:${INSTRUMENT_NUM}`)
  }
})

test('matches Polk stamp with punctuation after RECORDED or preceded by a long Return-To header', async () => {
  const longHeader = 'Return To: Sample Title & Escrow Services LLC, Attn: Post-Closing Department, '.repeat(7)
  const page1 = [
    longHeader,
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} Pgs ${PAGE}-0115 PG(s) 16`,
    'RECORDED: 02/09/2026',
    'SAMPLE CLERK, CLERK OF COURT POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')
  const pages = [
    { vision: page1 },
    { vision: 'Page 2' },
    { vision: 'Page 3' },
    { vision: 'Page 4' },
  ]
  const { written, outcome } = await runPolkMortgage(pages)
  assert.equal(outcome, null)
  assert.equal(written.deed.book, String(BOOK))
  assert.equal(written.deed.page, String(PAGE))
})

test('rejects conflicting recording stamps, PRINTED dates, and contradictory cross-engine principals', async () => {
  // Wrong stamp followed by matching prior-document reference
  const wrongThenRef = [
    'INSTR # 2026999999',
    'BK 99999 Pgs 500-510',
    'RECORDED 02/08/2026 09:15:00 AM',
    'POLK COUNTY',
    `Prior ref INSTR # ${INSTRUMENT_NUM} BK ${BOOK} Pgs ${PAGE} RECORDED 02/09/2026`,
    BODY_PAGE_1,
  ].join('\n')
  assert.deepEqual(
    (await runPolkMortgage([{ vision: wrongThenRef }, { vision: 'P2' }, { vision: 'P3' }, { vision: 'P4' }])).outcome,
    { kind: 'reject', reason: 'STAMP_INDEX_MISMATCH' },
  )

  // Conflicting RECORDED date alongside matching PRINTED timestamp
  const recordedVsPrinted = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} Pgs ${PAGE}-0115`,
    'RECORDED 02/08/2026 9:15 AM',
    'PRINTED 02/09/2026 12:00 PM',
    'POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')
  assert.deepEqual(
    (await runPolkMortgage([{ vision: recordedVsPrinted }, { vision: 'P2' }, { vision: 'P3' }, { vision: 'P4' }])).outcome,
    { kind: 'reject', reason: 'STAMP_INDEX_MISMATCH' },
  )

  // Contradictory principal between vision (unreadable stamp) and livetext (verified stamp)
  const visionHighPrincipal = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `WW ${BOOK} PGS ${PAGE}-0115`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'POLK COUNTY',
    BODY_PAGE_1.replaceAll('$250,000.00', '$850,000.00'),
  ].join('\n')
  const livetextLowPrincipal = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} Pgs ${PAGE}-0115`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')
  const conflictRes = await runPolkMortgage([
    { vision: visionHighPrincipal, livetext: livetextLowPrincipal },
    { vision: 'P2', livetext: 'P2' },
    { vision: 'P3', livetext: 'P3' },
    { vision: 'P4', livetext: 'P4' },
  ])
  assert.deepEqual(conflictRes.outcome, { kind: 'reject', reason: 'CONFLICTING_PRINCIPAL' })

  // Alternate engine has internally conflicting principals ($250k and $850k)
  const altInternalConflict = `${livetextLowPrincipal}\nprincipal sum of $850,000.00`
  const altConflictRes = await runPolkMortgage([
    { vision: livetextLowPrincipal, livetext: altInternalConflict },
    { vision: 'P2', livetext: 'P2' },
    { vision: 'P3', livetext: 'P3' },
    { vision: 'P4', livetext: 'P4' },
  ])
  assert.deepEqual(altConflictRes.outcome, { kind: 'reject', reason: 'CONFLICTING_PRINCIPAL' })

  // Conflicting principal where one engine has garbled "pr0missory note" must still reject
  const garbledNotePrincipal = livetextLowPrincipal.replace('promissory note', 'pr0missory note')
  const highPrincipal = livetextLowPrincipal.replaceAll('$250,000.00', '$850,000.00')
  assert.deepEqual(
    (await runPolkMortgage([
      { vision: garbledNotePrincipal, livetext: highPrincipal },
      { vision: 'P2', livetext: 'P2' },
      { vision: 'P3', livetext: 'P3' },
      { vision: 'P4', livetext: 'P4' },
    ])).outcome,
    { kind: 'reject', reason: 'CONFLICTING_PRINCIPAL' },
  )

  // Revolving credit-limit exclusion applies across engines and across split pages
  const helocVision = `${livetextLowPrincipal}\nHome Equity Line of Credit`
  assert.deepEqual(
    (await runPolkMortgage([
      { vision: helocVision, livetext: livetextLowPrincipal },
      { vision: 'P2', livetext: 'P2' },
      { vision: 'P3', livetext: 'P3' },
      { vision: 'P4', livetext: 'P4' },
    ])).outcome,
    { kind: 'reject', reason: 'MISSING_PRINCIPAL' },
  )
  assert.deepEqual(
    (await runPolkMortgage([
      { vision: `${livetextLowPrincipal}\nHome Equity Line of` },
      { livetext: 'Credit agreement continuation' },
      { vision: 'P3' },
      { vision: 'P4' },
    ])).outcome,
    { kind: 'reject', reason: 'MISSING_PRINCIPAL' },
  )

  // Non-recording timestamp labels (prefix or suffix) must reject
  for (const label of [
    'PRINTED - 02/09/2026 02:34 PM',
    'PRINTED : 02/09/2026 02:34 PM',
    'FILED ON 02/09/2026 02:34 PM',
    '02/09/2026 02:34 PM (PRINTED)',
  ]) {
    const p1 = [`INSTR # ${INSTRUMENT_NUM}`, `BK ${BOOK} Pgs ${PAGE}-0115`, label, 'POLK COUNTY', BODY_PAGE_1].join('\n')
    assert.deepEqual(
      (await runPolkMortgage([{ vision: p1 }, { vision: 'P2' }, { vision: 'P3' }, { vision: 'P4' }])).outcome,
      { kind: 'reject', reason: 'STAMP_INDEX_MISMATCH' },
    )
  }

  // Fully readable contradictory stamp in one engine must reject even when POLK COUNTY is garbled
  const conflictingEngineStamp = [
    'INSTR # 2026999999',
    'BK 99999 Pgs 500-510',
    'RECORDED 02/08/2026 09:15:00 AM',
    'P0LK COUNTY',
    BODY_PAGE_1,
  ].join('\n')
  assert.deepEqual(
    (await runPolkMortgage([
      { vision: conflictingEngineStamp, livetext: livetextLowPrincipal },
      { vision: 'P2', livetext: 'P2' },
      { vision: 'P3', livetext: 'P3' },
      { vision: 'P4', livetext: 'P4' },
    ])).outcome,
    { kind: 'reject', reason: 'STAMP_INDEX_MISMATCH' },
  )

  // Nonadjacent pages with missing page 2 on one engine must not fabricate a principal across the gap
  const gapHeader = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} Pgs ${PAGE}-0115`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'POLK COUNTY',
    'Property Address: 100 SAMPLE OAK DR, LAKELAND, FL 33801.',
    'Evidenced by promissory note. The principal sum of',
  ].join('\n')
  assert.deepEqual(
    (await runPolkMortgage([
      { vision: gapHeader },
      { livetext: 'Intervening page 2 text separating clauses.' },
      { vision: '$250.00 in late fees.' },
      { vision: 'P4' },
    ])).outcome,
    { kind: 'reject', reason: 'MISSING_PRINCIPAL' },
  )

  // Conflicting collateral split across complementary pages must reject
  assert.deepEqual(
    (await runPolkMortgage([
      { vision: `${livetextLowPrincipal}\nProperty Address:` },
      { livetext: '200 SAMPLE OAK DR, LAKELAND, FL 33801.' },
      { vision: 'P3' },
      { vision: 'P4' },
    ])).outcome,
    { kind: 'reject', reason: 'INVALID_COLLATERAL_ADDRESS' },
  )

  // Conflicting collateral street numbers (cross-engine or two distinct addresses in alternate engine) must reject
  const conflictingStreet = livetextLowPrincipal.replace('100 SAMPLE OAK DR', '200 SAMPLE OAK DR')
  const twoAddressesAlt = `${livetextLowPrincipal}\nProperty Address: 200 SAMPLE OAK DR, LAKELAND, FL 33801.`
  for (const alt of [conflictingStreet, twoAddressesAlt]) {
    assert.deepEqual(
      (await runPolkMortgage([
        { vision: livetextLowPrincipal, livetext: alt },
        { vision: 'P2', livetext: 'P2' },
        { vision: 'P3', livetext: 'P3' },
        { vision: 'P4', livetext: 'P4' },
      ])).outcome,
      { kind: 'reject', reason: 'INVALID_COLLATERAL_ADDRESS' },
    )
  }
})

test('reconciles explicit page range across and within engines and merges missing alternate terms', async () => {
  const visionNoRange = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} PGS ${PAGE}`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')
  const livetextWithRange = visionNoRange.replace(`PGS ${PAGE}`, `PGS ${PAGE}-0115`)
  const res = await runPolkMortgage([
    { vision: visionNoRange, livetext: livetextWithRange },
    { vision: 'P2', livetext: 'P2' },
  ])
  assert.deepEqual(res.outcome, { kind: 'reject', reason: 'INCOMPLETE_INSTRUMENT' })

  // Alternate engine with misread INSTR but readable matching BK/PGS range still catches truncation
  const livetextGarbledInstrRange = livetextWithRange.replace('INSTR', '1NSTR')
  assert.deepEqual(
    (await runPolkMortgage([{ vision: visionNoRange, livetext: livetextGarbledInstrRange }])).outcome,
    { kind: 'reject', reason: 'INCOMPLETE_INSTRUMENT' },
  )

  // Duplicate BK/PGS within same engine where second carries explicit page range on 1-page PDF
  const dupRangeSinglePage = visionNoRange.replace(`BK ${BOOK} PGS ${PAGE}`, `BK ${BOOK} PGS ${PAGE}\nBK ${BOOK} PGS ${PAGE}-0115`)
  assert.deepEqual(
    (await runPolkMortgage([{ vision: dupRangeSinglePage }])).outcome,
    { kind: 'reject', reason: 'INCOMPLETE_INSTRUMENT' },
  )

  // Body prose referencing a prior mortgage recorded on another date + book/page must not reject valid stamp
  const withPriorRec = `${livetextWithRange}\nPrior mortgage recorded 03/09/2025 in BK 9000 PG 1.\nPrior reference: BK ${BOOK} PGS 80-90.`
  assert.equal(
    (await runPolkMortgage([{ vision: withPriorRec }, { vision: 'P2' }, { vision: 'P3' }, { vision: 'P4' }])).outcome,
    null,
  )

  // Body prose "Prior mortgage recorded <date> <time>" cannot satisfy a stamp that lacks a recording date
  const proseDateOnly = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} PGS ${PAGE}-0115`,
    'POLK COUNTY',
    'Prior mortgage recorded 02/09/2026 02:34 PM in Book 9000 Page 1.',
    BODY_PAGE_1,
  ].join('\n')
  assert.deepEqual(
    (await runPolkMortgage([{ vision: proseDateOnly }, { vision: 'P2' }, { vision: 'P3' }, { vision: 'P4' }])).outcome,
    { kind: 'reject', reason: 'STAMP_INDEX_MISMATCH' },
  )

  // Matching vision stamp on page 1 + collateral available only in tesseract on page 2 succeeds
  const stampOnlyP1 = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} PGS ${PAGE}-0115`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'POLK COUNTY',
    'Borrower owes Lender the principal sum of $250,000.00 evidenced by promissory note.',
  ].join('\n')
  const tessCollateral = await runPolkMortgage([
    { vision: stampOnlyP1, livetext: stampOnlyP1, tesseract: stampOnlyP1 },
    { vision: 'P2', livetext: 'P2', tesseract: 'Property Address: 100 SAMPLE OAK DR, LAKELAND, FL 33801.' },
    { vision: 'P3', livetext: 'P3', tesseract: 'P3' },
    { vision: 'P4', livetext: 'P4', tesseract: 'P4' },
  ])
  assert.equal(tessCollateral.outcome, null)
  assert.equal(tessCollateral.written.normalized_address.street_number, '100')

  // Principal on page 1 (vision) + promissory note wording on page 2 (livetext only) succeeds
  const splitPrincipalNote = await runPolkMortgage([
    { vision: stampOnlyP1.replace('evidenced by promissory note.', '') + '\nProperty Address: 100 SAMPLE OAK DR, LAKELAND, FL 33801.' },
    { livetext: 'Evidenced by Borrower promissory note.' },
    { vision: 'P3' },
    { vision: 'P4' },
  ])
  assert.equal(splitPrincipalNote.outcome, null)
  assert.equal(splitPrincipalNote.written.loan.loan_amount, 250000)

  // Missing terms recovered from alternate engine; invalid 999-month term does not wipe valid 360-month term or end_date
  const sparsePrimary = `${stampOnlyP1}\nThe term of the loan is 360 months.\nProperty Address: 100 SAMPLE OAK DR, LAKELAND, FL 33801.`
  const richAlt = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} PGS ${PAGE}-0115`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'POLK COUNTY',
    'FHA Case No. 093-1234567 PURCHASE MONEY MORTGAGE',
    'Borrower grants this Mortgage as a first lien on the Property.',
    'The term of the loan is 999 months.',
    BODY_PAGE_1,
  ].join('\n')
  const merged = await runPolkMortgage([
    { vision: sparsePrimary, livetext: richAlt },
    { vision: 'P2', livetext: 'P2' },
    { vision: 'P3', livetext: 'P3' },
    { vision: 'P4', livetext: 'P4' },
  ])
  assert.equal(merged.outcome, null)
  assert.equal(merged.written.loan.note_date, '2026-02-05')
  assert.equal(merged.written.loan.end_date, '2056-03-01')
  assert.equal(merged.written.loan.loan_term_months, 360)
  assert.equal(merged.written.loan.mortgage_type, 'Fha')
  assert.equal(merged.written.loan.loan_purpose_type, 'Purchase')
  assert.equal(merged.written.loan.lien_priority_type, 'FirstLien')
})

test('still rejects STAMP_INDEX_MISMATCH for mismatched ids, missing county, undated body text, or pre-INSTR 1990s stamps', async () => {
  const cases = [
    `INSTR # 2026999999\nBK ${BOOK} Pgs ${PAGE}-0115\nRECORDED 02/09/2026 02:34:56 PM\nPOLK COUNTY\n${BODY_PAGE_1}`,
    `INSTR # ${INSTRUMENT_NUM}\nBK 99999 Pgs ${PAGE}-0115\nRECORDED 02/09/2026 02:34:56 PM\nPOLK COUNTY\n${BODY_PAGE_1}`,
    `INSTR # ${INSTRUMENT_NUM}\nBK ${BOOK} Pgs ${PAGE}-0115\nRECORDED 02/09/2026 02:34:56 PM\nOTHER COUNTY\n${BODY_PAGE_1}`,
    `INSTR # ${INSTRUMENT_NUM}\nBK ${BOOK} Pgs ${PAGE}-0115\n02/09/2026\nPOLK COUNTY\n${BODY_PAGE_1}`,
    `POLK OFF. REC.\n${BOOK} ${PAGE}\nLEGACY CLERK, CLERK OF COURT\n02/09/95\n${BODY_PAGE_1}`,
  ]
  for (const page1 of cases) {
    const pages = [{ vision: page1 }, { vision: 'Page 2' }, { vision: 'Page 3' }, { vision: 'Page 4' }]
    const { outcome } = await runPolkMortgage(pages)
    assert.deepEqual(outcome, { kind: 'reject', reason: 'STAMP_INDEX_MISMATCH' })
  }
})

// Mortgages recorded before the Clerk printed INSTR stamps carry a stamp in the margin:
// the last six digits of the file number, and the book and page.
const OLD_INDEX = makeMortgageIndex().map((r) => ({
  ...r, file_num: '91145574', book: 3040, page: 1711, rec_date: '1991-12-17T00:00:00',
}))
const OLD_BODY = `
THIS MORTGAGE ("Security Instrument") is given on December 10, 1991.
Borrower owes Lender the principal sum of Eighty Thousand and 00/100 Dollars (U.S. $80,000.00).
This debt is evidenced by Borrower's note dated the same date as this Security Instrument.
Documentary Tax Pd. $256.00 Intangible Tax Pd. $160.00
which has the address of 100 SAMPLE OAK DRIVE LAKELAND [Street] [City] Florida 33801 ("Property Address"); [Zip Code]
`
const runOld = (page1, rest = ['P2', 'P3', 'P4'], index = OLD_INDEX) =>
  runPolkMortgage([page1, ...rest].map((vision) => ({ vision })), index, String(index[0].file_num))

test('identifies a 1990s mortgage by two independent parts of its margin stamp', async () => {
  for (const [stamp, rest] of [
    ['145574\n3040\nPOLK OFF. REC.\nPAGE\n1711'],
    ['POLK OFF. REC.\n3040 1711', ['3040 1712', 'P3', 'P4']],
    ['145574', ['POLK OFF. REC.\n3040 1712', 'P3', 'P4']],
    ['stamp cut off', ['3040\nPAGE\n1712', '3040 1713', 'P4']],
  ]) {
    const { written, outcome } = await runOld(stamp + '\n' + OLD_BODY, rest)
    assert.equal(outcome, null, stamp)
    assert.equal(written.loan.loan_amount, 80000)
    assert.equal(written.loan.recording_date, '1991-12-17')
  }
})

test('rejects a 1990s mortgage whose margin stamp proves too little or belongs to another record', async () => {
  for (const [stamp, rest] of [
    ['145574\n1991 DEC 17 PM 4:27'],
    ['3040\nPOLK OFF. REC.\n1711'],
    ['145575\n3040\nPAGE\n1715\n1991 DEC 17 PM 4:27\nSubject to the first mortgage recorded in Official Records Book 3040, Page 1711, Clerk\'s File No. 91-145574.'],
    ['145575\n3040\nPAGE\n1715\nSubject to first mortgage recorded in O.R. Bk. 3040, Pg. 1711, Clerk\'s File #91-145574.'],
    ['145575\n3040\nPOLK OFF. REC.\n1715\n1991 DEC 17 PM 4:27'],
    ['INSTR # 2026999999\nBK 99999 PG 5\n145574\n3040 1711'],
    ['stamp cut off', ['3040 1711', '3040 1711', '3040 1711']],
  ]) {
    assert.deepEqual((await runOld(stamp + '\n' + OLD_BODY, rest)).outcome,
      { kind: 'reject', reason: 'STAMP_INDEX_MISMATCH' }, stamp)
  }
})

const STAMPED = [
  `INSTR # ${INSTRUMENT_NUM}`, `BK ${BOOK} Pgs ${PAGE}-0103`, 'RECORDED 02/09/2026 02:34:56 PM', 'POLK COUNTY',
].join('\n')
const runEngines = (vision, livetext) => runPolkMortgage([
  { vision, livetext }, ...['P2', 'P3', 'P4'].map((p) => ({ vision: p, livetext: p }))])

test('tolerates one engine misreading a digit of a stamp that another engine reads in full', async () => {
  for (const [from, to] of [['BK 12345', 'BK 12845'], ['2026000001', '2026000007'], ['2026000001', '202600000'], ['POLK COUNTY', 'FOLK COUNTY']]) {
    const { outcome } = await runEngines(STAMPED.replace(from, to) + BODY_PAGE_1, STAMPED + BODY_PAGE_1)
    assert.equal(outcome, null, to)
  }
  for (const [from, to] of [['POLK COUNTY', 'FILK COUNTY'], ['POLK COUNTY', 'PULK COUNT'], ['BK', '8K'], ['BK', '#K'], ['Pgs', 'Pos']])
    assert.equal((await runEngines(STAMPED.replace(from, to) + BODY_PAGE_1)).outcome, null, to)
  // Another instrument on the same day is not a misreading, even when its numbers are close.
  const other = STAMPED.replace('2026000001', '2026000002').replace('Pgs 100-0103', 'Pgs 104-0107')
  assert.equal((await runEngines(other + '\nRE-RECORDED\n' + STAMPED + BODY_PAGE_1, STAMPED + BODY_PAGE_1)).outcome?.reason, 'STAMP_INDEX_MISMATCH')
  assert.equal((await runEngines(STAMPED.replace('2026000001', '2026000999') + BODY_PAGE_1, STAMPED + BODY_PAGE_1)).outcome?.reason, 'STAMP_INDEX_MISMATCH')
  assert.equal((await runEngines(other.replace(/RECORDED.*/, '') + BODY_PAGE_1, STAMPED + BODY_PAGE_1)).outcome?.reason, 'STAMP_INDEX_MISMATCH')
  // The misread page still shows a cut instrument.
  assert.equal((await runPolkMortgage([{ vision: STAMPED.replace('-0103', '') + BODY_PAGE_1, livetext: STAMPED.replace('100-0103', '108-0115') + BODY_PAGE_1 },
    { vision: 'P2', livetext: 'P2' }])).outcome?.reason, 'INCOMPLETE_INSTRUMENT')
  // Without a full reading the misread digit still rejects.
  assert.equal((await runEngines(STAMPED.replace('BK 12345', 'BK 12845') + BODY_PAGE_1)).outcome?.reason, 'STAMP_INDEX_MISMATCH')
})

const withAddress = (clause) => BODY_PAGE_1.replace(/which currently has the address of .*/, clause)
const readAddress = async (vision, livetext) => {
  const { written, outcome } = await runEngines(STAMPED + withAddress(vision), livetext && STAMPED + withAddress(livetext))
  if (outcome) return outcome.reason
  const a = written.normalized_address
  return [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type,
    a.street_post_directional_text, a.unit_identifier, a.city_name, a.postal_code].filter(Boolean).join(' ')
}

test('reads the property address out of the captions and separators of the standard forms', async () => {
  for (const [clause, expected] of [
    ['which has the address of 100 SAMPLE OAK DR NORTH . LAKELAND (Street, Cityl, Florida 33811- ("Property Address"); [Zip Code]', '100 SAMPLE OAK Dr N LAKELAND 33811'],
    ['which has the address of 220 W. SAMPLE STREET. LAKELAND (Street, City] Florida 33801- (* Property Address"); (Zip Code)', '220 W SAMPLE St LAKELAND 33801'],
    ['which has the address of. 100 SAMPLE OAK DRIVE LAKELAND [Struat) Florida. 33809 .. ("Property Address"); (Zip Code)', '100 SAMPLE OAK Dr LAKELAND 33809'],
    ['which has the address of 100 SAMPLE OAK LOOP, WINTER HAVEN, [Street] [City] Florida 3 3 8 8 0 ("Property Address"); (Zip Code]', '100 SAMPLE OAK Loop WINTER HAVEN 33880'],
    ['which currently has the address of 100 SAMPLE OAK IN › LAKE WALES [Street] [City] , Florida 33853 [Zip Code]', '100 SAMPLE OAK Ln LAKE WALES 33853'],
    ['commonly known and addressed as: 100 SAMPLE OAK DR APT 5, HAINES CITY, F1 33844', '100 SAMPLE OAK Dr 5 HAINES CITY 33844'],
    ['Property Address: 100 SAMPLE OAK DR, UNIT B, LAKELAND, FL 33801', '100 SAMPLE OAK Dr B LAKELAND 33801'],
    ['Property Address: 100 SAMPLE ST. CHARLES DR, DAVENPORT, FL 33837', '100 SAMPLE ST CHARLES Dr DAVENPORT 33837'],
    ['Property Address: 12 AVENUE T SE WINTER HAVEN, FL 33880', '12 AVENUE T SE WINTER HAVEN 33880'],
  ]) assert.equal(await readAddress(clause), expected)
})

test('settles a misread city or ZIP with the other engine, never the street', async () => {
  const clause = 'which has the address of 100 SAMPLE OAK DR, LAKELAND [Street, City], Florida 33801 [Zip Code]'
  const read = '100 SAMPLE OAK Dr LAKELAND 33801'
  assert.equal(await readAddress(clause.replace('LAKELAND', 'MAKELAND'), clause), read)
  assert.equal(await readAddress(clause.replace('33801', '83801'), clause), read)
  for (const [from, to] of [['100', '109'], ['OAK', 'OAR'], ['DR', 'DR N'], ['DR', 'DR UNIT 4'], ['33801', '33811']])
    assert.equal(await readAddress(clause.replace(from, to), clause), 'INVALID_COLLATERAL_ADDRESS', to)
  assert.equal(await readAddress(clause.replace('100', '109').replace('LAKELAND', 'MAKELAND'), clause), 'INVALID_COLLATERAL_ADDRESS')
  assert.equal(await readAddress(clause.replace('100', '109').replace('33801', '3380I'), clause), 'INVALID_COLLATERAL_ADDRESS')
  assert.equal(await readAddress(clause.replace('33801', '3380I') + ' Commonly known as 109 SAMPLE OAK DR, LAKELAND, FL 33801'), 'INVALID_COLLATERAL_ADDRESS')
  assert.equal(await readAddress(clause.replace('DR', 'DR, #B'), clause.replace('DR', 'DR, #8')), 'INVALID_COLLATERAL_ADDRESS')
  assert.equal(await readAddress(clause.replace('DR', 'DR, UNIT B'), clause.replace('DR', 'DR, UNIT 8')), 'INVALID_COLLATERAL_ADDRESS')
})

test('never takes a party address, several properties or interleaved text for the property', async () => {
  for (const clause of [
    'to SAMPLE BANK, a corporation which has the address of 100 SAMPLE OAK DR, LAKELAND, FL 33801.',
    'The lender maintains its office on the premises located at 100 SAMPLE OAK DR, LAKELAND, FL 33801.',
    'Lender: SAMPLE UNION, whose principal office is on the premises located at 100 SAMPLE OAK DR, LAKELAND, FL 33801.',
    'Property Address: 100 SAMPLE OAK DR, 102 SAMPLE PINE DR, LAKELAND, FL 33801.',
    'Notices to Borrower shall be mailed to the property located at 100 SAMPLE OAK DR, LAKELAND, FL 33801.',
    'Notices to Borrower shall be mailed to the premises located at 100 SAMPLE OAK DR, LAKELAND, FL 33801.',
    'Lender\'s address is 100 SAMPLE OAK DR, LAKELAND, FL 33801.',
    'Property Address: 100 SAMPLE OAK DR and 102 SAMPLE OAK DR, LAKELAND, FL 33801.',
    'also known as: 1048 W SAMPLE ST Documentary Tax Pd LAKELAND, FL 33801.',
    'which has the address of 100 SAMPLE OAK DR, WEST LAKELAND, Florida 33801.',
    'which has the address of 100 SAMPLE OAK DR, TAMPA, Florida 33601.',
    'which has the address of 100 SAMPLE CI, POINCIANA, Florida 34759.',
  ]) assert.equal(await readAddress(clause), 'INVALID_COLLATERAL_ADDRESS', clause)
})

const withPromise = (promise) => BODY_PAGE_1
  .replace(/Borrower owes Lender the principal sum of .*\n.*\("Note"\),/, promise)
const readAmount = async (vision, livetext) => {
  const { written, outcome } = await runEngines(STAMPED + withPromise(vision), livetext && STAMPED + withPromise(livetext))
  return outcome ? outcome.reason : written.loan.loan_amount
}
const NOTE = " This debt is evidenced by Borrower's note. "

test('reads the principal as the forms print it, without the words "promissory note"', async () => {
  for (const [figure, expected] of [
    ['Dollars (U.S. $80,000.00).', 80000], ['Dollars (U.S. $ ****172,000.00).', 172000],
    ['Dollars (U.S. $. 125,000.00).', 125000], ['Dollars (U.S. $ 153, 225.00).', 153225],
    ['Dollars (U.S. $116, 420. 00).', 116420], ['Dollars (U.S. $ 4 0 , 0 0 0 . 0 0 ).', 40000],
    ['Dollars (U.S. $ 7 5, 3 9 6. 0 0 ).', 75396], ['Dollars (U.S. $ 75, 3 9 6. 0 0 ).', 75396],
    ['Dollars (U.S. S**57,600.00**).', 57600], ['Dollars (U.S. 10,488.73).', 10488.73], ['Dollars (U.S.S 73,800.00 ).', 73800], ['Dollars (U.S. $87.400.00).', 87400],
    ['Dollars (U.S. $250,00000).', 'MISSING_PRINCIPAL'], ['Dollars (U.S. $S8,000.00).', 'MISSING_PRINCIPAL'], ['Dollars (U.S. $25000000).', 'MISSING_PRINCIPAL'],
    ['Dollars (U.S. S2,000.00).', 'MISSING_PRINCIPAL'],
  ]) assert.equal(await readAmount('Borrower owes Lender the principal sum of Some Thousand ' + figure + NOTE), expected, figure)
  assert.equal(await readAmount('The debt is evidenced by a promissory note in the sum of Eighty Thousand Dollars (U.S. $80,000.00).'), 80000)
})

test('takes the reading that the printed documentary or intangible tax confirms', async () => {
  const promise = 'Borrower owes Lender the principal sum of Dollars (U.S. $80,000.00).' + NOTE
  const other = promise.replace('80,000', '30,000')
  assert.equal(await readAmount(other, promise), 'CONFLICTING_PRINCIPAL')
  for (const tax of ['MTG DOC 280.00', 'INTANG 160.00', 'Intangible Tax Pd. $160. 00'])
    assert.equal(await readAmount(other + tax, promise + tax), 80000, tax)
  // A dollar sign read as a digit needs the tax to say which figure it is.
  const unsigned = promise.replace('$80,000.00', '580,000.00')
  assert.equal(await readAmount(unsigned), 'MISSING_PRINCIPAL')
  assert.equal(await readAmount(unsigned + 'MTG DOC 280.00'), 'MISSING_PRINCIPAL')
  assert.equal(await readAmount(unsigned + 'MTG DOC 2,030.00'), 580000)
  // Another fee is no tax.
  for (const fee of ['RECORDING FEES 60.00', 'INTEREST 60.00', 'MTG DOC 60.00'])
    assert.equal(await readAmount(other + fee, promise + fee), 'CONFLICTING_PRINCIPAL', fee)
  // Two principals in one reading stay a conflict.
  assert.equal(await readAmount(other + 'MTG DOC 280.00 ' + promise), 'CONFLICTING_PRINCIPAL')
  assert.equal(await readAmount('Borrower owes Lender the principal sum of $80,000.00 Dollars (U.S. $30,000.00).' + NOTE + 'MTG DOC 280.00'), 'CONFLICTING_PRINCIPAL')
})

test('never takes a credit limit, a maximum lien or a fee for the principal', async () => {
  for (const promise of [
    'This Home Equity CreditLine Mortgage secures the principal sum of $80,000.00 INTANG 160.00',
    'This secures a line-of\ncredit in the principal sum of $80,000.00 INTANG 160.00',
    'This secures the maximum principal sum of $80,000.00 INTANG 160.00' + NOTE,
    'This Open-End Mortgage secures the principal sum of $80,000.00' + NOTE,
    'Borrower owes Lender the principal sum of the note, with a late fee of $1,500.00' + NOTE,
    'OPEN-END REAL ESTATE MORTGAGE. This secures the principal sum of $80,000.00' + NOTE,
    'This secures future advances up to an aggregate principal amount of $80,000.00' + NOTE,
    'Borrower promises to pay Lender all advances up to the principal sum of $80,000.00' + NOTE,
    'Borrower promises to pay Lender $1,500.00 per month' + NOTE,
    'Borrower promises to pay Lender in monthly payments of $1,500.00 beginning March 1, 2026' + NOTE,
    'Borrower promises to pay Lender $1,500.00 on the first day of each month' + NOTE,
    'Borrower promises to pay Lender an amount not to exceed $80,000.00' + NOTE,
    'Advances up to the principal sum of One Hundred Twenty-Seven Thousand Seven Hundred Seventy-Seven and 77/100 United States Dollars (U.S. $127,777.77)' + NOTE,
    '(Subject to a first mortgage in the original principal amount of $80,000.00)' + NOTE,
    'Subject to a first mortgage in the original principal amount of $80,000.00' + NOTE,
    'Borrower promises to pay Lender in monthly installments of $1,500.00' + NOTE,
    'Borrower promises to pay Lender the unpaid balance of $80,000.00' + NOTE,
    'Total secured shall not exceed the maximum principal amount of $160,000.00' + NOTE,
  ]) assert.equal(await readAmount(promise), 'MISSING_PRINCIPAL', promise)
})

test('needs the tax or both engines to agree on a principal recorded in the 1990s', async () => {
  const page1 = '145574\n3040\nPOLK OFF. REC.\nPAGE\n1711' + OLD_BODY.replace(/Documentary.*/, '')
  assert.equal((await runOld(page1)).outcome?.reason, 'UNCONFIRMED_PRINCIPAL')
  // The rate was 32 cents until July 1992, and one of the two taxes alone can be another fee.
  for (const taxes of ['280.00 160.00', '256.00', '160.00'])
    assert.equal((await runOld(page1 + taxes)).outcome?.reason, 'UNCONFIRMED_PRINCIPAL', taxes)
  const pages = [{ vision: page1, livetext: page1 }, ...['P2', 'P3', 'P4'].map((p) => ({ vision: p, livetext: p }))]
  assert.equal((await runPolkMortgage(pages, OLD_INDEX, '91145574')).written.loan.loan_amount, 80000)
})

test('omits dates that the engines read differently', async () => {
  const { written, outcome } = await runEngines(STAMPED + BODY_PAGE_1,
    STAMPED + BODY_PAGE_1.replace('note dated February 5', 'note dated February 3').replace('March 1, 2056', 'March 1, 2006'))
  assert.equal(outcome, null)
  assert.equal(written.loan.note_date, null)
  assert.equal(written.loan.end_date, null)
})

test('reads directions, clauses and captions that the first sample of rejected mortgages showed', async () => {
  for (const [clause, expected] of [
    ['which has the address of 100 SAMPLE OAK CT, S.E., WINTER HAVEN [Street] (City] Florida 33884 [Zip Code]', '100 SAMPLE OAK Ct SE WINTER HAVEN 33884'],
    ['which has the address of 100 NORTH SAMPLE DRIVE SOUTHEAST [Street] WINTER HAVEN , Florida 33880 [Zip Code]', '100 N SAMPLE Dr SE WINTER HAVEN 33880'],
    ['which currently has the address of 9 Sample Cir NE, Winter Haven, [SIreel] [City] Florida 33881', '9 SAMPLE Cir NE WINTER HAVEN 33881'],
    ['which currently has the address of 575 Sample Dr, Haines City: [Street] [City] Florida 33844-3913', '575 SAMPLE Dr HAINES CITY 33844'],
    ['which currently has the address of 100 SAMPLE BIVD, AUBURNDALE [Street/City] Florida 33823', '100 SAMPLE Blvd AUBURNDALE 33823'],
    ['The property is located in Polk County at 100 Sample Oak Blvd, Lakeland, Florida 33813.', '100 SAMPLE OAK Blvd LAKELAND 33813'],
    ['The Real Property or its address is commonly known as 200 S SAMPLE AVE, FORT MEADE, FL 338413602.', '200 S SAMPLE Ave FORT MEADE 33841'],
    ['which has the address of 100 SAMPLE WAY SOUTH WEST, WINTER HAVEN, Florida 33880', '100 SAMPLE Way SW WINTER HAVEN 33880'],
    ['which has the address of 2746 - 2750 SAMPLE AVE, LAKELAND, Florida 33812', '2746-2750 SAMPLE Ave LAKELAND 33812'],
    ['the following described property, situated at: 100 Sample Oak Dr, Lake Wales, FL 33898', '100 SAMPLE OAK Dr LAKE WALES 33898'],
  ]) assert.equal(await readAddress(clause), expected)
})

test('links no parcel when the engines read it differently or the lien covers several', async () => {
  const page = (id) => STAMPED + BODY_PAGE_1 + `Parcel ID Number: ${id}`
  const one = '26-28-28-599000-000180', other = '26-28-28-599000-000190'
  assert.equal((await runEngines(page(one), page(one))).written.parcel.parcel_identifier, '262828599000000180')
  for (const texts of [[page(one), page(other)], [page(one) + ` Parcel ID Number: ${other}`], [page(one + ' and ' + other)], [page(one + ' / ' + other)]]) {
    const { written, outcome } = await runEngines(...texts)
    assert.equal(outcome, null)
    assert.equal(written.parcel, undefined)
  }
})

test('reads the whole printed principal and refuses a figure that goes on after the match', async () => {
  const stamp = `INSTR # ${INSTRUMENT_NUM}\nBK ${BOOK} Pgs ${PAGE}-0115\nRECORDED 02/09/2026 02:34:56 PM\nPOLK COUNTY\n`
  const read = async (figure) => {
    const page1 = stamp + BODY_PAGE_1.replace(/the principal sum of .*/, `the principal sum of ${figure}`)
    const { written, outcome } = await runPolkMortgage([{ vision: page1 }, { vision: 'P2' }, { vision: 'P3' }, { vision: 'P4' }])
    return outcome ? outcome.reason : written.loan.loan_amount
  }
  for (const [figure, amount] of [
    ['$250,000.00', 250000], ['$237, 500.00', 237500], ['$237, 500. 00', 237500], ['$ 237 , 500 . 00', 237500],
    ['$1,250, 000.00', 1250000], ['$87.400.00', 87400], ['$87,400,00)', 87400], ['$87400.50', 87400.5],
    ['$87,400', 87400], ['$87,400.00,with interest', 87400], ['$52, 694. 55 )', 52694.55], ['$30,000 00 , finance', 30000],
    ['$237. 500.00', 237500], ['$237, 500)', 237500], ['$87,400 is due', 87400], ['$87,400.00 is due', 87400], ['$87,400.00Dollars', 87400], ['$87,400.00. 1. Payment', 87400], ['$87,400, with interest', 87400],
  ]) assert.equal(await read(figure), amount, figure)
  for (const figure of ['$237, 5O0.00', '$237,S00.00', '$1,250, 0O0.00', '$1,250,S00.00',
    '$87.40 0.00', '$87.40O.00', '$237 500.00', '$237,50 0.00', '$8O,000.00', '$237', '$87,400.0', '$87,400.00 0',
    '$1,250, O00.00', '$1,250, SOO.00', '$237.50 O.00', '$237,500. 360 monthly payments', '$237,500, 360 monthly payments',
    '$237,500, 30 years', '$237,500. 30 years', '$1,250,00O)', '$1,250,00O .00', '$1,250, O 00.00', '$1,250,,000.00',
    '$237,500.360 monthly payments', '$237,500,30 years', '$237,500 .30 years', '$1,250.00O)', '$1,250.00 O .00'])
    assert.equal(await read(figure), 'MISSING_PRINCIPAL', figure)
})
