// All names, addresses and numbers here are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from '../states/TX/Travis/transforms/mortgage_clerk/handler.js'

const STAMP = 'FILED AND RECORDED OFFICIAL PUBLIC RECORDS Dyana Limon-Mercado, County Clerk Travis County, Texas Dec 22, 2026 10:53 AM Fee: $65.00 2026000001'
const NOTE = '(B) "Lender" is Sample Lending, LLC. Lender is a Limited Liability Company. (C) "Trustee" is Sample Trustee. Trustee\'s address is 1 Main St. ' +
  '(E) "Note" means the promissory note dated December 21, 2026, and signed by each Borrower. The Note evidences the legal obligation of each Borrower who signed the Note ' +
  'to pay Lender FOUR HUNDRED SIXTEEN THOUSAND FIVE HUNDRED AND 00/100 Dollars (U.S. $ 416,500.00 ) plus interest and to pay the debt in full not later than January 1, 2057.'
const PLACE = 'property located in the County of Travis: LOT 1 which currently has the address of 100 Sample Oak Drive [Street] Austin , Texas 78724-3348 ("Property Address"); [City] [Zip Code]'

// Each part is one text, or [vision, livetext] when the two engines differ.
async function run({ title = 'DEED OF TRUST', note = NOTE, place = PLACE, stamp = STAMP, header = '2026000001 Page 2 of 9' } = {}) {
  const files = {}
  let outcome
  const page = (...parts) => Object.fromEntries(['vision', 'livetext'].map((engine, i) => [engine, parts.map((p) => [].concat(p)).map((p) => p[i] ?? p[0]).join('\n')]))
  const name = 'deed-2026000001-2026-12-22-9'
  await handler({
    input: {
      captures: { request_identifier: 'travis-or:2026000001', sourceUrl: 'https://www.tccsearch.org/Controls/printHelper.aspx?r=0.5', captures: [{ name, type: 'pdf',
        request: { method: 'GET', url: 'https://www.tccsearch.org/Controls/printHelper.aspx', multiValueQueryString: { r: ['0.5'] } } }] },
      capture_documents: { [name]: 'document' },
    },
    readCaptureBytes: () => Buffer.from('%PDF-1.4\n%%EOF'),
    ocr: () => [page(stamp, title), page(header, note), page('2026000001 Page 3 of 9', place), page('2026000001 Page 4 of 9', 'UNIFORM COVENANTS')],
    writeJson: async (file, data) => { files[file] = data },
    writeRelationship: async ({ from, to }) => { files[from + ' > ' + to] = true },
    map: () => {},
    reject: (reason) => { outcome = 'reject ' + reason }, skip: (reason) => { outcome = 'skip ' + reason },
  })
  return outcome ?? files
}
const street = (a) => a && [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier && '#' + a.unit_identifier,
  a.city_name, a.postal_code, a.plus_four_postal_code].filter(Boolean).join(' ')
const amount = async (note, more) => (await run({ note, ...more })).loan.loan_amount
const place = async (...lines) => street((await run({ place: lines })).normalized_address)

test('an ordinary deed gives every fact', async () => {
  const files = await run()
  const { loan } = files
  assert.deepEqual([loan.loan_identifier, loan.loan_amount, loan.note_date, loan.end_date, loan.recording_date, loan.lender_name, loan.trustee_name],
    ['48453:2026000001', 416500, '2026-12-21', '2057-01-01', '2026-12-22', 'Sample Lending, LLC', 'Sample Trustee'])
  assert.equal(street(files.normalized_address), '100 SAMPLE OAK Dr AUSTIN 78724 3348')
  assert.equal(files.normalized_address.county_name, 'Travis')
  assert.ok(files['loan > normalized_address'] && files['loan > deed'] && files['source_http_request > document'])
})

test('reads other titles and a second lien form', async () => {
  for (const title of ['PURCHASE MONEY DEED OF TRUST', 'DEED OF TRUST (SECURITY AGREEMENT, FINANCING STATEMENT)', 'Texas Home Equity Security Instrument'])
    assert.equal((await run({ title })).loan.loan_amount, 416500)
})

