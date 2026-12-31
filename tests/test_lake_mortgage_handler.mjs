import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The CLI bundles cheerio. This stand-in looks up the labels of the synthetic clerk page below.
globalThis.load = (html) => (target) => {
  if (typeof target !== 'string') return { text: () => target.text }
  const { ids, labels } = JSON.parse(html)
  if (target.startsWith('#')) return { val: () => ids[target] }
  return { filter: (test) => ({ next: () => {
    const text = labels[Object.keys(labels).find((label) => test(0, { text: label }))] ?? ''
    return { text: () => text, children: () => ({ toArray: () => [{ text }] }) }
  } }) }
}
const source = readFileSync(new URL('../states/FL/Lake/transforms/mortgage/handler.js', import.meta.url), 'utf8')
const { handler } = await import(
  'data:text/javascript;base64,' + Buffer.from(source.replace("import { load } from 'cheerio'", 'const { load } = globalThis')).toString('base64'))

const ADDRESS = 'which currently has the address of 100 SAMPLE OAK DR [Street] LEESBURG , Florida 34748 ("Property Address")'
const PROMISE = 'to pay Lender TWO HUNDRED FIFTY THOUSAND AND NO/100 Dollars (U.S. $250,000.00) plus interest'
const body = ({ promise = PROMISE, address = ADDRESS, more = '' } = {}) =>
  `INSTRUMENT#: 2026000001 OR BK 6500 PG 100 PAGES: 1 2/9/2026 9:15:00 AM\nMORTGAGE\n${more}\nThis debt is evidenced by Borrower's note dated February 5, 2026.\n` +
  `${promise}.\nThis Security Instrument secures the following described property located in the County of Lake:\nLOT 1.\n${address};\n`

async function run(engines, { consideration = '$250,000.00', legal = 'LT 1 SAMPLE SUB' } = {}, parcel) {
  const base = 'https://officialrecords.lakecountyclerk.org/'
  const html = JSON.stringify({ ids: { '#hdnInstrumentNumber': '2026000001', '#hdnTransactionItemId': '77' }, labels: {
    'Instrument #:': '2026000001', 'Record Date:': '02/09/2026', 'Doc Type:': 'MTG - MORTGAGE', 'Book Type:': 'O - OFFICIAL RECORDS',
    'Book / Page:': '6500 / 100', 'Number of Pages:': '1', 'Doc Legal:': legal, 'Consideration:': consideration,
    'Grantor:': 'BORROWER SAMPLE', 'Grantee:': 'SAMPLE LENDING CORP' } })
  // Two engines read the same page. One text stands for both.
  const [vision, livetext = vision] = [].concat(engines)
  const files = {}
  let rejected = null
  await handler({
    input: {
      captures: { request_identifier: '2026000001', captures: [
        { name: 'mortgage', request: { method: 'GET', url: base + 'details/JumpToInstrumentNumber/1/2026000001' } },
        { name: 'document', request: { method: 'GET', url: base + 'Image/DocumentPdfAllPages/77' } }] },
      capture_documents: { mortgage: 'doc_mortgage', document: 'doc_pdf' },
    },
    readCapture: async () => html,
    readCaptureBytes: () => Buffer.from('%PDF-1.4 synthetic'),
    ocr: () => [{ vision, livetext, tesseract: '' }],
    writeJson: async (name, data) => { files[name] = data },
    writeRelationship: async () => {},
    map: () => {},
    reject: (reason) => { rejected = reason },
  })
  if (parcel) return Object.keys(files).join(' ')
  const a = files.normalized_address
  return rejected ?? [files.loan.loan_amount, a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type,
    a.unit_identifier && '#' + a.unit_identifier, a.city_name, a.postal_code, a.plus_four_postal_code].filter(Boolean).join(' ')
}

test('reads the principal as OCR and forms print it', async () => {
  for (const promise of [PROMISE, 'to pay Lender (U.S. $ 250, 000 . 00 ) plus interest', 'owes Lender the principal sum of $250,000.00',
    'Lender is the holder of a promissory note in the original principal amount of $250,000.00'])
    assert.equal(await run(body({ promise })), '250000 100 SAMPLE OAK Dr LEESBURG 34748', promise)
})

