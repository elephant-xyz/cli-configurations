import test from 'node:test'
import assert from 'node:assert/strict'
import { assemble } from '../states/AZ/Pinal/assemblers/split_permits/handler.js'
import { runHandler } from './run_handler.mjs'

const columns = {
  A: 'Permit #', C: 'Issued Date', D: 'Final Date', G: 'Type of Permit',
  L: 'Str Nbr', M: 'Str Dir', N: 'Str Name', O: 'Str Suffix', P: 'Unit #',
  Q: 'Str City', R: 'Str State', S: 'Str Zip', T: 'Parcel',
  AH: 'Class of Work', AI: 'Actual Valuation',
}
const permit = (A, T) => ({ A, C: '6/3/2026', G: 'Building/NEW', L: '100', N: 'SAMPLE', O: 'RD', T, AH: 'New' })

async function read(...details) {
  const rows = [
    ...Array(11).fill({}), { F: 'June 1, 2026 - June 30, 2026' },
    { A: 'Construction Code', G: 'Residential' }, columns, ...details,
    { A: 'Application Type Total', G: `${details.length}` },
    { A: 'Construction Type Total', G: `${details.length}` }, { A: 'Report Total', G: `${details.length}` },
  ]
  const cells = (r, n) => Object.entries(r).filter(([, v]) => v).map(([k, v]) => `<c r="${k}${n}"><v>${v}</v></c>`).join('')
  const files = {
    'xl/worksheets/sheet1.xml': rows.map((r, i) => `<row r="${i + 1}">${cells(r, i + 1)}</row>`).join(''),
    'xl/sharedStrings.xml': '<sst uniqueCount="0"></sst>',
  }
  const url = 'https://www.pinal.gov/DocumentCenter/View/1/June-Permit-Excel-File'
  const records = []
  await assemble({
    sources: { monthly_reports: [{ captures: [{ name: 'permits-2026-06', request: { url, method: 'GET' } }] }] },
    tools: {
      listZipMembers: () => Object.entries(files).map(([name, text]) => ({ name, size: text.length })),
      readText: ({ member }) => files[member],
    },
    emit: async (record) => records.push(record),
  })
  return records
}

test('Pinal: a permit without a parcel number does not stop the others', async () => {
  const records = await read(permit('MPE26-00001', ''), permit('RES26-00002', '100-00-0010'))
  assert.deepEqual(records.map((r) => [r.record_key, r.captures[0].json.fields.T]),
    [['2026-06-03-MPE26-00001', ''], ['2026-06-03-RES26-00002', '100-00-0010']])
})

test('Pinal: a row without a permit number still stops the join', async () => {
  await assert.rejects(read(permit('?', '100-00-0010')), /Invalid detail row 15/)
})

test('Pinal: the unit column may repeat the unit of the street text with zeros in front', async () => {
  const url = 'https://www.pinal.gov/DocumentCenter/View/1/June-Permit-Excel-File'
  const site = async fields => {
    const captures = { permit: {
      request: { url, method: 'GET' },
      provenance: { source_id: 'monthly_reports', original_name: 'permits-2026-06', member: 'xl/worksheets/sheet1.xml', row: 15, original_request: { url, method: 'GET' } },
      body: { row: 15, section: '-1 - MPE', issued: '2026-06-03', final: null, fields: {
        A: 'MPE26-00001', C: '6/3/2026', D: '', G: 'Building/NEW', L: '100', M: 'W', N: 'SAMPLE', O: 'RD', P: '', Q: 'ELOY', R: 'AZ', S: '85131', T: '100000010', AH: 'New', ...fields } },
    } }
    const { files, reason } = await runHandler('AZ/Pinal/transforms/permit', captures, { captures: { request_identifier: '2026-06-03-MPE26-00001' } })
    const a = files?.normalized_address
    return a ? [a.street_name, a.street_suffix_type, a.unit_identifier].join('|') : reason
  }
  for (const [fields, read] of [
    [{}, 'SAMPLE|Rd|'], [{ P: '0001' }, 'SAMPLE|Rd|0001'], [{ N: 'SAMPLE RD UNIT 23', O: '', P: '23' }, 'SAMPLE|Rd|23'],
    [{ N: 'SAMPLE HWY UNIT 23', O: '', P: '23' }, 'SAMPLE HWY||23'], [{ N: 'SAMPLE HWY UNIT 23', O: '', P: '0023' }, 'SAMPLE|Hwy|23'],
    [{ N: 'US HWY 10 SPC 23', O: '', P: '0023' }, 'US HWY 10||23'], [{ N: 'SAMPLE OAK DR #23', O: '', P: '0023' }, 'SAMPLE OAK|Dr|23'],
    [{ O: 'TRCE' }, 'SAMPLE|Trce|'], [{ R: 'Arizona' }, 'SAMPLE|Rd|'],
  ]) assert.equal(await site(fields), read, JSON.stringify(fields))
  for (const fields of [
    { N: 'SAMPLE RD UNIT 1138', O: '', P: '0139' }, { N: 'SAMPLE RD UNIT 23/24', O: '', P: '0023/0024' }, { N: 'SAMPLE RD UNIT 23', O: '', P: '' },
    { N: 'SAMPLE HWY UNIT 23', O: 'HWY', P: '0023' }, { N: 'SAMPLE RD CARPORT 23', O: '', P: '0023' }, { N: 'SAMPLE RD SUITE B-23', O: '', P: '0023' },
    { N: 'SAMPLE RD UNIT 0', O: '', P: '0000' }, { N: 'SAMPLE RD #23', O: '', P: '' }, { R: '' }, { R: 'AR' }, { L: '' }, { L: '0' }, { S: '39247' },
  ]) assert.equal(await site(fields), 'INVALID_OR_AMBIGUOUS_PERMIT_SITE', JSON.stringify(fields))
})
