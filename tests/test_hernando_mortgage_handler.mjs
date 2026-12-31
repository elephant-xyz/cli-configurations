import assert from 'node:assert/strict'
import test from 'node:test'
import * as hernando from '../states/FL/Hernando/transforms/mortgage_clerk/handler.js'

// Made-up people, addresses and numbers.
const HERNANDO = 'https://or.hernandoclerk.com/LandmarkWeb/'

const deed = (county, { address, amount = '$250,000.00', words = 'TWO HUNDRED FIFTY THOUSAND AND NO/100', extra = '' }) => [
  `MORTGAGE
DEFINITIONS
(A) "Borrower" is JANE A SAMPLE AND JOHN SAMPLE, MARRIED TO EACH OTHER currently residing at 9 Other Rd, Sample City, FL 32901. Borrower is the mortgagor under this Security Instrument.
(B) "Lender" is Example Mortgage Company, Ltd. Lender is a CORPORATION organized and existing under the laws of Florida. Lender's address is 5 Bank St, Orlando, FL 32801.
(C) "Note" means the promissory note dated December 1, 2026, and signed by each Borrower. The Note evidences the legal obligation of each Borrower who signed the Note to pay Lender ${words} Dollars (U.S. ${amount}) plus interest. Each Borrower has promised to pay this debt in full not later than January 1, 2057.`,
  `${extra} Borrower mortgages, grants, and conveys to Lender the following described property located in the COUNTY of ${county.toUpperCase()}: Lot 1, Block 2 of SAMPLE PARK. ${address} ("Property Address");`,
]
const ADDRESS = 'which currently has the address of 100 Sample Dr, Sample City [Street] [City] Florida 34601'

const save = () => {
  const out = { files: {}, links: [], reason: undefined }
  return {
    out,
    writeJson: async (name, data) => { out.files[name] = data },
    writeRelationship: async (link) => { out.links.push(link) },
    map: () => {},
    reject: (reason) => { out.reason = reason },
  }
}

async function runHernando({ stamp = 'Instr #2026000001 BK: 100 PG: 200, Filed & Recorded: 12/8/2026 12:57 PM', second = 'BK: 100 PG: 201', deedPages } = {}) {
  const texts = deedPages ?? deed('Hernando', { address: ADDRESS })
  const pages = { 'page-1': `${stamp}\n${texts[0]}`, 'page-2': `${second}\n${texts[1]}` }
  const row = (label, value) => `<tr><td class="boldTD">${label}</td><td>${value}</td></tr>`
  const html = `<script>var docId = '77';</script><table>${row('Instrument #', '2026000001')}${row('Book/Page', 'OR 100 / 200')}${
    row('Record Date', '12/08/2026 12:57:00 PM')}${row('Doc Type', 'MORTGAGE')}${row('Number of Pages', '2')}${row('Consideration', '$1.00')}${
    row('Grantor', 'SAMPLE JANE A<br>SAMPLE JOHN')}${row('Grantee', 'EXAMPLE MORTGAGE CO LTD')}</table>`
  const captures = [
    { name: 'record', request: { method: 'POST', url: HERNANDO + 'Document/GetDocumentInformation', body: 'id=77' } },
    ...['1', '2'].map((n) => ({
      name: 'page-' + n,
      request: {
        method: 'GET', url: HERNANDO + 'Document/GetDocumentImage',
        multiValueQueryString: { documentId: ['77'], index: ['0'], pageNum: [n], type: ['normal'], rotate: ['0'] },
      },
    })),
  ]
  const io = save()
  await hernando.handler({
    ...io, input: { captures: { captures } }, readCapture: async () => html, readCaptureBytes: (n) => n,
    ocr: (name) => [{ vision: pages[name], livetext: pages[name] }],
  })
  return io.out
}

