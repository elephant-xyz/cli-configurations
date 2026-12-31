import test from 'node:test'
import assert from 'node:assert/strict'
import { assemble } from '../states/FL/Pasco/assemblers/by_parcel/handler.js'
import { handler as county } from '../states/FL/Pasco/transforms/weekly_county/handler.js'
import { handler as sales } from '../states/FL/Pasco/transforms/weekly_sales/handler.js'

const id = '01-23-45-0010-00000-0050'
const headers = {
  parcel: 'Parcel_Num Tax_Area Prop_Use_Code Prop_Use_Desc NBHD_Code Hmstd TotSqFt HstSqFt Acres Just_Value County_Assessed County_Exemptions County_Taxable School_Assessed School_Exemptions School_Taxable NBHD_Desc',
  sales: 'Parcel_Num Sale_Line_Num Sale_Date Sale_Price Sale_VacImp Sale_Qalified_Code Sale_Qualified Sale_Book Sale_Page Sale_Deed_Type',
  site_addresses: 'PARCEL ADDRESS_NUMBER STREET_NAME STREET_SUFFIX CITY ZIP_CODE UNIT_TYPE UNIT_IDENTIFIER',
  building: 'Parcel_Num Bldg_Num Bldg_Section Bldg_Style Bldg_Style_Desc Bldg_EffYrBlt Bldg_ActYrBlt Bldg_Bathrooms Bldg_Use_Code Bldg_Use_Desc Bldg_Quality Bldg_Quality_Desc Bldg_ExtWall_1 Bldg_ExtWall_1_Desc Bldg_ExtWall_2 Bldg_ExtWall_2_Desc Bldg_Observerd_Condition Bldg_Roof_Cover Bldg_Roof_Cover_Desc Bldg_Roof_Struct Bldg_Roof_Structure_Desc Bldg_AC_Type Bldg_AC_Type_Desc Bldg_Heat_Type Bldg_Heat_Type_Desc Bldg_Heat_System Bldg_Heat_System_Desc Bldg_Stories Bldg_Floor_1 Bldg_Floor_1_Desc Bldg_Floor_2 Bldg_Floor_2_Desc Bldg_IntWall_1 Bldg_IntWall_1_Desc Bldg_IntWall_2 Bldg_IntWall_2_Desc Bldg_Total_Sqft Bldg_Heated_Sqft Bldg_Value Bldg_Wall_Height',
  legal: 'Parcel_Num Legal_Desc',
  land: 'Parcel_Num Land_Line_Num Land_Use_Code Land_Use_Desc Land_Zoning Land_Zoning_Desc Land_Units Land_Units_Type Land_Units_Type_Desc Land_Lot_Type Land_Lot_Type_Desc Land_Unit_Price Land_Assessed_Value',
}
const other = '01-23-45-0010-00000-0060'
const rows = {
  parcel: [[id, '1', '00100', 'Single Family', ...Array(13).fill('')], [other, '1', '00100', 'Single Family', ...Array(13).fill('')]],
  sales: [[id, '1', '1/2/2000', '5000', 'I', '', 'Q', '1', '2', 'WD']],
  building: [Array(40).fill('').with(0, other)], land: [Array(13).fill('').with(0, other)],
  legal: [[id, 'SAMPLE ESTATES PB 1 PG 2 LOT 5']],
}
const site = (number, street = 'SAMPLE', type = '', unit = '') => [id, number, street, 'ROAD', 'DADE CITY', '33525', type, unit]

async function join(sites) {
  const records = []
  await assemble({
    sources: { weekly: [{ captures: Object.keys(headers).map(name => ({
      name: name.replace('_', '-'), member: name === 'sales' ? 'sales_all.csv' : name + '.csv',
      lines: [headers[name].split(' '), ...(name === 'site_addresses' ? sites : rows[name])].map(r => '"' + r.join('","') + '"'),
      request: { method: 'GET', url: 'https://ftp01.pascopa.com/real_estate/' + name + '.zip' },
    })) }] },
    emit: async r => { records.push(r) },
    tools: {
      listZipMembers: c => [{ name: c.member, size: 1 }],
      openLines: ({ capture }) => Object.assign(capture.lines.map((text, i) => ({ text, line: i + 1 })), { close() {} }),
      createSpillStore: () => {
        const items = []
        return { bucketCount: 1, put: (key, value) => items.push({ key, value }), readBucket: () => items, close() {} }
      },
    },
  })
  return records
}

async function run(handler, record) {
  const files = {}
  const outcome = reason => { files.outcome = reason }
  await handler({
    input: {
      parcel: record.parcel,
      captures: {
        request_identifier: record.record_key,
        assembly: { record_key: record.record_key, dataset: 'weekly_sites', assembler: 'by_parcel', sources: [{ source_id: 'weekly', sha256: 's', key: 'k' }] },
        captures: record.captures.map(({ name, provenance: { from, member, lines } }) => ({ name, request: from.request, provenance: {
          kind: 'extract', source_id: 'weekly', original_name: from.name, input_sha256: 's', input_key: 'k', member, lines, original_request: from.request,
        } })),
      },
    },
    readCapture: async name => JSON.stringify(record.captures.find(c => c.name === name).json),
    writeJson: async (name, value) => { files[name] = value },
    writeRelationship: async () => {}, reject: outcome, skip: outcome,
    map: () => {},
  })
  return files
}

test('a parcel with several addresses gets the first one of the county file', async () => {
  for (const sites of [[site('300'), site('100'), site('200', 'OTHER')], [site('300', 'SAMPLE', 'UNIT', '2'), site('300', 'SAMPLE', 'UNIT', '1')], [site('300')]]) {
    const [record, ...rest] = await join(sites)
    assert.equal(rest.length, 0, 'a parcel without an address gives no record')
    const capture = record.captures.find(c => c.name === 'site')
    assert.deepEqual([capture.json.map(r => r.ADDRESS_NUMBER), capture.provenance.lines], [sites.map(r => r[1]), sites.map((_, i) => i + 2)], 'every address stays as evidence')
    for (const handler of [county, sales]) {
      const { normalized_address: a, outcome } = await run(handler, record)
      assert.deepEqual([a?.street_number, a?.street_name, a?.unit_identifier], ['300', 'SAMPLE', sites[0][7] || null], outcome)
    }
  }
})

test('an unusable first address is not replaced by a later one', async () => {
  const [record] = await join([site('0'), site('100')])
  for (const handler of [county, sales]) assert.equal((await run(handler, record)).outcome, 'INVALID_SITUS')
})
