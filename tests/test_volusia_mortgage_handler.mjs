import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The CLI bundles cheerio. This stand-in reads the flat synthetic page below.
globalThis.load = (html) => (target) => {
  if (typeof target !== 'string') return { text: () => target.text }
  const id = /[a-z_]+\d*/i.exec(target.replace('[id=', ''))[0]
  const found = [...html.matchAll(new RegExp(`<\\w+ id="${id}"([^>]*)>(.*?)</\\w+>`, 'gs'))]
  return {
    length: found.length,
    text: () => found.map((m) => m[2]).join(''),
    attr: (name) => new RegExp(`${name}="(.*?)"`).exec(found[0][1])[1],
    contents: () => ({ toArray: () => [{ type: 'text', text: found[0][2] }] }),
  }
}
const source = readFileSync(new URL('../states/FL/Volusia/transforms/mortgage/handler.js', import.meta.url), 'utf8')
const { handler } = await import(
  'data:text/javascript;base64,' + Buffer.from(source.replace("import { load } from 'cheerio'", 'const { load } = globalThis')).toString('base64'))

const HEAD = '2/9/2026 9:15:00 AM Instrument #2026000001 #1 Book:8800 Page:100 Doc Stamps $875.00\nWhen recorded, return to:\nSAMPLE LENDING CORP\n'
const ADDRESS = 'which currently has the address of 100 SAMPLE OAK DR, DELTONA, Florida 32738 ("Property Address")'
const PROMISE = 'Borrower owes Lender the principal sum of TWO HUNDRED FIFTY THOUSAND AND NO/100 Dollars (U.S. $250,000.00)'
const body = ({ title = 'MORTGAGE', promise = PROMISE, address = ADDRESS, more = '' } = {}) =>
  `${HEAD}${title}\nThis debt is evidenced by Borrower's note dated February 5, 2026.\n${promise}.\n` +
  `This Security Instrument secures the following described property located in Volusia County:\nLOT 1. ${more}\n${address};\n`

async function run(engines, { finance = '$250,000.00', legal = 'LOT 1, SAMPLE UNIT 2', parcel = '813000000010' } = {}) {
  const request = (url, query) => ({ method: 'GET', url: 'https://app02.clerk.org/or_m/' + url, multiValueQueryString: query })
  const fields = { instr: '2026000001', Date: '02/09/2026', Book: '8800', ORPage: '100', lbl_numPages: String(engines.pages?.length ?? 1), DocType: 'MORTGAGE',
    DocStatus: 'VERIFIED', legal, parcel, finance, dirName: 'BORROWER SAMPLE', revNames: 'SAMPLE LENDING CORP' }
  const html = '<form id="form1" action="./view_details.aspx?ID=ab12"></form>' +
    Object.entries(fields).map(([id, text]) => `<span id="${id}">${text}</span>`).join('')
  // Two engines read the same page. One text stands for both.
  const [vision, livetext = vision] = [].concat(engines.pages ?? engines)
  const sheets = engines.pages?.map((text) => ({ vision: text, livetext: text, tesseract: '' })) ?? [{ vision, livetext, tesseract: '' }]
  const files = {}
  let rejected = null
  await handler({
    input: {
      captures: { request_identifier: '2026000001', captures: [
        { name: 'mortgage', request: request('view_details.aspx', { ID: ['ab12'] }) }, { name: 'document', request: request('load_Redact.aspx') }] },
      capture_documents: { mortgage: 'doc_mortgage', document: 'doc_pdf' },
    },
    readCapture: async () => html,
    readCaptureBytes: () => Buffer.from('%PDF-1.4 synthetic'),
    ocr: () => sheets,
    writeJson: async (name, data) => { files[name] = data },
    writeRelationship: async () => {},
    map: () => {},
    reject: (reason) => { rejected = reason },
  })
  return rejected ?? { amount: files.loan.loan_amount, parcel: files.parcel?.parcel_identifier, ...files.normalized_address, printed: files.loan.property_address_as_written }
}
const street = (r) => typeof r === 'string' ? r : [r.street_number, r.street_pre_directional_text, r.street_name, r.street_suffix_type, r.unit_identifier && '#' + r.unit_identifier,
  r.city_name, r.postal_code, r.plus_four_postal_code].filter(Boolean).join(' ')

