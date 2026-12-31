import assert from 'node:assert/strict'
import test from 'node:test'
import * as brevard from '../states/FL/Brevard/transforms/mortgage_clerk/handler.js'

// Made-up people, addresses and numbers.
const BREVARD = 'https://vaclmweb1.brevardclerk.us/AcclaimWeb/'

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

async function runBrevard({ stamp = 'CFN 2026000001, OR BK 100 Page 200, Recorded 12/15/2026 at 09:24 AM', second = 'OR BK 100 PG 201', deedPages, consideration = '$1.00' } = {}) {
  const texts = deedPages ?? deed('Brevard', { address: ADDRESS })
  const pages = [stamp, second].map((head, i) => ({ vision: `${head}\n${texts[i]}`, livetext: `${head}\n${texts[i]}` }))
  const html = `<input id="hdnInstrumentNumber" value="2026000001"><input id="hdnTransactionItemId" value="77">
    <div>Record Date:</div><div>12/15/2026</div> <div>Book Type:</div><div>OR - Official Records</div> <div>Book / Page:</div><div>100/200</div>
    <div>Clerk File Number:</div><div>2026000001</div> <div>Number Of Pages:</div><div>2</div> <div>Doc Type:</div><div>M - MORTGAGE</div>
    <div class="detailLabel">From Party:</div><div class="listDocDetails"><span>SAMPLE,JANE A</span><span>SAMPLE,JOHN</span></div>
    <div class="detailLabel">To Party:</div><div class="listDocDetails"><span>EXAMPLE MORTGAGE CO LTD</span></div>
    <div>Consideration:</div><div>${consideration}</div> <div>DocLegal:</div><div>LT 1 BLK 2 SAMPLE PARK</div>`
  const captures = [
    { name: 'detail', request: { method: 'GET', url: BREVARD + 'Details/documentdetails/77/0/0/0' } },
    { name: 'instrument', request: { method: 'GET', url: BREVARD + 'Image/DocumentPdfAllPages/77' } },
  ]
  const io = save()
  await brevard.handler({ ...io, input: { captures: { captures } }, readCapture: async () => html, readCaptureBytes: (n) => n, ocr: () => pages })
  return io.out
}

test("a deed becomes a loan, and its amount is the deed's, not the clerk's", async () => {
  const { reason, files, links } = await runBrevard()
  assert.equal(reason, undefined)
  assert.equal(files.loan_1.loan_identifier, `12009:2026000001`)
  assert.equal(files.loan_1.loan_amount, 250000)
  assert.equal(files.loan_1.note_date, '2026-12-01')
  assert.equal(files.loan_1.end_date, '2057-01-01')
  assert.equal(files.loan_1.lender_name, 'Example Mortgage Company, Ltd')
  assert.equal(files.loan_1.borrower_count, 2)
  assert.deepEqual([files.deed_1.book, files.deed_1.page], ['100', '200'])
  assert.equal(files.normalized_address_1.street_name, 'SAMPLE')
  assert.equal(files.normalized_address_1.county_name, 'Brevard')
  for (const { from, to } of links) assert.ok(files[from] && files[to], from + ' -> ' + to)
})

test("a scan of another recording is refused", async () => {
  const other = 'CFN 2026000002, OR BK 100 Page 200, Recorded 12/15/2026 at 09:24 AM'
  assert.equal((await runBrevard({ stamp: other })).reason, 'STAMP_INSTRUMENT_MISMATCH')
  assert.equal((await runBrevard({ stamp: '' })).reason, 'MISSING_CLERK_STAMP')
  assert.equal((await runBrevard({ second: 'OR BK 100 PG 301' })).reason, 'STAMP_PAGE_MISMATCH')
  // A digit that is not read whole says nothing.
  assert.equal((await runBrevard({ second: 'OR BK 100 PG 20źł' })).reason, undefined)
  assert.equal((await runBrevard({ stamp: 'This image is not yet redacted' })).reason, 'SCAN_NOT_PUBLIC_YET')
})

test("an amount that its words contradict is refused, and so is a missing address", async () => {
  assert.equal((await runBrevard({ deedPages: deed('Brevard', { address: ADDRESS, amount: '$350,000.00' }) })).reason, 'UNVERIFIED_PRINCIPAL')
  assert.equal((await runBrevard({ deedPages: deed('Brevard', { address: '' }) })).reason, 'MISSING_PROPERTY_ADDRESS')
})

test("a credit line keeps no amount", async () => {
  const { reason, files } = await runBrevard({ deedPages: deed('Brevard', { address: ADDRESS, extra: 'HOME EQUITY LINE OF CREDIT MORTGAGE' }) })
  assert.equal(reason, undefined)
  assert.equal(files.loan_1.loan_amount, null)
})

test("printed forms of the property address", () => {
  const { collateralAddresses } = brevard
  const lead = `the following described property located in the County of BREVARD: Lot 1. which currently has the address of `
  const lines = (text) => collateralAddresses(text)?.map((a) => a.line)
  assert.deepEqual(lines(lead + '100 SAMPLE IN, SAMPLE HI11, Florida 34601 ("Property Address")'), ['100 SAMPLE LN, SAMPLE Hill, Florida 34601'])
  assert.deepEqual(lines(lead + '100 Sample Ln, SAMPLE CITY (Sireell (City Florida 34601 ("Property Address")'), ['100 Sample Ln, SAMPLE CITY, Florida 34601'])
  assert.deepEqual(
    lines(`successors of MERS, with power of sale, the premises located at: 100 SAMPLE DR, SAMPLE CITY, BREVARD, FLORIDA 34601 (the "Premises")`),
    ['100 SAMPLE DR, SAMPLE CITY, FLORIDA 34601'])
  assert.deepEqual(lines('Borrower, whose address is 9 Other Rd, Sample City, FL 32901'), [])
})

test('a dollar sign read as an S is still the amount', async () => {
  const { files } = await runBrevard({ deedPages: deed('Brevard', { address: ADDRESS, amount: 'S250, 000. 00' }) })
  assert.equal(files.loan_1.loan_amount, 250000)
})