test('reads the principal through the watermark', async () => {
  const say = (words, figure) => `who signed the Note to pay Lender ${words} Dollars (U.S. ${figure}) plus interest.`
  assert.equal(await amount(say('TWO HUNDRED SIXTHOUSAND AND NO/100****', '$206, 000. 00')), 206000)
  // One letter misread. No single letter turns one written number into another.
  assert.equal(await amount(say('ONE HUNDRED THIKTY- FIVE THOUSAND AND 00/100THS', '$135,000.00')), 135000)
  assert.equal(await amount(say('ONE HUNDRED THIRTY FIVE THOUSAND AND 00/100', '$138,000.00')), null)
  assert.equal(await amount([say('ONE HUNDRED THIRTY FIVE THOUSAND AND 00/100', '$135,000.00'), say('ONE HUNDRED', '$185,000.00')]), null)
  // Only the sentence that states what this note owes counts.
  assert.equal(await amount('in the principal sum of Ninety Thousand and 00/100 Dollars ($90,000.00) executed by Grantors'), null)
  // The second lien form states it once, in figures. Two engines must read it alike.
  const lien = (figure) => `and extensions and renewals thereof (herein "Note"), in the principal sum of U.S. ${figure}, with interest thereon, providing for monthly installments`
  assert.equal(await amount(lien('$20, 500. 00')), 20500)
  assert.equal(await amount([lien('$20,500.00'), lien('$26,500.00')]), null)
  assert.equal(await amount('securing a note in the original principal amount of $138,750.00 payable to an earlier lender'), null)
  // A limit is not an amount lent.
  assert.equal(await amount(NOTE, { title: 'HOME EQUITY LINE OF CREDIT SECURITY DOCUMENT AND DEED OF TRUST' }), null)
})

test('reads the address as OCR and the forms print it', async () => {
  for (const [line, expected] of [
    ['which has the address of 46 SAMPLE LN, 324 AUSTIN, TX 78725 ("Property Address")', '46 SAMPLE Ln #324 AUSTIN 78725'],
    ['LOT 10, TRAVIS COUNTY, TEXAS. And more commonly known as 87 SAMPLE BOHLS LN, PFLUGERVILLE, TEXAS 78660 Together with all', '87 SAMPLE BOHLS Ln PFLUGERVILLE 78660'],
    ['which has an address of: 17 Sample Rd Pflugerville, TX 78660 ("Property Address")', '17 SAMPLE Rd PFLUGERVILLE 78660'],
    ['The Real Property or its address is commonly known as 2911 A W SAMPLE BOULEVARD, UNIT 740, PFLUGERVILLE, TX 78660.', '2911 A W SAMPLE Blvd #740 PFLUGERVILLE 78660'],
    ['which currently has the address of510 El Sample St #, A AUSTIN, TX 78704 ("Property Address")', '510 EL SAMPLE St #A AUSTIN 78704'],
    ['which currently has the address of 10 Sample Sun Drive, Buda T$treet] [City] Texas 78610 ("Property Address")', '10 SAMPLE SUN Dr BUDA 78610'],
    ['Property Address: 19 Sample-Road, Jonestown, TX 78645.', '19 SAMPLE Rd JONESTOWN 78645'],
    ['which currently has the address of 83 Sample Bivd, *Austin ¡Street] [City] Texas 78745 TOGETHER WITH all the improvements', '83 SAMPLE Blvd AUSTIN 78745'],
  ]) assert.equal(await place(line), expected)
})

test('an unclear address is left out and the deed is published', async () => {
  for (const lines of [
    ['which has the address of 7420 Sample Drive, Austin, Texas 78724 ("Property Address")', 'which has the address of 420 Sample Drive, Austin, Texas 78724 ("Property Address")'],
    ['which has the address of 100 CAR MEL SAMPLE AVENUE, AUSTIN, Texas 78724 ("Property Address")', 'which has the address of 100 FRANCHO AVENUE, AUSTIN, Texas 78724 ("Property Address")'],
    ['which has the address of 800 E 45Th 172 St, Austin, TX 78751 ("Property Address")'],
    ['Borrower currently resides at 100 Sample Oak Drive, Austin, Texas 78724'],
  ]) {
    const files = await run({ place: lines })
    assert.equal(files.normalized_address, undefined)
    assert.equal(files.loan.loan_amount, 416500)
  }
})

