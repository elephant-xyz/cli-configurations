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
  test('Pinellas ' + transform + ': clear streets of further types and half house numbers', () => {
    const read = fields => {
      const { files, reason } = run(transform, group, fields)
      const a = files?.normalized_address
      return reason ?? [a.street_number, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]
    }
    for (const [situs, expected] of [
      ['SAMPLE PT', [null, 'SAMPLE', 'Pt', null, null]], ['105TH SQ', [null, '105TH', 'Sq', null, null]], ['SAMPLE OAK CSWY N', [null, 'SAMPLE OAK', 'Cswy', 'N', null]],
      ['CLEARWATER-LARGO RD', [null, 'CLEARWATER-LARGO', 'Rd', null, null]], ['GULF TO BAY BLVD', [null, 'GULF TO BAY', 'Blvd', null, null]],
      ['100 1/2 SAMPLE AVE N', ['100 1/2', 'SAMPLE', 'Ave', 'N', null]], ['100 1/2 SAMPLE AVE # 5', ['100 1/2', 'SAMPLE', 'Ave', null, '5']],
      ['100 SAMPLE PT', ['100', 'SAMPLE PT', null, null, null]],
    ]) assert.deepEqual(read({ situs }), expected, situs)
    for (const fields of [{ situs: 'SAMPLE PT', buildings: 1 }, { situs: 'SAMPLE PT', use: '9546 Marina Condo - Wet Slip (Individually Owned)' }, { situs: 'SAMPLE PT # 5' }, { situs: 'SAMPLE PASS' }, { situs: 'THE SAMPLE' },
      { situs: 'SAMPLE-OAK RD' }, { situs: 'SAMPLE TO OAK BLVD' }, { situs: 'SAMPLE SIDE PT' }, { situs: '1/2 SAMPLE AVE' }, { situs: '100 1/3 SAMPLE AVE' }, { situs: '100 SAMPLE AVE # 1/2' }, { situs: '100 SAMPLE AVE # 11/21' }])
      assert.equal(read(fields), 'INVALID_PROPERTY_SITUS', JSON.stringify(fields))
  })
  test('Pinellas ' + transform + ': a condominium villa with its own house number has no unit', () => {
    const villa = { situs: '100 SAMPLE OAK AVE', use: '0430 Condominium', buildings: 1 }
    assert.deepEqual(found(run(transform, group, villa)), ['100', 'SAMPLE OAK', null, 'Building', undefined])
    assert.deepEqual(found(run(transform, group, { ...villa, situs: '100 SAMPLE OAK AVE # 5' })), ['100', 'SAMPLE OAK', '5', 'Unit', 'Condominium'])
    assert.deepEqual(found(run(transform, group, { ...villa, situs: '100 SAMPLE GRN' })), ['100', 'SAMPLE GRN', null, 'Building', undefined])
    assert.deepEqual(found(run(transform, group, { ...villa, situs: "100 SAMPLE'S CT" })), ['100', 'SAMPLES', null, 'Building', undefined])
    for (const fields of [{ buildings: 0 }, { situs: '100 SAMPLE REAR' }, { situs: '100 SAMPLE AVE WEST' }, { situs: '100 SAMPLE OAK AVE UNIT 5' }, { situs: '100 SAMPLE OAK AVE UNIT5' }, { situs: '100 SAMPLE OAK AVE APARTMENT 5' }, { situs: '100 SAMPLE OAK AVE 5B' }, { situs: '100 A SAMPLE OAK AVE' }, { situs: '100 - 102 SAMPLE OAK AVE' }, { situs: '100 TO 102 SAMPLE OAK AVE' }])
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
  assert.equal(await roll({ TOTAL_GROSS_SQFT: '' }), 'MISSING_CONDO_UNIT')
  assert.equal(await roll({ STR_NAME: 'SAMPLE AVE 5B', STR_SFX: '' }), 'MISSING_CONDO_UNIT')
  assert.deepEqual(await roll({ STR_NAME: 'SAMPLE WYNDE', STR_SFX: '' }), ['100', 'SAMPLE WYNDE', null, 'Building', undefined])
  for (const STR_NAME of ['SAMPLE HIGHWAY 7', 'SAMPLE REAR', 'SAMPLE AVE WEST']) assert.equal(await roll({ STR_NAME, STR_SFX: '' }), 'MISSING_CONDO_UNIT', STR_NAME)
  const common = { PROPERTY_USE: '0904 Condo Common Area Assn Own - open/green space', LEGAL: 'SAMPLE CONDO COMMON ELEMENTS' }
  assert.deepEqual(await roll({ ...common, TOTAL_GROSS_SQFT: '' }), ['100', 'SAMPLE', null, 'LandParcel', undefined])
  assert.deepEqual(await roll({ ...common, STR_NAME: 'SAMPLE HIGHWAY 7', STR_SFX: '' }), ['100', 'SAMPLE HIGHWAY 7', null, 'Building', undefined])
  assert.deepEqual(await roll({ STR_NAME: "SAMPLE'S" }), ['100', 'SAMPLES', null, 'Building', undefined])
  assert.deepEqual(await roll({ STR_NAME: "SAMPLE'S HOLLOW" }), ['100', "SAMPLE'S HOLLOW", null, 'Building', undefined])
  assert.equal(await roll({ STR_NAME: 'S SAMPLE' }), 'INVALID_PROPERTY_SITUS')
  const highway = { PARCEL_TYPE: 'Commercial', PROPERTY_USE: '1120 Store', STR_NAME: 'SAMPLE HIGHWAY 7' }
  assert.deepEqual(await roll({ ...highway, STR_SFX: 'N' }), ['100', 'SAMPLE HIGHWAY 7', null, 'Building', undefined])
  assert.equal(await roll({ ...highway, STR_SFX: 'NORTH' }), 'INVALID_PROPERTY_SITUS')
  assert.deepEqual(await roll({ ...highway, STR_NAME: 'US HIGHWAY 7 N', STR_SFX: '' }), ['100', 'US HIGHWAY 7', null, 'Building', undefined])
  assert.deepEqual(await roll({ STR_ZIP: '33755-1234', SITE_CITYZIP: 'CLEARWATER, FL 33755-1234' }), ['100', 'SAMPLE', null, 'Building', undefined])
})

