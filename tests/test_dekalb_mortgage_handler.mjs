import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from '../states/GA/DeKalb/transforms/mortgage_landmark/handler.js'

const PNG = Buffer.from('89504e470d0a1a0a00000000000000000000000000000000', 'hex')
const COVER = 'SECURITY DEED\nDATE OF DOCUMENT: December 14, 2026 APN #: 16-229-01-217 ORIGINAL LOAN AMOUNT: $374,155.00 ' +
  'MATURITY DATE FOR SUCH DEBT: January 1, 2057'
const NOTE = '(B) "Lender" is Sample Lending, LLC. Lender is a Limited Liability Company. "Note" means the promissory note dated December 14, 2026. ' +
  'The Note states that Borrower owes Lender THREE HUNDRED SEVENTY FOUR THOUSAND ONE HUNDRED FIFTY FIVE AND NO/100***** Dollars (U.S. $374,155.00 ) plus interest. ' +
  'Borrower has promised to pay this debt in regular monthly payments and to pay the debt in full not later than January 1, 2057.'
const PLACE = 'which currently has the address of 100 Sample Oak Drive, Lithonia [Street] [City] Georgia 30058 ("Property Address");'
const deed = ({ cover = COVER, note = NOTE, place = PLACE } = {}) => [cover, note + ' ' + place]

// pages: the text of each page, or [vision, livetext] when the two engines differ
async function run(pages, { stamp = (n) => `2026000001 DEED BOOK 32937 PG ${317 + n}`, filed = '12/23/2026' } = {}) {
  const names = pages.map((_, i) => `sd-2026000001-32937-0317-20261223-${pages.length}-${i + 1}`)
  const files = {}
  let read, outcome
  await handler({
    input: {
      captures: { captures: names.map((name, i) => ({ name, request: {
        method: 'GET', url: 'https://deeds.dekalbcountyga.gov/LandmarkWeb/Document/GetDocumentImage',
        multiValueQueryString: { documentId: ['77'], index: ['0'], pageNum: [String(i + 1)], type: ['normal'], rotate: ['0'] } } })) },
      capture_documents: Object.fromEntries(names.map((n) => [n, 'document_' + n])),
    },
    readCaptureBytes: (name) => { read = names.indexOf(name); return PNG },
    ocr: () => {
      const head = [].concat(stamp(read)), text = [].concat(pages[read])
      const page = (i) => (head[i] ?? head[0]) + (read ? '\n' : `\nFiled and Recorded: ${filed} 10:01:00 AM\nClerk of Superior Court\nDeKalb County, Georgia\n`) + (text[i] ?? text[0])
      return [{ vision: page(0), livetext: page(1) }]
    },
    writeJson: async (name, data) => { files[name] = data },
    writeRelationship: async ({ from, to }) => { files[from + ' > ' + to] = true },
    map: () => {},
    reject: (reason) => { outcome = 'reject ' + reason }, skip: (reason) => { outcome = 'skip ' + reason },
  })
  return outcome ?? files
}
const street = (a) => a && [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text,
  a.unit_identifier && '#' + a.unit_identifier, a.city_name, a.postal_code, a.plus_four_postal_code].filter(Boolean).join(' ')

test('an ordinary deed gives every fact', async () => {
  const f = await run(deed())
  const { loan_amount, note_amount, note_date, end_date, recording_date, lender_name, loan_identifier, property_address_as_written } = f.loan
  assert.deepEqual({ loan_amount, note_amount, note_date, end_date, recording_date, lender_name, loan_identifier, property_address_as_written }, {
    loan_amount: 374155, note_amount: 374155, note_date: '2026-12-14', end_date: '2057-01-01', recording_date: '2026-12-23',
    lender_name: 'SAMPLE LENDING, LLC', loan_identifier: '13089:2026000001', property_address_as_written: '100 Sample Oak Drive, Lithonia, Georgia 30058' })
  assert.equal(street(f.normalized_address), '100 SAMPLE OAK Dr LITHONIA 30058')
  assert.equal(f.parcel.parcel_identifier, '16 229 01 217')
})

