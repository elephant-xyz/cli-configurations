// All names, addresses and numbers here are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The CLI bundles cheerio, this repository does not. The Clerk's page is read as plain text only.
const source = readFileSync(new URL('../states/TX/Williamson/transforms/mortgage_clerk/handler.js', import.meta.url), 'utf8')
const stub = "const cheerio = { load: (html) => () => ({ remove() {}, text: () => html.replace(/<[^>]+>/g, ' ') }) }"
const { handler } = await import('data:text/javascript,' + encodeURIComponent(source.replace("import * as cheerio from 'cheerio'", stub)))

const base = 'https://williamsoncountytx-web.tylerhost.net/williamsonweb/'
const DETAIL = '<body>Document Type DEED OF TRUST General Info Document Number: 2026000001 Recording Date: 12/23/2026 10:00:00 AM Number of Pages: 20 ' +
  'Grantor: SAMPLE JANE Grantee: MORTGAGE ELECTRONIC REGISTRATION SYSTEMS INC, SAMPLE LENDING LLC Legal X</body><!-- /document-image-pdfjs/DOC1S1/2026000001.pdf?allowDownload=true&index=1 -->'
const STAMP = 'ELECTRONICALLY RECORDED 2026000001 Williamson County, Texas Total Pages: 20'
const NOTE = '(A) "Borrower" is JANE SAMPLE, AS A SINGLE PERSON\n(B) "Lender" is Sample Lending, LLC. Lender is a Limited Liability Company. ' +
  '"Note" means the promissory note dated December 22, 2026, and signed by each Borrower who signed the Note to pay Lender ' +
  'FOUR HUNDRED TWENTY-SEVEN THOUSAND FIVE HUNDRED AND 00/100 Dollars (U.S. $427,500.00) plus interest and to pay the debt in full not later than January 1, 2057.'
const PLACE = 'property located in the County of Williamson: LOT 1 APN #: R557294 which currently has the address of 124 Sample Lane, Leander [Street] [City] Texas 78641 ("Property Address");'

// Each part is one text, or [vision, livetext] when the two engines differ.
async function run({ title = 'DEED OF TRUST', note = NOTE, place = PLACE, stamp = STAMP, header = '2026000001 Page 2 of 20' } = {}) {
  const files = {}
  let outcome
  const page = (...parts) => Object.fromEntries(['vision', 'livetext'].map((engine, i) => [engine, parts.map((p) => [].concat(p)).map((p) => p[i] ?? p[0]).join('\n')]))
  await handler({
    input: {
      captures: { request_identifier: 'williamson-or:2026000001', captures: [
        { name: 'detail', request: { method: 'GET', url: base + 'document/DOC1S1', multiValueQueryString: { search: ['DOCSEARCH149S1'] } } },
        { name: 'document', request: { method: 'GET', url: base + 'document/servepdf/DEGRADED-DOC1S1.1.pdf/2026000001.pdf' } }] },
      capture_documents: { detail: 'document_detail', document: 'document_scan' },
    },
    readCapture: async () => DETAIL,
    readCaptureBytes: () => Buffer.from('%PDF-1.4'),
    ocr: () => [page(stamp, title), page(header, note), page('2026000001 Page 3 of 20', place), page('2026000001 Page 4 of 20', 'UNIFORM COVENANTS')],
    writeJson: async (file, data) => { files[file] = data },
    writeRelationship: async ({ from, to }) => { files[from + ' > ' + to] = true },
    map: () => {},
    reject: (reason) => { outcome = 'reject ' + reason }, skip: (reason) => { outcome = 'skip ' + reason },
  })
  return outcome ?? files
}
const street = (a) => a && [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier && '#' + a.unit_identifier,
  a.city_name, a.postal_code, a.plus_four_postal_code].filter(Boolean).join(' ')

test('an ordinary deed gives every fact', async () => {
  const files = await run()
  const { loan } = files
  assert.deepEqual([loan.loan_identifier, loan.loan_amount, loan.note_date, loan.end_date, loan.recording_date, loan.lender_name],
    ['48491:2026000001', 427500, '2026-12-22', '2057-01-01', '2026-12-23', 'Sample Lending, LLC'])
  assert.equal(street(files.normalized_address), '124 SAMPLE Ln LEANDER 78641')
  assert.equal(files.parcel.parcel_identifier, 'R557294')
  assert.deepEqual([files.person_0.first_name, files.person_0.last_name], ['Jane', 'Sample'])
})

