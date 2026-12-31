// All names, addresses and numbers here are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from '../states/NC/Guilford/transforms/mortgage_rdlxweb/handler.js'

const STAMP = 'BK: R 9000\nPG: 10 - 21 NC FEE $64.00\nRECORDED: 2026000001\n12/22/2026\nGUILFORD COUNTY, NC\n10:27:14 AM\nREGISTER OF DEEDS'
const NOTE = '(B) "Lender" is Sample Lending, LLC. Lender is a Limited Liability Company. (C) "Trustee" is Sample Trustee. NORTH CAROLINA - Single Family ' +
  '(E) "Note" means the promissory note dated December 21, 2026, and signed by each Borrower. The Note evidences the legal obligation of each Borrower who signed the Note ' +
  'to pay Lender FOUR HUNDRED SIXTEEN THOUSAND FIVE HUNDRED AND 00/100 Dollars (U.S. $ 416,500.00 ) plus interest and to pay the debt in full not later than January 1, 2057.'
const PLACE = 'property located in the County of Guilford: LOT 1 which currently has the address of 100 Sample Oak Drive [Street] Greensboro [City] North Carolina 27401-3348 ("Property Address"); [Zip Code]'
const IMAGE = 'https://rdlxweb.guilfordcountync.gov/gis/gis_viewimage.php'

