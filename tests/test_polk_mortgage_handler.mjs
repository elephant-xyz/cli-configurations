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
  return [
    {
      file_num: INSTRUMENT_NUM,
      doc_id: 999001,
      doc_type: 'MTG',
      rec_date: `${RECORD_DATE}T00:00:00`,
      book: BOOK,
      page: PAGE,
      doc_status: 'V',
      _total_rows: 2,
      party_code: 'D',
      party_name: 'BORROWER SAMPLE',
    },
    {
      file_num: INSTRUMENT_NUM,
      doc_id: 999001,
      doc_type: 'MTG',
      rec_date: `${RECORD_DATE}T00:00:00`,
      book: BOOK,
      page: PAGE,
      doc_status: 'V',
      _total_rows: 2,
      party_code: 'R',
      party_name: 'SAMPLE LENDING CORP',
    },
  ]
}

async function runPolkMortgage(ocrPages, indexRows = makeMortgageIndex()) {
  const written = {}
  const relationships = []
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
    writeRelationship: async (rel) => {
      relationships.push(rel)
    },
    reject: (reason) => {
      outcome = { kind: 'reject', reason }
    },
  })
  return { written, relationships, outcome }
}

test('matches Polk recording stamp when two-column OCR interleaves Prepared-By lines between stamp lines', async () => {
  const interleavedPage1 = [
    `INSTR # ${INSTRUMENT_NUM}`,
    'This Instrument Prepared By:',
    `BK ${BOOK} Pgs 0${PAGE}-0115 PG(s) 16`,
    'Sample Title Company LLC',
    'RECORDED 02/09/2026 02:34:56 PM',
    '100 Main Street Suite 200',
    'Lakeland FL 33801 STACY M. BUTTERFIELD,',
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

test('falls back to livetext/tesseract OCR engine when vision misreads the Polk recording stamp', async () => {
  const garbledVision = [
    `INSTR # ${INSTRUMENT_NUM}`,
    `WW ${BOOK} PGS ${PAGE}-0115 PG(s) 16`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'STACY M. BUTTERFIELD, CLERK OF COURT POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')
  const cleanLivetext = [
    `INSTR = ${INSTRUMENT_NUM}`,
    `BK ${BOOK} Pgs ${PAGE}-0115 PG(s) 16`,
    '02/09/2026 02:34:56 PM',
    'STACY M. BUTTERFIELD, CLERK OF COURT POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')

  const pages = [
    { vision: garbledVision, livetext: cleanLivetext },
    { vision: 'Page 2', livetext: 'Page 2' },
    { vision: 'Page 3', livetext: 'Page 3' },
    { vision: 'Page 4', livetext: 'Page 4' },
  ]
  const { written, outcome } = await runPolkMortgage(pages)
  assert.equal(outcome, null)
  assert.equal(written.loan.loan_identifier, `12105:${INSTRUMENT_NUM}`)
})

test('matches Polk stamp preceded by a long Return-To header pushing POLK COUNTY past 500 chars', async () => {
  const longHeader = 'Return To: Sample Title & Escrow Services LLC, Attn: Post-Closing Department, '.repeat(7)
  const page1 = [
    longHeader,
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} Pgs ${PAGE}-0115 PG(s) 16`,
    'RECORDED 02/09/2026 09:15:00 AM',
    'STACY M. BUTTERFIELD, CLERK OF COURT POLK COUNTY',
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

test('still rejects STAMP_INDEX_MISMATCH for mismatched ids, missing county, undated body text, or pre-INSTR 1990s stamps', async () => {
  const cases = [
    // Wrong instrument number
    `INSTR # 2026999999\nBK ${BOOK} Pgs ${PAGE}-0115\nRECORDED 02/09/2026 02:34:56 PM\nPOLK COUNTY\n${BODY_PAGE_1}`,
    // Wrong book/page
    `INSTR # ${INSTRUMENT_NUM}\nBK 99999 Pgs ${PAGE}-0115\nRECORDED 02/09/2026 02:34:56 PM\nPOLK COUNTY\n${BODY_PAGE_1}`,
    // Missing POLK COUNTY
    `INSTR # ${INSTRUMENT_NUM}\nBK ${BOOK} Pgs ${PAGE}-0115\nRECORDED 02/09/2026 02:34:56 PM\nOTHER COUNTY\n${BODY_PAGE_1}`,
    // Date without RECORDED or timestamp (e.g. random form date)
    `INSTR # ${INSTRUMENT_NUM}\nBK ${BOOK} Pgs ${PAGE}-0115\n02/09/2026\nPOLK COUNTY\n${BODY_PAGE_1}`,
    // Legacy 1991-1995 microfilm stamp without INSTR #
    `POLK OFF. REC.\n${BOOK} ${PAGE}\nE.D. "BUD" DIXON, CLERK OF COURT\n02/09/95\n${BODY_PAGE_1}`,
  ]
  for (const page1 of cases) {
    const pages = [{ vision: page1 }, { vision: 'Page 2' }, { vision: 'Page 3' }, { vision: 'Page 4' }]
    const { outcome } = await runPolkMortgage(pages)
    assert.deepEqual(outcome, { kind: 'reject', reason: 'STAMP_INDEX_MISMATCH' })
  }

  // Truncated PDF still rejects INCOMPLETE_INSTRUMENT even when stamp is past 360 chars
  const truncated = [
    'Return To: Sample Title LLC '.repeat(16),
    `INSTR # ${INSTRUMENT_NUM}`,
    `BK ${BOOK} Pgs ${PAGE}-0115 PG(s) 16`,
    'RECORDED 02/09/2026 02:34:56 PM',
    'POLK COUNTY',
    BODY_PAGE_1,
  ].join('\n')
  const truncRes = await runPolkMortgage([{ vision: truncated }, { vision: 'Page 2' }])
  assert.deepEqual(truncRes.outcome, { kind: 'reject', reason: 'INCOMPLETE_INSTRUMENT' })
})