test('reads the principal from the clause of this note', async () => {
  const amount = async (cover, note = '') => (await run(deed({ cover: 'SECURITY DEED\n' + cover, note }))).loan.loan_amount
  assert.equal(await amount('Loan Amount: $56,500.00', "WHEREAS, Borrower is indebted to Lender in the principal sum of U.S. $56, 500. 00, which indebtedness is evidenced by Borrower's note dated"), 56500)
  assert.equal(await amount('', "Borrower owes Lender the principal sum of NINETEEN THOUSAND SIX HUNDRED SIXTY-SEVEN DOLLARS AND 76 CENTS Dollars (U.S. $19,667.76). This debt is evidenced by Borrower's note"), 19667.76)
  assert.equal(await amount('', 'Borrower is indebted to Lender in the principal sum of THREE HUNDRED SIXTY THOUSAND AND NO/100 DOLLARS ($360,000.00), as evidenced by a Promissory Note'), 360000)
  assert.equal(await amount('loan amount (or amount of any outstanding principal and additional advance pursuant to a loan modification): $ 70,000.00',
    'The Note states that Borrower owes Lender 70,000.00 Dollars (U.S. $ 70,000.00) plus interest'), 70000)
  // Misread words are no evidence. The cover and the clause still agree.
  assert.equal(await amount('LOAN AMOUNT: $294,566.00', 'who signed the Note to pay Lender TWO HUNDRED NINETY FOUR THOUSAND FIVE HUNDRED SIXTI XAND***** Dollars (U.S. $294,566.00 ) plus interest'), 294566)
  // The loan that this one replaces.
  assert.equal(await amount('A REFINANCE OF A LONG TERM NOTE IN THE ORIGINAL PRINCIPAL AMOUNT OF $990,000.00, SECURED BY A DEED Loan Amount: $960,000.00',
    'who signed the Note to pay Lender NINE HUNDRED SIXTY THOUSAND AND NO/100 Dollars (U.S. $960,000.00) plus interest'), 960000)
})

test('an amount that is contradictory, stated once or not of this note is left out, not the deed', async () => {
  const eighty = 'EIGHTY THOUSAND Dollars ($80,000.00)'
  for (const pages of [
    deed({ cover: COVER.replace('$374,155.00', '$374,165.00') }),
    deed({ cover: 'SECURITY DEED\nLoan Amount: $5,000.00', note: '' }),
    deed({ cover: 'SECURITY DEED\nMAXIMUM LOAN AMOUNT: $80,000.00', note: 'Borrower is indebted to Lender in the principal sum of up to EIGHTY THOUSAND DOLLARS ($80,000.00), as evidenced by a Promissory Note' }),
    ...['not to exceed', 'not exceeding', 'not in excess of'].map((limit) => deed({ cover: 'SECURITY DEED\nLoan Amount: $80,000.00',
      note: `Borrower is indebted to Lender in the principal sum of ${limit} EIGHTY THOUSAND DOLLARS ($80,000.00), as evidenced by that certain Note` })),
    deed({ cover: COVER + ' Home Equity Line of Credit Agreement' }),
    deed({ cover: COVER.replace('ORIGINAL LOAN', 'MAXIMUM LOAN') }),
    deed({ note: NOTE.replace('THREE HUNDRED SEVENTY', 'THREE HUNDRED SIXTY') }),
    ...[
      `subject to a prior loan in the principal amount of ${eighty}`,
      `Another company holds a mortgage in the principal amount of ${eighty}`,
      `Borrower owes Lender the principal sum of ${eighty}; this is the maximum amount that may be drawn.`,
      `Borrower owes Lender the principal sum of ${eighty}, which is the maximum amount that may be drawn.`,
      `made a loan to Grantor in the maximum principal amount of ${eighty}`,
      'Borrower is indebted to Lender in the principal sum of up to EIGHTY THOUSAND DOLLARS ($80,000.00), as evidenced by a Home Equity Line of Credit Agreement',
      'Borrower promises to pay Lender FIVE THOUSAND Dollars ($5,000.00) as a prepayment penalty.',
    ].map((note) => deed({ cover: 'SECURITY DEED', note })),
  ]) {
    const f = await run(pages)
    assert.equal(f.loan.loan_amount, null, pages[1])
    assert.equal(f.loan.note_amount, null)
    assert.equal(street(f.normalized_address), '100 SAMPLE OAK Dr LITHONIA 30058')
  }
  const { loan } = await run(deed({ cover: 'SECURITY DEED', note: `This loan refinances a prior promissory note dated June 1, 2020 in the principal amount of ${eighty}, with a maturity date of June 1, 2050. June 1, 2020 June 1, 2050` }))
  assert.deepEqual([loan.loan_amount, loan.note_date, loan.end_date], [null, null, null])
})

