import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from '../states/FL/Osceola/transforms/mortgage/handler.js'

const CFN = '2026000001'
const INDEX = {
  id: 700000001, file_num: CFN, type: 'MTG', rec_date: '2026-02-09T00:00:00', book: 6900, page: 100, doc_pages: 1,
  consid_1: 215000, direct_label: 'MORTGAGOR', direct_parties: ['BORROWER SAMPLE'],
  indir_label: 'MORTGAGEE', reverse_parties: ['SAMPLE LENDING CORP'],
}
const E_STAMP = `Recorded in Osceola County, FL SAMPLE CLERK, CLERK OF COURT 02/09/2026 11:29:44 AM RECEIPT # 1
Rec Fees 10.00 MTG DOC 752.50
CFN# ${CFN} BK 6900 PG 100 PAGE 1 OF 1`
const COUNTER_STAMP = `CFN ${CFN}
Bk 6900 Pgs 100-100 (1 Pgs)
DATE: 02/09/2026 11:29:44 AM
SAMPLE CLERK, CLERK OF COURT
Book6900/Page100 CFN#${CFN} Page 1 of 1`
const OWES = 'The Note states that Borrower owes Lender TWO HUNDRED FIFTEEN THOUSAND AND NO/100 Dollars (U.S. $215,000.00) plus interest. Borrower has promised to pay this debt.'
const SITUS = 'which currently has the address of 100 SAMPLE OAK DR, KISSIMMEE, Florida 34746 ("Property Address"):'
const page = ({ stamp = E_STAMP, owes = OWES, parcel = 'Parcel ID Number: 012345-678900010020', situs = SITUS } = {}) =>
  [owes, parcel, situs, stamp].join('\n')

// Each argument is what one OCR engine read; one reading stands for both.
async function read(vision, livetext = vision, index = {}) {
  const doc = { ...INDEX, ...index }
  const split = t => [t].flat()
  const out = {}
  let rejected = null
  const url = 'https://officialrecords.osceolaclerk.org/BrowserView/api/'
  await handler({
    input: { captures: { request_identifier: CFN, captures: [
      { name: 'index-record', request: { method: 'POST', url: url + 'document', json: { ID: ' ' + doc.id } } },
      { name: 'document', request: { method: 'POST', url: url + 'pdf',
        json: { ID: ' ' + doc.id, StartPage: ' 1', Pages: ' ' + Math.min(4, doc.doc_pages) } } },
    ] } },
    readCapture: async () => JSON.stringify(doc),
    readCaptureBytes: () => Buffer.from('%PDF-1.4 synthetic'),
    ocr: () => split(vision).map((text, i) => ({ vision: text, livetext: split(livetext)[i] })),
    writeJson: async (name, data) => { out[name] = data },
    writeRelationship: async () => {},
    map: () => {},
    reject: reason => { rejected = reason },
  })
  return { out, rejected }
}
const files = async (...args) => (await read(...args)).out
async function run(...args) {
  const { out, rejected } = await read(...args)
  const a = out.normalized_address
  return {
    rejected, amount: out.loan?.loan_amount, parcel: out.parcel?.parcel_identifier,
    situs: a && [a.street_number, a.street_name, a.street_suffix_type, a.unit_identifier, a.city_name, a.postal_code].filter(Boolean).join(' '),
  }
}
const OK = { rejected: null, amount: 215000, parcel: '012345678900010020', situs: '100 SAMPLE OAK Dr KISSIMMEE 34746' }

test('reads a standard mortgage', async () => assert.deepEqual(await run(page()), OK))

for (const [name, printed, situs = OK.situs] of [
  ['punctuation after the label', 'which has the address of, 100 SAMPLE OAK DR, KISSIMMEE, FLORIDA 34746 (herein "Property Address");'],
  ['captions with misread brackets', 'which currently has the address of 100 SAMPLE OAK DR, KISSIMMEE\n{Streel] [Cily]\nFlorida 34746 (Property Address"); [Zip Codej'],
  ['a city split by OCR', 'which currently has the address of 100 SAMPLE OAK DR\n[Street]\nKISSIM MEE › Florida 34746 ("Property Address");'],
  ['no comma before St. Cloud', 'which currently has the address of 100 Sample Court St. Cloud, Florida, 34771 ("Property Address")', '100 SAMPLE Ct SAINT CLOUD 34771'],
  ['PL read as PI after another street type', 'which currently has the address of 100 SAMPLE PARK PI, SAINT CLOUD, Florida 34771', '100 SAMPLE PARK Pl SAINT CLOUD 34771'],
  ['the county before the ZIP', 'which has the address of 100 Sample Oak Dr, Kissimmee, FL, Osceola 34746 ("Property Address").'],
  ['a located-at clause', 'The property is located in OSCEOLA County at 100 SAMPLE OAK DR, KISSIMMEE, Florida 34746. Together with'],
  ['a commonly-known-as clause', 'premises more commonly known as 100 Sample Oak Dr, Kissimmee, FL 34746 which are more particularly described'],
  ['the comma before the state read as a colon', 'which currently has the address of 100 SAMPLE OAK DR, KISSIMMEE : Florida 34746 ("Property Address")'],
  ['a caption bracket read as a letter', 'which currently has the address of 100 SAMPLE OAK DR, St. Cloud, [Street] [Cityl\nFlorida 34771 ("Property Address")', '100 SAMPLE OAK Dr SAINT CLOUD 34771'],
  ['an AKA line', 'the following described land. AKA: 100 Sample Oak Dr, Kissimmee, Florida 34746 TOGETHER WITH all'],
  ['a condominium unit clause', 'the following condominium unit(s): 100 Sample Oak Dr #54, Kissimmee, FL 34746 (the "Unit(s)")', '100 SAMPLE OAK Dr 54 KISSIMMEE 34746'],
  ['an address the form declares to be the property', 'SAMPLE BORROWER whose address is 100 Sample Oak Dr Kissimmee, FL. 34746 (this address is the Property Address)'],
]) test(`reads a property address with ${name}`, async () => assert.deepEqual(await run(page({ situs: printed })), { ...OK, situs }))

