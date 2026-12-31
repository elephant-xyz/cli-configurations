import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from '../states/GA/Forsyth/transforms/mortgage_resolution/handler.js'

const CLERK = 'Type: STATE LAND RECORDS Recorded: 12/23/2026 1:25:00 PM Fee Amt: $25.00 Page 1 of 20 Intangible Tax: $0.00 Forsyth County, GA Greg G. Allen Clerk Superior Ct '
const STAMP = CLERK + 'BK 12015 PG 101 - 120\n'
const COVER = 'SECURITY DEED PIN: 105-000-638 ORIGINAL LOAN AMOUNT: $374,155.00 MATURITY DATE FOR SUCH DEBT: January 1, 2057 MIN: 100000000000000008 '
const NOTE = '(B) "Lender" is Sample Lending, LLC. Lender is a Limited Liability Company. "Note" means the promissory note dated December 14, 2026, and signed by each Borrower ' +
  'who signed the Note to pay Lender THREE HUNDRED SEVENTY FOUR THOUSAND ONE HUNDRED FIFTY FIVE AND NO/100***** Dollars (U.S. $374,155.00 ) plus interest. ' +
  'Each Borrower has promised to pay this debt in regular monthly payments and to pay the debt in full not later than January 1, 2057. '
const PLACE = 'which currently has the address of 100 Sample Oak Drive, Cumming [Street] [City] Georgia 30040 ("Property Address"); [Zip Code] TO HAVE AND TO HOLD this property '

// pages: the text of each page, or [vision, livetext] when the two engines differ
async function run(pages, { count = 20, name = `sd-12015-101-${count}-20261223` } = {}) {
  const files = {}, asked = []
  let outcome
  await handler({
    input: {
      captures: { captures: [{ name, request: { url: 'https://resolution.forsythco.com/External/HTML5Viewer/wscottfilexfer.asmx/RetrieveCachedPDF' } }] },
      capture_documents: { [name]: 'document' },
    },
    readCaptureBytes: () => Buffer.from('%PDF-'),
    ocr: (_, { pages: most }) => {
      asked.push(most)
      return Array.from({ length: Math.min(most, count) }, (_, i) => { const [a, b = a] = [].concat(pages[i] ?? 'x'); return { vision: a, livetext: b } })
    },
    writeJson: async (file, data) => { files[file] = data },
    writeRelationship: async ({ from, to }) => { files[from + ' > ' + to] = true },
    map: () => {},
    reject: (reason) => { outcome = 'reject ' + reason }, skip: (reason) => { outcome = 'skip ' + reason },
  })
  return outcome ?? { ...files, asked }
}
const deed = ({ stamp = STAMP, cover = COVER, note = NOTE, place = PLACE } = {}) =>
  run([[].concat(stamp).map((s, i) => s + ([].concat(cover)[i] ?? [].concat(cover)[0])), ...(Array.isArray(note) || Array.isArray(place) ? [[0, 1].map((i) => ([].concat(note)[i] ?? note) + ([].concat(place)[i] ?? place))] : [note + place])])
const street = (a) => a && [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text,
  a.unit_identifier && '#' + a.unit_identifier, a.city_name, a.postal_code, a.plus_four_postal_code].filter(Boolean).join(' ')

test('an ordinary deed gives every fact', async () => {
  const f = await deed()
  const { loan_amount, note_amount, note_date, end_date, recording_date, lender_name, loan_identifier, property_address_as_written, mers_mortgage_identification_number } = f.loan
  assert.deepEqual({ loan_amount, note_amount, note_date, end_date, recording_date, lender_name, loan_identifier, property_address_as_written, mers_mortgage_identification_number }, {
    loan_amount: 374155, note_amount: 374155, note_date: '2026-12-14', end_date: '2057-01-01', recording_date: '2026-12-23', lender_name: 'SAMPLE LENDING, LLC',
    loan_identifier: '13117:12015/101', property_address_as_written: '100 Sample Oak Drive, Cumming, Georgia 30040', mers_mortgage_identification_number: '100000000000000008' })
  assert.equal(street(f.normalized_address), '100 SAMPLE OAK Dr CUMMING 30040')
  assert.equal(f.normalized_address.county_name, 'Forsyth')
  assert.equal(f.parcel.parcel_identifier, '105   638')
  assert.ok(f['loan > normalized_address'] && f['loan > deed'] && f['parcel > loan'])
  assert.deepEqual(f.asked, [4])
})

