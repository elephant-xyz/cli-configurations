import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readArchive, permits } from '../states/FL/Lake/assemblers/permit_archive/handler.js'
import { handler } from '../states/FL/Lake/transforms/archive_permit/handler.js'

const ARCHIVE = 'https://ipfs.filebase.io/ipfs/bafybeiehwg6ivnnlp5cxsbow3yzkkmu4nzaava4qrvtmzwpchspaqdjzn4'
const ROOT = 'baguqeerazxzsvfmtpcz4on6jiimtagn6vswe37opywi6wxipb5sep5o6hcja'

function base32(bytes) {
  const bits = [...bytes].map(b => b.toString(2).padStart(8, '0')).join('')
  return 'b' + bits.match(/.{1,5}/g).map(s => 'abcdefghijklmnopqrstuvwxyz234567'[parseInt(s.padEnd(5, '0'), 2)]).join('')
}

/** A small archive with the same layout as the real one. */
function archive(edit = () => {}, contractor = 'SAMPLE ROOFING LLC') {
  const parts = []
  const varint = n => (n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))])
  const put = value => {
    const data = Buffer.from(JSON.stringify(value))
    const cid = Buffer.concat([Buffer.from([1, 0xa9, 2, 0x12, 32]), createHash('sha256').update(data).digest()])
    parts.push({ cid, data })
    return { '/': base32(cid) }
  }
  const origin = n => ({
    method: 'GET', multiValueQueryString: { activityNo: [n] },
    url: 'https://etrakit.clermontfl.org/eTRAKiT3/Search/permit.aspx',
  })
  const parcel = put({ parcel_identifier: '01-17-28-0100-000-00300', request_identifier: '1' })
  const address = put({ county_name: 'Lake', state_code: 'FL', unnormalized_address: '10 OAK ST, CLERMONT, FL 34711' })
  const property = put({ parcel_identifier: '01-17-28-0100-000-00300', property_type: 'LandParcel' })
  const permit = n => put({
    improvement_type: 'Roofing', improvement_status: 'Completed', completion_date: null, contractor_type: null,
    permit_number: n, permit_required: true, request_identifier: n, source_http_request: origin(n),
  })
  const [first, second] = [permit('21-0001'), permit('21-0002')]
  const company = put({ name: contractor, sunbiz_document_number: null })
  const seed = put({ label: 'Seed', relationships: { address_has_parcel: put({ from: address, to: parcel }) } })
  const group = put({
    label: 'Property Improvement',
    relationships: {
      property_has_property_improvement: [first, second].map(to => put({ from: property, to })),
      property_improvement_has_contractor: [put({ from: second, to: company })],
    },
  })
  const shard = put({ properties: [{ property_cid: seed, data_groups: { a: seed, b: group } }] })
  const root = put({ label: 'CountyIndex', properties: 1, shards: [shard], version: 1 })
  edit(parts)
  const blocks = parts.flatMap(({ cid, data }) => [Buffer.from(varint(cid.length + data.length)), cid, data])
  return { root: root['/'], bytes: Buffer.concat([Buffer.from([3, 1, 2, 3]), ...blocks]) }
}

test('Lake Atlas archive: every permit comes out with its own parcel, address and contractor', () => {
  const { root, bytes } = archive()
  const found = [...permits(readArchive(bytes), root)]
  assert.deepEqual(found.map(r => r.key), ['011728010000000300/21-0001', '011728010000000300/21-0002'])
  assert.equal(found[0].blocks.contractor, undefined)
  assert.equal(found[1].blocks.contractor.data.name, 'SAMPLE ROOFING LLC')
  for (const { blocks } of found)
    for (const { cid, data } of Object.values(blocks)) {
      const digest = createHash('sha256').update(JSON.stringify(data)).digest()
      assert.equal(base32(Buffer.concat([Buffer.from([1, 0xa9, 2, 0x12, 32]), digest])), cid)
    }
})

test('Lake Atlas archive: a contractor marked as a private person stays out', () => {
  for (const name of ['SAMPLE, PAT/INDIVIDUAL', 'PAT SAMPLE (OWNER)']) {
    const { root, bytes } = archive(undefined, name)
    assert.equal([...permits(readArchive(bytes), root)][1].blocks.contractor, undefined)
  }
})