test('reads the address as OCR and forms print it', async () => {
  for (let [place, expected] of [
    ['which has the address of 677 N Sample Rd, Stone Mountain, [Street] [City] Georgia 30083 (herein "Property Address")', '677 N SAMPLE Rd STONE MOUNTAIN 30083'],
    ['which currently has the address of 3418 Sample PI, Decatur [Street] [City] Georgia 30034', '3418 SAMPLE Pl DECATUR 30034'],
    ['which currently has the address of 1671 NORTHLAKE SAMPLE CT [Street] • DECATUR , Georgia 30033', '1671 NORTHLAKE SAMPLE Ct DECATUR 30033'],
    ['which currently has the address of 1538 Sample Drive NorthEast #313 [Street] Atlanta , Georgia 30324', '1538 SAMPLE Dr NE #313 ATLANTA 30324'],
    ['which currently has the address of 1142 N Sample Rd АРТ 209 [Street] Decatur GEORGIA 30033', '1142 N SAMPLE Rd #209 DECATUR 30033'],
    ['which currently has the address of 575 Sample Shoals Ave SE Unit 8, Atlanta [Street] [City] Georgia 30316', '575 SAMPLE SHOALS Ave SE #8 ATLANTA 30316'],
    ['which has the address of , 3055 SAMPLE CT , DECATUR, GEORGIA 30032-1234 (herein "Property Address")', '3055 SAMPLE Ct DECATUR 30032 1234'],
    ['which has the address of 2128 SAMPLE TRCE NE (Street) ATLANTA _, Georgia .30345-3670ł', '2128 SAMPLE Trce NE ATLANTA 30345 3670'],
    ['which currently has the address of 6543 Sample Knolls, Stone Mountain [Street] [City] Georgia 30087', '6543 SAMPLE Knls STONE MOUNTAIN 30087'],
    ['The property is located in Dekalb County at 1851 SAMPLE DR, Decatur. Georgia 30032-4911', '1851 SAMPLE Dr DECATUR 30032 4911'],
    ['parcel(s) of improved land located at 3418 Sample PI, Decatur GA, 30034, Dekalb County', '3418 SAMPLE Pl DECATUR 30034'],
    ['Note Amount: $223,200.00 Property Address: 3130 Sample Road, Decatur, Georgia 30032', '3130 SAMPLE Rd DECATUR 30032'],
    ['The Real Property or its address is commonly known as 433 SAMPLE TER NE, ATLANTA, GA 30307.', '433 SAMPLE Ter NE ATLANTA 30307'],
    // Typewriter letters.
    ['which has the address of 3706 Sampmi11 Rd, Ellenwood, GA 30294-2111', '3706 SAMPMILL Rd ELLENWOOD 30294 2111'],
    // As the records published before this change.
    ['which has the address of 100 Sample Rd, NE, Decatur, Georgia 30030', '100 SAMPLE Rd NE DECATUR 30030'],
    ['which has the address of 100 Sample Rd, North Decatur, Georgia 30033', '100 SAMPLE Rd NORTH DECATUR 30033'],
    ['which has the address of 100 B St, Decatur, Georgia 30030', '100 B St DECATUR 30030'],
    ['which has the address of 100 SAMPLE PLZ, Decatur, Georgia 30030', '100 SAMPLE Plz DECATUR 30030'],
    ['which has the address of 100 SAMPLE FWY, Decatur, Georgia 30030', '100 SAMPLE Fwy DECATUR 30030'],
    ['which has the address of 100 NORTH SAMPLE RD, Decatur, Georgia 30030', '100 NORTH SAMPLE Rd DECATUR 30030'],
  ]) {
    if (place.startsWith('which') && !place.endsWith(')')) place += ' ("Property Address")'
    assert.equal(street((await run(deed({ place }))).normalized_address), expected, place)
  }
})

test('the address as written keeps the state and the ZIP+4 of the deed', async () => {
  const f = await run(deed({ place: 'which has the address of 100 SAMPLE ST, DECATUR, GA 30030-1234 ("Property Address")' }))
  assert.equal(f.loan.property_address_as_written, '100 SAMPLE ST, DECATUR, GA 30030-1234')
})

test('an unclear address is left out and the rest is published', async () => {
  for (const place of ['Borrower is a person currently residing at 9 Other Street, Decatur, GA 30030.',
    '"Lender" is Sample Bank, located at 9 Other Street, Decatur, GA 30030.',
    'solely as nominee, which has the address of P.O. Box 2026, Flint, MI 48501-2026',
    'solely as nominee for Lender, which has the address of 9 Other Street, Decatur, GA 30030.',
    'Borrower is a corporation having a street address of 9 Other Street, Decatur, GA 30030.',
    'Borrower is a corporation having a street address of 9 Other Street, Decatur, GA 30030. PROPERTY DESCRIPTION: See Exhibit A.',
    'solely as nominee for Lender, which has the address of 9 Other Street, Decatur, GA 30030. Property Address: See below',
    'which has the address of 100 NOT ASSIGNED, Decatur, GA 30030 ("Property Address")',
    'Sample Holdings, a corporation. Street Address: 9 Other Street, Decatur, GA 30030.',
    PLACE + ' The property is located in DeKalb County at 200 Other Road, Decatur, Georgia 30032']) {
    const f = await run(deed({ place }))
    assert.equal(f.normalized_address, undefined, place)
    assert.equal(f.loan.loan_amount, 374155)
    assert.equal(f.loan.property_address_as_written, null)
  }
})