test("a deed becomes a loan, and its amount is the deed's, not the clerk's", async () => {
  const { reason, files, links } = await runHernando()
  assert.equal(reason, undefined)
  assert.equal(files.loan_1.loan_identifier, `12053:2026000001`)
  assert.equal(files.loan_1.loan_amount, 250000)
  assert.equal(files.loan_1.note_date, '2026-12-01')
  assert.equal(files.loan_1.end_date, '2057-01-01')
  assert.equal(files.loan_1.lender_name, 'Example Mortgage Company, Ltd')
  assert.equal(files.loan_1.borrower_count, 2)
  assert.deepEqual([files.deed_1.book, files.deed_1.page], ['100', '200'])
  assert.equal(files.normalized_address_1.street_name, 'SAMPLE')
  assert.equal(files.normalized_address_1.county_name, 'Hernando')
  for (const { from, to } of links) assert.ok(files[from] && files[to], from + ' -> ' + to)
})

test("a scan of another recording is refused", async () => {
  const other = 'Instr #2026000002 BK: 100 PG: 200, Filed & Recorded: 12/8/2026 12:57 PM'
  assert.equal((await runHernando({ stamp: other })).reason, 'STAMP_INSTRUMENT_MISMATCH')
  assert.equal((await runHernando({ stamp: '' })).reason, 'MISSING_CLERK_STAMP')
  assert.equal((await runHernando({ second: 'BK: 100 PG: 301' })).reason, 'STAMP_PAGE_MISMATCH')
  // A digit that is not read whole says nothing.
  assert.equal((await runHernando({ second: 'BK: 100 PG: 20źł' })).reason, undefined)
  assert.equal((await runHernando({ stamp: 'This image is not yet redacted' })).reason, 'SCAN_NOT_PUBLIC_YET')
})

test("an amount that its words contradict is refused, and so is a missing address", async () => {
  assert.equal((await runHernando({ deedPages: deed('Hernando', { address: ADDRESS, amount: '$350,000.00' }) })).reason, 'UNVERIFIED_PRINCIPAL')
  assert.equal((await runHernando({ deedPages: deed('Hernando', { address: '' }) })).reason, 'MISSING_PROPERTY_ADDRESS')
})

test("a credit line keeps no amount", async () => {
  const { reason, files } = await runHernando({ deedPages: deed('Hernando', { address: ADDRESS, extra: 'HOME EQUITY LINE OF CREDIT MORTGAGE' }) })
  assert.equal(reason, undefined)
  assert.equal(files.loan_1.loan_amount, null)
})

test("printed forms of the property address", () => {
  const { collateralAddresses } = hernando
  const lead = `the following described property located in the County of HERNANDO: Lot 1. which currently has the address of `
  const lines = (text) => collateralAddresses(text)?.map((a) => a.line)
  assert.deepEqual(lines(lead + '100 SAMPLE IN, SAMPLE HI11, Florida 34601 ("Property Address")'), ['100 SAMPLE LN, SAMPLE Hill, Florida 34601'])
  assert.deepEqual(lines(lead + '100 Sample Ln, SAMPLE CITY (Sireell (City Florida 34601 ("Property Address")'), ['100 Sample Ln, SAMPLE CITY, Florida 34601'])
  assert.deepEqual(
    lines(`successors of MERS, with power of sale, the premises located at: 100 SAMPLE DR, SAMPLE CITY, HERNANDO, FLORIDA 34601 (the "Premises")`),
    ['100 SAMPLE DR, SAMPLE CITY, FLORIDA 34601'])
  assert.deepEqual(lines('Borrower, whose address is 9 Other Rd, Sample City, FL 32901'), [])
})

test('the label of older recordings binds by its number, book and page', async () => {
  const label = (number, page) => `OFFICIAL RECORDS BK = 100 PG: ${page} Doc# ${number} Hernando Count Florida 03/88/2006`
  assert.equal((await runHernando({ stamp: label('2026000001', 200) })).reason, undefined)
  assert.equal((await runHernando({ stamp: label('2026000002', 200) })).reason, 'STAMP_INSTRUMENT_MISMATCH')
  assert.equal((await runHernando({ stamp: label('2026000001', 300) })).reason, 'STAMP_PAGE_MISMATCH')
})

test('a dollar sign read as an S is still the amount', async () => {
  const { files } = await runHernando({ deedPages: deed('Hernando', { address: ADDRESS, amount: 'S250, 000. 00' }) })
  assert.equal(files.loan_1.loan_amount, 250000)
})
