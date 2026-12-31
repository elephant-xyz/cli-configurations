// All names, addresses and numbers here are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from '../states/TX/Fort_Bend/transforms/mortgage_ccweb/handler.js'

const STAMP = '2026000001 ELECTRONICALLY RECORDED Laura Richard, County Clerk Official Public Records Fort Bend County Texas 12/22/2026 2:07 PM Pages: 9 Fee: $ 57.00'
const NOTE = '(B) "Lender" is Sample Lending, LLC. Lender is a Limited Liability Company. (C) "Trustee" is Sample Trustee. Trustee\'s address is 1 Main St. ' +
  '(E) "Note" means the promissory note dated December 21, 2026, and signed by each Borrower. The Note evidences the legal obligation of each Borrower who signed the Note ' +
  'to pay Lender FOUR HUNDRED SIXTEEN THOUSAND FIVE HUNDRED AND 00/100 Dollars (U.S. $ 416,500.00 ) plus interest and to pay the debt in full not later than January 1, 2057.'
const at = (line) => 'property located in the County of Fort Bend: LOT 1 which currently has the address of ' + line + ' ("Property Address"); [City] [Zip Code]'
const PLACE = at('100 Sample Oak Drive [Street] Richmond , Texas 77469-3348')
const PDF = '%PDF-1.2\n/MediaBox [ 0 0 612.000 1008.000 ]\n%%EOF'

// Each part is one text, or [vision, livetext] when the two engines differ. `larger` is the place as read on the two larger sheets.
async function run({ title = 'DEED OF TRUST', note = NOTE, place = PLACE, larger = [place, place], stamp = STAMP, header = '2026000001 Page 2 of 9', count = 9, bytes = PDF } = {}) {
  const files = {}, sheets = []
  let outcome
  const page = (...parts) => Object.fromEntries(['vision', 'livetext'].map((engine, i) => [engine, parts.map((p) => [].concat(p)).map((p) => p[i] ?? p[0]).join('\n')]))
  const name = 'deed-2026000001-2026-12-22-' + count, url = 'https://ccweb.co.fort-bend.tx.us/Controls/printHelper.aspx'
  await handler({
    input: {
      captures: { request_identifier: 'fort-bend-or:2026000001', sourceUrl: url + '?r=0.5', captures: [{ name, type: 'pdf', request: { method: 'GET', url, multiValueQueryString: { r: ['0.5'] } } }] },
      capture_documents: { [name]: 'document' },
    },
    readCaptureBytes: () => Buffer.from(bytes),
    ocr: (pdf) => {
      sheets.push(pdf.toString())
      return [page(stamp, title), page(header, note), page('2026000001 Page 3 of 9', sheets.length > 1 ? larger[sheets.length - 2] : place), page('2026000001 Page 4 of 9', 'UNIFORM COVENANTS')]
    },
    writeJson: async (file, data) => { files[file] = data },
    writeRelationship: async ({ from, to }) => { files[from + ' > ' + to] = true },
    map: () => {},
    reject: (reason) => { outcome = 'reject ' + reason }, skip: (reason) => { outcome = 'skip ' + reason },
  })
  return outcome ?? { ...files, sheets }
}
const street = (a) => a && [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.city_name, a.postal_code, a.plus_four_postal_code].filter(Boolean).join(' ')
const place = async (...lines) => street((await run({ place: lines })).normalized_address)
// Votes: how many of the six readings print which street name.
const votes = async (counts) => {
  const all = Object.entries(counts).flatMap(([name, n]) => Array(n).fill(name && at('46 ' + name + ' Dr, Richmond, Texas 77407')))
  while (all.length < 6) all.push('nothing legible')
  return street((await run({ place: all.slice(0, 2), larger: [all.slice(2, 4), all.slice(4)] })).normalized_address)
}