test('one engine that misreads a line does not cost the fact', async () => {
  const [cover, body] = deed()
  const f = await run([cover, [body.replace('Lithonia', 'Lithonla').replace('LLC. Lender', 'LIC. Lender'), body]])
  assert.equal(street(f.normalized_address), '100 SAMPLE OAK Dr LITHONIA 30058')
  assert.equal(f.loan.lender_name, 'SAMPLE LENDING, LLC')
  // Handwriting that one engine alone could read.
  assert.equal((await run([[cover, cover.replace('16-229-01-217', '')], body])).parcel, undefined)
  // Two different streets are a contradiction.
  assert.equal((await run([cover, [body.replace('Sample Oak', 'Sample Oat'), body]])).normalized_address, undefined)
})

test('finds the lender in the other forms', async () => {
  for (const [note, expected] of [
    ['tel. (888) 679-MERS. Sample Mortgage, LLC, ("Lender") is organized and existing under the laws', 'SAMPLE MORTGAGE, LLC'],
    ['This Security Instrument is given to the Secretary of Housing and Urban Development, whose address is 451 Seventh Street SW, Washington, DC 20410 ("Lender")', 'SECRETARY OF HOUSING AND URBAN DEVELOPMENT'],
    ['solely as nominee for SAMPLE BANK hereinafter called Grantee', 'SAMPLE BANK'],
    ['GRANTEE/LENDER NAME AND MAILING ADDRESS: Sample Bank, N.A., 1111 Sample Pkwy, Columbus, OH', 'SAMPLE BANK, N.A.'],
  ]) assert.equal((await run(deed({ note }))).loan.lender_name, expected, note)
  assert.equal((await run(deed({ note: 'GRANTEE/LENDER NAME AND MAILING ADDRESS: Sample Lending, Inc., 5 Sample Pkwy (B) "Lender" is Sample Lending, Inc. dba Best Loans. Lender is a' }))).loan.lender_name, 'SAMPLE LENDING, INC. DBA BEST LOANS')
  assert.equal((await run(deed({ note: NOTE + ' GRANTEE/LENDER NAME AND MAILING ADDRESS: Another Bank, 1 Sample Pkwy' }))).loan.lender_name, null)
})

test('MERS is a nominee, never the lender', async () => {
  const label = 'GRANTEE/LENDER NAME AND MAILING ADDRESS: Mortgage Electronic Registration Systems, Inc.'
  assert.equal((await run(deed({ note: label + ', as nominee for Sample Bank, 1 Sample Pkwy' }))).loan.lender_name, 'SAMPLE BANK')
  assert.equal((await run(deed({ note: label + ', 1 Sample Pkwy' }))).loan.lender_name, null)
})

test('a trustee, a nominee or an earlier note gives no fact', async () => {
  const OWES = '. Borrower owes Lender the principal sum of NINETY THOUSAND AND NO/100 Dollars (U.S. $90,000.00) plus interest.'
  const given = async (to) => (await run(deed({ note: 'This Security Instrument is given to ' + to + OWES }))).loan.lender_name
  assert.equal(await given('Sample Bank, whose address is 1 Main St, Decatur, GA 30030 ("Lender")'), 'SAMPLE BANK')
  for (const to of ['Example Title Company, Trustee, whose address is 1 Main St', 'Example Registry, solely as nominee for Lender, whose address is 1 Main St',
    'Example Registry, whose address is 1 Main St, solely as nominee for Lender', 'Example Title, whose address is 1 Main St, Decatur, GA 30030 ("Trustee"), with power of sale', 'Example Title, whose address is 1 Main St, with power of sale',
    'Example Title, whose address is 1 Main St, Decatur, GA 30030, for the benefit of Sample Bank ("Lender")',
    'M.E.R.S., whose address is 1 Main St, Decatur, GA 30030 ("Lender")']) assert.equal(await given(to), null, to)
  const { loan } = await run(deed({ cover: 'SECURITY DEED\nThis Note is given in renewal and extension of the note of December 14, 2020', note: NOTE }))
  assert.deepEqual([loan.loan_amount, loan.note_date, loan.end_date], [null, null, null])
  for (const more of ["This Note is a renewal and extension of Borrower's note dated June 1, 2020.", 'This Note renews and extends the note dated June 1, 2020.', 'This Note is given to renew and extend an earlier note.']) {
    const f = await run(deed({ note: NOTE + ' ' + more }))
    assert.deepEqual([f.loan.loan_amount, f.loan.note_date, f.loan.end_date], [null, null, null], more)
  }
  for (const more of ['This is the maximum principal amount that may be advanced.', 'under the credit line', 'the Credit Limit', 'This is the maximum amount that may be advanced.'])
    assert.equal((await run(deed({ note: NOTE.replace('plus interest.', 'plus interest. ' + more) }))).loan.loan_amount, null, more)
  assert.equal((await run(deed({ note: NOTE + ' and all renewals, extensions and modifications of the Note' }))).loan.loan_amount, 374155)
  const endless = `The Note states that Borrower owes Lender Dollars (U.S. $1${',000'.repeat(103)}) plus interest`
  assert.equal((await run(deed({ cover: 'SECURITY DEED\nLoan Amount: $1' + ',000'.repeat(103), note: endless }))).loan.loan_amount, null)
})