test('refuses a principal that the clerk contradicts, and a figure that is no principal', async () => {
  assert.equal(await run(body(), { consideration: '$25,000.00' }), 'CONFLICTING_LOAN_PRINCIPAL')
  assert.equal(await run(body({ promise: 'owes Lender the principal sum of $300,000.00. Tax is paid on the increase in the principal amount of $250,000.00' })), 'CONFLICTING_LOAN_PRINCIPAL')
  assert.equal(await run(body({ promise: 'shall pay Lender the fee of $250,000.00' })), 'MISSING_LOAN_PRINCIPAL')
  assert.equal(await run(body({ more: 'HOME EQUITY LINE OF CREDIT' })), 'UNVERIFIED_CREDIT_PRINCIPAL')
  assert.equal(await run(body({ promise: 'The appraised value is TWO HUNDRED FIFTY THOUSAND Dollars (U.S. $250,000.00)' })), 'MISSING_LOAN_PRINCIPAL')
  assert.equal(await run(body({ promise: 'Borrower agrees to pay Lender $2,500.00 in fees' }), { consideration: '$0.00' }), 'MISSING_LOAN_PRINCIPAL')
  assert.equal(await run(body({ promise: 'promises to pay Lender $250,000.00 or so much thereof as may be advanced' })), 'UNVERIFIED_CREDIT_PRINCIPAL')
  assert.equal(await run(body({ promise: 'owes Lender the principal sum of $250,000.00. Borrower owes Lender the principal sum of $5000.00 + interest' })), 'CONFLICTING_LOAN_PRINCIPAL')
  for (const title of ['LOAN MODIFICATION AGREEMENT', 'Mortgage Modification\nAgreement', 'MORTGAGE MODIFICATION AND EXTENSION AGREEMENT'])
    assert.equal(await run(body().replace('MORTGAGE', title)), 'MODIFICATION_NOT_MORTGAGE', title)
  for (const more of ['or so much as may be advanced', 'or such lesser amount as may be advanced'])
    assert.equal(await run(body({ promise: 'promises to pay Lender $250,000.00, ' + more })), 'UNVERIFIED_CREDIT_PRINCIPAL')
  assert.equal(await run([body().replace('MORTGAGE', 'MORTGAGE MODIFICATI0N AGREEMENT'), body().replace('MORTGAGE', 'MORTGAGE MODIFICATION AGREEMENT')]), 'MODIFICATION_NOT_MORTGAGE')
  for (const promise of ['promises to pay Lender the lesser of $250,000.00 or the amount disbursed by Lender', 'promises to pay Lender the lesser of the principal sum of $250,000.00 or the amount disbursed by Lender',
    'promises to pay Lender $250,000.00 for the attorney’s fees', 'promises to pay Lender $250,000.00 as a prepayment penalty', 'agrees to pay Lender on the first day of each month the sum of $250,000.00', 'promises to pay Lender $250,000.00 on or before the first day of each month',
    'The appraised value of the Property including all fixtures, buildings and improvements thereon is TWO HUNDRED FIFTY THOUSAND Dollars (U.S. $250,000.00)'])
    assert.equal(await run(body({ promise })), 'MISSING_LOAN_PRINCIPAL', promise)
  assert.equal(await run(body({ promise: 'owes Lender the principal sum of $250,000.00. Borrower owes Lender the principal sum of $5000.00+ interest' })), 'CONFLICTING_LOAN_PRINCIPAL')
  for (const promise of ['This first mortgage is given to secure the principal sum of $250,000.00 plus interest', 'This Mortgage is a first lien securing the principal sum of $250,000.00',
    'This Mortgage secures future advances. Mortgagor is indebted to Mortgagee in the principal sum of $250,000.00', 'The Note is in the principal amount of $250000.00 & interest', 'The Note is in the principal amount of $250000.00, a copy of which is attached'])
    assert.equal(await run(body({ promise })), '250000 100 SAMPLE OAK Dr LEESBURG 34748', promise)
})

test('accepts the maximum lien of a loan with a stated note, not the maximum itself', async () => {
  const more = 'MAXIMUM LIEN. The total amount of indebtedness secured by this Mortgage shall not exceed at any one time $250,000.00.'
  assert.equal(await run(body({ more, promise: 'UNDER THE NOTE IN THE ORIGINAL PRINCIPAL AMOUNT OF $250,000.00' })), '250000 100 SAMPLE OAK Dr LEESBURG 34748')
  assert.equal(await run(body({ more, promise: 'as the Note provides' })), 'MISSING_LOAN_PRINCIPAL')
})

