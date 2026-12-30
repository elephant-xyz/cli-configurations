import assert from 'node:assert/strict'
import test from 'node:test'
import { fetch, list } from '../states/AZ/Maricopa/sources/recorder/prepare/handler.js'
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

test('without the county\'s name, a parcel number and a city inside the county are needed', async () => {
  const at = (city, apn) => deed({ body: LIMIT, county: '', address: `Property Address:\n100 N SAMPLE PL\n${city}, AZ 85201\n${apn}` })
  assert.equal(street(await run(at('MESA', 'APN: 100-10-100'))), 'SAMPLE')
  assert.equal((await run(at('MESA', ''))).reason, 'MISSING_ADDRESS_OR_JURISDICTION')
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

test('a deed is listed as the same row by every search, and rows with a search time still download', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-07-02T00:00:00Z') })
  const item = { recordingNumber: ID, recordingSuffix: '', recordingDate: '7-1-2026', documentCode: 'DEED TRST' }
  const search = async () => ({ status: 200, body: Buffer.from(JSON.stringify({ searchResults: [item] })) })
  const day = { from: '2026-07-01', to: '2026-07-01', tools: { http: { request: search } } }
  const first = await list(day)
  t.mock.timers.tick(86400000)
  assert.equal(first.rows.length, 1)
  assert.equal(JSON.stringify((await list(day)).rows), JSON.stringify(first.rows))

  // The row itself passes: what stops the download is the answer of the recorder.
  const row = first.rows[0]
  const tools = { http: { get: async () => ({ status: 503 }) }, capture: {} }
  for (const source of [row.source, { ...row.source, capturedAt: '2026-07-02T00:00:00.000Z' }])
    await assert.rejects(fetch({ input: { ...row, source }, tools }), /Recorder detail HTTP 503/)
})