test('what speaks against a value counts from either reading', async () => {
  const amount = async (a, b, cover = COVER) => (await run([cover, [a + PLACE, b + PLACE]])).loan.loan_amount
  assert.equal(await amount(NOTE, NOTE), 374155)
  for (const limited of [NOTE.replace('owes Lender', 'owes Lender up to'),
    ...['This is the maximum amount that may be advanced.', 'under the credit-line', 'MAXIMUM  PRINCIPAL'].map((more) => NOTE.replace('plus interest.', 'plus interest. ' + more))]) {
    assert.equal(await amount(NOTE, limited), null, limited)
    assert.equal(await amount(limited, NOTE), null, limited)
  }
  // The cover repeats the figure. The written cents differ from both.
  const cents = (words) => NOTE.replace('AND NO/100*****', words).replace('374,155.00', '374,155.25')
  const cover = COVER.replace('374,155.00', '374,155.25')
  assert.equal(await amount(cents('AND 25/100'), cents('AND25/100'), cover), 374155.25)
  for (const words of ['AND00/100', 'AND 50/100', 'AND NO/100', 'XAND 50/100']) assert.equal(await amount(cents('AND 25/100'), cents(words), cover), null, words)
})

test('a limit empties the amount only where it speaks of the principal', async () => {
  const amount = async (a, b = a, cover = COVER) => (await run([cover, [a + PLACE, b + PLACE]])).loan.loan_amount
  const more = (words, clause = 'plus interest') => NOTE.replace('plus interest.', clause + ', ' + words + '.')
  for (const words of ['at the maximum lawful rate', 'at a rate not to exceed the maximum rate permitted by law', 'and late charges not to exceed 5% of the overdue payment',
    'and all other sums advanced hereunder to protect the security', 'and costs advanced by Lender', 'and fees up to $250.00', 'payable in payments drawn on a U.S. bank'])
    for (const [a, b] of [[more(words)], [NOTE, more(words, 'pius interst')], [more(words, 'pius interst'), NOTE]]) assert.equal(await amount(a, b), 374155, words)
  for (const words of ['the maximum amount that may be advanced', 'the maximum sum outstanding at any time', 'which may be advanced from time to time', 'up to the full principal'])
    for (const [a, b] of [[more(words)], [NOTE, more(words, 'pius interst')], [more(words, 'pius interst'), NOTE]]) assert.equal(await amount(a, b), null, words)
  // Before the figure a limit counts too, also where the reading misses the end of the clause.
  for (const words of ['up to', 'not to exceed', 'not exceeding', 'no more than', 'never more than', 'a maximum of', 'limited to', 'an amount not in excess of']) {
    const limited = NOTE.replace('owes Lender', 'owes Lender ' + words)
    for (const [a, b] of [[limited], [NOTE, limited], [limited, NOTE], [NOTE, limited.replace('plus interest', 'pius interst')], [limited.replace('plus interest', 'pius interst'), NOTE]])
      assert.equal(await amount(a, b), null, words)
  }
  const cover = COVER.replace('374,155.00', '374,155.25'), cents = (words) => NOTE.replace('AND NO/100*****', words).replace('374,155.00', '374,155.25')
  assert.equal(await amount(cents('AND 25/100'), cents('AND 25/1OO').replace('plus interest', 'pius interst'), cover), 374155.25)
  for (const words of ['AND 50/100', 'AND 50/1OO', 'AND OO/100', 'AND NO/100']) assert.equal(await amount(cents('AND 25/100'), cents(words).replace('plus interest', 'pius interst'), cover), null, words)
})