test('reads the principal as OCR and the forms print it', async () => {
  for (const [note, amount] of [
    ['who signed the Note to pay Lender TWO HUNDRED NINETY SIXTHOUSAND TWO HUNDRED FIFTY AND NO/100* *+*** :****** Dollars (U.S. $296, 250. 00) plus interest', 296250],
    ['Borrower owes Lender the principal sum of TWELVE THOUSAND THREE HUNDRED FORTY-NINÉ AND 05/100THS Dollars (U.S. $12,349.05) plus interest.', 12349.05],
    // The second lien form states it once. Two engines read it alike.
    ['and extensions and renewals thereof (herein "Note"), in the principal sum of U.S. $20, 500. 00, with interest thereon, providing for monthly installments', 20500],
    ['the loan in the maximum principal amount of $60,000.00 or so much thereof as may be advanced and readvanced', null],
    ['a note in the original principal sum of $4,424,000.00, dated June 30, 2022, recorded in Document No. 1', null],
  ]) assert.equal((await run({ note })).loan.loan_amount, amount)
})

test('reads the address as OCR and the forms print it', async () => {
  for (const [line, expected] of [
    ['which has the address of 1955 Sample Glen Dr 4801, Round Rock, Texas 78665', '1955 SAMPLE GLEN Dr #4801 ROUND ROCK 78665'],
    ['which has the address of 205 Sample In, Liberty H111, Texas 78642', '205 SAMPLE Ln LIBERTY HILL 78642'],
    ['which has the address of 18909 Sample Ln Unit #2501 [Street] Round Rock Texas 78664', '18909 SAMPLE Ln #2501 ROUND ROCK 78664'],
    ['which has the address of 22001 FM 971, GRANGER [Street] [city] Texas 76530-5586', '22001 FM 971 GRANGER 76530 5586'],
    ['which has the address of 584 SAMPLE ABBOTT/ DRIVE, JARRELL, Texas 76537', '584 SAMPLE ABBOTT Dr JARRELL 76537'],
    ['the Trustee the Property located at: 213 Sample Trl (Street), Georgetown (Municipality), Williamson (County) Texas (State) 78628 (Zip)', '213 SAMPLE Trl GEORGETOWN 78628'],
  ]) assert.equal(street((await run({ place: line + ' ("Property Address")' })).normalized_address), expected)
})

test('an unclear fact is left out and the deed is published', async () => {
  const files = await run({
    note: NOTE.replace('"Borrower" is JANE', '"Borrower" is JANÉ 7'),
    place: ['APN #: R-14-1161-010N-0006 which has the address of 124 Sample Lane, Leander, Texas 78641 ("Property Address")', 'which has the address of 129 Sample Lane, Leander, Texas 78641 ("Property Address")'],
  })
  assert.equal(files.normalized_address, undefined)
  assert.equal(files.parcel, undefined)
  assert.equal(files.person_0, undefined)
  assert.equal((await run({ place: ['APN #: R455299 which', 'A P N # : R 4 5 5 2 9 9 which'] })).parcel.parcel_identifier, 'R455299')
  assert.equal((await run({ place: ['APN #: R455299 which', 'APN which'] })).parcel, undefined)
  for (const list of ['R671277 (parent), R671278', 'R671277\nR671278', 'R671277 / R671278'])
    assert.equal((await run({ place: 'PIN: ' + list })).parcel, undefined, list)
  assert.equal(files.loan.loan_amount, 427500)
})