test('what cannot be read is left out, not the deed', async () => {
  const f = await run([STAMP + 'DEED TO SECURE DEBT TRACT ONE and TRACT TWO', '', 'x', 'x'])
  assert.equal(f.normalized_address, undefined)
  assert.equal(f.parcel, undefined)
  assert.deepEqual(Object.entries(f.loan).filter(([, v]) => v !== null), [['loan_identifier', '13117:12015/101'], ['recording_date', '2026-12-23']])
  // A form without a title phrase is a loan, as the Clerk listed it.
  assert.ok((await run([STAMP + 'PAYMENT SUPPLEMENT', NOTE])).loan)
})

test('reads the address as OCR and forms print it', async () => {
  for (let [place, expected, written] of [
    ['which currently has the address of 5425 Sample In, Cumming, Georgia 30040-7488', '5425 SAMPLE Ln CUMMING 30040 7488', '5425 Sample Ln, Cumming, Georgia 30040-7488'],
    ['which has the address of 5425 SAMPLE IN, CUMMING, GA 30040', '5425 SAMPLE Ln CUMMING 30040', '5425 SAMPLE LN, CUMMING, Georgia 30040'],
    ['which currently has the address of 3210 Sample Tr1, Cumming, Georgia 30041', '3210 SAMPLE Trl CUMMING 30041', '3210 Sample Trl, Cumming, Georgia 30041'],
    ['which currently has the address of 5810 SAMPLE TRAIL [Street] CUMMING → Georgia 30040', '5810 SAMPLE Trl CUMMING 30040'],
    ['which currently has the address of 5900 Sample Dr, Cumming [Steed [City! Georgia 30040', '5900 SAMPLE Dr CUMMING 30040'],
    ['which has the address of 4240 Sample Lane (Street) Cumming , Georgia_ 30028', '4240 SAMPLE Ln CUMMING 30028'],
    ['The Real Property or its address is commonly known as 1520 SAMPLE HILL RD, ALPHARETTA, GA 30005. The Real', '1520 SAMPLE HILL Rd ALPHARETTA 30005'],
    ['Maturity Date: August 1, 2056 Property Address: 3025 Sample Dr Cumming, GA 30041 Parcel', '3025 SAMPLE Dr CUMMING 30041'],
    ['the following described Property located at 3025 SAMPLE CT, CUMMING, GA 30040 iạiProperty, which is also located in: FORSYTH', '3025 SAMPLE Ct CUMMING 30040'],
    // As the records published before this change.
    ['which has the address of 4815 Sample Farm Overlook, Cumming, Georgia 30040', '4815 SAMPLE FARM OVERLOOK CUMMING 30040'],
    ['which has the address of 3024 Sample Creek Dr # 32, Cumming, Georgia 30040', '3024 SAMPLE CREEK Dr #32 CUMMING 30040'],
    ['which has the address of 100 NORTH SAMPLE RD, Cumming, Georgia 30040', '100 N SAMPLE Rd CUMMING 30040'],
    ['which has the address of 100 HWY 9N, Cumming, Georgia 30040', '100 HWY 9N CUMMING 30040'],
    ['which has the address of 100 A C SAMPLE RD, Cumming, Forsyth County, Georgia 30040', '100 A C SAMPLE Rd CUMMING 30040'],
  ]) {
    if (place.startsWith('which')) place += ' ("Property Address")'
    const f = await deed({ place })
    assert.equal(street(f.normalized_address), expected, place)
    if (written) assert.equal(f.loan.property_address_as_written, written)
  }
})