test('the written words and cents must confirm the figure', async () => {
  const owes = (words, figure) => NOTE.replace(/(?<=owes Lender ).*?\(U\.S\. \$ ?[\d,.]+ ?\)/, `${words} Dollars (U.S. $${figure})`)
  const amount = async (a, b = a, { cover = 'SECURITY DEED' } = {}) => (await run([cover, [a + PLACE, b + PLACE]])).loan.loan_amount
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
    for (const [a, b] of [[good, 'The Note states that Borrower owes Lender ' + words + ' ' + end], ['The Note states that Borrower owes Lender ' + words + ' ' + end, good]]) assert.equal(await amount(a, b), null, b)
  // What the deed says about another note does not.
  for (const other of ['This lien is subordinate to a prior lien securing a note in the original principal sum of TWO HUNDRED THOUSAND Dollars ($200,000.00).', 'Second Note in the principal sum of TEN THOUSAND AND 50/100 Dollars ($10,000.50).'])
    for (const note of [good, 'The Note states that Borrower owes Lender EIGHTY THOUSAND AND NO/100 Dollars plus interest.', 'The Note states that Borrower owes Lender']) for (const [a, b] of [[good + ' ' + other, note + ' ' + other], [note + ' ' + other, good], [good, note + ' ' + other]])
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
    const limited = good.replace('owes Lender', 'owes Lender ' + limit)
    for (const [a, b] of [[good, limited], [limited, good]]) assert.equal(await amount(a, b), null, limit)
  }
  for (const title of ['HOME EQUITY LINE SECURITY DEED', 'HOME EQUITY-LINE SECURITY DEED']) assert.equal(await amount(good, good, { cover: title }), null, title)
  assert.equal(await amount(good, good, { cover: 'HOME EQUITY SECURITY DEED' }), 80000)
  // The cover is a second statement, also of cents. It must not differ either.
  const cover = (figure) => ({ cover: 'SECURITY DEED ORIGINAL LOAN AMOUNT: $' + figure })
  assert.equal(await amount(sum('EIGHT'), undefined, cover('80,000.00')), null)
  assert.equal(await amount(owes('EIGHTY THQUSXND', '80,000.00'), undefined, cover('80,000.00')), 80000)
  assert.equal(await amount(owes('EIGHTI THOUSAND', '80,000.00'), undefined, cover('80,000.00')), 80000)
  assert.equal(await amount(owes('EIGHTY THOUSAND', '80,000.49'), undefined, cover('80,000.49')), 80000.49)
  for (const [words, figure, other] of [['EIGHT THOUSAND', '80,000.00', '80,000.00'], ['EIGHTY THOUSAND', '80,000.49', '80,000.00'], ['EIGHTY THOUSAND AND NO/100', '80,000.49', '80,000.49'], ['EIGHTY THOUSAND', '80,000.00', '8,000.00']])
    assert.equal(await amount(owes(words, figure), undefined, cover(other)), null, words + ' ' + other)
})

test('names no county when the land lies in another one', async () => {
  const county = async (land) => (await run([COVER, [].concat(land).map((l) => NOTE + ' ' + l + ' ' + PLACE)])).normalized_address
  for (const land of ['SITUATED IN THE COUNTY OF FULTON, STATE OF GEORGIA', 'property is located in Gwinnett County, Georgia', 'LOT 1, all that land lying in Fulton County, Georgia', 'Situated In Gwinnett County',
    'lying in gwinnett county', 'LOT 1, Gwinnett County, Georgia', ['located in DeKalb County', 'located in Fulton County']]) assert.ok(!('county_name' in await county(land)), land)
  for (const land of ['located in the County of DERALB', 'located in the County of [Type of Recording Jurisdiction]', 'situated in DeKalb County', 'in said county', 'De Kalb County, Georgia', 'STATE OF GEORGIA\nCOUNTY OF\nDEED TO SECURE DEBT']) assert.equal((await county(land)).county_name, 'DeKalb', land)
})

test('an address needs its definition in brackets', async () => {
  const at = async (label) => street((await run(deed({ place: 'Lender, which has the address of 9 Sample Road, Decatur, GA 30030' + label }))).normalized_address)
  for (const label of [' ("Property Address")', ' (herein "Property Address")', ' (the "Property Address")', ' ("Property")']) assert.equal(await at(label), '9 SAMPLE Rd DECATUR 30030', label)
  for (const label of ['', ' ("Property Manager")', ' (the "Property Manager")', '\nProperty Address: I00 Sample Oak Dr, Decatur, GA 30030']) assert.equal(await at(label), undefined, label)
})

test('an unreadable date is left out', async () => {
  const f = await run(deed({ note: NOTE.replace('dated December 14, 2026', 'dated December 142026') }))
  assert.deepEqual([f.loan.note_date, f.loan.loan_amount], [null, 374155])
  assert.equal((await run(deed({ note: NOTE.replace('"Note" means', '"Original Note" means') }))).loan.note_date, null)
})

test('dates and parcels that contradict each other are left out', async () => {
  const f = await run(deed({ note: NOTE.replace('dated December 14, 2026', 'dated December 24, 2026').replace('than January 1, 2057', 'than January 1, 2047') + ' TAX ID#: 16-229-00-217' }))
  assert.equal(f.loan.note_date, null)
  assert.equal(f.loan.end_date, null)
  assert.equal(f.parcel, undefined)
  assert.equal(f.loan.loan_amount, 374155)
})