test('an ordinary deed gives every fact', async () => {
  const files = await run()
  const { loan } = files
  assert.deepEqual([loan.loan_identifier, loan.loan_amount, loan.note_date, loan.end_date, loan.recording_date, loan.lender_name, loan.trustee_name],
    ['48157:2026000001', 416500, '2026-12-21', '2057-01-01', '2026-12-22', 'Sample Lending, LLC', 'Sample Trustee'])
  assert.equal(street(files.normalized_address), '100 SAMPLE OAK Dr RICHMOND 77469 3348')
  assert.equal(files.normalized_address.county_name, 'Fort Bend')
  assert.equal(loan.property_address_as_written, '100 Sample Oak Drive, Richmond, Texas 77469-3348')
  assert.ok(files['loan > normalized_address'] && files['loan > deed'] && files['source_http_request > document'])
})

test('a street of several words needs a known ending, even when every reading agrees', async () => {
  assert.equal(await place(at('100 SAMPLE RIDGE XING, Richmond, Texas 77469')), '100 SAMPLE RIDGE Xing RICHMOND 77469')
  assert.equal(await place(at('100 SAMPLE RIDGE KING, Richmond, Texas 77469')), undefined)
})

test('a letter that every reading sees differently before "ING" is the X of "XING"', async () => {
  const read = async (...ends) => street((await run(((l) => ({ place: l.slice(0, 2), larger: [l.slice(2, 4), l.slice(4)] }))(
    ends.map((end) => at('100 SAMPLE RIDGE' + end + ', Richmond, Texas 77469'))))).normalized_address)
  assert.equal(await read(' KING', ' ING', ', KING', ' KING', ' KING', ' SING'), '100 SAMPLE RIDGE Xing RICHMOND 77469')
  assert.equal(await read(' KING', ' KING', ' KING', ' KING', ' KING', ' KING'), undefined)
})

test('each page is read at three sizes, and the saved deed stays as it is', async () => {
  const { sheets } = await run()
  assert.deepEqual(sheets.map((s) => /\[(.*)\]/.exec(s)[1].trim()), ['0 0 612.000 1008.000', '0 0 655 1079', '0 0 716 1179'])
  assert.equal(new Set(sheets.map((s) => s.length)).size, 1)
  const plain = await run({ bytes: '%PDF-1.2\n%%EOF' })
  assert.equal(plain.sheets.length, 1)
  assert.equal(street(plain.normalized_address), '100 SAMPLE OAK Dr RICHMOND 77469 3348')
})

test('an address needs two readings without a third that differs, or three that outnumber the others', async () => {
  for (const [counts, expected] of [
    [{ ALLARA: 1 }, undefined], [{ ALLARA: 2 }, '46 ALLARA Dr RICHMOND 77407'],
    [{ ALLARA: 2, ALLA: 1 }, undefined], [{ ALLARA: 3, ALLA: 1 }, '46 ALLARA Dr RICHMOND 77407'], [{ ALLARA: 3, ALLA: 2 }, '46 ALLARA Dr RICHMOND 77407'],
    [{ ALLARA: 3, ALLA: 3 }, undefined], [{ ALLARA: 3, ALLA: 2, ALLAR: 1 }, undefined], [{ ALLA: 2, ALLARA: 1, ALLAR: 1 }, undefined],
  ])
    assert.equal(await votes(counts), expected, JSON.stringify(counts))
})

test('reads the address through the watermark and as the forms print it', async () => {
  for (const [line, expected] of [
    [at('2802, SAMPLE" VALLEY RD, FULSHEAR, Texas 77423-0269'), '2802 SAMPLE VALLEY Rd FULSHEAR 77423 0269'],
    [at('46 FM 359RD RICHMOND, TX 77469'), '46 FM 359 Rd RICHMOND 77469'],
    [at('46 E-Sample Trace Dr, Richmond, Texas 77407'), '46 E SAMPLE TRACE Dr RICHMOND 77407'],
    [at('46 Sample LN, Rosemberg [Street] [City] Texas 77469'), '46 SAMPLE Ln ROSENBERG 77469'],
    ['The Property is located at 46 SAMPLE RD RICHMOND, TX 77469 This Deed of Trust', '46 SAMPLE Rd RICHMOND 77469'],
  ])
    assert.equal(await place(line), expected, line)
  assert.equal(await place('Lender, which has the address of 46 Sample Rd, Richmond, TX 77469, together with its successors'), undefined)
})