test('Pinellas catalog_permit: names with an apostrophe and a direction in the street type column', async () => {
  const post = table => ({ method: 'POST', url: 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile', body: 'hdn_tbl_name=' + table + '&hdn_ftype=csv' })
  const permit = async (fields, closed = '') => {
    const row = { STRAP, PARCEL_NUMBER: LOCAL, VISIBLE_YN: 'Y', STATUS: '', PARCEL_TYPE: 'Residential',
      STR_NUM: '100', STR_NUM_SFX: '', STR_PFX: '', STR_NAME: 'SAMPLE', STR_SFX: 'CT', STR_SFX_DIR: '', STR_UNIT: '', STR_CITY: 'CLEARWATER', STR_ZIP: '33755',
      ...fields }
    row.SITE_CITYZIP = row.STR_CITY + ', FL ' + row.STR_ZIP
    row.SITE_ADDRESS = [row.STR_NUM, row.STR_NAME, row.STR_SFX, row.STR_SFX_DIR, row.STR_UNIT].filter(Boolean).join(' ')
    return runHandler('FL/Pinellas/transforms/catalog_permit', {
      permit: { body: [STRAP, LOCAL, 'SAMPLE-1', '1', 'ROOF', '01', 'County', '2020-01-02 00:00:00', closed, '1', '2020'], request: post('RP_PERMITS'), provenance: { member: 'RP_PERMITS.csv', source_id: 'catalog' } },
      property: { body: row, request: post('RP_PROPERTY_INFO'), provenance: { member: 'RP_PROPERTY_INFO.csv', source_id: 'catalog' } },
      release: { body: { date: '2025-01-01' }, request: { method: 'GET', url: 'https://www.pcpao.gov/tools-data/data-downloads/raw-database-files' }, provenance: { source_id: 'permit_release' } }
    }, { captures: { request_identifier: 'SAMPLE-1' }, parcel: { parcel_identifier: STRAP } })
  }
  const address = async fields => {
    const { files, reason } = await permit(fields)
    const a = files?.normalized_address
    return a ? [a.street_name, a.street_suffix_type, a.street_post_directional_text] : reason
  }
  assert.deepEqual(await address({}), ['SAMPLE', 'Ct', null])
  assert.deepEqual(await address({ STR_NAME: "SAMPLE'S" }), ['SAMPLES', 'Ct', null])
  assert.deepEqual(await address({ STR_NAME: "SAMPLE'S RIDGE" }), ["SAMPLE'S RIDGE", 'Ct', null])
  assert.deepEqual(await address({ STR_NAME: 'SAMPLE HIGHWAY 7', STR_SFX: 'N' }), ['SAMPLE HIGHWAY 7', null, 'N'])
  assert.equal(await address({ STR_NAME: 'S SAMPLE' }), 'INVALID_PROPERTY_SITUS')
  assert.deepEqual(await address({ STR_NAME: 'US HIGHWAY 7 N', STR_SFX: '' }), ['US HIGHWAY 7', null, 'N'])
  assert.equal(await address({ STR_NAME: 'SAMPLE AVE N', STR_SFX: '' }), 'INVALID_PROPERTY_SITUS')
  // ZIP+4 and a written suite.
  const place = async fields => {
    const { files, reason } = await permit(fields)
    const a = files?.normalized_address
    return a ? [a.postal_code, a.plus_four_postal_code, a.unit_identifier] : reason
  }
  assert.deepEqual(await place({}), ['33755', null, null])
  assert.deepEqual(await place({ STR_ZIP: '33755-1234' }), ['33755', '1234', null])
  assert.deepEqual(await place({ STR_UNIT: 'STE. #5' }), ['33755', null, '5'])
  assert.deepEqual(await place({ STR_UNIT: 'STE 5' }), ['33755', null, 'STE 5'])
  for (const fields of [{ STR_ZIP: '33755--123' }, { STR_ZIP: '00000-1234' }, { STR_UNIT: 'BS# 5' }, { STR_UNIT: '# A & B' }]) assert.equal(await place(fields), 'INVALID_PROPERTY_SITUS', JSON.stringify(fields))
  // The zero date of a spreadsheet is an empty cell. Any other date before the issue date is a contradiction.
  const closing = async closed => { const { files, reason } = await permit({}, closed); return reason ?? files.property_improvement.permit_close_date }
  assert.equal(await closing(''), undefined)
  assert.equal(await closing('1899-12-30 00:00:00'), undefined)
  assert.equal(await closing('2020-02-03 00:00:00'), '2020-02-03')
  for (const closed of ['2019-12-31 00:00:00', '1899-12-31 00:00:00', '1960-01-02 00:00:00']) assert.equal(await closing(closed), 'INVALID_PERMIT_DATE', closed)
})
