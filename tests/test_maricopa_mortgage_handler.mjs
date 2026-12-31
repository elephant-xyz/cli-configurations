import assert from 'node:assert/strict'
import test from 'node:test'
import { list } from '../states/AZ/Maricopa/sources/recorder/prepare/handler.js'
import { handler } from '../states/AZ/Maricopa/transforms/mortgage/handler.js'

// Made-up deeds: no real person, address or instrument.
const ID = '20260700001'
const site = (address) => `which has the address of ${address} (herein "Property Address"); TOGETHER with all the improvements`
const deed = ({ address = site('100 N SAMPLE AVE (Street) Phoenix _, Arizona 85001 (City) (Zip Code)'), body = '', county = 'the following described property located in the County of Maricopa, State of Arizona:', stamp = ID }) => [
  'Unofficial Document\nDEED OF TRUST',
  `${stamp}\n${body}\n${county}\n${address}`,
]
const LIMIT = 'The maximum principal (the maximum amount under the Credit Agreement) shall not exceed Fifty Thousand Dollars and zero cents ($ 50,000.00 ).'
const NOTE = (tail) => `The Note evidences the legal obligation of each Borrower to pay Lender ONE HUNDRED THOUSAND AND NO/100******** Dollars (U.S. $100,000.00)${tail}`

async function run(vision, livetext = vision) {
  const out = { files: {}, reason: null }
  const request = (url) => ({ method: 'GET', url })
  await handler({
    input: { captures: { request_identifier: 'maricopa-or:' + ID, captures: [
      { name: 'index-record', request: request('https://publicapi.recorder.maricopa.gov/documents/' + ID) },
      { name: 'document', request: request(`https://legacy.recorder.maricopa.gov/UnOfficialDocs/pdf/${ID}.pdf`) },
    ] } },
    readCapture: async () => JSON.stringify({ recordingNumber: ID, recordingSuffix: '', recordingDate: '7-1-2026', documentCodes: ['DEED TRST'], restricted: false, pageAmount: vision.length, names: [] }),
    readCaptureBytes: () => Buffer.from('%PDF-1.4'),
    ocr: () => vision.map((v, i) => ({ vision: v, livetext: livetext[i] })),
    writeJson: async (name, value) => { out.files[name] = value },
    writeRelationship: async () => {},
    map: () => {},
    reject: (reason) => { out.reason = reason },
  })
  return out
}
const street = (o) => o.files.normalized_address?.street_name

test('a credit line is kept without an amount, and its limit is never written', async () => {
  const o = await run(deed({ body: LIMIT }))
  assert.equal(o.reason, null)
  assert.equal(o.files.loan.loan_amount, null)
  assert.equal(o.files.loan.note_amount, null)
  assert.equal(o.files.loan.property_address_as_written, '100 N SAMPLE AVE Phoenix, Arizona 85001')
})

test('another deed without a principal is refused', async () => {
  assert.equal((await run(deed({ body: 'A loan.' }))).reason, 'MISSING_OR_CONFLICTING_PRINCIPAL')
})

test('the amount of the 2021 form is read only from the promise to pay', async () => {
  assert.equal((await run(deed({ body: NOTE(' plus interest.') }))).files.loan.loan_amount, 100000)
  assert.equal((await run(deed({ body: NOTE(' as a fee.') }))).reason, 'MISSING_OR_CONFLICTING_PRINCIPAL')
})

test('readings that differ only in spaces or in the ZIP code\'s end are one address', async () => {
  const at = (a) => deed({ body: LIMIT, address: site(a) })
  const o = await run(at('100 WSample Dr (Street) Mesa , Arizona 85201-12ł (City)'), at('100 W Sample Dr (Street) Mesa -, Arizona 85201-1234 (City)'))
  assert.equal(o.reason, null)
  assert.equal(o.files.normalized_address.street_pre_directional_text, 'W')
  assert.equal(o.files.normalized_address.plus_four_postal_code, '1234')
  const other = await run(at('100 W Sample Dr, Mesa, Arizona 85201'), at('100 W Simple Dr, Mesa, Arizona 85201'))
  assert.equal(other.reason, 'CONFLICTING_COLLATERAL_ADDRESS')
})

