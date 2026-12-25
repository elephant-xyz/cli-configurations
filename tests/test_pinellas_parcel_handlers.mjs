import test from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from './run_cli.mjs'
import { runHandler } from './run_handler.mjs'

const STRAP = '153012123450010050'
const LOCAL = '12-30-15-12345-001-0050'
const table = (id, headers, rows) => `<table id="${id}"><thead><tr>${headers.split('|').map(name => '<th>' + name + '</th>').join('')}</tr></thead>
<tbody>${rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('')}</tbody></table>`
const page = ({ situs, use = '0000 Vacant Residential', buildings = 0, prices = ['$100,000'] }) => `<script>var g_strap = "${STRAP}"</script>
<span id="pacel_no">${LOCAL}</span><span id="site_address">${situs}<br>CLEARWATER, FL 33755</span>
<span id="property_use">${use}</span><span id="tbs">${buildings}</span><span id="tlu">1</span><span id="Yrb">n/a</span>
<input id="legal_desc" value="SAMPLE ESTATES BLK A, LOT 5">
${table('tblSalesHistory', 'Sale Date|Price|Qualified / Unqualified|Vacant / Improved|Grantor|Grantee|Book / Page',
    prices.map((price, i) => [`0${i + 1}-Jan-2020`, price, 'U', 'V', 'A', 'B', '1/2']))}
${table('tblLandInformation', 'Property Use|Land Dimensions|Unit Value|Units|Method|Total Adjustments|Adjusted Value', [])}
${table('tblValueHistory', 'Year|Homestead Exemption|Just/Market Value|Assessed Value/SOH Cap|County Taxable Value|School Taxable Value|Municipal Taxable Value',
    [['2025', 'No', '$1,000', '$1,000', '$1,000', '$1,000', '$1,000']])}
${table('tblLastYearValue', 'Year|Just/Market Value|Assessed Value/SOH Cap|County Taxable Value|School Taxable Value|Municipal Taxable Value', [])}`
const run = (transform, group, fields) => runCli('FL/Pinellas/transforms/' + transform, group, { 'property-detail': {
  request: { method: 'GET', url: 'https://www.pcpao.gov/property-details', multiValueQueryString: { s: [STRAP] } }, body: page(fields),
} })
const groups = [['property', 'County'], ['sales', 'Sales History'], ['taxes', 'Tax']]
const found = ({ files, reason }) => reason ?? [files.normalized_address.street_number, files.normalized_address.street_name,
  files.normalized_address.unit_identifier, files.property.property_type, files.property.ownership_estate_type]

for (const [transform, group] of groups) {
  test('Pinellas ' + transform + ': land without a building needs no house number', () => {
    assert.deepEqual(found(run(transform, group, { situs: 'N SAMPLE OAK AVE' })), [null, 'SAMPLE OAK', null, 'LandParcel', undefined])
    for (const fields of [
      { buildings: 1 }, { use: '9546 Marina Condo - Wet Slip (Individually Owned)' }, { use: '0974 Condo Common Area Assn Own - w/improvement' },
      { situs: 'SAMPLE AVE # 5' }, { situs: 'ALT 19' }, { situs: 'SAMPLE BOAT SLIP AVE' }, { situs: 'UNNAMED RD' }, { situs: 'SAMPLE DR - OAK ST' }, { situs: '5TH AVE-6TH ST' }, { situs: 'NW COR 4TH ST N' }, { situs: 'SAMPLE DR TO ELM ST' }, { situs: 'PUBLIC WAY' },
      { situs: '0 SAMPLE AVE' }, { situs: 'SAMPLE AND OAK ST' }, { situs: 'N SIDE 4TH ST N' }, { situs: 'NEC 4TH ST N' }, { situs: 'ADJ 100 SAMPLE AVE' }, { situs: 'SAMPLE AVE X OAK ST' }, { situs: 'NORTH SIDE SAMPLE AVE' }, { situs: 'NORTHWEST CORNER SAMPLE AVE' }, { situs: '4TH ST THRU 6TH ST N' }, { use: 'Marina - Boat Slips' },
    ]) assert.equal(found(run(transform, group, { situs: 'SAMPLE OAK AVE', ...fields })), 'INVALID_PROPERTY_SITUS', JSON.stringify(fields))
  })
  test('Pinellas ' + transform + ': a condominium villa with its own house number has no unit', () => {
    const villa = { situs: '100 SAMPLE OAK AVE', use: '0430 Condominium', buildings: 1 }
    assert.deepEqual(found(run(transform, group, villa)), ['100', 'SAMPLE OAK', null, 'Building', undefined])
    assert.deepEqual(found(run(transform, group, { ...villa, situs: '100 SAMPLE OAK AVE # 5' })), ['100', 'SAMPLE OAK', '5', 'Unit', 'Condominium'])
    for (const fields of [{ buildings: 0 }, { situs: '100 SAMPLE OAK AVE UNIT 5' }, { situs: '100 SAMPLE OAK AVE UNIT5' }, { situs: '100 SAMPLE OAK AVE APARTMENT 5' }, { situs: '100 SAMPLE OAK AVE 5B' }, { situs: '100 A SAMPLE OAK AVE' }, { situs: '100 - 102 SAMPLE OAK AVE' }, { situs: '100 TO 102 SAMPLE OAK AVE' }])
      assert.throws(() => run(transform, group, { ...villa, ...fields }), /unit_identifier/)
  })
}