test('reads the amount, the property and the parcel of a mortgage', async () => {
  const loan = await run(body({ more: 'Parcel ID Number: 8130-00-00-0010\n' }))
  assert.equal(street(loan), '100 SAMPLE OAK Dr DELTONA 32738')
  assert.equal(loan.printed, '100 SAMPLE OAK DR, DELTONA, Florida 32738')
  assert.equal(loan.amount, 250000)
  assert.equal(loan.parcel, '813000000010')
})

test('accepts the titles that lenders print around the word mortgage', async () => {
  for (const title of ['FLORIDA SUBORDINATE MORTGAGE', 'PARTIAL CLAIMS MORTGAGE', 'SECOND MORTGAGE', 'MORTGAGE DEED', 'MORTGAGE MIN: 1000000-0000000000-0',
    'FHA Case No: 096-0000000-703 MORTGAGE', 'THIS SUBORDINATE MORTGAGE ("Security Instrument") is given'])
    assert.equal((await run(body({ title }))).amount, 250000, title)
  for (const title of ['MORTGAGE MODIFICATION AGREEMENT', 'THIS MORTGAGE MODIFICATION AGREEMENT', 'ASSIGNMENT OF MORTGAGE', 'SAMPLE HOME MORTGAGE'])
    assert.equal(await run(body({ title, more: 'Except as modified, this Mortgage is ratified.' })), 'MISSING_MORTGAGE_TITLE', title)
})

test('accepts the standard form with a company name on the title line', async () => {
  const form = '\nDEFINITIONS\nWords used in multiple sections of this document are defined below.'
  for (const title of ['Sample Title MORTGAGE' + form, 'MORTGAGE CASE #: 10-10-6-1000000' + form, 'MORTGAGE CASE #: 10-10-6-1000000'])
    assert.equal((await run(body({ title }))).amount, 250000, title)
  for (const title of ['SAMPLE ASSIGNMENT OF MORTGAGE' + form, 'SAMPLE LENDING' + form, 'MORTGAGE CASE #:'])
    assert.equal(await run(body({ title })), 'MISSING_MORTGAGE_TITLE', title)
})

test('accepts a mortgage that also assigns rents or covers fixtures', async () => {
  for (const title of ['MORTGAGE, ASSIGNMENT OF LEASES AND RENTS, FIXTURE FILING,\nAND SECURITY AGREEMENT', 'MORTGAGE AND SECURITY AGREEMENT',
    'COMMERCIAL MORTGAGE, SECURITY AGREEMENT AND FIXTURE FILING', 'MORTGAGE DEED AND SECURITY AGREEMENT', 'REAL ESTATE MORTGAGE AND SECURITY AGREEMENT', 'MORTGAGE, ASSIGNMENT OF RENTS'])
    assert.equal((await run(body({ title }))).amount, 250000, title)
  for (const title of ['AMENDED AND RESTATED\nMORTGAGE AND SECURITY AGREEMENT', 'ASSIGNMENT OF\nMORTGAGE, ASSIGNMENT OF RENTS',
    'MORTGAGE MODIFICATION AND SECURITY AGREEMENT', 'OPEN-END MORTGAGE', 'REVOLVING CREDIT MORTGAGE AND SECURITY AGREEMENT', 'MORTGAGE, ASSIGNMENT OF RENTS\nProperty Addresses: 100 SAMPLE OAK DR and others',
    'mortgage and security agreement'])
    assert.equal(await run(body({ title })), 'MISSING_MORTGAGE_TITLE', title)
  const title = 'MORTGAGE AND SECURITY AGREEMENT'
  for (const index of [{ parcel: '813000000010 813000000020' }, { legal: 'PROPERTY 1: LOT 1, SAMPLE UNIT 2' }])
    assert.equal(await run(body({ title }), index), 'MISSING_MORTGAGE_TITLE', JSON.stringify(index))
})

test('reads an address that a claim form breaks between two pages', async () => {
  const pages = (top) => [body({ address: 'which has the address of 100 SAMPLE OAK DRIVE PORT Partial Claim\nPACKAGE_FMC_100 FMC_MM100AUG26.0\nPage 1 of 7 10000000_11 [PAG.0]' })
    .replace(/;\n$/, ''), `${top} ORANGE, FL 32128, ("Property Address") more particularly described as follows`]
  const split = await run({ pages: pages('Instrument #2026000001 #2 Book:8800 Page:101') })
  assert.equal(street(split), '100 SAMPLE OAK Dr PORT ORANGE 32128')
  assert.equal(split.printed, '100 SAMPLE OAK DRIVE PORT ORANGE, FL 32128')
  assert.equal(await run({ pages: pages('Instrument #2026000001 #2 Book:8800 Page:101 Initials 12') }), 'UNREADABLE_SITUS')
})