test('refuses a scan of another recording, and what is no new loan', async () => {
  assert.equal(await run({ stamp: STAMP.replace('2026000001', '2026000002') }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal(await run({ header: '2026000002 Page 2 of 20' }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal(await run({ title: 'MODIFICATION OF DEED OF TRUST' }), 'skip NOT_A_NEW_LOAN')
  assert.equal(await run({ title: 'WARRANTY DEED', note: 'conveys the land' }), 'reject NOT_A_MORTGAGE')
})

test('a fact of a party, of another loan or of another recording is not a fact of this deed', async () => {
  for (const line of [
    'Borrower is a corporation having a street address of 9 Other Street, Leander, Texas 78641. The Property is described below',
    'solely as nominee for Lender, which has the address of 9 Other Street, Leander, Texas 78641.',
    'Sample Holdings, a corporation. Street Address: 9 Other Street, Leander, Texas 78641.',
  ]) assert.equal((await run({ place: line })).normalized_address, undefined, line)
  for (const note of [
    'subject to a prior loan in the principal amount of EIGHTY THOUSAND Dollars ($80,000.00)',
    'another company holds a mortgage in the principal amount of EIGHTY THOUSAND Dollars ($80,000.00)',
    'securing a note in the original principal amount of EIGHTY THOUSAND Dollars ($80,000.00) payable to a bank, recorded in Document No. 5',
    'Borrower owes Lender the principal sum of EIGHTY THOUSAND Dollars ($80,000.00), which is the maximum amount that may be drawn',
  ]) assert.equal((await run({ note })).loan.loan_amount, null, note)
  for (const header of ['2026000001 Page 2 of 20 2026000099 Page 5 of 20', ['2026000001 Page 2 of 20', '2026000099 Page 5 of 20']])
    assert.equal(await run({ header }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal(await run({ stamp: STAMP + ' ELECTRONICALLY RECORDED 2026000099' }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal((await run({ header: 'no header' })).loan.loan_amount, null)
})

test('names no county when the land lies in another one', async () => {
  const files = await run({ place: 'situated in the County of Travis, State of Texas, which has the address of 124 Sample Lane, Leander, Texas 78641 ("Property Address")' })
  assert.equal(street(files.normalized_address), '124 SAMPLE Ln LEANDER 78641')
  assert.ok(!('county_name' in files.normalized_address))
})

test('page one needs its own stamp, a reference in the text is none', async () => {
  const REFERENCE = ' Subject to deed recorded as Instrument No. 2026000001'
  for (const stamp of [STAMP.replace('2026000001', '2026000002') + REFERENCE, 'Williamson County, Texas' + REFERENCE]) assert.equal(await run({ stamp }), 'reject RECORDING_STAMP_MISMATCH', stamp)
  for (const stamp of [STAMP + ' renews the lien recorded 2025000001', STAMP.replace('ELECTRONICALLY RECORDED ', ''), STAMP.replace(' Williamson', ' Sample Title Williamson')]) assert.equal(typeof await run({ stamp }), 'object', stamp)
})

test('a trustee, a nominee or an earlier note gives no fact', async () => {
  const OWES = '. Borrower owes Lender the principal sum of NINETY THOUSAND AND 00/100 Dollars (U.S. $90,000.00) plus interest.'
  const given = async (to) => (await run({ note: 'This Security Instrument is given to ' + to + OWES })).loan.lender_name
  assert.equal(await given('Sample Bank, whose address is 1 Main St, Austin, TX 78701 ("Lender")'), 'Sample Bank')
  for (const to of ['Example Title Company, Trustee, whose address is 1 Main St', 'Example Registry, solely as nominee for Lender, whose address is 1 Main St',
    'Example Registry, whose address is 1 Main St, solely as nominee for Lender']) assert.equal(await given(to), null, to)
  const { loan } = await run({ note: "This Note is given in renewal and extension of Borrower's note dated June 1, 2020, and extensions and renewals thereof (herein \"Note\"), " +
    'in the principal sum of U.S. $20,500.00, with interest thereon, providing for monthly installments, if not sooner paid, due and payable on June 1, 2050.' })
  assert.deepEqual([loan.loan_amount, loan.note_date, loan.end_date], [null, null, null])
  assert.equal((await run({ note: `Borrower owes Lender the principal sum of Dollars (U.S. $1${',000'.repeat(103)}) plus interest` })).loan.loan_amount, null)
})

test('an unreadable stamp or another count on page one is no stamp of this deed', async () => {
  for (const stamp of [STAMP.replace('2026000001', '2026O00002 Correction of Instrument No. 2026000001'), STAMP.replace('2026000001', '2026O00002 Sample Title 2026000001'),
    STAMP.replace('ELECTRONICALLY RECORDED', 'Correction of Instrument No.'), STAMP + ' 2026000099 Page 1 of 20', STAMP.replace('Total Pages: 20', 'Total Pages: 32'),
    ...['No.:', 'Instrument #', 'Instrument Number:', 'Correction of', 'Originally electronically recorded', 'ORIGINALLY ELECTRONICALLY RECORDED', 'previously Electronically Recorded', 'Prior Instrument: Electronically Recorded'].map((ref) => STAMP.replace('ELECTRONICALLY RECORDED', ref)),
    STAMP.replace('2026000001', '2026 000099 Correction of 2026000001'), [STAMP, STAMP.replace('2026000001', '2026-000099')],
    [STAMP, 'Electronically Recorded 2026000099 Williamson County, Texas Total Pages: 20'], STAMP + ' Electronically Recorded 2026000099']) assert.equal(await run({ stamp }), 'reject RECORDING_STAMP_MISMATCH', stamp)
  for (const stamp of [STAMP.replace('ELECTRONICALLY RECORDED', 'Electronically Recorded'), STAMP + ' ORIGINALLY ELECTRONICALLY RECORDED 2025000099']) assert.equal(typeof await run({ stamp }), 'object', stamp)
  for (const lead of ['Page 1 of 20 ', '10:01:00AM ', '12/22/2026 10:01 AM Page 1 of 20 ']) assert.equal(typeof await run({ stamp: lead + STAMP.replace('ELECTRONICALLY RECORDED ', '') }), 'object', lead)
  for (const other of ['2026O00001', '202600000seS', '2026 000001']) assert.equal(typeof await run({ stamp: [STAMP, STAMP.replace('2026000001', other)] }), 'object', other)
})

test('a renewed note, a credit line and cents that disagree give no amount', async () => {
  const facts = async (note) => { const { loan } = await run({ note }); return [loan.loan_amount, loan.note_date, loan.end_date] }
  for (const more of ["This Note is a renewal and extension of Borrower's note dated June 1, 2020.", 'This Note renews and extends the note dated June 1, 2020.', 'The Note is given in renewal of an earlier note.'])
    assert.deepEqual(await facts(NOTE + ' ' + more), [null, null, null], more)
  assert.ok((await facts(NOTE + ' and all renewals, extensions and modifications of the Note')).every(Boolean))
  for (const more of ['This is the maximum principal amount that may be advanced.', 'under the credit line', 'the Credit Limit', 'This is the maximum amount that may be advanced.'])
    assert.equal((await facts(NOTE.replace('plus interest', 'plus interest. ' + more)))[0], null, more)
  for (const cents of ['50/100', 'AND 50 / 100', '50 CENTS']) assert.equal((await facts(NOTE.replace('00/100', cents)))[0], null, cents)
  assert.equal((await facts(NOTE.replace('AND 00/100', 'AND00/100').replace('427,500.00', '427,500.25')))[0], null)
  // What speaks against a value counts from either reading.
  for (const more of ['This is the maximum amount that may be advanced.', 'under the credit-line', 'This is the MAXIMUM  PRINCIPAL balance'])
    for (const note of [[NOTE, NOTE.replace('plus interest', 'plus interest. ' + more)], [NOTE.replace('plus interest', 'plus interest. ' + more), NOTE]]) assert.equal((await facts(note))[0], null, more)
  assert.equal((await facts([NOTE, NOTE.replace('to pay Lender', 'to pay Lender up to')]))[0], null)
  // A reading speaks against the amount even where it misreads the rest of the sentence.
  const cents = NOTE.replace('00/100', '25/100').replace('427,500.00', '427,500.25')
  assert.equal((await facts([cents, cents]))[0], 427500.25)
  for (const [good, bad] of [[NOTE, NOTE.replace('to pay Lender', 'to pay Lender up to')], [cents, cents.replace('AND 25/100', 'AND00/100')], [cents, cents.replace('AND 25/100', 'AND 00/1OO')], [cents, cents.replace('AND 25/100', 'AND OO/100')]])
    for (const misread of [bad, bad.replace('plus interest', 'plusinterest')])
      for (const note of [[good, misread], [misread, good]]) assert.equal((await facts(note))[0], null, misread)
  assert.deepEqual(await facts([NOTE, NOTE + ' This Note is given to renew and extend an earlier note.']), [null, null, null])
  assert.equal((await facts(NOTE.replace('427,500.00', '427,500.00'.replace('.00', '.25'))))[0], null)
})

test('a limit counts only where it speaks of the principal or the credit', async () => {
  const LIEN = "Borrower's note dated December 18, 2026 and extensions and renewals thereof (herein \"Note\"), in the principal sum of U.S. $20,500.00, with interest thereon, providing for monthly installments"
  const amount = async (a, b = a) => (await run({ note: [a, b] })).loan.loan_amount
  for (const more of ['and for the payment of interest at the maximum lawful rate after maturity', 'and for late charges not to exceed 5% of the overdue payment',
    'and for a late charge up to the maximum amount permitted by law', 'and for a prepayment charge not exceeding 2% of the principal', 'and the payment of all other sums, with interest thereon, advanced in accordance herewith']) {
    assert.equal(await amount(LIEN + ' ' + more), 20500, more)
    assert.equal(await amount(NOTE.replace('plus interest', 'plus interest, ' + more)), 427500, more)
  }
  for (const more of ['which is the maximum amount that may be drawn', 'or so much thereof as may from time to time be advanced', 'the maximum amount of credit', 'up to the available credit', 'being the maximum aggregate sum outstanding at any time'])
    for (const [a, b] of [[LIEN, LIEN + ', ' + more], [LIEN + ', ' + more, LIEN], [NOTE, NOTE.replace('plus interest', 'plus interest, ' + more)]]) assert.equal(await amount(a, b), null, more)
  for (const limit of ['up to', 'not to exceed', 'a sum not exceeding', 'no more than', 'a maximum of']) {
    assert.equal(await amount(LIEN, LIEN.replace('sum of', 'sum of ' + limit)), null, limit)
    assert.equal(await amount(NOTE.replace('to pay Lender', 'to pay Lender ' + limit), NOTE), null, limit)
  }
})

test('the written words and cents must confirm the figure', async () => {
  const owes = (words, figure) => NOTE.replace(/(?<=to pay Lender ).*?\(U\.S\. \$ ?[\d,.]+ ?\)/, `${words} Dollars (U.S. $${figure})`)
  const amount = async (a, b = a, more) => (await run({ note: [a, b], ...more })).loan.loan_amount
  const each = [
    ['EIGHTY THOUSAND AND NO/100', '80,000.00', 80000], ['EIGHT Y THOUSAND AND N0/100', '80,000.00', 80000], ['ONEHUNDRED EIGHTYTHOUSAND AND 0O/1OO', '180,000.00', 180000],
    ['ONE HUNDRED/ EIGHTY THOUSAND AND 00/100', '180,000.00', 180000], ['THIKTY THOUSAND AND 00/100', '30,000.00', 30000], ['FOURTY-FIVE THOUSAND', '45,000.00', 45000], ['ONE MILLION TWO HUNDRED THOUSAND', '1,200,000.00', 1200000],
    ['EIGHTY THOUSAND AND 49/100', '80,000.49', 80000.49], ['EIGHTY THOUSAND DOLLARS AND 49 CENTS', '80,000.49', 80000.49], ['EIGHTY THOUSAND DOLLARS AND 49CENTS', '80,000.49', 80000.49],
    ['EIGHTY THOUSAND DOLLARS AND FORTY-NINE CENTS', '80,000.49', 80000.49], ['EIGHTY THOUSAND AND 5O/100', '80,000.50', 80000.5], ['EIGHTY THOUSAND AND NO/100', '8O, OOO.OO', 80000],
    // Line breaks, also behind a hyphen.
    ['EIGHTY THOUSAND DOLLARS AND FORTY-\nNINE CENTS', '80,000.49', 80000.49], ['EIGHTY THOU-\nSAND AND NO/100\nTHS', '80,000.00', 80000], ['EIGHTY\nTHOUSAND AND 00/100\nTHS', '80,000.00', 80000], ['EIGHTY THOUSAND AND 49/\n100THS', '80,000.49', 80000.49],
    // Another number, also one that is a single letter away.
    ['EIGHT THOUSAND AND NO/100', '80,000.00', null], ['EIGHTY THOUSAND AND NO/100', '8,000.00', null], ['ONE HUNDRED EIGHT THOUSAND AND NO/100', '180,000.00', null],
    ['SIX THOUSAND', '60,000.00', null], ['EIGHTI THOUSAND AND NO/100', '80,000.00', null], ['EIGHTI THOUSAND AND NO/100', '8,000.00', null], ['HUNDRED EIGHTY THOUSAND', '180,000.00', null],
    // Cents that only the figure has, or that differ from it.
    ['EIGHTY THOUSAND', '80,000.49', null], ['EIGHTY THOUSAND AND NO/100', '80,000.49', null],
    // A fraction or a digit that cannot be read.
    ...['AND 49/10', 'AND 49/1000', 'AND 00/10', 'AND 4', '1 AND NO/100'].map((end) => ['EIGHTY THOUSAND ' + end, '80,000.00', null]),
    ...['AND 49/100', 'DOLLARS AND 49 CENTS', 'DOLLARS AND 49CENTS', 'AND 49/1OO', 'AND 5O/100', 'AND O5/100', 'AND 5O/1OO', 'DOLLARS AND FORTY-NINE CENTS', 'DOLLARS AND FORTY-\nNINE CENTS', 'AND 49/100\nTHS'].map((cents) => ['EIGHTY THOUSAND ' + cents, '80,000.00', null]),
  ]
  for (const [words, figure, expected] of each) assert.equal(await amount(owes(words, figure)), expected, words + ' ' + figure)
  // One engine that reads another number, figure or cents is enough, whichever it is, also where it misreads the end of the sentence or breaks it off.
  const good = owes('EIGHTY THOUSAND AND NO/100', '80,000.00')
  const others = ['EIGHT THOUSAND AND NO/100', 'EIGHTY THOUSAND AND 49/100', 'EIGHTY THOUSAND AND 49/10', 'EIGHTY THOUSAND DOLLARS AND 49CENTS', 'EIGHTY THOUSAND DOLLARS AND FORTY-\nNINE CENTS', 'EIGHTY THOUSAND AND FORTY-NINE CENTS', 'EIGHTY THOUSAND AND FORTY-NINE/100'].map((words) => owes(words, '80,000.00'))
  others.push(owes('EIGHTY THOUSAND AND NO/100', '8,000.00'), owes('EIGHTY THOUSAND AND NO/100', '80,000.49'))
  const damages = [(note) => note, (note) => note.replace('plus interest', 'pius interst'), (note) => note.replace(/(?<=\(U\.S\. \$[\d,.]+)\).*/s, '')]
  for (const damage of damages) for (const [a, b] of [[good, damage(good)], [damage(good), good]]) assert.equal(await amount(a, b), 80000, b)
  for (const bad of others.flatMap((note) => damages.map((damage) => damage(note))))
    for (const [a, b] of [[good, bad], [bad, good]]) assert.equal(await amount(a, b), null, bad)
  for (const words of ['EIGHT THOUSAND', 'EIGHT THOUSAND AND NO/100', 'EIGHTY THOUSAND AND 49/100']) for (const end of ['Dollars', 'Dollars plus interest and to pay the debt in full. A fee may be due'])
    for (const [a, b] of [[good, 'the Note to pay Lender ' + words + ' ' + end], ['the Note to pay Lender ' + words + ' ' + end, good]]) assert.equal(await amount(a, b), null, b)
  // What the deed says about another note does not.
  for (const other of ['This lien is subordinate to a prior lien securing a note in the original principal sum of TWO HUNDRED THOUSAND Dollars ($200,000.00).', 'Second Note in the principal sum of TEN THOUSAND AND 50/100 Dollars ($10,000.50).'])
    for (const note of [good, 'the Note to pay Lender EIGHTY THOUSAND AND NO/100 Dollars plus interest.', 'the Note to pay Lender']) for (const [a, b] of [[good + ' ' + other, note + ' ' + other], [note + ' ' + other, good], [good, note + ' ' + other]])
      assert.equal(await amount(a, b), 80000, a + b)
  // A limit may also stand behind the figure.
  const borrow = good.replace('plus interest', 'plus interest. This is the maximum amount Borrower may borrow under the Note. The initial advance is $8,000.00.')
  for (const [a, b] of [[borrow, borrow], [good, borrow], [borrow, good]]) assert.equal(await amount(a, b), null, 'may borrow')
  assert.equal(await amount(good.replace('plus interest', 'plus interest. Payment of such further sums as the owner hereafter may borrow from Lender')), 80000)
  // "The principal sum of" is no part of the written number.
  const sum = (words) => 'The Note states that Borrower owes Lender the principal sum of ' + words + ' THOUSAND AND NO/100 Dollars (U.S. $80,000.00) plus interest. '
  assert.equal(await amount(sum('EIGHTY')), 80000)
  for (const [a, b] of [[good, sum('EIGHT')], [sum('EIGHT'), good]]) assert.equal(await amount(a, b), null, 'the principal sum of')
  assert.equal(await amount(good, owes('EIGHTY THQUSXND', '80,000.00')), 80000)
  for (const limit of ['an amount no greater than', 'a sum not greater than']) {
    const limited = good.replace('to pay Lender', 'to pay Lender ' + limit)
    for (const [a, b] of [[good, limited], [limited, good]]) assert.equal(await amount(a, b), null, limit)
  }
  for (const title of [['HOME EQUITY LINE DEED OF TRUST', 'DEED OF TRUST'], ['DEED OF TRUST', 'HOME EQUITY-LINE DEED OF TRUST']]) assert.equal(await amount(good, good, { title }), null, String(title))
  assert.equal(await amount(good, good, { title: 'HOME EQUITY DEED OF TRUST' }), 80000)
})

test('only the clause of the property and of the Lender itself counts', async () => {
  const at = async (place) => (await run({ place })).normalized_address
  assert.equal(await at('Lender, which has the address of 9 Sample Road, Leander, TX 78641, together with its successors and assigns'), undefined)
  assert.equal(await at('Lender, which has the address of 9 Sample Road, Leander, TX 78641 (the "Property Manager")'), undefined)
  for (const label of ['\nProperty Address: I00 Sample Oak Dr, Leander, TX 78641', ' Property Address: I00 Sample Oak Dr, Leander, TX 78641 TOGETHER WITH all the improvements', ', Property Address'])
    assert.equal(await at('Lender, which has the address of 9 Sample Road, Leander, TX 78641' + label), undefined, label)
  const other = await at('situated in Travis County, Texas, which currently has the address of 9 Sample Road, Leander, TX 78641 ("Property Address")')
  assert.equal(other.street_number, '9')
  assert.ok(!('county_name' in other))
  for (const land of ['Situated In Travis County', 'SITUATED IN TRAVIS COUNTY', 'Situated In Lee County, Texas', 'in the county of Lee', 'in the county of Travis', 'LOT 1, Travis County, Texas'])
    assert.ok(!('county_name' in await at(land + ', which has the address of 9 Sample Road, Leander, TX 78641 ("Property Address")')), land)
  const lender = async (to) => (await run({ note: 'This Security Instrument is given to ' + to })).loan.lender_name
  assert.equal(await lender('Sample Bank, whose address is 1 Main St, Austin, TX 78701 ("Lender"). Borrower owes'), 'Sample Bank')
  for (const to of ['Example Title, whose address is 1 Main St, Austin, TX 78701 ("Trustee"), with power of sale', 'Example Title, whose address is 1 Main St, with power of sale',
    'Example Title, whose address is 1 Main St, Austin, TX 78701, for the benefit of Sample Bank ("Lender")', 'M.E.R.S., whose address is 1 Main St, Austin, TX 78701 ("Lender")'])
    assert.equal(await lender(to), null, to)
  assert.equal((await run({ note: NOTE.replace('Sample Lending, LLC', 'M.E.R.S.') })).loan.lender_name, null)
})

test('the earliest title phrase decides what the document is', async () => {
  for (const [expected, titles] of Object.entries({
    loan: [
      'DEED OF TRUST\nFOR RELEASE OF LIEN CONTACT: Loan Servicing', 'DEED OF TRUST AND ASSIGNMENT OF RENTS', 'DEED OF TRUST\nASSIGNMENT OF LEASES AND RENTS',
      'PURCHASE MONEY\nDEED OF TRUST', 'DEED OF TRUST\nUPON RELEASE OF THE DEED OF TRUST, LENDER SHALL RETURN THE NOTE', 'DEED OF TRUST\nThis is a renewal and extension of the lien', 'FOR RELEASE OF LIEN CONTACT: Loan Servicing\nDEED OF TRUST',
      ['DEED 0F TRVST\nFOR RELEASE OF LIEN CONTACT', 'DEED OF TRUST'],
      'HOMESTEAD LIEN CONTRACT', // no phrase: as the Clerk listed it
    ],
    'skip NOT_A_NEW_LOAN': [
      'STATE OF TEXAS\nDEED OF TRUST MODIFICATION AGREEMENT', 'THIS LOAN MODIFICATION AGREEMENT amends the Deed of Trust recorded in Document No. 1',
      'ASSIGNMENT OF\nDEED OF TRUST', 'LOAN MODIFICATION\nAGREEMENT', 'Title of Document: Assignment of Deed of Trust', 'MODIFICATION OF DEED OF TRUST',
      'ASSIGNMENT OF NOTE AND DEED OF TRUST', 'MODIFICATION AND EXTENSION OF DEED OF TRUST', 'LOAN MODIFICATION AND EXTENSION AGREEMENT',
      'RENEWAL, EXTENSION AND MODIFICATION AGREEMENT', 'RENEWAL AND EXTENSION OF NOTE AND LIEN', 'MODIFICATION, RENEWAL & EXTENSION OF REAL ESTATE NOTE AND\nLIEN',
      'SUBSTITUTION OF\nTRUSTEE', 'APPOINTMENT OF SUBSTITUTE TRUSTEE', 'RELEASE OF LIEN\nNote and Deed of Trust dated June 1, 2020', 'ASSIGNMENT OF NOTE &\nDEED OF TRUST',
      'TRANSFER OF LIEN', 'SUBORDINATION AGREEMENT', 'ASSIGNMENT OF PROMISSORY NOTE AND\nDEED OF TRUST', 'SUPPLEMENT TO MASTER DEED OF TRUST',
      ['ASSIGNMENT OF DEED OF TRUST', 'A5SIGNMENT OF DEED OF TRUST'],
      'Original Deed of Trust Recorded: 10/14/2022\nLOAN MODIFICATION AGREEMENT',
    ],
    'reject NOT_A_MORTGAGE': ['SPECIAL WARRANTY\nDEED subject to a deed of trust'],
  })) for (const title of titles) { const r = await run({ title }); assert.equal(typeof r === 'string' ? r : 'loan', expected, title) }
  // The two readings of a page are not aligned. A change that one of them finds first is a change, wherever the other finds a loan title.
  for (const change of ['ASSIGNMENT OF DEED OF TRUST', 'Original Deed of Trust Recorded: 10/14/2022\nLOAN MODIFICATION AGREEMENT']) {
    const misread = change.replace('ASS', 'A5S').replace('Recorded', 'Rec0rded')
    for (const title of [[change, misread], [misread, change], ['Return to: Sample Title Company, 1 Sample Pkwy, Suite 100, Austin, Texas 78701\n' + change, misread]])
      assert.equal(await run({ title }), 'skip NOT_A_NEW_LOAN', title[0])
  }
})

test('a limit, an unreadable date and the nominee are left out', async () => {
  const loan = async (note, title) => (await run({ note, title })).loan
  for (const limit of ['not to exceed', 'not exceeding', 'not in excess of'])
    assert.equal((await loan(NOTE.replace('to pay Lender', 'to pay Lender ' + limit))).loan_amount, null, limit)
  assert.equal((await loan(NOTE + ' Home Equity Line of Credit Agreement')).loan_amount, null)
  assert.equal((await loan(NOTE.replace(/dated December \d\d, 2026/, 'dated December 142026'))).note_date, null)
  assert.equal((await loan(NOTE.replace('"Note" means', 'Original Note" means'))).note_date, null)
  assert.equal((await loan([NOTE, NOTE.replace('January 1, 2057', 'January 1, 2051')])).end_date, null)
  assert.equal((await loan(NOTE.replace('"Lender" is Sample Lending, LLC. Lender', '"Lender" is Mortgage Electronic Registration Systems, Inc. Lender'))).lender_name, null)
})

test('the title alone gives the purpose', async () => {
  const purpose = async (more) => (await run(more)).loan.loan_purpose_type
  assert.equal(await purpose({ title: '[Space Above This Line For Recording Data]\nPURCHASE MONEY DEED OF TRUST\nSAMPLE' }), 'Purchase')
  assert.equal(await purpose({ title: 'PURCHASE MONEY\nDEED OF TRUST' }), 'Purchase')
  assert.equal(await purpose({ note: NOTE + ' refinances the indebtedness secured by a prior purchase money deed of trust' }), null)
  assert.equal(await purpose({ title: 'HOMESTEAD LIEN CONTRACT', note: 'refinances a prior purchase money deed of trust' }), null)
  for (const title of ['HOMESTEAD LIEN CONTRACT refinances the PRIOR PURCHASE MONEY DEED OF TRUST', 'HOMESTEAD LIEN CONTRACT\nsubject to the prior\nPURCHASE MONEY DEED OF TRUST',
    'Prior Instrument:\nPURCHASE MONEY DEED OF TRUST', 'PRIOR INSTRUMENT\nPURCHASE MONEY\nDEED OF TRUST'])
    assert.equal(await purpose({ title }), null, title)
})

test('the address as written keeps the state and the ZIP+4 of the deed', async () => {
  const written = async (line) => (await run({ place: line + ' ("Property Address")' })).loan.property_address_as_written
  assert.equal(await written('which has the address of 100 SAMPLE ST, LEANDER, TX 78641-1234'), '100 SAMPLE ST, LEANDER, TX 78641-1234')
  assert.equal(await written('which has the address of 100 NORTH SAMPLE LN [Street] Leander [City] Texas 78641'), '100 NORTH SAMPLE LN, Leander, Texas 78641')
})