test('Pinellas sales: a transfer without a price is published without one', () => {
  const sale = prices => run('sales', 'Sales History', { situs: '100 SAMPLE OAK AVE', prices }).files.sales_history
  assert.deepEqual(sale(['', '']), { ownership_transfer_date: '2020-01-02' })
  assert.deepEqual(sale(['$5,000', '']), { ownership_transfer_date: '2020-01-01', purchase_price_amount: 5000 })
})

test('Pinellas roll: condominium villas and names with an apostrophe', async () => {
  const roll = async fields => {
    const row = { STRAP, PARCEL_NUMBER: LOCAL, VISIBLE_YN: 'Y', STATUS: '', PARCEL_TYPE: 'Condo', PROPERTY_USE: '0430 Condominium', LEGAL: 'SAMPLE CONDO UNIT 5',
      STR_NUM: '100', STR_NUM_SFX: '', STR_PFX: '', STR_NAME: 'SAMPLE', STR_SFX: 'AVE', STR_SFX_DIR: '', STR_UNIT: '', STR_CITY: 'CLEARWATER', STR_ZIP: '33755',
      SITE_CITYZIP: 'CLEARWATER, FL 33755', TOTAL_GROSS_SQFT: '900', ROLL_YEAR: '2025', CNTY_ASD_VALUE: '1000', ...fields }
    row.SITE_ADDRESS = [row.STR_NUM, row.STR_NAME, row.STR_SFX, row.STR_UNIT].filter(Boolean).join(' ')
    return found(await runHandler('FL/Pinellas/transforms/roll_property', { property: { body: row,
      request: { method: 'POST', url: 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile', body: 'hdn_tbl_name=RP_PROPERTY_INFO&hdn_ftype=csv' },
      provenance: { member: 'RP_PROPERTY_INFO.csv', source_id: 'catalog' } } },
    { captures: { request_identifier: STRAP }, parcel: { parcel_identifier: STRAP } }))
  }
  assert.deepEqual(await roll({}), ['100', 'SAMPLE', null, 'Building', undefined])
  assert.deepEqual(await roll({ STR_UNIT: '# 5' }), ['100', 'SAMPLE', '5', 'Unit', 'Condominium'])
  assert.deepEqual(await roll({ TOTAL_GROSS_SQFT: '' }), ['100', 'SAMPLE', null, 'Unit', 'Condominium'])
  assert.deepEqual(await roll({ STR_NAME: 'SAMPLE AVE 5B', STR_SFX: '' }), ['100', 'SAMPLE AVE 5B', null, 'Unit', 'Condominium'])
  assert.deepEqual(await roll({ STR_NAME: "SAMPLE'S HOLLOW" }), ['100', "SAMPLE'S HOLLOW", null, 'Building', undefined])
  assert.equal(await roll({ STR_NAME: 'S SAMPLE' }), 'INVALID_PROPERTY_SITUS')
})