test('only a number that the deed calls a parcel number is a parcel', async () => {
  const parcel = async (cover) => (await run(deed({ cover: 'SECURITY DEED\n' + cover }))).parcel?.parcel_identifier
  assert.equal(await parcel('LOAN NUMBER 12-345-67-890'), undefined)
  assert.equal(await parcel('PARCEL: see below LOAN NUMBER: 12-345-67-890'), undefined)
  assert.equal(await parcel('PARCEL ID: N/A MORTGAGE NUMBER 12-345-67-890'), undefined)
  assert.equal(await parcel('Parcel ID: see Exhibit A Phone: 4045550123'), undefined)
  for (const label of ['APN #: 16-229-01-217', 'Map and Parcel Identification Information (if applicable): 16 229 01 217', 'Tax/Parcel #: 16 229 01 217', 'TAX ID#: 1622901217', 'PIN: 16 229 01 217'])
    assert.equal(await parcel(label), '16 229 01 217', label)
  assert.equal(await parcel('Tax Parcel ID Nos: 1622901217, 1622901218'), undefined)
  for (const between of ['; ', '\n', ' / ', '/'])
    assert.equal(await parcel('Tax Parcel ID Nos: 16 229 01 217' + between + '16 229 01 218'), undefined, between)
  assert.equal(await parcel('Parcel Id Number: 16 229 01 217\n14801 Quorum Drive'), '16 229 01 217')
})