test('Lake Atlas archive: a changed, missing or cut block fails', () => {
  const changed = archive(parts => { parts[0].data = Buffer.from(parts[0].data.toString().replace('0300', '0400')) })
  assert.throws(() => readArchive(changed.bytes), /hash/i)
  const missing = archive(parts => parts.splice(0, 1))
  assert.throws(() => [...permits(readArchive(missing.bytes), missing.root)], /Missing/)
  const { root, bytes } = archive()
  assert.throws(() => readArchive(bytes.subarray(0, -5)), /cut|hash/i)
  assert.throws(() => [...permits(readArchive(bytes), ROOT)], /Missing/)
  assert.ok(root !== ROOT)
})

async function run({ permit = {}, address = {}, parcel = {}, contractor, origin = {}, url = ARCHIVE, root = ROOT } = {}) {
  const number = permit.permit_number ?? '21-0001'
  const block = data => ({ cid: 'baguqeera', data })
  const files = {}
  const links = []
  const body = {
    county_index: root,
    blocks: {
      permit: block({
        permit_number: number, request_identifier: number, permit_issue_date: '2021-01-22', application_received_date: '2021-01-04',
        completion_date: null, contractor_type: null, improvement_type: 'Roofing', improvement_status: 'Completed',
        improvement_action: 'Replacement', permit_required: true,
        source_http_request: {
          method: 'GET', url: 'https://etrakit.clermontfl.org/eTRAKiT3/Search/permit.aspx',
          multiValueQueryString: { activityNo: [number] }, ...origin,
        },
        ...permit,
      }),
      parcel: block({ parcel_identifier: '01-17-28-0100-000-00300', ...parcel }),
      address: block({ county_name: 'Lake', state_code: 'FL', unnormalized_address: '10 OAK ST, CLERMONT, FL 34711', ...address }),
      ...(contractor && { contractor: block({ name: contractor, sunbiz_document_number: null }) }),
    },
  }
  const result = await handler({
    input: {
      captures: { captures: [{ name: 'permit', request: { method: 'GET', url } }] },
      capture_documents: { permit: 'document' },
    },
    readCapture: async () => JSON.stringify(body),
    writeJson: async (name, data) => { files[name] = data },
    writeRelationship: async ({ type, from, to }) => { links.push([type, from, to].join(' ')) },
    reject: reason => ({ reason }),
  })
  return { ...result, files, links }
}

test('Lake Atlas permit: identity matches our own capture, and only the archive is the captured document', async () => {
  const { files, links } = await run({ contractor: 'SAMPLE ROOFING LLC' })
  assert.equal(files.parcel.parcel_identifier, '011728010000000300')
  assert.deepEqual(files.property_improvement, {
    permit_number: '21-0001', permit_issue_date: '2021-01-22', application_received_date: '2021-01-04', completion_date: null,
    contractor_type: null, improvement_type: 'Roofing', improvement_status: 'Completed', improvement_action: 'Replacement', permit_required: true,
  })
  assert.equal(files.source_http_request.url, ARCHIVE)
  assert.deepEqual(links.filter(l => l.includes('source_document')), ['source_http_request_has_source_document source_http_request document'])
  // One of two hosts would hide which source a permit is from.
  assert.equal(links.filter(l => l.startsWith('property_improvement_has_source_http_request')).length, 1)
  assert.ok(links.includes('property_improvement_has_contractor property_improvement company'))
})

test('Lake Atlas permit: a permit that was never issued keeps an empty issue date', async () => {
  const { files } = await run({ permit: { permit_issue_date: undefined, improvement_status: 'Planned' } })
  assert.equal(files.property_improvement.permit_issue_date, null)
  assert.equal(files.property_improvement.permit_number, '21-0001')
})

test('Lake Atlas permit: contractor placeholders are not companies', async () => {
  for (const contractor of ['N/A', 'TBD', 'OWNER/BUILDER']) {
    const { files, links } = await run({ contractor })
    assert.equal(files.company, undefined)
    assert.ok(!links.some(l => l.includes('contractor')))
    assert.equal(files.property_improvement.is_owner_builder, contractor === 'OWNER/BUILDER' ? true : undefined)
  }
})