test('the stamp must be the one of the listed deed', async () => {
  const outcome = async (more) => { const r = await run(more); return typeof r === 'string' ? r : 'read' }
  // The watermark crosses the date. Then its year and the page count must be there.
  for (const date of ['13/22/2026', '122212026', '12/22/20262:07'])
    assert.equal(await outcome({ stamp: STAMP.replace('12/22/2026', date) }), 'read', date)
  // Older stamps have no date, but the page count.
  for (const [stamp, expected] of [['FBC 2026000001 9 pgs', 'read'], ['DTRUST 2026000001 SAMPLE TITLE 9 PGS Return to:', 'read'],
    ['DTRUST 2026000001 SAMPLE TITLE 8 PGS Return to:', 'reject RECORDING_STAMP_MISMATCH'], ['DTRUST 2026000377 SAMPLE TITLE 9 PGS', 'reject RECORDING_STAMP_MISMATCH']])
    assert.equal(await outcome({ stamp }), expected, stamp)
  for (const more of [
    { stamp: STAMP.replace('12/22/2026', '12/21/2025') }, { stamp: STAMP.replace('12/22/2026', '13/22/2026').replace('Pages: 9', 'Pages: 8') },
    { stamp: STAMP.replace('2026000001', '2026000377') }, { stamp: 'nothing legible' }, { header: '2026000377 Page 2 of 9' }, { header: '2026000001 Page 2 of 8' },
  ])
    assert.equal(await outcome(more), 'reject RECORDING_STAMP_MISMATCH', JSON.stringify(more))
  assert.equal(await outcome({ count: 3 }), 'reject INCOMPLETE_SCAN')
  assert.equal(await outcome({ bytes: 'no pdf' }), 'reject INVALID_PDF')
})

test('an amount needs words and figure that agree, and a change of an earlier deed is no new loan', async () => {
  const owes = (words, figure) => NOTE.replace(/(?<=to pay Lender ).*?\)/, words + ' Dollars (U.S. ' + figure + ')')
  for (const [words, figure, expected] of [
    ['TWO HUNDRED THOUSAND AND 00X100', '$ 200,000.00', 200000], ['TWO HUNDRED THOUSAND AND 001100', '$ 200,000.00', 200000],
    ['TWO HUNDRED THOUSAND AND 00/100', '-$200,000.00', 200000], ['TWO HUNDRED THOUSAND AND 00/100', '$ 208,000.00', null],
  ])
    assert.equal((await run({ note: owes(words, figure) })).loan.loan_amount, expected, words + figure)
  assert.equal(await run({ title: 'LOAN MODIFICATION AGREEMENT' }), 'skip NOT_A_NEW_LOAN')
  assert.equal(await run({ title: 'SPECIAL WARRANTY\nDEED subject to a deed of trust' }), 'reject NOT_A_MORTGAGE')
})

test('names of borrowers and sentences about the trustee are left out', async () => {
  const { loan } = await run({ note: NOTE.replace(/\(C\).*?Main St\. /, '') + ' "Borrower" is Sample Person. "Trustee" is hereby authorized to sell. The proceeds' })
  assert.equal(loan.trustee_name, null)
  assert.equal(loan.borrower_count, null)
  assert.ok(!JSON.stringify(loan).includes('Person'))
})

test('reads the address of the bank form with its captions, also with "Texas" in Cyrillic letters', async () => {
  const bank = (state, county = 'Fort Bend') => `grant and convey to the Trustee the Property located at: 100 SAMPLE CT (Street), Sugar Land (Municipality), ${county} (County) ${state} (State) 77479 (Zip) (the "Property") and further described as: LOT 1`
  assert.equal(await place(bank('Texas')), '100 SAMPLE Ct SUGAR LAND 77479')
  assert.equal(await place(bank('\u0422\u0435\u0445\u0430'), bank('\u0422\u0435\u0430', 'Fort. Bend')), '100 SAMPLE Ct SUGAR LAND 77479')
  assert.equal(await place(bank('Texas', 'Sample')), undefined)
})