test('misread street endings are corrected', async () => {
  for (const [read, ending] of [['100 N 20TH IN, MESA, AZ 85201', 'Ln'], ['100 N 20th PI Mesa, AZ 85201', 'Pl']])
    assert.equal((await run(deed({ body: LIMIT, address: site(read) }))).files.normalized_address.street_suffix_type, ending)
})

test('an address named as the premises counts, another one does not', async () => {
  const o = await run(deed({ body: LIMIT, address: 'located at 100 W SAMPLE AVE, MESA, MARICOPA COUNTY, AZ 85201 ("Property Address")' }))
  assert.equal(street(o), 'SAMPLE')
  const lender = await run(deed({ body: LIMIT, address: 'The Lender is located at 100 W SAMPLE AVE, MESA, AZ 85201 (the "Lender")' }))
  assert.equal(lender.reason, 'MISSING_ADDRESS_OR_JURISDICTION')
})

test('without the county\'s name, a city inside the county is needed', async () => {
  const at = (city, apn) => deed({ body: LIMIT, county: '', address: `Property Address:\n100 N SAMPLE PL\n${city}, AZ 85201\n${apn}` })
  assert.equal(street(await run(at('MESA', 'APN: 100-10-100'))), 'SAMPLE')
  assert.equal(street(await run(at('MESA', ''))), 'SAMPLE')
  assert.equal((await run(at('QUEEN CREEK', 'APN: 100-10-100'))).reason, 'MISSING_ADDRESS_OR_JURISDICTION')
})

test('the recording stamp can follow an electronic signature\'s number', async () => {
  const line = 'Docusign Envelope ID: 00000000-0000-0000-0000-000000000000 '
  assert.equal((await run(deed({ body: LIMIT, stamp: line + ID }))).reason, null)
  assert.equal((await run(deed({ body: LIMIT, stamp: line + '20260700002' }))).reason, 'INSTRUMENT_STAMP_MISMATCH')
})

test('the county printed with wide letters is read, another county is refused', async () => {
  const at = (name) => deed({ body: LIMIT, county: `the following described property located in the COUNTY of ${name} See Exhibit` })
  for (const name of ['Mar i cop', 'Mari copa, State of Arizona:', 'Mar icopa:', 'MARICOPA'])
    assert.equal((await run(at(name))).reason, null, name)
  assert.equal((await run(at('Pinal'))).reason, 'CONFLICTING_COLLATERAL_COUNTY')
})

// A made-up day of `count` deeds. `broken` says what the recorder answers for a position instead.
const day = (count, broken = {}) => {
  const asked = {}
  const deed = (n, recordingDate = '7-1-2026') => ({ recordingNumber: String(20260000000 + n), recordingSuffix: '', recordingDate, documentCode: 'DEED TRST' })
  const request = async ({ url }) => {
    const q = new URL(url).searchParams
    const size = Number(q.get('pageSize')), first = (Number(q.get('pageNumber')) - 1) * size + 1
    const searchResults = []
    for (let n = first; n < first + size && n <= count; n++) {
      if (size === 1) asked[n] = (asked[n] ?? 0) + 1
      const how = typeof broken[n] === 'function' ? broken[n](asked[n] ?? 0) : broken[n]
      if (how === 500) return { status: 500, body: Buffer.from('') }
      searchResults.push(deed(n, how))
    }
    return { status: 200, body: Buffer.from(JSON.stringify({ searchResults })) }
  }
  const warned = []
  const tools = { http: { request }, logger: { warn: (m) => warned.push(m) } }
  return { warned, run: () => list({ from: '2026-07-01', to: '2026-07-01', tools }) }
}
const numbers = (out) => out.rows.map((r) => Number(r.instrumentNumber) - 20260000000)
const all = (count, ...without) => Array.from({ length: count }, (_, i) => i + 1).filter((n) => !without.includes(n))