test('Lake Atlas permit: site addresses', async () => {
  const cases = {
    '10 OAK ST, CLERMONT, FL 34711': ['10', null, 'OAK', 'St', null, null, 'CLERMONT', '34711'],
    '3745 S US HIGHWAY 27, CLERMONT, FL 34711': ['3745', 'S', 'US HIGHWAY 27', null, null, null, 'CLERMONT', '34711'],
    '599 MINNEHAHA AVE E, CLERMONT, FL 34711': ['599', null, 'MINNEHAHA', 'Ave', 'E', null, 'CLERMONT', '34711'],
    '427 CITRUS TOWER BLVD UNIT 105, CLERMONT, FL 34711': ['427', null, 'CITRUS TOWER', 'Blvd', null, '105', 'CLERMONT', '34711'],
    '535/533 WEST AVE, CLERMONT, FL 34711': ['535/533', null, 'WEST', 'Ave', null, null, 'CLERMONT', '34711'],
    '7TH ST, CLERMONT, FL 34711': [null, null, '7TH', 'St', null, null, 'CLERMONT', '34711'],
    'MANGO ST, EUSTIS, FL 32736': [null, null, 'MANGO', 'St', null, null, 'EUSTIS', '32736'],
    '1500 OAKLEY SEAVER DR, CLERMONT, FL': ['1500', null, 'OAKLEY SEAVER', 'Dr', null, null, 'CLERMONT', null],
    // What cannot be read stays null.
    'UNKNOWN, CLERMONT, FL 34711': [null, null, null, null, null, null, 'CLERMONT', '34711'],
    '10 OAK ST UNIT & 5, CLERMONT, FL 34711': ['10', null, 'OAK', 'St', null, null, 'CLERMONT', '34711'],
    '10 LIBBY NO 3 RD, CLERMONT, FL 34711': ['10', null, 'LIBBY NO 3', 'Rd', null, null, 'CLERMONT', '34711'],
    '10 OAK ST,\nCLERMONT, FL 34711\r\n': ['10', null, 'OAK', 'St', null, null, 'CLERMONT', '34711'],
    "BERT'S RD, CLERMONT, FL 34711": [null, null, "BERT'S", 'Rd', null, null, 'CLERMONT', '34711'],
    'US HIGHWAY 27 # # 994D, CLERMONT, FL 34711': [null, null, 'US HIGHWAY 27', null, null, '994D', 'CLERMONT', '34711'],
    '10 OAK ST': ['10', null, 'OAK', 'St', null, null, null, null],
    '2437 PRAIRIE DUNES, CLERMONT, FL 34711': ['2437', null, 'PRAIRIE DUNES', null, null, null, 'CLERMONT', '34711'],
  }
  for (const [text, expected] of Object.entries(cases)) {
    const a = (await run({ address: { unnormalized_address: text } })).files.normalized_address
    assert.deepEqual([a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type,
      a.street_post_directional_text, a.unit_identifier, a.city_name, a.postal_code], expected, text)
  }
})

test('Lake Atlas permit: missing or conflicting evidence is rejected before any output', async () => {
  const cases = [
    [{ address: { unnormalized_address: null } }, 'NO_PROPERTY_ADDRESS'],
    [{ address: { unnormalized_address: '10 OAK ST, CLERMONT, GA 30301' } }, 'NO_LOCAL_ADDRESS'],
    [{ parcel: { parcel_identifier: '01-17-28' } }, 'INVALID_PARCEL_IDENTIFIER'],
    [{ origin: { multiValueQueryString: { activityNo: ['21-9999'] } } }, 'CONFLICTING_PERMIT_NUMBER'],
    [{ permit: { request_identifier: '21-9999' } }, 'CONFLICTING_PERMIT_NUMBER'],
    [{ origin: { url: 'https://example.org/permit' } }, 'UNKNOWN_ORIGINAL_SOURCE'],
    [{ url: 'https://ipfs.filebase.io/ipfs/other' }, 'INVALID_ARCHIVE_REQUEST'],
    [{ root: 'other' }, 'INVALID_ARCHIVE_RECORD'],
  ]
  for (const [change, reason] of cases) {
    const result = await run(change)
    assert.equal(result.reason, reason, JSON.stringify(change))
    assert.deepEqual(result.files, {})
  }
})