test('an unclear address is left out and the rest is published', async () => {
  for (const place of ['Borrower is a person currently residing at 9 Other Street, Cumming, GA 30040.', 'whose mailing address is 9 OTHER LN, CUMMING, GA 30040-8317',
    'solely as nominee for Lender, which has the address of 9 Other Street, Cumming, GA 30040.',
    'Borrower resides at a house which has the address of 9 Other Street, Cumming, GA 30040. Property Address: See below',
    'which has the address of 9 Other Street, Cumming, GA 30040 ("Property Manager")',
    'which has the address of 9 Other Street, Cumming, GA 30040 ("Property Manager") TO HAVE AND TO HOLD',
    ...['100 Sample Oak Drive and 102 Sample Oak Drive', '100 Sample Oak Drive & 102 Sample Oak Drive', '100 and 102 Sample Oak Drive', '100 & 102 Sample Oak Drive'].map((two) => 'which has the address of ' + two + ', Cumming, GA 30040 ("Property Address")'),
    'which has the address of Tract 2 Sample Road, Cumming, Georgia 30041 ("Property Address")',
    'which has the address of 5975 A PARKWAY NORTH BLVD, UNIT 300, CUMMING, GA 30040 ("Property Address")',
    'which has the address of 100 FLAT5HOALS RD, CUMMING, GA 30040 ("Property Address")',
    PLACE + 'Property Address: 200 Other Road, Cumming, Georgia 30040', [PLACE, PLACE.replace('Sample Oak', 'Sample Oat')],
    [PLACE, PLACE.replace('Sample Oak', 'Sample Oat').replace(/\("Prop.*/, '')]]) {
    const f = await deed({ place })
    assert.equal(f.normalized_address, undefined, String(place))
    assert.equal(f.loan.property_address_as_written, null)
    assert.equal(f.loan.loan_amount, 374155)
  }
  // Two houses in either reading speak against the address, also where that reading loses the caption.
  for (const two of ['100 and 102 Sample Oak Drive', '100 Sample Oak Drive & 102 Sample Oak Drive']) for (const end of ['("Property Address")', 'x']) {
    const other = PLACE.replace('100 Sample Oak Drive', two).replace(/\("Prop.*/, end)
    for (const place of [[PLACE, other], [other, PLACE]]) assert.equal((await deed({ place })).normalized_address, undefined, String(place))
  }
  // One engine loses the caption behind the clause.
  assert.ok((await deed({ place: [PLACE, PLACE.replace('("Property Address"); [Zip Code] TO', 'IạProperty T0')] })).normalized_address)
})

test('names no county when the deed names another one', async () => {
  const county = async (land) => (await deed({ note: [].concat(land).map((l) => NOTE + l + ' ') })).normalized_address
  for (const land of ['STATE OF GEORGIA COUNTY OF GWINNETT', 'located in Dawson County, Georgia', 'lying in hall county', 'Land Lot 12, 1st District, 1st Section, HALL COUNTY, GA', 'Section 1, HALLCOUNTY, GEORGIA', 'Hall Co., Ga.', 'lying inHALL COUNTY', 'COUNTY OFHALL', 'Property County: Hall', 'Hall County, State of Georgia', ['located in Forsyth County', 'located in Hall County']])
    assert.ok(!('county_name' in await county(land)), String(land))
  for (const land of ['located in the COUNTY of For sy th: SEE EXHIBIT A', 'located in the COUNTY of FoR rTH, State', 'in the county and state where the Property is', 'in said county', 'the COUNTY of [Type of Recording Jurisdiction] Forsyth', 'ATTENTION COUNTY CLERK:', 'Section 1, FORSYTHCOUNTY, GA', 'Forsyth Co., Ga.', 'at any county office', 'Property County: Forsyth'])
    assert.equal((await county(land)).county_name, 'Forsyth', land)
})

test('reads the principal from the clause of this note', async () => {
  const amount = async (note, cover = '') => (await deed({ cover: 'SECURITY DEED ' + cover, note })).loan.loan_amount
  const LIEN = "WHEREAS, Borrower is indebted to Lender in the principal sum of U.S. $125. 000. 00, which indebtedness is evidenced by Borrower's note dated APRIL 30, 2026 and extensions and renewals thereof"
  assert.equal(await amount(LIEN, 'Loan Amount: $125,000.00'), 125000)
  assert.equal(await amount(LIEN), 125000) // both engines
  assert.equal(await amount([LIEN, 'x']), null) // figures only, read once
  assert.equal(await amount("Borrower owes Lender the principal sum of EIGHTEEN THOUSAND ONE HUNDRED SIXTY DOLLARS AND 49 CENTS (U.S. $18,160.49). This debt is evidenced by Borrower's note"), 18160.49)
  assert.equal(await amount("Borrower owes Lender the principal sum of EIGHTEEN THOUSAND ONE HUNDRED SIXTY DOLLARS AND 49 CENTS (U.S. $81,160.49). This debt is evidenced by Borrower's note"), null)
  assert.equal(await amount('UNDER THE NOTE IN THE ORIGINAL PRINCIPAL AMOUNT OF SEVENTY THOUSAND & 00/100 DOLLARS ($70,000.00) WHICH HAS THE MATURITY DATE OF SEPTEMBER 30, 2031, THE RELATED DOCUMENTS'), 70000)
  assert.equal(await amount('UNDER THE NOTE IN THE ORIGINAL PRINCIPAL AMOUNT OF $1,155,000.00 WHICH HAS THE MATURITY DATE OF'), 1155000)
  assert.equal(await amount('the Specific Debt secured hereby being evidenced by a certain promissory note in the principal sum of one hundred fifty-three thousand eight hundred and 00/100, Dollars (S153,800.00) executed by Borrower'), 153800)
  assert.equal(await amount('Grantor is indebted to the Grantee by virtue of a commercial loan transaction (the "Loan") in the principal sum of Two Hundred Fourteen Thousand Five Hundred and 00/100 Dollars ($214,500.00) together with interest thereon'), 214500)
  assert.equal(await amount('the Note to pay Lender TWO HUNDRED THIRTY SEVEN THOUSAND FIVE HUNDREDANDNO/100**** Dollars (U.S..$237, 500. 00) plus interest',
    'loan amount (or amount of any outstanding principal and additional advance pursuant to a loan modification): $ 237,500.00'), 237500)
})

test('the written words and cents must confirm the figure', async () => {
  const owes = (words, figure) => NOTE.replace(/(?<=to pay Lender ).*?\(U\.S\. \$ ?[\d,.]+ ?\)/, `${words} Dollars (U.S. $${figure})`)
  const amount = async (a, b = a, more) => (await deed({ cover: 'SECURITY DEED ', note: [a, b], ...more })).loan.loan_amount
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
  for (const title of ['HOME EQUITY LINE SECURITY DEED', 'HOME EQUITY-LINE SECURITY DEED']) assert.equal(await amount(good, good, { cover: title }), null, title)
  assert.equal(await amount(good, good, { cover: 'HOME EQUITY SECURITY DEED' }), 80000)
  // The cover is a second statement, also of cents. It must not differ either.
  const cover = (figure) => ({ cover: 'SECURITY DEED Original Loan Amount: $' + figure + ' ' })
  assert.equal(await amount(sum('EIGHT'), undefined, cover('80,000.00')), null)
  assert.equal(await amount(owes('EIGHTI THOUSAND', '80,000.00'), undefined, cover('80,000.00')), 80000)
  assert.equal(await amount(owes('EIGHTY THOUSAND', '80,000.49'), undefined, cover('80,000.49')), 80000.49)
  for (const [words, figure, other] of [['EIGHT THOUSAND', '80,000.00', '80,000.00'], ['EIGHTY THOUSAND AND NO/100', '80,000.49', '80,000.49'], ['EIGHTY THOUSAND', '80,000.00', '8,000.00']])
    assert.equal(await amount(owes(words, figure), undefined, cover(other)), null, words + ' ' + other)
})

test('an amount that is contradictory, stated once or not of this note is left out, not the deed', async () => {
  for (const change of [{ cover: COVER.replace('$374,155.00', '$374,165.00') }, { cover: COVER.replace('LOAN AMOUNT', 'MAXIMUM LOAN AMOUNT') }, { note: 'x' }, { cover: COVER + 'HOME EQUITY LINE OF CREDIT' },
    { note: NOTE.replace('THREE HUNDRED SEVENTY', 'THREE HUNDRED SIXTY') }, { note: NOTE.replace('AND NO/100', 'AND 25/100') }, { note: NOTE.replace('AND NO/100', 'AND 25/1OO') },
    { note: [NOTE, NOTE.replace('to pay Lender', 'to pay Lender up to')] }, { note: [NOTE, NOTE.replace('plus interest', 'plus interest, the maximum amount that may be advanced')] },
    { note: NOTE + 'This Note is given in renewal and extension of an earlier note. ' }]) {
    const f = await deed(change)
    assert.deepEqual([f.loan.loan_amount, f.loan.note_amount], [null, null], JSON.stringify(change))
    assert.ok(f.normalized_address)
  }
  for (const note of ['This refinances a debt evidenced by a certain promissory note in the principal sum of EIGHTY THOUSAND AND NO/100 Dollars ($80,000.00) executed by Borrower', 'The amount refinances a prior loan in the original principal amount of EIGHTY THOUSAND AND NO/100 Dollars ($80,000.00), recorded in Book 1',
    'Borrower promises to pay Lender FIVE THOUSAND Dollars ($5,000.00) as a prepayment penalty.']) assert.equal((await deed({ cover: 'SECURITY DEED', note })).loan.loan_amount, null)
  // Ordinary sentences behind the clause are no limits of the principal.
  for (const more of ['and for the payment of interest at the maximum lawful rate', 'and late charges not to exceed 5% of the overdue payment', 'and all other sums advanced to protect the security', 'and all renewals, extensions and modifications of the Note'])
    assert.equal((await deed({ note: NOTE.replace('plus interest', 'plus interest, ' + more) })).loan.loan_amount, 374155, more)
})

test('lender, dates and parcel need two readings that agree', async () => {
  const f = await deed({ cover: 'SECURITY DEED ', note: [NOTE, 'x'] })
  assert.deepEqual([f.loan.lender_name, f.loan.note_date, f.loan.end_date], [null, null, null])
  const lender = async (...names) => (await deed({ note: names.map((n) => NOTE.replace('"Lender" is Sample Lending, LLC', n)) })).loan.lender_name
  assert.equal(await lender('"Lendert is Sample Lending, LIC', '"Lender\' is Sample Lending, LLC'), 'SAMPLE LENDING, LLC')
  assert.equal(await lender('"Lender" is Sample Lending, Inc.'), 'SAMPLE LENDING, INC.')
  for (const form of ['a Georgia corporation', 'a North Carolina limited liability company', 'a District of Columbia limited liability company', 'a national banking association'])
    assert.equal(await lender('"Lender" is Sample Bank, ' + form + ' organized and existing under the laws of its state'), 'SAMPLE BANK', form)
  assert.equal(await lender('"Lender" is Sample Lending LLC, a California Limited Liability Company'), 'SAMPLE LENDING LLC')
  assert.equal(await lender('"Lender" is Sample Lending, LLC', '"Lender" is Other Lending, LLC'), null)
  assert.equal((await deed({ note: NOTE.replace('December 14, 2026', 'December 142026') })).loan.note_date, null)
  assert.equal((await deed({ cover: COVER.replace('2057', '2047') })).loan.end_date, null)
  // The check digit confirms a MERS number that one engine reads.
  const min = async (...covers) => (await deed({ stamp: covers.map(() => STAMP), cover: covers })).loan.mers_mortgage_identification_number
  assert.equal(await min(COVER, 'x'), '100000000000000008')
  assert.equal(await min(COVER, COVER.replace('100000000000000008', '100000000000000016')), null)
  assert.equal(await min(COVER.replace('100000000000000008', '100000000000000009')), null)
})

test('dates come from the note of this deed, not from an earlier one', async () => {
  const { loan } = await deed({ cover: 'SECURITY DEED ', note: 'This loan refinances a prior promissory note dated June 1, 2020 with a maturity date of June 1, 2050. ' })
  assert.deepEqual([loan.note_date, loan.end_date], [null, null])
  const both = (await deed({ note: NOTE + 'This loan refinances a prior promissory note dated June 1, 2020 with a maturity date of June 1, 2050. ' })).loan
  assert.deepEqual([both.note_date, both.end_date], ['2026-12-14', '2057-01-01'])
  for (const note of ['This loan refinances the prior debt under the note in the original principal amount of $125,000.00 which has the maturity date of June 1, 2050. ', '"Prior Note" means the promissory note dated June 1, 2020 with a final maturity date of June 1, 2050. ',
    'The existing loan is evidenced by the note in the original principal amount of $125,000.00 which has the maturity date of June 1, 2050. ']) {
    const { loan } = await deed({ cover: 'SECURITY DEED ', note })
    assert.deepEqual([loan.loan_amount, loan.note_date, loan.end_date], [null, null, null], note)
    const own = (await deed({ note: note + NOTE })).loan
    assert.deepEqual([own.loan_amount, own.note_date, own.end_date], [374155, '2026-12-14', '2057-01-01'], note)
  }
  const ends = async (cover) => (await deed({ cover: 'SECURITY DEED ' + cover, note: 'x' })).loan.end_date
  assert.equal(await ends('Initial Maturity Date(s): September 17, 2027 '), '2027-09-17')
  assert.equal(await ends('Extended Maturity Date: September 17, 2027 '), null)
  assert.equal(await ends('Initial Maturity Date: July 9, 2028 ... with final maturity date of July 9, 2031 '), null)
})

test('writes a parcel number as the County group does', async () => {
  const parcel = async (cover) => (await deed({ cover: 'SECURITY DEED ' + cover })).parcel?.parcel_identifier
  for (const [label, expected] of [['PIN: 177-000-407 2026', '177   407'], ['PIN: 177-000 - 211 Loan', '177   211'], ['APN #: C39-000-310 ORIGINAL', 'C39   310'], ['Tax Parcel ID: C13 146', 'C13   146'], ['Tax/Parcel #: 057074 Loan', '057   074'],
    ['Map and Parcel Identification Information (if applicable): 251 137 Original', '251   137'], ['Parcel ID Number(s): 107 164 which', '107   164'], ['Map and Parcel ID No(s).: 063 271 5. Original', '063   271'],
    ['Real Property tax identification number is 106 759. ', '106   759'],
    ['Parcel ID: 194 032A Loan', '194   032A'], ['PIN: 194-000-032a Loan', '194   032A'], ['PIN: 105 638\nORIGINAL', '105   638'],
    ['Parcel ID: 194 032 A Loan', undefined], ['Parcel ID: 194 032AB', undefined], ['Parcel ID: 243 170\n205 115', undefined], ['Parcel ID: 243 170\n205-000-115', undefined], ['PIN: 243170\n205115', undefined], ['PIN: 243000170 205000115', undefined], ['PIN: 243000170, 205000115', undefined], ['PIN: 243000170 ORIGINAL', '243   170'], ['PIN: 243170\nORIGINAL', '243   170'], ['Parcel ID: 194 032A, 194 033', undefined],
    ['APN #: 25-431 ORIGINAL', undefined], ['Parcel ID: 243 170, 205 115', undefined], ['Parcel ID Number(s): 190 022 & 190 021', undefined], ['Parcel Identification: C18-026 & 173-011', undefined], ['Parcel ID: 105 1090', undefined], ['PIN: 105 638 APN: 105 639', undefined]])
    assert.equal(await parcel(label), expected, label)
})

const FIRST = CLERK.replace('12/23/2026', '8/24/2026') + 'BK 11942 PG 207 - 226 '
test('refuses a scan of another recording', async () => {
  const other = 'reject RECORDING_STAMP_MISMATCH'
  for (const stamp of ['no stamp ', STAMP.replace('BK 12015', 'BK 11942'), STAMP.replace('101 - 120', '101 - 119'), STAMP.replace('12/23/2026', '8/24/2026'),
    // The deed was recorded twice and the scan shows the first recording only.
    FIRST + 'RE-RECORDED as BK 12015 PG 101 - 120 ', FIRST + 'RECORDED 12/23/2026 BK 12015 PG 101 - 120 ', FIRST,
    // The listed one is the first recording, the scan shows a later one too.
    STAMP + STAMP.replace('12/23/2026', '12/24/2026').replace('BK 12015 PG 101 - 120', 'BK 12016 PG 5 - 24'),
    // Also where its key differs by one digit only.
    STAMP + STAMP.replace('12/23/2026', '12/24/2026').replace('BK 12015', 'BK 12016'),
    // The date and the book must belong together.
    CLERK + 'BK 11942 PG 207 - 226 ' + CLERK.replace('12/23/2026', '8/24/2026') + 'BK 12015 PG 101 - 120 ',
    CLERK + 'Correction of deed BK 12015 PG 101 - 120 ', CLERK + 'Cross Reference: BK 12015 PG 101 - 120 ', CLERK + 'Cross-Reference: BK 12015 PG 101 - 120 BK 12999 PG 200 - 219 ', [STAMP, STAMP.replace('12015', '11942')]])
    assert.equal(await deed({ stamp }), other, String(stamp))
  assert.equal(await run([STAMP + COVER, NOTE], { count: 21 }), other)
  assert.equal((await run([CLERK + 'Cross-Reference: BK 12015 PG 101 - 120 BK 12999 PG 200 - 219 ' + COVER, NOTE], { name: 'sd-12999-200-20-20261223' })).loan.loan_identifier, '13117:12999/200')
})

test('a long list of references does not stop the script', async () => {
  const list = Array.from({ length: 27 }, (_, i) => 11000 + i + '/' + (100 + i)).join(', ')
  const start = Date.now()
  for (const stamp of ['See ' + list + ' ' + STAMP, STAMP + 'See ' + list + ', BK 11576 PG 183-200 ']) assert.equal((await deed({ stamp })).loan?.loan_identifier, '13117:12015/101')
  assert.ok(Date.now() - start < 2000)
  assert.equal(await deed({ stamp: CLERK + 'See ' + list + ', BK 12015 PG 101 - 120 ' }), 'reject RECORDING_STAMP_MISMATCH')
})

test('accepts the stamp as the Clerk and the engines print it', async () => {
  for (const stamp of [
    'Doc ID: 021183010013 Type: GLR Recorded: 12/23/2026 at 10:27:35 AM Fee Amt: $532.00 Page 1 of 20 After Recording Return To: Forsyth County,. Intangible Tax: $507.00 GA Greg G. Allen Clerk Superior Ct BK 12015 Pa 101-120 ',
    [STAMP, STAMP.replace('120', '126')], [STAMP, 'unreadable '], STAMP.replace('BK 12015', '12015'), STAMP.replace('Forsyth County', 'Forsyth Çounty'),
    // A re-recorded deed also shows its first stamp, and a cover sheet names the loan that is refinanced.
    STAMP + 'Type: STATE LAND RECORDS Recorded: 12/16/2025 10:30:00 AM Greg G. Allen Clerk Superior Ct BK 11791 PG 509 - 533 ', STAMP + 'REFI BK 11576 PG 183-200 ', FIRST + STAMP,
    STAMP + 'Refinance of deed RECORDED 10/22/2021 BK 10444 PG 394-406 ', 'RECORDED 10/22/2021 BK 10444 PG 394-406 ' + STAMP,
    // Two stamps side by side are read line by line in turn.
    'Recorded: 12/23/2026 1:25:00 PM Recorded: 8/24/2026 1:20:00 PM Greg G. Allen Clerk Superior Ct Greg G. Allen Clerk Superior Ct BK 12015 PG 101 - 120 BK 11942 PG 207 - 226 ',
  ]) assert.equal((await deed({ stamp })).loan?.loan_identifier, '13117:12015/101', String(stamp))
  assert.ok((await run([STAMP + COVER, FIRST + NOTE])).loan)
})

test('a deed recorded on two days belongs to the later recording', async () => {
  const both = STAMP + STAMP.replace('12/23/2026', '12/24/2026').replace('BK 12015', 'BK 12016')
  assert.equal(await run([both + COVER, NOTE]), 'reject RECORDING_STAMP_MISMATCH')
  assert.equal((await run([both + COVER, NOTE], { name: 'sd-12016-101-20-20261224' })).loan.loan_identifier, '13117:12016/101')
})

test('a deed that the Clerk hides by law gives no record', async () => {
  const notice = 'GREG G. ALLEN CLERK SUPERIOR AND STATE COURTS FORSYTH COUNTY INFORMATION RESTRICTED IN COMPLIANCE WITH O.C.G.A. 15-5-112(b)'
  for (const pages of [[notice, notice], [STAMP + COVER, NOTE, notice]]) assert.equal(await run(pages), 'reject RESTRICTED_BY_CLERK')
})

test('the title decides what the document is', async () => {
  const kind = async (...pages) => { const r = await run([[].concat(pages[0]).map((t) => STAMP + t), ...pages.slice(1)]); return typeof r === 'string' ? r : 'loan' }
  for (const title of ['SECURITY DEED AND ASSIGNMENT OF RENTS', 'Corrective Deed to Secure Debt', 'GEORGIA DEED OF TRUST', 'SECURITY DEED\nThe amount includes any additional advance pursuant to a loan modification',
    'SECURITY DEED\nINTANGIBLE TAX PAID PURSUANT TO A SECURITY DEED MODIFICATION AGREEMENT', 'SECURITY DEED\nINTANGIBLE TAX PAID PURSUANT TO A\nSECURITY DEED MODIFICATION AGREEMENT',
    'SECURITY DEED\nTRANSFER OF RIGHTS IN THE PROPERTY\nThis Security Instrument secures', 'SECURITY DEED\nWARRANTY DEED', 'SECURITY DEED\nThe following riders are attached to this Security Instrument\nAssignment of Rents Rider', 'SECURITY DEED\nThis Security Instrument\nAssignment of Leases and Rents', 'SECURITY DEED\nLoan Modification Agreement Rider', 'SECURITY DEED\nattached to this Security Instrument\nModification Agreement Rider',
    'SECURITY DEED\nASSIGNMENT\nOF RENTS', 'SECURITY DEED\nBorrower agrees as follows.\nAssignment.'])
    assert.equal(await kind(title, NOTE), 'loan', title)
  for (const title of ['LOAN MODIFICATION AGREEMENT', 'ASSIGNMENT OF SECURITY DEED', 'Modification of Security Deed', 'Loan Modification Agreement', 'SECURITY DEED COVER PAGE\nmodification of security deed', 'SECURITY DEED COVER PAGE\nTRANSFER OF SECURITY DEED', 'MODIFICATION OF\nSECURITY DEED', 'This Modification of Security Deed is made', ['LOAN MODIFICATION AGREEMENT', 'L0AN M0DIFICATION AGREEMENT']]) assert.equal(await kind(title, NOTE), 'skip NOT_A_NEW_LOAN', String(title))
  assert.equal(await kind("SECURITY DEED COVER PAGE pursuant to O.C.G.A. 44-14-63", 'x', 'Loan Modification Agreement'), 'skip NOT_A_NEW_LOAN')
  for (const title of ['MODIFICATION AGREEMENT TO SECURITY DEED', 'ASSIGNMENT', 'SECURITY DEED ASSIGNMENT']) assert.equal(await kind('SECURITY DEED COVER PAGE', title + '\nThis agreement is made', NOTE), 'skip NOT_A_NEW_LOAN', title)
  assert.equal(await kind('WARRANTY DEED', NOTE), 'reject NOT_A_MORTGAGE')
})