test('one deed that the recorder does not return, or returns with another date, does not hold back its day', async () => {
  for (const answer of [500, '12-30-2022']) {
    const d = day(120, { 70: answer })
    const out = await d.run()
    assert.deepEqual(numbers(out), all(120, 70))
    assert.deepEqual(out.gaps, [])
    assert.equal(d.warned.length, 1)
    assert.match(d.warned[0], /position 70 /)
  }
})

test('a deed that the recorder returns when asked again is listed', async () => {
  for (const answer of [500, '12-30-2022']) {
    const d = day(120, { 70: (asked) => (asked < 3 ? answer : undefined) })
    const out = await d.run()
    assert.deepEqual(numbers(out), all(120))
    assert.deepEqual([out.gaps, d.warned], [[], []])
  }
})

test('more missing deeds than 1 in 100 stay gaps, and three in a row stop the search', async () => {
  const out = await day(120, { 20: 500, 70: 500 }).run()
  assert.deepEqual(numbers(out), all(120, 20, 70))
  assert.equal(out.gaps.length, 2)
  await assert.rejects(day(120, { 20: 500, 21: 500, 22: 500 }).run(), /three consecutive positions/)
})

test('a last page with a missing deed ends the day', async () => {
  assert.deepEqual(numbers(await day(101, { 101: 500 }).run()), all(100))
  assert.deepEqual(numbers(await day(100).run()), all(100))
})

const written = (o) => [o.reason, o.files.loan?.property_address_as_written, o.files.normalized_address?.city_name]
const plain = 'the following described property: See Exhibit A.'

test('a city that lies in no other county stands for the county, Peoria only by some ZIP codes', async () => {
  const at = (a) => run(deed({ body: LIMIT, county: plain, address: site(a) }))
  assert.equal((await at('100 N SAMPLE AVE, Waddell, Arizona 85355')).reason, null)
  assert.equal((await at('100 N SAMPLE AVE, Peoria, Arizona 85382')).reason, null)
  for (const a of ['100 N SAMPLE AVE, Peoria, Arizona 85383', '100 N SAMPLE AVE, Queen Creek, Arizona 85142', '100 N SAMPLE AVE, Mesa, Arizona 85120'])
    assert.equal((await at(a)).reason, 'MISSING_ADDRESS_OR_JURISDICTION', a)
})

test('a letter lost or misread in "the COUNTY of MARICOPA" is not another county, Pinal is', async () => {
  const at = (county) => run(deed({ body: LIMIT, county }))
  assert.equal((await at('the following described property located in th COUNTY of MARICOPA [Type of Recording Jurisdiction]')).reason, null)
  assert.equal((await at('the following described property located in the County of MARICOLA, State of Arizona:')).reason, null)
  assert.equal((await at('the following real property situated in Pinal County, Arizona, property described as:')).reason, 'CONFLICTING_COLLATERAL_COUNTY')
})

test('the address of a property named just before counts, two of them or a mailing address do not', async () => {
  const at = (address) => run(deed({ body: LIMIT, address }))
  assert.deepEqual(written(await at('described in Schedule A and commonly known as 100 N Sample Ave, Phoenix, AZ 85001 ("Real Property").')), [null, '100 N Sample Ave, Phoenix, AZ 85001', 'PHOENIX'])
  assert.equal((await at('the property commonly known as 100 N Sample Ave, Phoenix, AZ 85001 and 200 N Sample Ave, Phoenix, AZ 85001.')).reason, 'AMBIGUOUS_ADDRESS_OR_UNIT')
  assert.equal((await at('Lender, commonly known as Sample Bank, whose mailing address is 100 N Sample Ave, Phoenix, AZ 85001.')).reason, 'MISSING_ADDRESS_OR_JURISDICTION')
  assert.equal((await at('APN #: 100-10-100A\nPhysical Address: 100 N Sample Ave\nPhoenix, AZ 85001')).reason, null)
})