test('names no county when the land lies in another one', async () => {
  for (const line of [
    'LOT 1, Williamson County, Texas ("Property"). The Real Property or its address is commonly known as 20 Sample Court, Leander, Texas 78641',
    'Public Records, Williamson County, Texas. The Real Property or its address i if commonly known as 20 Sample Court, Leander, Texas 78641',
    'situated in the County of Williamson, State of Texas, which has the address of 20 Sample Court, Leander, Texas 78641 ("Property Address")',
    'LOT 1, Williamson County, State of Texas ("Property"). Property Address: 20 Sample Court, Leander, Texas 78641',
    'situated in Williamson County, Texas; commonly known as 20 Sample Court, Leander, Texas 78641',
  ]) {
    const files = await run({ place: line })
    assert.equal(street(files.normalized_address), '20 SAMPLE Ct LEANDER 78641', line)
    assert.ok(!('county_name' in files.normalized_address), line)
  }
})

test('refuses a scan of another recording, and what is no new loan', async () => {
  assert.equal(await run({ stamp: STAMP.replace('2026000001', '2026000002') }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal(await run({ stamp: STAMP.replace('Dec 22', 'Dec 21') }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal(await run({ header: '2026000002 Page 2 of 9' }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal((await run({ stamp: [STAMP, STAMP.replace('2026000001', '2O26OOOOO1')] })).loan.loan_amount, 416500)
  assert.equal(await run({ title: 'LOAN MODIFICATION AGREEMENT' }), 'skip NOT_A_NEW_LOAN')
  assert.equal(await run({ title: 'WARRANTY DEED', note: 'conveys the land' }), 'reject NOT_A_MORTGAGE')
})

test('a fact of a party, of another loan or of another recording is not a fact of this deed', async () => {
  for (const line of [
    'Borrower is a corporation having a street address of 9 Other Street, Austin, Texas 78641. The Property is described below',
    'solely as nominee for Lender, which has the address of 9 Other Street, Austin, Texas 78641.',
    'Sample Holdings, a corporation. Street Address: 9 Other Street, Austin, Texas 78641.',
  ]) assert.equal((await run({ place: line })).normalized_address, undefined, line)
  for (const note of [
    'subject to a prior loan in the principal amount of EIGHTY THOUSAND Dollars ($80,000.00)',
    'another company holds a mortgage in the principal amount of EIGHTY THOUSAND Dollars ($80,000.00)',
    'securing a note in the original principal amount of EIGHTY THOUSAND Dollars ($80,000.00) payable to a bank, recorded in Document No. 5',
    'Borrower owes Lender the principal sum of EIGHTY THOUSAND Dollars ($80,000.00), which is the maximum amount that may be drawn',
  ]) assert.equal((await run({ note })).loan.loan_amount, null, note)
  for (const header of ['2026000001 Page 2 of 9 2026000099 Page 5 of 9', ['2026000001 Page 2 of 9', '2026000099 Page 5 of 9']])
    assert.equal(await run({ header }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal(await run({ stamp: STAMP + ' Fee: $5.00 2026000099' }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal((await run({ header: 'no header' })).loan.loan_amount, null)
})

test('page one needs its own stamp, a reference in the text is none', async () => {
  const REFERENCE = ' Subject to deed recorded as Instrument No. 2026000001'
  for (const stamp of [STAMP.replace('Fee: $65.00 2026000001', 'Fee $65.00 2026000002') + REFERENCE, STAMP.replace(' Fee: $65.00 2026000001', '') + REFERENCE]) assert.equal(await run({ stamp }), 'reject RECORDING_STAMP_MISMATCH', stamp)
  for (const stamp of [STAMP + ' renews the lien recorded 2025000001', STAMP.replace('Fee: $65.00 ', 'Fee: $65.00 Sample Holdings LLC ')]) assert.equal(typeof await run({ stamp }), 'object', stamp)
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
    STAMP.replace('2026000001', 'Correction of Instrument No. 2026000001'), STAMP + ' 2026000099 Page 1 of 9',
    STAMP.replace('2026000001', '2026 000099 Correction of 2026000001'), STAMP.replace('2026000001', '2026-000099 Correction of 2026000001'),
    STAMP.replace('2026000001', 'Correction of 2026000001'), [STAMP, STAMP.replace('2026000001', '2026 000099')], STAMP + ' 2026 000099 Page 1 of 9']) assert.equal(await run({ stamp }), 'reject RECORDING_STAMP_MISMATCH', stamp)
  for (const lead of ['Page 1 of 9 ', '10:01:00AM ', '12/22/2026 10:01 AM Page 1 of 9 ']) assert.equal(typeof await run({ stamp: lead + STAMP }), 'object', lead)
  assert.equal(typeof await run({ stamp: STAMP.replace('10:53 AM', '10:53:00AM') }), 'object')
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
  assert.equal((await facts(NOTE.replace('AND 00/100', 'AND00/100').replace('416,500.00', '416,500.25')))[0], null)
  // What speaks against a value counts from either reading.
  for (const more of ['This is the maximum amount that may be advanced.', 'under the credit-line', 'This is the MAXIMUM  PRINCIPAL balance'])
    for (const note of [[NOTE, NOTE.replace('plus interest', 'plus interest. ' + more)], [NOTE.replace('plus interest', 'plus interest. ' + more), NOTE]]) assert.equal((await facts(note))[0], null, more)
  assert.equal((await facts([NOTE, NOTE.replace('to pay Lender', 'to pay Lender up to')]))[0], null)
  // A reading speaks against the amount even where it misreads the rest of the sentence.
  const cents = NOTE.replace('00/100', '25/100').replace('416,500.00', '416,500.25')
  assert.equal((await facts([cents, cents]))[0], 416500.25)
  for (const [good, bad] of [[NOTE, NOTE.replace('to pay Lender', 'to pay Lender up to')], [cents, cents.replace('AND 25/100', 'AND00/100')], [cents, cents.replace('AND 25/100', 'AND 00/1OO')], [cents, cents.replace('AND 25/100', 'AND OO/100')]])
    for (const misread of [bad, bad.replace('plus interest', 'plusinterest')])
      for (const note of [[good, misread], [misread, good]]) assert.equal((await facts(note))[0], null, misread)
  assert.deepEqual(await facts([NOTE, NOTE + ' This Note is given to renew and extend an earlier note.']), [null, null, null])
  assert.equal((await facts(NOTE.replace('416,500.00', '416,500.00'.replace('.00', '.25'))))[0], null)
})

test('a limit counts only where it speaks of the principal or the credit', async () => {
  const LIEN = "Borrower's note dated December 18, 2026 and extensions and renewals thereof (herein \"Note\"), in the principal sum of U.S. $20,500.00, with interest thereon, providing for monthly installments"
  const amount = async (a, b = a) => (await run({ note: [a, b] })).loan.loan_amount
  for (const more of ['and for the payment of interest at the maximum lawful rate after maturity', 'and for late charges not to exceed 5% of the overdue payment',
    'and for a late charge up to the maximum amount permitted by law', 'and for a prepayment charge not exceeding 2% of the principal', 'and the payment of all other sums, with interest thereon, advanced in accordance herewith']) {
    assert.equal(await amount(LIEN + ' ' + more), 20500, more)
    assert.equal(await amount(NOTE.replace('plus interest', 'plus interest, ' + more)), 416500, more)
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
  assert.equal(await at('Lender, which has the address of 9 Sample Road, Austin, TX 78724, together with its successors and assigns'), undefined)
  assert.equal(await at('Lender, which has the address of 9 Sample Road, Austin, TX 78724 (the "Property Manager")'), undefined)
  for (const label of ['\nProperty Address: I00 Sample Oak Dr, Austin, TX 78724', ' Property Address: I00 Sample Oak Dr, Austin, TX 78724 TOGETHER WITH all the improvements', ', Property Address'])
    assert.equal(await at('Lender, which has the address of 9 Sample Road, Austin, TX 78724' + label), undefined, label)
  const other = await at('situated in Williamson County, Texas, which currently has the address of 9 Sample Road, Austin, TX 78724 ("Property Address")')
  assert.equal(other.street_number, '9')
  assert.ok(!('county_name' in other))
  for (const land of ['Situated In Williamson County', 'SITUATED IN WILLIAMSON COUNTY', 'Situated In Lee County, Texas', 'in the county of Lee', 'in the county of Williamson', 'LOT 1, Williamson County, Texas'])
    assert.ok(!('county_name' in await at(land + ', which has the address of 9 Sample Road, Austin, TX 78724 ("Property Address")')), land)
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

test('the address as written keeps the state and the ZIP+4 of the deed', async () => {
  const written = async (line) => (await run({ place: line + ' ("Property Address")' })).loan.property_address_as_written
  assert.equal(await written('which has the address of 100 SAMPLE ST, AUSTIN, TX 78641-1234'), '100 SAMPLE ST, AUSTIN, TX 78641-1234')
  assert.equal(await written('which has the address of 100 NORTH SAMPLE LN [Street] Austin [City] Texas 78641'), '100 NORTH SAMPLE LN, Austin, Texas 78641')
})