test('uses the reading that fits the county when the engines differ', async () => {
  for (const [good, bad] of [['34746', '34146'], ['KISSIMMEE', 'KJSSIMMEE'], ['OAK DR', 'OAK 0R']]) {
    assert.deepEqual(await run(page(), page({ situs: SITUS.replace(good, bad) })), OK)
  }
})
test('omits a parcel the engines read differently', async () => {
  const other = page({ parcel: 'Parcel ID Number: 012345-678900010026' })
  assert.deepEqual(await run(page(), other), { ...OK, parcel: undefined })
})
for (const [name, a, b] of [
  ['the engines read different streets', page(), page({ situs: SITUS.replace('SAMPLE', 'SIMPLE') })],
  ['the engines read different street numbers', page(), page({ situs: SITUS.replace('100', '108') })],
  ['a stray number precedes the house number', page({ situs: SITUS.replace('100', '15 6100') })],
  ['the clause names two properties', page({ situs: SITUS.replace('DR,', 'DR AND 200 OTHER LN,') })],
  ['only the borrower address is printed', page({ situs: 'SAMPLE BORROWER whose address is 100 Sample Oak Dr, Kissimmee, FL 34746 ("Borrower")' })],
]) test(`rejects the collateral when ${name}`, async () =>
  assert.equal((await run(a, b)).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL'))

for (const [name, owes, other = owes] of [
  ['a dollar sign read as S', OWES.replace('$215', 'S215')],
  ['a dollar sign read as a digit', OWES.replace('$215', '5215')],
  ['one engine misreading a digit', OWES, OWES.replace('$215', '$115')],
  ['a misread Lender', OWES.replace('Lender', 'Lende')],
  ['the promise to pay lost', '(U.S. $215,000.00 ) plus interest. Each Borrower who signed the Note has promised to pay this debt'],
  ['a cover-page note amount', 'MORTGAGE AND SECURITY AGREEMENT (Commercial)\nNote Amount: $215,000.00'],
]) test(`reads the principal with ${name}`, async () => assert.deepEqual(await run(page({ owes }), page({ owes: other })), OK))

test('reads a principal below $1,000 and one split by the Clerk stamp', async () => {
  const small = OWES.replace('215,000.00', '313.55')
  assert.equal((await run(page({ owes: small }), undefined, { consid_1: 313.55 })).amount, 313.55)
  const [head, tail] = OWES.split('AND NO/100')
  const first = [page({ owes: '', stamp: '' }), head, E_STAMP.replace('OF 1', 'OF 2')].join('\n')
  assert.equal((await run([first, 'AND NO/100' + tail], undefined, { doc_pages: 2 })).amount, 215000)
})
for (const [name, owes, reason, index] of [
  ['a deed that only mentions a credit line', 'This lien is subordinate to a line of credit of another lender. ' + OWES, 'MISSING_PRINCIPAL'],
  ['a maximum lien', 'Note, up to a maximum principal amount of $215,000.00, plus interest, and', 'MISSING_PRINCIPAL'],
  ['a figure the Clerk does not confirm', OWES, 'CONFLICTING_PRINCIPAL', { consid_1: 251000 }],
  ['a figure whose first digit the Clerk dropped', OWES.replace('215,000.00', '357,403.29'), 'CONFLICTING_PRINCIPAL', { consid_1: 57403.29 }],
  ['a misread dollar sign and no indexed amount', OWES.replace('$215,000.00', '5215,000.00'), 'MISSING_PRINCIPAL', { consid_1: 0 }],
]) test(`rejects the principal for ${name}`, async () =>
  assert.equal((await run(page({ owes }), undefined, index)).rejected, reason))

test('accepts the counter stamp and a re-recorded mortgage', async () => {
  assert.deepEqual(await run(page({ stamp: COUNTER_STAMP })), OK)
  const earlier = E_STAMP.replaceAll(CFN, '2025000009').replace('02/09/2026', '12/01/2025').replace('PG 100', 'PG 7')
  assert.deepEqual(await run(page({ stamp: earlier + '\n' + E_STAMP })), OK)
  const before = COUNTER_STAMP.replaceAll(CFN, '2025000009').replace('02/09/2026', '12/01/2025')
  assert.deepEqual(await run(page({ stamp: before + '\n' + COUNTER_STAMP })), OK)
})
test('rejects a stamp of another instrument, book page or date', async () => {
  for (const stamp of [E_STAMP, COUNTER_STAMP]) {
    for (const [from, to] of [[CFN, '2026000002'], [/(PG |\/Page)100/, '$1101'], ['02/09/2026', '02/10/2026']]) {
      assert.equal((await run(page({ stamp: stamp.replaceAll(from instanceof RegExp ? new RegExp(from, 'g') : from, to) }))).rejected, 'INVALID_RECORDING_STAMP')
    }
  }
})

// Counterexamples: the indexed amount may confirm a printed principal, never replace one.
for (const [name, owes, other = owes] of [
  ['a real leading digit', 'Borrower owes Lender U.S. 1215000.00'],
  ['cents after a space', 'Borrower owes Lender $215,000. 50'],
  ['cents after a slash', 'Borrower owes Lender $215,000/50'],
  ['an earlier principal', 'Principal amount of U.S. 325,000.00. Outstanding balance: $215,000.00.'],
  ['an outstanding balance', 'The Note has an outstanding balance in the amount of $215,000.00.'],
  ['a future advance', 'The Note represents a future advance in the amount of $215,000.00'],
  ['a maximum sum', 'The maximum principal sum of TWO HUNDRED FIFTEEN THOUSAND AND NO/100 Dollars (U.S. $215,000.00) plus interest. Borrower has promised to pay this debt.'],
  ['a reverse mortgage one engine misread', 'REVERSE MORTGAGE\nNote Amount: $215,000.00', 'REVERSE M0RTGAGE\nNote Amount: $215,000.00'],
  ['two principals in one reading', 'Borrower owes Lender $215,000.00. Borrower owes Lender $325,000.00.', 'Borrower owes Lender $215,000.00.'],
]) test(`never reads the principal over ${name}`, async () =>
  assert.match((await run(page({ owes }), page({ owes: other }))).rejected, /_PRINCIPAL$/))
test('reads the principal of a promissory note recital', async () =>
  assert.deepEqual(await run(page({ owes: 'that certain Promissory Note dated of even date herewith in the amount of $ 215,000.00 by and between Lender' })), OK))

test('does not read a mailing address or part of a house number as the property', async () => {
  const mail = await run(page({ situs: 'Please mail all notices to the following address: 123 MAIN ST, KISSIMMEE, FL 34746.' }))
  assert.equal(mail.rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  assert.equal((await run(page({ situs: 'the following condominium unit(s):1234 MAIN ST, KISSIMMEE, FL 34746' }))).situs, '1234 MAIN St KISSIMMEE 34746')
})
test('a ZIP difference does not settle a unit or street difference', async () => {
  const at = (street, zip) => page({ situs: `Property address: 100 ${street}, KISSIMMEE, FL ${zip}` })
  for (const street of ['SAMPLE OAK DR #22', 'MAIN ST']) {
    assert.equal((await run(at('SAMPLE OAK DR #12', '34746'), at(street, '34146'))).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  }
})
test('keeps a longer city name and a numeric street name', async () => {
  assert.equal((await run(page({ situs: 'Property Address: 100 SAMPLE OAK DR, WEST KISSIMMEE, FL 34746' }))).situs, '100 SAMPLE OAK Dr WEST KISSIMMEE 34746')
  assert.equal((await run(page({ situs: 'Property Address: 100 7 SEAS DR, KISSIMMEE, FL 34746' }))).situs, '100 7 SEAS Dr KISSIMMEE 34746')
})
test('the recording date belongs to the stamp of this instrument', async () => {
  const other = E_STAMP.replaceAll(CFN, '2026000002').replace('PG 100', 'PG 110')
  const late = s => s.replace('02/09/2026', '02/10/2026')
  for (const stamp of [other + '\n' + late(E_STAMP), 'NOTE DATE: 02/09/2026\n' + late(COUNTER_STAMP)]) {
    assert.equal((await run(page({ stamp }))).rejected, 'INVALID_RECORDING_STAMP')
  }
  assert.deepEqual(await run(page({ stamp: E_STAMP.replace('2026 11:', '202611:') })), OK)
})

// Second review: wordings that belong to someone else, or to another instrument.
const at = printed => page({ situs: printed })
for (const [name, a, b] of [
  ['a lender address', at('Lender is Sample Bank, a national banking association, which has an address of 123 MAIN ST, KISSIMMEE, FL 34746.')],
  ['a notice address', at('For notices, Borrower under this Mortgage has the following address: 123 MAIN ST, KISSIMMEE, FL 34746.')],
  ['a unit number before the house number', at('Condominium Unit 204, 1234 SAMPLE OAK DR, KISSIMMEE, FL 34746')],
  ['a unit difference behind a misread street type', at('Property Address: 100 SAMPLE OAK DR #12, KISSIMMEE, FL 34746'), at('Property Address: 100 SAMPLE OAK 0R #22, KISSIMMEE, FL 34146')],
  ['a longer street name in the other reading', at('Property Address: 100 SAMPLE DR, KISSIMMEE, FL 34746'), at('Property Address: 100 SAMPLE OAK 0R, KISSIMMEE, FL 34746')],
]) test(`never reads the collateral from ${name}`, async () =>
  assert.equal((await run(a, b)).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL'))
test('reads the property next to a lender address', async () => {
  const lender = 'Lender is Sample Bank, a national banking association, which has an address of 123 MAIN ST, KISSIMMEE, FL 34746. '
  assert.deepEqual(await run(at(lender + 'The property is located at 100 SAMPLE OAK DR, KISSIMMEE, FL 34746.')), OK)
  for (const own of ['PUBLIC RECORDS OF OSCEOLA COUNTY, FLORIDA. which has an address of: ',
    'The real property which is the subject matter of this Mortgage has the following address(es): ']) {
    assert.deepEqual(await run(at(lender + own + '100 SAMPLE OAK DR, KISSIMMEE, Florida 34746 Initials')), OK)
  }
})
test('reads LN before a comma when OCR prints IN', async () =>
  assert.equal((await run(at('Property Address: 100 SAMPLE OAK IN, KISSIMMEE, FL 34746'))).situs, '100 SAMPLE OAK Ln KISSIMMEE 34746'))
test('keeps WEST KISSIMMEE without a comma and a street direction with one', async () => {
  assert.equal((await run(at('Property Address: 100 SAMPLE OAK DR WEST KISSIMMEE, FL 34746'))).situs, '100 SAMPLE OAK Dr WEST KISSIMMEE 34746')
  assert.equal((await run(at('Property Address: 100 SAMPLE OAK DR WEST, KISSIMMEE, FL 34746'))).situs, OK.situs)
})

for (const [name, owes, other = owes] of [
  ['a credit line mortgage', 'CREDIT LINE MORTGAGE\nNote Amount: $215,000.00'],
  ['an unpaid balance after the figure', 'Note Amount: $215,000.00 (unpaid principal balance)'],
  ['future advances after the figure', 'Note Amount: $215,000.00 (maximum amount of future advances)'],
  ['a maximum one engine misread', 'Maximum Note Amount: $215,000.00', 'Maximurn Note Amount: $215,000.00'],
  ['a second note', 'Note Amount: $215,000.00. This mortgage also secures a Promissory Note of even date herewith in the amount of $325,000.00.'],
  ['half-read cents', 'Note Amount: $215,000.5O'],
  ['split cents', 'Note Amount: $215,000.5 0'],
  ['an accented reverse mortgage', 'REVERSE MÓRTGAGE ' + OWES],
]) test(`never reads the principal from ${name}`, async () =>
  assert.match(String((await run(page({ owes }), page({ owes: other }))).rejected), /_PRINCIPAL$/))
test('reads the promise printed on the line of the Clerk stamp', async () =>
  assert.deepEqual(await run(page({ owes: '', stamp: E_STAMP + ' ' + OWES })), OK))

test('the counter date belongs to the stamp of this instrument', async () => {
  const late = COUNTER_STAMP.replace('02/09/2026', '02/01/2026')
  const other = COUNTER_STAMP.replaceAll(CFN, '2026000002').replace('Book6900', 'Book6950')
  for (const stamp of [late + '\n' + other, other + '\n' + late, late + '\nPRINT DATE: 02/09/2026 11:29:44 AM']) {
    assert.equal((await run(page({ stamp }))).rejected, 'INVALID_RECORDING_STAMP')
  }
  // The stamp shares its lines with the return address.
  assert.deepEqual(await run(page({ stamp: COUNTER_STAMP.replace('DATE:', 'After Recording Return To: DATE:') })), OK)
})
test('never drops a digit of a CFN', async () => {
  const first = page({ stamp: E_STAMP.replace('OF 1', 'OF 2') })
  assert.deepEqual(await run([first, `Book6900/Page101 CFN${CFN} Page 2 of 2`], undefined, { doc_pages: 2 }), OK)
  assert.equal((await run(page({ stamp: COUNTER_STAMP.replace('CFN#', 'CFN1') }))).rejected, 'INVALID_RECORDING_STAMP')
})
test('never reads the City caption as the city', async () => {
  const printed = 'which currently has the address of 100 SAMPLE OAK DR, KISSIMMEE,\n(Street) City!\nFlorida 34746 ("Property Address"):'
  assert.deepEqual(await run(at(printed)), OK)
  assert.equal((await run(at(printed.replace('City!', 'City')))).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
})

// Third review.
const LENDER = 'Lender is Sample Bank, a national banking association, '
const OWN = ' The property is located at 100 SAMPLE OAK DR, KISSIMMEE, Florida 34746.'
test('a lender street address or office location never replaces the property', async () => {
  for (const words of ['which has the street address of', 'with a physical location of']) {
    const lender = `${LENDER}${words} 123 MAIN ST, KISSIMMEE, FL 34746.`
    assert.equal((await run(at(lender))).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
    assert.deepEqual(await run(at(lender + OWN)), OK)
  }
  for (const own of ['APN: 012345-678900010020 which has the street address of', 'made a binding part hereof by this reference, with a physical location of']) {
    assert.deepEqual(await run(page({ parcel: '', situs: own + ' 100 Sample Oak Dr Kissimmee FL 34746 together with' })), { ...OK, parcel: own[0] === 'A' ? OK.parcel : undefined })
  }
})
test('a unit before the house number is not the house number', async () => {
  for (const printed of ['Condominium Unit: 204, 1234 SAMPLE OAK DR', 'Condominium Unit: 204, 123 SAMPLE OAK DR', 'Property Address: 204, 123 SAMPLE OAK DR']) {
    assert.equal((await run(at(printed + ', KISSIMMEE, FL 34746'))).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  }
})
test('rejects readings when the ZIP, the city and the street type favor different ones', async () => {
  const but = (from, to) => at(SITUS.replace(from, to))
  for (const [a, b] of [[but('KISSIMMEE', 'KJSSIMMEE'), but('34746', '34146')], [but('34746', '34146'), but('OAK DR', 'OAK 0R')],
    [but('KISSIMMEE', 'KJSSIMMEE'), but('OAK DR', 'OAK 0R')]]) {
    assert.equal((await run(a, b)).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
    assert.equal((await run(b, a)).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  }
})
for (const [name, owes, other = owes] of [
  ['a dropped thousands comma', 'Borrower owes Lender $1,215,000.00.', 'Borrower owes Lender $1215,000.00.'],
  ['a dropped thousands comma in both readings', 'Borrower owes Lender $1215,000.00.'],
  ['a cent read as a letter', 'Note Amount: $215,000.05', 'Note Amount: $215,000.O5'],
  ['a hyphenated line of credit', 'Home Equity Line-of-Credit Mortgage\nNote Amount: $215,000.00\nInitial Draw: $25,000.00'],
  ['a HELOC', 'HELOC AGREEMENT\nNote Amount: $215,000.00. Initial draw: $15,000.00'],
  ['an abbreviated maximum', 'Note Amount: $215,000.00 (max. amount of future advances)'],
  ['an abbreviated maximum before the figure', 'Max. Note Amount: $215,000.00'],
  ['a balance after i.e.', 'Note Amount: $215,000.00 (i.e. unpaid principal balance)'],
  ['a second note of a company', 'Note Amount: $215,000.00. This mortgage also secures a Promissory Note made by Sample, Inc. of even date herewith in the amount of $325,000.00.'],
]) test(`rejects the principal for ${name}`, async () =>
  assert.match(String((await run(page({ owes }), page({ owes: other }))).rejected), /_PRINCIPAL$/))
test('text on a stamp line is still read', async () => {
  for (const line of ['MTG DOC 752.50', '11:29:44 AM RECEIPT # 1']) {
    const stamp = add => E_STAMP.replace(line, line + ' ' + add)
    assert.equal((await run(page({ stamp: stamp('Borrower owes Lender $325,000.00.') }))).rejected, 'CONFLICTING_PRINCIPAL')
    assert.deepEqual(await run(page({ owes: '', stamp: stamp(OWES) })), OK)
  }
})
test('a print date never stands in for the counter date', async () => {
  const late = COUNTER_STAMP.replace('02/09/2026', '02/01/2026'), print = 'PRINT DATE: 02/09/2026 11:29:44 AM'
  for (const stamp of [late.replace('DATE:', 'DATE :') + '\n' + print, late.replace('DATE:', 'DAIE:') + '\n' + print,
    late.replace('DATE:', print + '\nDATE:')]) {
    assert.equal((await run(page({ stamp }))).rejected, 'INVALID_RECORDING_STAMP')
  }
  assert.deepEqual(await run(page({ stamp: COUNTER_STAMP.replace('DATE:', 'DATE :') })), OK)
})
test('reads zero cents printed as D0, but not S0', async () => {
  const cents = c => page({ owes: OWES.replace('215,000.00', '215, 000. ' + c) })
  assert.deepEqual(await run(cents('D0')), OK)
  assert.match((await run(cents('S0'))).rejected, /_PRINCIPAL$/)
})

// Fourth review.
test('an address of the lender never outranks the property', async () => {
  for (const who of ['Lender is Sample Bank, a Florida corporation', 'MERS is acting solely as a nominee for Lender', 'Sample Lending, LLC']) {
    for (const own of [OWN, ' Property Address: 100 SAMPLE OAK DR, KISSIMMEE, Florida 34746.']) {
      assert.deepEqual(await run(at(`${who}, which has the address of:\n123 MAIN ST, KISSIMMEE, FL 34746.${own}`)), OK)
    }
  }
})
test('a condominium unit in any wording is not the house number', async () => {
  const unit = s => at(`Condominium Unit(s): ${s}, KISSIMMEE, FL 34746`)
  for (const [a, b] of [['204, 123 SAMPLE OAK DR', '204 123 SAMPLE OAK DR'], ['204 at 1234 SAMPLE OAK DR'], ['204A of 1234 SAMPLE OAK DR'], ['204, Building 3, 123 SAMPLE OAK DR']]) {
    assert.equal((await run(unit(a), unit(b ?? a))).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  }
})
const SECOND = ' This mortgage also secures a second note in the principal amount of '
for (const [name, owes, other = owes, index] of [
  ['an unpaid balance in capitals', 'Note Amount: $215,000.00 (i.e. UNPAID PRINCIPAL BALANCE)'],
  ['a revolving loan', 'REVOLVING LOAN AGREEMENT\nNote Amount: $215,000.00. Borrower may borrow, repay and reborrow up to the Note Amount.'],
  ['a right to reborrow', 'Note Amount: $215,000.00. Borrower may borrow, repay and reborrow.'],
  ['a second principal with a letter in its cents', 'Borrower owes Lender $215,000.00.' + SECOND + '$325,000.0O.'],
  ['a second principal with half its cents', 'Borrower owes Lender $215,000.00.' + SECOND + '$325,000.5.'],
  ['a second principal with unreadable cents', 'Borrower owes Lender $215,000.00.' + SECOND + '$325,000.S5.'],
  ['a second promissory note with its own date', 'Note Amount: $215,000.00. This mortgage also secures a Promissory Note dated February 9, 2026 in the amount of $325,000.00.'],
  ['a million the Clerk dropped', 'Borrower owes Lender ONE MILLION TWO HUNDRED FIFTEEN THOUSAND (U.S. $1,215,000.00)', 'Borrower owes Lender ONE MILLION TWO HUNDRED FIFTEEN THOUSAND (U.S. 1215,000.00)'],
  ['a million without a dollar sign', 'Borrower owes Lender ONE MILLION TWO HUNDRED FIFTEEN THOUSAND (U.S. 1215,000.00)'],
  ['a half-read figure the Clerk did not index', 'Borrower owes Lender $325,000.5', undefined, { consid_1: 0 }],
]) test(`rejects the principal because of ${name}`, async () =>
  assert.match(String((await run(page({ owes }), page({ owes: other }), index)).rejected), /_PRINCIPAL$/))
test('a line of credit split by a page break is not a principal', async () => {
  const first = page({ stamp: E_STAMP.replace('OF 1', 'OF 2'), owes: 'Note Amount: $215,000.00' })
  assert.match((await run([first + '\nHome Equity Line of', 'Credit Mortgage'], undefined, { doc_pages: 2 })).rejected, /_PRINCIPAL$/)
})
test('only the stamp is removed from a stamp line of a later page', async () => {
  const first = owes => page({ owes, stamp: E_STAMP.replace('OF 1', 'OF 2') })
  for (const count of [' PAGE 2 OF 2', ' PAGE 2 0F 2', '']) {
    const second = text => `CFN# ${CFN} OFFICIAL RECORDS O DOC_TYPE MTG BK 6900 PG 101${count} ${text}`
    assert.equal((await run([first(OWES), second(SECOND + '$325,000.00.')], undefined, { doc_pages: 2 })).rejected, 'CONFLICTING_PRINCIPAL')
    assert.deepEqual(await run([first(''), second(OWES)], undefined, { doc_pages: 2 }), OK)
  }
})
test('a printed date before the counter date is not the recording date', async () => {
  const stamp = COUNTER_STAMP.replace('DATE: 02/09', 'PRINTED DATE: 02/09/2026 11:29:44 AM\nDATE: 02/01')
  assert.equal((await run(page({ stamp }))).rejected, 'INVALID_RECORDING_STAMP')
})
test('reads the promise when the Clerk indexed no amount', async () => {
  for (const consid_1 of [0, null]) assert.deepEqual(await run(page(), undefined, { consid_1 }), OK)
})
test('a dollar sign read as 3 or 5 does not contradict the other reading', async () => {
  for (const [figure, indexed, value] of [['3360, 000.00', '$360,000.00', 360000], ['357,403.29', '$57,403.29', 57403.29], ['5252473.00', '$252,473.00', 252473]]) {
    const read = f => page({ owes: OWES.replace('$215,000.00', f) })
    assert.equal((await run(read(figure), read(indexed), { consid_1: value })).amount, value)
    assert.match(String((await run(read('$' + figure), read(indexed), { consid_1: value })).rejected), /_PRINCIPAL$/)
  }
  const both = page({ owes: OWES.replace('$215,000.00', '357,403.29') })
  assert.match((await run(both, undefined, { consid_1: 57403.29 })).rejected, /_PRINCIPAL$/)
})

const HOUSE = '100 SAMPLE OAK DR, KISSIMMEE'
for (const [name, printed, situs = OK.situs] of [
  ['a ZIP+4 without its hyphen', `which currently has the address of ${HOUSE}, FL 347461234 ("Property Address")`],
  ['a colon after the state', `which currently has the address of ${HOUSE}, Florida: 34746 ("Property Address")`],
  ['"which" and "currently" misread', `whlch currertly nas the address of ${HOUSE}, Florida 34746 ("Property Address")`],
  ['"of" misread', `which currently has the address o' ${HOUSE}, Florida 34746 ("Property Address")`],
  ['a "property address of" clause', `which currently has the property address of ${HOUSE}, FL 34746.`],
  ['an address after the state of the land', `State of Florida: Address: ${HOUSE}, FL 34746 Parcel`],
  ['an address the property is known by', `commonly known and having an address of ${HOUSE}, FL 34746.`],
  ['a county abbreviated before "at"', `property located in Osceola County. at ${HOUSE}, FL 34746.`],
  ['a direction joined to the house number', 'property located at 110n. Sample Ave, Kissimmee, Florida 34741, hereinafter the "Property"', '110 SAMPLE Ave KISSIMMEE 34741'],
]) test(`reads a property address with ${name}`, async () => assert.deepEqual(await run(page({ situs: printed })), { ...OK, situs }))

test('joins readings that differ only by a missing space', async () => {
  const joined = page({ situs: SITUS.replace('OAK DR', 'OAKDR') })
  assert.deepEqual(await run(page(), joined), OK)
  assert.deepEqual(await run(joined, page()), OK)
})
test('a clause with the ZIP+4 agrees with one without it, but not with another ZIP+4', async () => {
  const plus = four => `${SITUS.replace('34746', '34746-' + four)}`
  assert.deepEqual(await run(page({ situs: plus('1234') + ' ' + SITUS })), OK)
  assert.equal((await run(page({ situs: plus('1234') + ' ' + plus('5678') }))).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
})
test('reads the credit union address printed over a page break', async () => {
  const first = [OWES, 'which currently has the address of 100 SAMPLE OAK DR', '(Street)', E_STAMP.replace('OF 1', 'OF 2')].join('\n')
  const next = tail => 'Kissimmee, Florida 34746 (herein "Property Address");\n' + tail
  const stamp2 = `CFN# ${CFN} BK 6900 PG 101 PAGE 2 OF 2`
  const got = await run([first, next(stamp2)], undefined, { doc_pages: 2 })
  assert.equal(got.rejected, null)
  assert.equal(got.situs, OK.situs)
})

for (const [name, owes] of [
  ['a promise to a holder', 'MAKERS promise to pay to the order of HOLDER the sum of TWO HUNDRED FIFTEEN THOUSAND ($215,000.00) in lawful money'],
  ['a principal amount without "of"', 'that certain Promissory Note of even date in the principal amount TWO HUNDRED FIFTEEN THOUSAND ($215,000.00), which Note'],
  ['a sum paid by issuing a note', 'consideration and in particular the sum of TWO HUNDRED FIFTEEN THOUSAND ($215,000.00) through the issuance of that certain Mortgage Promissory Note in said amount'],
  ['a share of the total loan', 'The Principal Amount of the Note represents 215000 (5%) of the Total Loan Amount (not to exceed $350,000).'],
  ['"plus interest" misread', '(U.S. $215,000.00) pIus lnterest. Borrower has promised to pay this debt'],
]) test(`reads the principal of ${name}`, async () => assert.deepEqual(await run(page({ owes })), OK))
for (const [name, owes, index] of [
  ['a cap', 'The principal amount of the assistance is not to exceed $215,000.00.'],
  ['a yearly forgiven part', 'The principal sum of the loan shall be forgiven each year by $215,000.00.'],
  ['a share the Clerk does not confirm', 'The Principal Amount of the Note represents 215000 (5%) of the Total Loan Amount.', { consid_1: 251000 }],
  ['a maximum in a note recital', 'Promissory Note in the principal amount, up to a maximum, ($215,000.00)'],
]) test(`never reads the principal over ${name}`, async () =>
  assert.match((await run(page({ owes }), undefined, index)).rejected, /_PRINCIPAL$/))

const FOOTER = `Book6900/Page100 CFN#${CFN} Page 1 of 1`
test('accepts the counter footer under other lines of the Clerk', async () => {
  for (const line of ['Recorded in Osceola County, FL 02/09/2026 11:29:44 AM', 'OSCEOLA COUNTY, DATE 02/09/2026 11:29:44',
    'CFN 2026O00OO1\nDATE: 02/09/2026 11:29:44 AM']) {
    assert.deepEqual(await run(page({ stamp: line + '\n' + FOOTER })), OK)
  }
})
test('rejects that footer without the date, with another date, or for another recording', async () => {
  const line = 'Recorded in Osceola County, FL 02/09/2026 11:29:44 AM\n'
  for (const stamp of [FOOTER, 'PRINT DATE: 02/09/2026 11:29:44 AM\n' + FOOTER, line.replace('02/09', '02/10') + FOOTER,
    line + line.replace('02/09', '02/10') + FOOTER, line + FOOTER.replace('Page100', 'Page101'),
    line + FOOTER.replace('of 1', 'of 2'), line + FOOTER.replace(CFN, '2026000002')]) {
    assert.equal((await run(page({ stamp }))).rejected, 'INVALID_RECORDING_STAMP', stamp)
  }
})

// A credit line has a limit and no principal, whatever amount the Clerk indexes.
const LINE = { ...OK, amount: null }
for (const [name, owes] of [
  ['an open-end title', 'FLORIDA OPEN-END MORTGAGE\n(Securing Future Advances)'],
  ['an open-end title with a note amount', 'OPEN-END MORTGAGE\nNote Amount: $215,000.00'],
  ['a home equity title', 'HOME EQUITY LINE OF CREDIT\nSHORT FORM MORTGAGE'],
  ['a title over two lines', 'MORTGAGE\nHOME EQUITY LINE OF CREDIT\n(Securing Future Advances)'],
  ['a title in brackets', 'MORTGAGE\n(Line of Credit)\nLoan in the principal amount of $215,000.00 or so much thereof as may be advanced'],
  ['a revolving title', 'REVOLVING CREDIT MORTGAGE'],
  ['a secured revolving agreement', 'MORTGAGE\nFOR USE WITH SECURED REVOLVING CREDIT AGREEMENT\nMAXIMUM LIEN. shall not exceed $430,000.00'],
  ['a credit limit', 'amounts fluctuating from time to time up to a credit limit of U.S. $215,000.00. ' + OWES],
  ['advances up to an outstanding amount', 'Lender agrees to make advances to the Borrower in a principal amount outstanding not to exceed Two hundred fifteen thousand and 00/100 Dollars (U.S. $215,000.00). Borrower has promised to pay this debt'],
  ['a clause that secures a revolving line', 'REVOLVING LINE OF CREDIT. This Mortgage secures the Indebtedness including, without limitation, a revolving line of credit'],
  ['a promissory note for the limit', 'Promissory Note. The principal amount of $215,000.00, which is the credit limit under the revolving line of credit and is evidenced by the promissory note'],
  ['an agreement for a line of credit', '"Agreement" means the Home Equity Line of Credit. signed by Borrower'],
]) test(`keeps a credit line without an amount: ${name}`, async () => {
  assert.deepEqual(await run(page({ owes })), LINE)
  assert.deepEqual(await run(page({ owes }), undefined, { consid_1: 0 }), LINE)
})
test('never writes the note amount of a credit line', async () => {
  const { loan } = (await files(page({ owes: 'REVOLVING CREDIT MORTGAGE\n' + OWES })))
  assert.deepEqual([loan.loan_amount, loan.note_amount], [null, null])
})
for (const [name, owes] of [
  ['a reverse mortgage', 'HOME EQUITY CONVERSION MORTGAGE\nThis Mortgage secures a revolving line of credit up to a maximum principal amount of $215,000.00'],
  ['a non-revolving line', 'evidenced by a certain Commercial Non-Revolving Line of Credit Promissory Note in the principal amount of $215,000.00'],
  ['a maximum lien alone', 'MORTGAGE\nMAXIMUM LIEN. The maximum amount of principal indebtedness shall not exceed $215,000.00'],
  ['an investment', 'Mortgagee paid to Mortgagor an Investment Amount equal to $215,000.00'],
  ['another deed that is a credit line', 'This Mortgage is junior to a home equity line of credit mortgage of another lender'],
]) test(`still rejects without a principal: ${name}`, async () =>
  assert.equal((await run(page({ owes }))).rejected, 'MISSING_PRINCIPAL'))

const CREDIT = { owes: 'REVOLVING CREDIT MORTGAGE' }
test('checks the address, stamp and engines of a credit line like those of any mortgage', async () => {
  const refused = async (...args) => (await run(...args)).rejected
  assert.equal(await refused(page({ ...CREDIT, situs: '' })), 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  assert.equal(await refused(page(CREDIT), page({ ...CREDIT, situs: SITUS.replace('100', '108') })), 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  assert.equal(await refused(page({ ...CREDIT, stamp: E_STAMP.replace('PG 100', 'PG 101') })), 'INVALID_RECORDING_STAMP')
})
test('rejects a credit line whose street or city is misread', async () => {
  const twice = 'SAMPLE BORROWER, residing at 100 SAMPLE OAK DR\n'
  const misread = { owes: twice + CREDIT.owes, situs: SITUS.replace('SAMPLE', 'SAMPIE') }
  assert.equal((await run(page(misread))).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  assert.deepEqual(await run(page({ owes: twice + CREDIT.owes })), LINE)
  const city = name => page({ ...CREDIT, situs: SITUS.replace('KISSIMMEE', name) })
  assert.equal((await run(city('KISSISMEE'), city('K1SSISMEE'))).rejected, 'MISSING_OR_AMBIGUOUS_COLLATERAL')
  assert.equal((await run(city('CHAMPIONS GATE'))).situs, '100 SAMPLE OAK Dr CHAMPIONS GATE 34746')
})
test('reads the whole lender of a credit line and not the words after it', async () => {
  const lender = async text => (await files(page({ owes: CREDIT.owes + '\n' + text }))).loan.lender_name
  assert.equal(await lender('(herein "Borrower"), and the Mortgagee, Sample Credit Union\ncorporation organized and existing under the laws of Florida, whose address is 1 Sample Blvd (herein "Lender").'), 'Sample Credit Union')
  assert.equal(await lender('(B) The Lender is Sample Services, Inc. DBA Sample Home\nNetwork ("Lender"), its successors and assigns'), 'Sample Services, Inc. DBA Sample Home Network')
})