test('reads the property address as forms and OCR print it', async () => {
  for (const [address, expected] of [
    ['which currently has the address of 428 LAURA LN [Street] MOUNT DORA › Florida 32757 ("Property Address")', '428 LAURA Ln MOUNT DORA 32757'],
    ['which currently has the address of 30597 Sample St [Street] Mount Plymouth , Florida 32776', '30597 SAMPLE St MOUNT PLYMOUTH 32776'],
    ['which currently has the address of 710 Sample In, The Villages, Florida 32163 ("Property Address\')', '710 SAMPLE Ln THE VILLAGES 32163'],
    ['which currently has the address of 210W 11th Ave., Mount Dora [Street] [City] Florida 32757', '210 W 11TH Ave MOUNT DORA 32757'],
    ['which has the address of, 739 SAMPLE NOOK DRIVE, CLERMONT, FLORIDA 34711 (herein "Property Address")', '739 SAMPLE NOOK Dr CLERMONT 34711'],
    ['which has the address of 1 Sample Cir, Lady Lake, Lake County, Florida 32159', '1 SAMPLE Cir LADY LAKE 32159'],
    ['the premises located at: 103 Sample Rose Dr (Street), Groveland (Municipality), Lake (County), Florida (State), 34736 (ZIP)', '103 SAMPLE ROSE Dr GROVELAND 34736'],
    ['State of Florida: Address: 1114 SAMPLE AVE, LADY LAKE, Florida 32159-5793 Legal Description: LOT 49', '1114 SAMPLE Ave LADY LAKE 32159 5793'],
    ['The Real Property or its address is commonly known as 37824 COUNTY ROAD 439, EUSTIS, FL 32736', '37824 COUNTY ROAD 439 EUSTIS 32736'],
  ]) assert.equal(await run(body({ address })), '250000 ' + expected, address)
})

test('refuses an address without a house number, of a party or of two properties', async () => {
  for (const address of ['its address is commonly known as XXX SAMPLE RD, EUSTIS, FL 32736', 'which currently has the address of 0 E Sample Dr, Fruitland Park, Florida 34731',
    'Lender is SAMPLE BANK, whose office, also known as 100 SAMPLE OAK DR, LEESBURG, FL 34748',
    'its mailing address is also known as 100 SAMPLE OAK DR, LEESBURG, FL 34748', 'Lender\'s address is commonly known as 100 SAMPLE OAK DR, LEESBURG, FL 34748',
    'Lender is SAMPLE BANK and its address is commonly known as 100 SAMPLE OAK DR, LEESBURG, FL 34748', 'Property Address: 100 SAMPLE DR 12-B, LEESBURG, FL 34748', 'Property Address: 100 SAMPLE WAY 12-B, LEESBURG, FL 34748',
    'Borrower\'s address is also known as 100 SAMPLE OAK DR, LEESBURG, FL 34748', 'Property Address: 100 COUNTY ROAD #452, EUSTIS, FL 32726', 'Property Address: 100 CR #44, LEESBURG, FL 34748',
    'Property Address: 100 SAMPLE WAY A-1, LEESBURG, FL 34748',
    'Property Address: 100 SAMPLE AVE, EUSTIS, FL 32736. The collateral is the premises located at: 100 MAIN ST, TAVARES, FL 32778'])
    assert.equal(await run(body({ address })), 'MISSING_MORTGAGE_SITUS', address)
  assert.equal(await run([body(), body({ address: ADDRESS.replace('100', '109') })]), 'MISSING_MORTGAGE_SITUS')
})

test('takes no road number for a unit and no parcel that the engines read differently', async () => {
  assert.equal(await run(body({ address: 'Property Address: 41606 COUNTY ROAD 452, EUSTIS, FL 32726' }), { legal: 'LT 1 SAMPLE SUB UNIT 452' }), 'CONFLICTING_PROPERTY_UNIT')
  assert.equal(await run(body({ address: 'Property Address: 100 US 27, CLERMONT, FL 34711' }), { legal: 'LT 1 SAMPLE SUB UNIT 27' }), 'CONFLICTING_PROPERTY_UNIT')
  assert.equal(await run(body({ address: 'Property Address: 100 SAMPLE RD #5, LEESBURG, FL 34748' }), { legal: 'UNIT 5 SAMPLE CONDO' }), '250000 100 SAMPLE Rd #5 LEESBURG 34748')
  const city = (c) => body({ address: `Property Address: 100 MT DORA DR, ${c}, FL 32757` })
  assert.equal(await run([city('MT DORA'), city('MOUNT DORA')]), '250000 100 MT DORA Dr MT DORA 32757')
  const parcel = (id) => body({ more: 'Parcel ID: ' + id })
  assert.match(await run(parcel('01-23-45-0000-000-00001'), {}, true), /parcel/)
  for (const other of ['01-23-45-4444-000-00001', '01-23-45-0000-000-00001; Parcel ID: 01-23-45-4444-000-00001', '01-23-45-0000-000-00001, Parcel ID: 01-23-45-4444-000-00001'])
    assert.match(await run([parcel('01-23-45-0000-000-00001'), parcel(other)], {}, true), /^loan (?!.*parcel)/, other)
  assert.equal(await run(body({ more: 'Parcel ID; 01-23-45-0000-000-00001\nParcel ID: 01-23-45-4444-000-00001' })), 'CONFLICTING_PARCEL_IDENTIFIERS')
})