test('accepts a recording stamp with a dot before the time', async () => {
  assert.equal((await run(body().replace('2026 9:15', '2026.9:15'))).amount, 250000)
})

test('reads the principal as OCR and forms print it', async () => {
  for (const promise of ['promised to pay Lender (U.S. $ 250, 000 - 00 ) plus interest', 'This Mortgage secures future advances. Borrower owes Lender the principal sum of $250,000.00', 'This Mortgage is subject to the Note. Borrower owes Lender the principal sum of $250,000.00', 'signed the NotetopayLender (U.S. S 250, 000. 00) plus interest',
    'Note Amount: $250,000.00', 'promises to pay to the order of Lender $250,000.00', 'promises to pay to Lender TWO HUNDRED FIFTY THOUSAND DOLLARS ($250,000.00)', 'to pay Lender the principal sum of $250000. 00',
    'A promissory note, dated May 4, 2026, from Mortgagor to Lender, with a loan amount of $250,000.00 and maturing on May 4, 2031',
    `to pay Lender TWO HUNDRED FIFTY THOUSAND Dollars ${'footer of the page '.repeat(20)} (U.S. $250,000.00) plus interest`])
    assert.equal((await run(body({ promise }))).amount, 250000, promise)
})

test('refuses a principal that the index contradicts', async () => {
  assert.equal(await run(body(), { finance: '$25,000.00' }), 'PRINCIPAL_MISMATCH')
  assert.equal(await run(body({ promise: 'Taxes are due only on the increase of TWO HUNDRED FIFTY THOUSAND Dollars (U.S. $250,000.00)' })), 'UNREADABLE_PRINCIPAL')
  assert.equal(await run(body({ promise: 'to pay Lender $300,000.00. Tax is paid on TWO HUNDRED FIFTY THOUSAND Dollars (U.S. $250,000.00)' })), 'PRINCIPAL_MISMATCH')
  assert.equal(await run(body({ promise: 'owes Lender the principal sum of $300,000.00. Tax is paid on the increase in the principal amount of $250,000.00' })), 'CONFLICTING_PRINCIPAL')
})

test('without an indexed amount, asks two engines for the same principal', async () => {
  const none = { finance: '$0.00' }
  assert.equal((await run(body(), none)).amount, 250000)
  assert.equal((await run([body(), body({ promise: 'damaged words Dollars (U.S. $250,000.00)' })], none)).amount, 250000)
  for (const promise of ['The monthly payment is ONE THOUSAND FIVE HUNDRED DOLLARS (U.S. $1,500.00) plus interest',
    'secures a note and is a second lien. The first mortgage has an original principal amount of $250,000.00',
    'The original principal amount of the first mortgage was $320,000.00', 'The unpaid principal amount of $84,000.00 bears interest',
    'promises to pay Lender $1,500.00 on the 1st of every month', 'promises to pay Lender $1,500.00 on the first day of every month until the debt is paid',
    'The purchase price is TWO HUNDRED FIFTY THOUSAND DOLLARS (U.S. $250,000.00)', 'owes Lender TWO HUNDRED FIFTY THOUSAND DOLLARS (U.S. $0.00)'])
    assert.equal(await run(body({ promise }), none), 'UNREADABLE_PRINCIPAL', promise)
  // Seen by one engine only: the amount in words must say the same.
  const once = (promise) => run([body({ promise }), body({ promise: 'Borrower owes' })], none)
  for (const [words, figure, amount] of [['TWO HUNDRED FIFTY THOUSAND AND NO/100 Dollars', '$250,000.00', 250000],
    ['eight thousand three hundred seventeen and 13/100 Dollars', '8,317.13', 8317.13],
    ['Nine Thousand Twelve and 23/100ths Dollars', 'S9,012.23', 9012.23],
    ['SIX THOUSAND SIX HUNDRED TWENTY- ONE DOLLARS AND 22 CENTS', 'S6,621.22', 6621.22]])
    assert.equal((await once(`owes Lender the principal sum of ${words} (U.S. ${figure})`)).amount, amount, words)
  for (const words of ['', 'damaged words Dollars', 'TWO HUNDRED FIFTY FIVE THOUSAND AND NO/100 Dollars', 'TWO HUNDRED THOUSAND AND NO/100 Dollars',
    'TWO FIFTY THOUSAND AND NO/100 Dollars', 'up t0 TWO HUNDRED FIFTY THOUSAND AND NO/100 Dollars'])
    assert.equal(await once(`owes Lender the principal sum of ${words} (U.S. $250,000.00)`), 'CONFLICTING_PRINCIPAL', words)
  assert.equal(await run([body(), body({ promise: PROMISE.replace('$250', '$260') })], none), 'CONFLICTING_PRINCIPAL')
})

