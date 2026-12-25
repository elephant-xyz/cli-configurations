import test from 'node:test'
import assert from 'node:assert/strict'
import { assemble } from '../states/AZ/Pinal/assemblers/split_permits/handler.js'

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