test('refuses a scan of another recording', async () => {
  for (const options of [{ filed: '12/22/2026' }, { stamp: () => '2026000002 DEED BOOK 32937 PG 317' }, { stamp: (n) => `2026000001 DEED BOOK 32937 PG ${n ? 400 : 317}` }, { stamp: () => 'no stamp' },
    { stamp: (n) => (n ? 'Page 2 2026000099 DEED BOOK 34000 PG 15' : '2026000001 DEED BOOK 32937 PG 317') },
    { stamp: (n) => (n ? '2026000001 DEED BOOK 32937 PG 318 2026000099 DEED BOOK 34000 PG 15' : '2026000001 DEED BOOK 32937 PG 317') },
    { stamp: (n) => `2026000001 DEED BOOK 32937 PG ${317 + n}` + (n ? ' 2026000002 DEED BOOK 32937 PG 318' : '') },
    { stamp: (n) => [`2026000001 DEED BOOK 32937 PG ${317 + n}`, n ? '2026000099 DEED BOOK 34000 PG 15' : ''] }])
    assert.equal(await run(deed(), options), 'reject RECORDING_STAMP_MISMATCH')
  // An unreadable stamp and a reference to the listed deed behind it, and a filing time before the stamp.
  assert.equal(await run(deed(), { stamp: (n) => `2026O00002 DEED BOOK 32937 PG ${317 + n} 2026000001 DEED BOOK 32937 PG ${317 + n}` }), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal((await run(deed(), { stamp: (n) => `Filed and Recorded: 12/23/2026 10:01:00 AM 2026000001 DEED BOOK 32937 PG ${317 + n}` })).loan?.loan_amount, 374155)
  for (const before of ['Page 1 of 4', '1 of 4', 'Filed and Recorded: 12/23/2026 10:01:00AM'])
    assert.equal((await run(deed(), { stamp: (n) => `${before} 2026000001 DEED BOOK 32937 PG ${317 + n}` })).loan?.loan_amount, 374155, before)
  for (const lead of ['Correction of ', 'Instrument No. ', 'No.: ', 'See deed ', '2026 000099 DEED BOOK 32937 PG 317 Correction of ', '2026-000099 '])
    assert.equal(await run(deed(), { stamp: (n) => (n ? '' : lead) + `2026000001 DEED BOOK 32937 PG ${317 + n}` }), 'reject RECORDING_STAMP_MISMATCH', lead)
  assert.equal(await run(deed(), { stamp: (n) => ['2026000001', '2026 000099'].map((v) => `${v} DEED BOOK 32937 PG ${317 + n}`) }), 'reject RECORDING_STAMP_MISMATCH')
  assert.ok((await run(deed(), { stamp: (n) => `• 2026 000001 DEED BOOK 32937 PG ${317 + n}` })).loan)
  // A reference to the listed deed in the text is not the stamp of the page.
  assert.equal(await run(deed({ cover: 'SECURITY DEED '.repeat(5) + 'Subject to deed 2026000001 DEED BOOK 32937 PG 317' }), { stamp: (n) => (n ? '2026000001 DEED BOOK 32937 PG 318' : 'no stamp') }), 'reject RECORDING_STAMP_MISMATCH')
  // Nothing ties a page without a stamp to the deed. It gives no facts.
  const bare = await run(deed(), { stamp: (n) => (n ? 'no stamp' : '2026000001 DEED BOOK 32937 PG 317') })
  assert.equal(bare.normalized_address, undefined)
  assert.ok((await run(['COVER SHEET', 'ASSIGNMENT OF SECURITY DEED'], { stamp: (n) => (n ? 'no stamp' : '2026000001 DEED BOOK 32937 PG 317') })).loan)
  assert.equal(bare.loan.lender_name, null)
  // One engine misreads one figure of the stamp. The other reads the listed number.
  assert.ok((await run(deed(), { stamp: (n) => [`2026000001 DEED BOOK 32937 PG ${317 + n}`, `2026000001 DEED BOOK 32987 PG ${317 + n}`] })).loan)
})

test('the earliest title phrase decides what the document is', async () => {
  const kind = async (...pages) => { const r = await run(pages); return typeof r === 'string' ? r : 'loan' }
  for (const [expected, titles] of Object.entries({
    loan: [
      'FOR RELEASE OF LIEN CONTACT: Loan Servicing\nSECURITY DEED',
      'SECURITY DEED\nFOR RELEASE OF LIEN CONTACT: Loan Servicing', 'SECURITY DEED AND ASSIGNMENT OF RENTS', 'SECURITY DEED\nASSIGNMENT OF LEASES AND RENTS',
      'SECURITY DEED\nUPON RELEASE OF THE SECURITY DEED, LENDER SHALL RETURN THE NOTE.\nRELEASE OF THE SECURITY DEED',
      'Deed to Secure Debt, Assignment of Rents', 'MIN: 100032412267628425 SECURITY DEED', 'Title(s) of Document: Security Deed',
      'PARTIAL CLAIM MORTGAGE', // no phrase: as the Clerk listed it
    ],
    'skip NOT_A_NEW_LOAN': [
      'STATE OF GEORGIA\nDEED TO SECURE DEBT MODIFICATION AGREEMENT', 'THIS LOAN MODIFICATION AGREEMENT amends the Security Deed recorded in Deed Book 1',
      'ASSIGNMENT OF\nSECURITY DEED', 'LOAN MODIFICATION\nAGREEMENT', 'Title(s) of Document: Assignment of Security Deed', 'Modification of Security Deed',
      'SUBSTITUTION OF\nTRUSTEE', 'RELEASE OF LIEN\nNote and Security Deed dated June 1, 2020', 'ASSIGNMENT OF NOTE &\nSECURITY DEED', 'TRANSFER OF SECURITY DEED', 'SUBORDINATION AGREEMENT', 'EXTENSION AGREEMENT',
      'ASSIGNMENT OF PROMISSORY NOTE AND\nSECURITY DEED', 'SUPPLEMENT TO MASTER SECURITY DEED', ['ASSIGNMENT OF SECURITY DEED', 'A5SIGNMENT OF SECURITY DEED'],
      'ASSIGNMENT OF NOTE AND SECURITY DEED', 'MODIFICATION AND EXTENSION OF SECURITY DEED', 'LOAN MODIFICATION AND EXTENSION AGREEMENT',
      'Original Security Deed Recorded: 10/14/2022\nLOAN MODIFICATION AGREEMENT',
      'SPREADER AND MODIFICATION AGREEMENT REGARDING DEED TO SECURE DEBT', 'Original Security Instrument recorded on 11/22/2024\nLOAN MODIFICATION AGREEMENT',
    ],
    'reject NOT_A_MORTGAGE': ['WARRANTY DEED\nsubject to an existing security deed'],
  })) for (const title of titles) assert.equal(await kind(title, NOTE), expected, title)
  // The two readings of a page are not aligned. A change that one of them finds first is a change, wherever the other finds a loan title.
  for (const change of ['ASSIGNMENT OF SECURITY DEED', 'Original Security Deed Recorded: 10/14/2022\nLOAN MODIFICATION AGREEMENT']) {
    const misread = change.replace('ASS', 'A5S').replace('Recorded', 'Rec0rded')
    for (const pages of [[change, misread], [misread, change], ...(change.startsWith('Orig') ? [misread] : []), ['Return to: Sample Title Company, 1 Sample Pkwy, Suite 100, Decatur, Georgia 30030\n' + change, misread]])
      assert.equal(await kind(pages, NOTE), 'skip NOT_A_NEW_LOAN', pages[0])
  }
  // A cover sheet has no title of its own. The next page has it.
  assert.equal(await kind("CLERK'S COVER SHEET\nOriginal Security Deed Recording: 10/14/2022\nState of Georgia - Security Deed Recording Cover Sheet (page 1)", 'LOAN MODIFICATION AGREEMENT\nof the Security Deed'), 'skip NOT_A_NEW_LOAN')
})