test('never takes a credit limit, a ceiling or a payment as the principal', async () => {
  assert.equal(await run(body({ more: 'This Mortgage secures a Home Equity Line of Credit.' })), 'CREDIT_LIMIT_NOT_PRINCIPAL')
  assert.equal(await run(body({ promise: 'promises to pay Lender $250,000.00 or so much thereof as may be advanced' })), 'CREDIT_LIMIT_NOT_PRINCIPAL')
  for (const promise of ['Lender may make advances up to the maximum principal sum of $250,000.00', 'Borrower shall pay Lender monthly payments of $250,000.00',
    'Borrower agrees to pay Lender $250,000.00 in fees', 'The appraised value is TWO HUNDRED FIFTY THOUSAND Dollars (U.S. $250,000.00)'])
    assert.equal(await run(body({ promise })), 'UNREADABLE_PRINCIPAL', promise)
})

test('reads the property address through captions, line breaks and misread states', async () => {
  for (const [address, expected] of [
    ['which currently has the address of 100 SAMPLE OAK DR [Street]\nDELTONA , Florida 32738-1234 ("Property Address")\n[City] [Zip Code]', '100 SAMPLE OAK Dr DELTONA 32738 1234'],
    ['which currently has the address of 100 Sample Oak Ct [Street] Deltona › Florida 3 2 7 3 8 - 1 2 3 4 (Property Address)', '100 SAMPLE OAK Ct DELTONA 32738 1234'],
    ['which currently has the address of 100S SAMPLE OAK DR Apartment 401, NEW SMYRNA BEACH [Street] [City] Fiorida 32169', '100 S SAMPLE OAK Dr #401 NEW SMYRNA BEACH 32169'],
    ['the premises located at: 100 N SAMPLE OAK AVE (Street), Deland (Municipality), Volusia (County), Florida (State), 32720 (ZIP) (the "Premises")', '100 N SAMPLE OAK Ave DELAND 32720'],
    ['nominee for Lender and its successors, with power of sale, the premises located at: 20 SAMPLE CREST WAY, ORMOND BEACH, VOLUSIA, FLORIDA 32174 (the "Premises")', '20 SAMPLE CREST Way ORMOND BEACH 32174'],
    ['LOT 7 MB 27 PGS 54-57 INC PER OR 3745 which currently has the address of 100 Sample Oak Ct, Flagler Beach, Florida 32136', '100 SAMPLE OAK Ct FLAGLER BEACH 32136'],
    ['which currently has the address of 210W 11th Ave., Deland [Street] [City] Florida 32720', '210 W 11TH Ave DELAND 32720'],
    ['which has the address of 629 Sample Tr1, Holly Hi11, Florida 32117', '629 SAMPLE Trl HOLLY HILL 32117'],
    ['which has the address of 629 Sample PI Unit 11, Deltona, Florida 32738', '629 SAMPLE Pl #11 DELTONA 32738'],
    ['which has the address of 5982 SAMPLE POND DR PORT ORANGE, Florida 32128', '5982 SAMPLE POND Dr PORT ORANGE 32128'],
    ['which has the address of 12 Sample Rd, New Smyrna, Florida 32168', '12 SAMPLE Rd NEW SMYRNA 32168'],
    ['which has the address of 3 SampleTer, Ormond Beach, Florida 32174', '3 SAMPLE Ter ORMOND BEACH 32174'],
    ['Property Address: 100 FairWay Dr, Deltona, FL 32738', '100 FAIRWAY Dr DELTONA 32738'],
    ['Property Address: 4200 S Sample Ave, Wilbur-by-the-Sea, FL 32127', '4200 S SAMPLE Ave WILBUR-BY-THE-SEA 32127'],
    ['which has the address of 560 Sample B1vd, Deltona, Florida 32725', '560 SAMPLE Blvd DELTONA 32725'],
    ['SAMPLE BORROWER, whose address is 100 SAMPLE OAK DR, DEBARY, FL 32713 (this address is the Property Address)', '100 SAMPLE OAK Dr DEBARY 32713'],
  ]) assert.equal(street(await run(body({ address }))), expected, address)
})