test('an address that goes on after the page break is joined', async () => {
  const pages = (street) => ['DEED OF TRUST\n' + LIMIT, `${ID}\nthe following described property located in Maricopa County, State of Arizona which has the address of ${street}\nForm 1 Page 1 of 7 100_1`, `${ID}\nPHOENIX, AZ 85001, ("Property Address") more particularly described as follows:`]
  assert.deepEqual(written(await run(pages('100 N 10TH AVE'))), [null, '100 N 10TH AVE, PHOENIX, AZ 85001', 'PHOENIX'])
  // A unit there could be lost.
  assert.notEqual((await run(pages('100 N 10TH AVE UNIT 2'))).reason, null)
})

test('other ways to print the address are read', async () => {
  for (const [a, street, city, unit] of [
    ['100 N Sample Ave, Phoenix, AZ, Maricopa 85001-1234', 'SAMPLE', 'PHOENIX', null],
    ['100 N SAMPLE AVE, PHOENIX, MARICOPA COUNTY COUNTY, AZ 85001', 'SAMPLE', 'PHOENIX', null],
    ['100 N SAMPLE AVE CONDO 2, PHOENIX, Arizona 85001', 'SAMPLE', 'PHOENIX', '2'],
    ['100 W SAMPLE DR (Street) El Mirage ; Arizona 85335', 'SAMPLE', 'EL MIRAGE', null],
    ['100 S Sample Mesa, AZ 85201', 'SAMPLE', 'MESA', null],
    ['100 W SAMPLE DR (Street) PHOENIX Untial Documen Arizona 85001', 'SAMPLE', 'PHOENIX', null],
    ['100 N 10th Street Street Cave Creek _, Arizona 85331', '10TH', 'CAVE CREEK', null],
  ]) {
    const o = await run(deed({ body: LIMIT, address: site(a) }))
    const n = o.files.normalized_address
    assert.deepEqual([o.reason, n?.street_name, n?.city_name, n?.unit_identifier], [null, street, city, unit], a)
  }
})

test('words of the amount that start on the page before, or under the stamp, do not contradict it', async () => {
  const at = (body) => run(deed({ body }))
  assert.equal((await at('THIRTY THOUSAND AND NO/100 Dollars (U.S. $230,000.00) plus interest. The Note is for the principal sum of $230,000.00.')).files.loan?.loan_amount, 230000)
  assert.equal((await at('to pay Lender REE HUNDRED TWENTY THOUSAND AND NO/100 Dollars (U.S. $320,000.00) plus interest.')).files.loan?.loan_amount, 320000)
  assert.equal((await at('to pay Lender ONE HUNDRED TWENTY THOUSAND AND NO/100 Dollars (U.S. $320,000.00) plus interest.')).reason, 'CONFLICTING_PRINCIPAL')
})

test('amounts of private, commercial and HUD forms are read', async () => {
  for (const body of [
    'For the Purpose of Securing (1) Payment of the sum of One Hundred Thousand and 00/100 Dollars ($100,000) with interest',
    'DEED OF TRUST, FIXTURE FILING Note Amount: $100,000.00',
    'Borrower owes Lender the principal sum of one hundred thousand and 00/100 Dollars (U.S, 100.000.00). This debt',
    'Note, in the principal sum of U.S. $_100000.00 with interest',
  ])
    assert.equal((await run(deed({ body }))).files.loan?.loan_amount, 100000, body)
})

test('the ceiling of a reverse mortgage is never written as its amount', async () => {
  const o = await run(deed({ body: 'the repayment of the debt evidenced by the Note, up to a maximum principal amount of one hundred fifty thousand dollars (U.S. $150,000.00)' }))
  assert.equal(o.reason, null)
  assert.equal(o.files.loan.loan_amount, null)
  assert.equal(o.files.loan.note_amount, null)
})

test('a street whose name resembles the county keeps its name', async () => {
  for (const [read, name] of [['100 W Le Marche Ave, Phoenix, AZ 85001', 'LE MARCHE'], ['100 W San Marcos Dr, Mesa, AZ 85201', 'SAN MARCOS'], ['100 W Maricopa St, Phoenix, AZ 85001', 'MARICOPA']]) {
    const o = await run(deed({ body: LIMIT, address: site(read) }))
    assert.equal(o.reason, null)
    assert.equal(street(o), name)
  }
})