// Each part is one text, or [vision, livetext] when the two engines differ.
async function run({ title = 'DEED OF TRUST', note = NOTE, place = PLACE, stamp = STAMP, second = 'Book 9000 Page 11', count = 4, id = '2026000001', bytes = '%PDF-1.4\n%%EOF' } = {}) {
  const files = {}
  let outcome
  const page = (...parts) => Object.fromEntries(['vision', 'livetext'].map((engine, i) => [engine, parts.map((p) => [].concat(p)).map((p) => p[i] ?? p[0]).join('\n')]))
  const name = 'instrument-2026-12-22'
  await handler({
    input: {
      captures: { request_identifier: id, sourceUrl: IMAGE + '?bookcode=r&booknum=9000&bookpage=10', captures: [{ name, type: 'pdf',
        request: { method: 'GET', url: IMAGE, multiValueQueryString: { bookcode: ['r'], booknum: ['9000'], bookpage: ['10'] } } }] },
      capture_documents: { [name]: 'document' },
    },
    readCaptureBytes: () => Buffer.from(bytes),
    ocr: () => [page('Book 9000 Page 10', stamp, title), page(second, note), page('Book 9000 Page 12', place), page('Book 9000 Page 13', 'UNIFORM COVENANTS')].slice(0, count),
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
  const { loan, deed } = files
  assert.deepEqual([loan.loan_identifier, loan.loan_amount, loan.note_date, loan.end_date, loan.recording_date, loan.lender_name, loan.trustee_name],
    ['37081:2026000001', 416500, '2026-12-21', '2057-01-01', '2026-12-22', 'Sample Lending, LLC', 'Sample Trustee'])
  assert.deepEqual([deed.instrument_number, deed.book, deed.page], ['2026000001', '9000', '10'])
  assert.equal(street(files.normalized_address), '100 SAMPLE OAK Dr GREENSBORO 27401 3348')
  assert.equal(files.normalized_address.county_name, 'Guilford')
  assert.equal(loan.property_address_as_written, '100 Sample Oak Drive, Greensboro, North Carolina 27401-3348')
  assert.ok(files['loan > normalized_address'] && files['loan > deed'] && files['source_http_request_instrument_2026_12_22 > document'])
})

test('reads the address as OCR and the forms print it', async () => {
  for (const [line, expected] of [
    ['which has the address of 46 SAMPLE CT STOKESDALE, North Carolina 27357 ("Property Address")', '46 SAMPLE Ct STOKESDALE 27357'],
    ['which has the address of 46 NEW ST HIGH POINT [Street] (Cityl North Carolina 272601234 ("Property Address"); [Zip Code]', '46 NEW St HIGH POINT 27260 1234'],
    ['which currently has the address of 46 Sample Road, Greensboro (Street) ICily] North Carolina 27410 ("Property Address"); [Rip Code]', '46 SAMPLE Rd GREENSBORO 27410'],
    ['Note Amount: $1,000.00 Property Address: 46 Sample Street, High Point, NC 27260 THIS DOCUMENT', '46 SAMPLE St HIGH POINT 27260'],
    ['which has the address of 46 SAMPLE RD UNIT D, GREENSBORO, NC 27410 ("Property Address")', '46 SAMPLE Rd #D GREENSBORO 27410'],
  ])
    assert.equal(await place(line), expected, line)
})

test('reads an address whose closing words are misread, and the other forms that name the property', async () => {
  for (const [line, expected] of [
    // Newer OCR garbles or drops ("Property Address") behind the address.
    ...['\u1EA0\u1EA0roperty Address);', 'iProperty Address\u1ECBi:', '\u1EA0Property', ''].map((end) =>
      ['which currently has the address of 46 Sample Cir, Greensboro, North Carolina 27405-1234 ' + end + ' TO HAVE AND TO HOLD this property unto Trustee, forever', '46 SAMPLE Cir GREENSBORO 27405 1234']),
    ['which has the address of 46 SAMPLE RD, GIBSONVILLE, NC 27249 "Property Address");', '46 SAMPLE Rd GIBSONVILLE 27249'],
    ['the Premises located at: 46 SAMPLE DR, GREENSBORO, GUILFORD, NORTH CAROLINA 27410-1234 (the "Premises") and further described', '46 SAMPLE Dr GREENSBORO 27410 1234'],
    ['and commonly known as 46 SAMPLE RD, GREENSBORO, NC 27410 ("Real Property"), and', '46 SAMPLE Rd GREENSBORO 27410'],
    ['in the County of Guilford, State of North Carolina: Address: 46 Sample Dr, Greensboro, North Carolina 27410 Legal Description:', '46 SAMPLE Dr GREENSBORO 27410'],
    ['in the County of Guilford _ State of NC commonly known and addressed as: 46 Sample Street, Greensboro. NC 27401 and more', '46 SAMPLE St GREENSBORO 27401'],
    ['APN: 10000 Street Address: 46 Sample Ct, Greensboro, NC 27455 TOGETHER WITH', '46 SAMPLE Ct GREENSBORO 27455'],
    ['has the address of 46 SAMPLE DR [Street] KERNERSVILLE, NC 27 ., North Carolina 27284 ("Property Address")', '46 SAMPLE Dr KERNERSVILLE 27284'],
  ])
    assert.equal(await place(line), expected, line)
  const known = (city) => 'Real Property or its address is commonly known as 46 SAMPLE PL, ' + city + ', NC 27406.'
  assert.equal(await place(known('Greensboro'), known('Greensbore')), '46 SAMPLE Pl GREENSBORO 27406')
})

test('a sentence about the trustee is no name', async () => {
  const trustee = async (line) => (await run({ note: NOTE.replace(/\(C\).*?Trustee\. /, '') + ' ' + line })).loan.trustee_name
  assert.equal(await trustee('the Trustee is hereby authorized and empowered, to expose to sale and to sell the Property. The proceeds'), null)
  assert.equal(await trustee('The trustee is Sample Trustee, whose address is 46 Sample Rd'), 'Sample Trustee')
})

test('the address of a party is not the address of the property', async () => {
  for (const line of [
    'Grantor, whose address is 46 Sample Rd, Greensboro, NC 27405. Borrower is the mortgagor',
    'Lender, which has the address of 46 Sample Rd, Greensboro, NC 27405, Property Address: see Exhibit A TO HAVE AND TO HOLD this property unto Trustee',
    'the store commonly known as 46 SAMPLE RD, GREENSBORO, NC 27410, and',
    'Lender Address: 46 Sample Rd, Greensboro, NC 27405',
  ])
    assert.equal(await place(line), undefined, line)
})

test('an unclear address is left out and the deed goes to validation', async () => {
  const at = (line) => `which has the address of ${line} ("Property Address")`
  assert.equal(await place([at('46 SAMPLE RD, GREENSBORO, NC 27410'), at('48 SAMPLE RD, GREENSBORO, NC 27410')]), undefined)
  assert.equal(await place([at('46 SAMPLE RD, GREENSBORO, NC 27410'), at('46 SAMPLE RD, GREENSBORO, NC 27401')]), undefined)
  assert.equal(await place('Borrower currently residing at 46 SAMPLE RD, GREENSBORO, NC 27410'), undefined)
  assert.equal((await run({ place: 'no address' })).loan.loan_amount, 416500)
})

test('the principal needs words and figure that agree, and is never a limit', async () => {
  const say = (words, figure, to = 'to') => `who signed the Note ${to} pay Lender ${words} Dollars (U.S. ${figure}) plus interest.`
  assert.equal(await amount(say('Ninety-Six Thousand Nine Hundred And 00/100', '$96, 900.00')), 96900)
  assert.equal(await amount(say('TWO HUNDRED FIVE THOUSAND AND NO/100**********', '$205,000.00', '1o')), 205000)
  assert.equal(await amount(say('########*****', '$137,200.00')), null)
  assert.equal(await amount(say('NINETY SIX THOUSAND AND 00/100', '$98,000.00')), null)
  assert.equal(await amount(NOTE, { title: 'DEED OF TRUST This Security Instrument secures an equity line of credit' }), null)
  assert.equal(await amount('up to the maximum Credit Limit of One Hundred Thousand Dollars (U.S. $ 100,000.00) the maximum principal amount, plus interest'), null)
})

test('reads the business form and the credit union form', async () => {
  const business = await run({ note: '46 Main Street, Asheboro, North Carolina 27203; Sample & Sample, PLLC, as trustee ("Trustee"); and Sample LLC. securing an indebtedness in the original principal amount of ' +
    'One Hundred One Thousand Two Hundred Fifty and 00/100 Dollars ($101,250.00) evidenced by that certain Note (as defined in this Security Instrument) dated as of November 6, 2026, executed by Borrower' })
  assert.deepEqual([business.loan.loan_amount, business.loan.note_date, business.loan.trustee_name], [101250, '2026-11-06', 'Sample & Sample, PLLC'])
  const union = await run({ note: 'The trustee is Jane Sample ("Trustee"). The beneficiary is Sample Credit Union which is organized and existing under the laws of The United States of America and whose address is ' +
    '1 Sample Way, Winston Salem, NC 27103 ("Lender"). Borrower owes Lender the principal sum of Twenty Five Thousand Dollars Dollars (U.S. $ 25,000.00). This debt is evidenced by' })
  assert.deepEqual([union.loan.loan_amount, union.loan.lender_name, union.loan.trustee_name], [25000, 'Sample Credit Union', 'Jane Sample'])
})

test('the stamp must be the one of the listed deed', async () => {
  // LiveText may read it in another order or misread it, and older ones have hyphens in the date.
  assert.ok((await run({ stamp: [STAMP, STAMP.replace('12/22/2026', '1212212026')] })).loan)
  assert.ok((await run({ stamp: STAMP.replace('12/22/2026', '12-22-2026') })).loan)
  // A loan number below the stamp is none of its numbers.
  assert.ok((await run({ title: 'LOAN NO.: 2005000009 DEED OF TRUST' })).loan)
  for (const more of [
    { stamp: STAMP.replace('2026000001', '2026000999') }, { stamp: STAMP.replace('12/22', '12/21') }, { stamp: STAMP.replace('GUILFORD', 'FORSYTH') },
    { stamp: 'DEED' }, { second: 'Book 9000 Page 45' }, { second: 'Book 8111 Page 11' }, { id: '2026000777' },
  ])
    assert.equal(await run(more), 'reject RECORDING_STAMP_MISMATCH', JSON.stringify(more))
  assert.equal(await run({ count: 3 }), 'reject INCOMPLETE_SCAN')
  assert.equal(await run({ bytes: '<html>' }), 'reject INVALID_PDF')
  assert.equal(await run({ id: 'x' }), 'reject INVALID_CAPTURE_METADATA')
})

test('a change of an earlier deed is no new loan, and another county is not named Guilford', async () => {
  assert.equal(await run({ title: 'MODIFICATION OF DEED OF TRUST' }), 'skip NOT_A_NEW_LOAN')
  assert.equal(await run({ title: 'GENERAL WARRANTY DEED' }), 'reject NOT_A_MORTGAGE')
  const other = await run({ place: 'land in Forsyth County, North Carolina, which has the address of 46 SAMPLE RD, KERNERSVILLE, NC 27284 ("Property Address")' })
  assert.equal(street(other.normalized_address), '46 SAMPLE Rd KERNERSVILLE 27284')
  assert.equal(other.normalized_address.county_name, undefined)
})

test('names of borrowers are left out', async () => {
  const files = await run({ title: 'DEED OF TRUST (A) "Borrower" is JANE CSAMPLE, A SINGLE PERSON. Borrower is the trustor' })
  assert.deepEqual(Object.keys(files).filter((name) => /person|company/.test(name)), [])
})