test('refuses an address that is not the readable address of one property', async () => {
  for (const address of ['Lender is a corporation, whose office, also known as 100 SAMPLE OAK DR, DELTONA, FL 32738', 'Lender\'s address is commonly known as 100 SAMPLE OAK DR, DELTONA, FL 32738', 'which has the address of', 'Property Address: 100 (South) Sample Ave, Daytona Beach, FL 32118',
    'Lender is a Florida corporation, which currently has an address of 100 SAMPLE OAK DR, DELTONA, FL 32738',
    'the mortgagor, an unmarried man, having an address of 100 SAMPLE OAK DR, DELTONA, FL 32738',
    'Lender maintains its office on premises located at 100 SAMPLE OAK DR, DELTONA, FL 32738',
    'Lender is SAMPLE LENDING CORP, with its principal place of business on the premises located at 100 SAMPLE OAK DR, DELTONA, FL 32738',
    'Property Address: 100 SAMPLE AVE, DELTONA, FL 32738. The collateral is the premises located at: 100 MAIN ST, DELAND, FL 32720',
    'Property Address: 100 SAMPLE AVE #402, DELTONA, FL 32738. The collateral is the premises located at 100 SAMPLE AVE #403, DELTONA, FL 32738',
    'which has the address of 100 SAMPLEDR, DELTONA, Florida 32738', 'which has the address of 100 SAMPLE OAK DR, ORLANDO, Florida 32801',
    'which has the address of 100 SAMPLE OAK DR and 102 SAMPLE OAK DR, DELTONA, Florida 32738'])
    assert.equal(await run(body({ address })), 'UNREADABLE_SITUS', address)
  assert.equal(await run([body(), body({ address: ADDRESS.replace('100', '109') })]), 'UNREADABLE_SITUS')
  // A damaged house number is no other house.
  assert.equal(street(await run([body(), body({ address: ADDRESS.replace('100', '1O0') })])), '100 SAMPLE OAK Dr DELTONA 32738')
})

test('keeps the ZIP+4 that one engine reads and drops one that they read differently', async () => {
  const plus = (four) => body({ address: ADDRESS.replace('32738', '32738-' + four) })
  assert.equal((await run([body(), plus('1234')])).plus_four_postal_code, '1234')
  assert.equal((await run([plus('1234'), plus('1284')])).plus_four_postal_code, null)
})

test('takes the printed unit, and asks two engines when the legal description names another', async () => {
  const unit = (printed) => body({ address: ADDRESS.replace(' DR', ' DR' + printed) })
  const legal = 'UNIT B407 OF SAMPLE CONDOMINIUM'
  assert.equal((await run(unit(' #407'), { legal })).unit_identifier, '407')
  assert.equal((await run(unit(' Unit PH1'), { legal: 'UNIT PH1' })).unit_identifier, 'PH1')
  assert.equal((await run(unit(' B407'), { legal })).unit_identifier, 'B407')
  assert.equal(await run([unit(' Unit #407'), unit(' Unit 408')], { legal }), 'UNREADABLE_SITUS')
  assert.equal(await run([unit(' #407'), body({ address: '' })], { legal }), 'UNIT_MISMATCH')
  assert.equal(await run(body(), { legal }), 'UNIT_MISMATCH')
})

test('links the parcel only when the document and the index agree', async () => {
  const text = body({ more: 'Parcel ID Number: 8130-00-00-0010\n' })
  assert.equal((await run(text, { parcel: '813000000010 813000000020' })).parcel, '813000000010')
  assert.equal((await run(text, { parcel: '' })).parcel, '813000000010')
  const other = await run(text, { parcel: '913000000010' })
  assert.equal(other.amount, 250000)
  assert.equal(other.parcel, undefined)
})
