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

async function runPolkMortgage(ocrPages, indexRows = makeMortgageIndex()) {
  const written = {}
  let outcome = null
  await handler({
    input: {
      captures: {
        request_identifier: INSTRUMENT_NUM,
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
    ['$87,400', 87400], ['$87,400.00,with interest', 87400], ['$850.25', 850.25], ['$52, 694. 55 )', 52694.55],
    ['$237. 500.00', 237500], ['$237, 500)', 237500], ['$87,400.00Dollars', 87400], ['$87,400.00. 1. Payment', 87400], ['$87,400, with interest', 87400], ['$87,400 is due', 87400], ['$87,400.00 is due', 87400],
  ]) assert.equal(await read(figure), amount, figure)
  for (const figure of ['$237, 5O0.00', '$237,S00.00', '$1,250, 0O0.00', '$1,250,S00.00', '$2 3 7 , 5 0 0 . 0 0',
    '$87.40 0.00', '$87.40O.00', '$237 500.00', '$237,50 0.00', '$8O,000.00', '$237', '$87,400.0', '$87,400.00 0',
    '$1,250, O00.00', '$1,250, SOO.00', '$237.50 O.00', '$237,500. 360 monthly payments', '$237,500, 360 monthly payments',
    '$237,500, 30 years', '$237,500. 30 years', '$1,250,00O)', '$1,250,00O .00', '$1,250, O 00.00', '$1,250,,000.00',
    '$237,500.360 monthly payments', '$237,500,30 years', '$237,500 .30 years', '$1,250.00O)', '$1,250.00 O .00'])
    assert.equal(await read(figure), 'MISSING_PRINCIPAL', figure)
})
