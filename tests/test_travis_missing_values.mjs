// All parcels, permits, addresses and amounts here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runHandler } from './run_handler.mjs'

const line = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]
  .map(v => v ?? '-').join('|')

const certified = 'https://traviscad.org/wp-content/largefiles/2026%20Certified%20Appraisal%20Export%20Supp%200_07182026.zip'
const roll = (transform, row) => runHandler('TX/Travis/transforms/' + transform, {
  certified: {
    request: { method: 'GET', url: certified },
    body: {
      prop_id: '000000000001', prop_type_cd: 'R', prop_val_yr: '02026', sup_num: '000000000000',
      situs_num: '12', situs_street_prefx: '', situs_street: 'MAPLE', situs_street_suffix: 'DR', situs_unit: '', situs_city: '', situs_zip: '78701',
      legal_desc: 'LOT 1 BLK A MAPLE HILL', legal_desc2: '', legal_acreage: '0000000000002500', block: 'A', tract_or_lot: '1',
      land_hstd_val: '000000000010000', land_non_hstd_val: '000000000000000', imprv_hstd_val: '000000000020000', imprv_non_hstd_val: '000000000000000',
      appraised_val: '000000000030000', market_value: '00000000030000', ...row,
    },
    provenance: { source_id: 'certified_2026', member: 'PROP.TXT', selector: 'prop_id=1', lines: [7] },
  },
}, { parcel: { parcel_identifier: '1' }, captures: { request_identifier: '1' } })

for (const transform of ['county_roll', 'tax_roll']) {
  test(transform + ': an unusual or missing situs value keeps the parcel', async () => {
    for (const [row, expected, type = 'LandParcel'] of [
      [{}, '12|-|MAPLE|Dr|-|-'],
      [{ situs_num: '0' }, '-|-|MAPLE|Dr|-|-'],
      [{ situs_num: '', situs_street: '', situs_street_suffix: '' }, '-|-|-|-|-|-'],
      [{ situs_num: '', situs_street: 'VIA MAPLE', situs_street_suffix: '' }, '-|-|VIA MAPLE|-|-|-'],
      [{ situs_num: '', situs_street_prefx: 'E', situs_street: 'MAPLE PKWY', situs_street_suffix: '' }, '-|E|MAPLE|Pkwy|-|-'],
      [{ situs_num: '', situs_street: '', situs_street_suffix: 'MAPLE', situs_unit: 'CV' }, '-|-|-|-|-|-'],
      // A condominium whose street number is not known.
      [{ situs_num: '', situs_unit: '14', legal_desc: 'UNT 14 MAPLE CONDOMINIUMS' }, '-|-|MAPLE|Dr|-|14', 'Unit'],
      [{ situs_unit: '0' }, '12|-|MAPLE|Dr|-|-'],
      [{ situs_unit: '1&2' }, '12|-|MAPLE|Dr|-|1&2', 'Unit'],
      [{ situs_num: '1123 3/4' }, '1123 3/4|-|MAPLE|Dr|-|-'],
      [{ situs_num: '12, 14' }, '12, 14|-|MAPLE|Dr|-|-'],
      [{ situs_num: '(HOA - STREET)' }, '-|-|MAPLE|Dr|-|-'],
      [{ situs_street: 'SPACE', situs_street_suffix: 'LN' }, '12|-|SPACE|Ln|-|-'],
      [{ situs_street_prefx: 'N', situs_street: 'INTERSTATE HY 999 BLDG B', situs_street_suffix: '' }, '12|N|INTERSTATE HY 999|-|-|-'],
      // State Highway 999, not South H 999.
      [{ situs_street: 'S H 999', situs_street_suffix: '' }, '12|-|S H 999|-|-|-'],
      [{ situs_street_prefx: 'N', situs_street: 'S H 999', situs_street_suffix: '' }, '12|N|S H 999|-|-|-'],
      ...['F M 999', 'R M 999', 'U S 999', 'I H 999', 'C R 999'].map((name) => [{ situs_street: name, situs_street_suffix: '' }, `12|-|${name}|-|-|-`]),
      // The column of the street type can hold the direction.
      [{ situs_street: 'STATE HY 999', situs_street_suffix: 'N' }, '12|-|STATE HY 999|-|N|-'],
    ]) {
      const { files, reason } = await roll(transform, row)
      assert.ok(files, JSON.stringify(row) + ': ' + reason)
      assert.equal(line(files.normalized_address), expected)
      assert.equal(files.property.property_type, type)
    }
  })
  test(transform + ': an unusable city or ZIP stays empty', async () => {
    const { files } = await roll(transform, { situs_city: '78701', situs_zip: '787012' })
    assert.deepEqual([files.normalized_address.city_name, files.normalized_address.postal_code], [null, null])
  })
  test(transform + ': unclear amounts are left out', async () => {
    const written = async row => {
      const { tax_2026: t } = (await roll(transform, row)).files
      return [t.property_land_amount, t.property_building_amount, t.property_market_value_amount, t.property_assessed_value_amount]
    }
    assert.deepEqual(await written({}), [10000, 20000, 30000, 30000])
    assert.deepEqual(await written({ market_value: '00000000029999' }), [null, 20000, 29999, 30000])
    assert.deepEqual(await written({ appraised_val: '', imprv_hstd_val: '' }), [null, null, 30000, null])
    // Without one part of the land the sum is not known, and the market value alone does not prove it.
    assert.deepEqual(await written({ land_non_hstd_val: '' }), [null, 20000, 30000, 30000])
    // Every column has a fixed width. A shorter value is cut off.
    assert.deepEqual(await written({ imprv_hstd_val: '20000', market_value: '30000' }), [null, null, null, 30000])
  })
  if (transform === 'county_roll') test('the acreage has four implied decimals, or is not known', async () => {
    assert.equal((await roll(transform, {})).files.lot.lot_size_acre, 0.25)
    for (const legal_acreage of ['1.2500', '2500', '']) {
      const { files } = await roll(transform, { legal_acreage })
      assert.ok(files.property)
      assert.equal(files.lot, undefined)
    }
  })
  test(transform + ': an at sign in a legal description is no email address', async () => {
    const legal = 'LOT 71 BLK F MAPLES PHS 1 @ OAK FALLS II THE'
    assert.equal((await roll(transform, { legal_desc: legal })).files.property.property_legal_description_text, legal)
    assert.equal((await roll(transform, { legal_desc: 'JANE@EXAMPLE.COM' })).kind, 'reject')
  })
  test(transform + ': the row of another parcel is refused', async () => {
    assert.equal((await roll(transform, { prop_id: '000000000002' })).kind, 'reject')
  })
}

const columns = ['project_id', 'permit_number', 'issue_date', 'tcad_id', 'permittype', 'permit_type_desc',
  'original_address1', 'original_city', 'original_state', 'original_zip', 'permit_location',
  'applieddate', 'completed_date', 'status_current', 'work_class', 'permit_class',
  'permit_class_mapped', 'certificate_of_occupancy', 'description', 'legal_description',
  'housing_units', 'number_of_floors', 'total_new_add_sqft', 'contractor_trade', 'contractor_company_name', 'link']
const permit = (address, location = address, more = {}) => {
  const key = { project_id: '1', permit_number: '2024-000001 EP', issue_date: '2024-03-04T00:00:00.000' }
  return runHandler('TX/Travis/transforms/property_improvement_data', {
    permit: {
      request: { method: 'GET', url: 'https://data.austintexas.gov/resource/3syk-w9eu.json',
        multiValueQueryString: { $select: [columns.join(',')], ...Object.fromEntries(Object.entries(key).map(([k, v]) => [k, [v]])) } },
      body: [{ ...key, tcad_id: '0100000001', permittype: 'EP', original_address1: address, permit_location: location,
        original_city: 'AUSTIN', original_state: 'TX', original_zip: '78701', ...more }],
    },
  })
}

test('permits: the address column counts, not the location typed by hand', async () => {
  for (const [address, location, expected] of [
    ['12 MAPLE DR BLDG 4 UNIT 12', undefined, '12|-|MAPLE|Dr|-|BLDG 4 UNIT 12'],
    ['12 MAPLE DR UNIT 3', '12 MAPLE DR UNIT 4', '12|-|MAPLE|Dr|-|-'],
    ['12 MAPPLE WAY', '12 MAPLE WAY', '12|-|MAPPLE|Way|-|-'],
    ['12 MAPLE CV BLDG B', '12 MAPLE COVE Bldg B', '12|-|MAPLE|Cv|-|BLDG B'],
    ['12 MAPLE DR UNIT 3', '40 OAK ST', '12|-|MAPLE|Dr|-|-'],
    ['1204 SPACE LN', undefined, '1204|-|SPACE|Ln|-|-'],
    ['12 S 1ST ST UNIT FW 200', undefined, '12|S|1ST|St|-|FW 200'],
    ['12 MAPLE AVE UNIT 12TH FLOOR', undefined, '12|-|MAPLE|Ave|-|12TH FLOOR'],
    ['12 MAPLE RD BLDG R2 UNIT 28&31', undefined, '12|-|MAPLE|Rd|-|BLDG R2 UNIT 28&31'],
    ['12 MAPLE RD BLDG FINE_ARTS', undefined, '12|-|MAPLE|Rd|-|BLDG FINE_ARTS'],
    ['12 MAPLE HWY NB UNIT 0', undefined, '12|-|MAPLE HWY NB|-|-|-'],
    ['12 S H 999', undefined, '12|-|S H 999|-|-|-'],
    ['MAPLE RD', undefined, '-|-|MAPLE|Rd|-|-'],
    ['100 1/2 MAPLE DR', undefined, '100 1/2|-|MAPLE|Dr|-|-'],
    ['100 7/8 MAPLE DR UNIT 2', '100 7/8 MAPLE DRIVE UNIT 2', '100 7/8|-|MAPLE|Dr|-|2'],
  ]) {
    const { files, reason } = await permit(address, location)
    assert.ok(files, address + ': ' + reason)
    assert.equal(line(files.normalized_address), expected, address)
  }
})
test('permits: an unreadable date is left out, another permit is refused', async () => {
  const { files } = await permit('12 MAPLE DR', undefined, { completed_date: '2024-02-31T00:00:00.000' })
  assert.deepEqual([files.property_improvement.permit_issue_date, files.property_improvement.permit_close_date], ['2024-03-04', null])
  assert.equal((await permit('12 MAPLE DR', undefined, { project_id: '2' })).kind, 'reject')
  assert.ok((await permit('12 MAPLE DR', undefined, { legal_description: 'LOT 4A MAPLE-MART@ OAK PK SUBD' })).files)
  assert.equal((await permit('12 MAPLE DR', undefined, { legal_description: 'jane@example.com' })).kind, 'reject')
})

test('a parcel whose deed list has no conveyance keeps its County record', async () => {
  const api = 'https://prod-container.trueprodigyapi.com/public/property/'
  const roll = {
    pid: 7, geoID: '1', pYear: '2026', active: 'Yes', valueReady: 1, webSuppression: 0, confidential: 0, propType: 'R', primarySitus: 1,
    streetNum: '100', streetName: 'MAPLE', streetSuffix: 'LN', streetPrimary: '100 MAPLE LN', state: 'TX', zip: '78701', fullSitus: '100 MAPLE LN, TX, 78701',
    name: 'DOE JOHN', deedDt: '1980-05-13 00:00:00', landValue: 10, improvementValue: 20, appraisedValue: 30, marketValue: 30,
  }
  const { files, reason } = await runHandler('TX/Travis/transforms/county_prod_container', {
    roll: { request: { method: 'POST', url: api + 'search', json: { pid: { operator: '=', value: '7' } } }, body: { results: [roll], totalProperty: { propertyCount: 1 } } },
    deeds: { request: { method: 'GET', url: api + '7/deeds' }, body: { results: [{ deedID: 1, deedType: 'MS', deedDescription: 'MISCELLANEOUS', deedDt: roll.deedDt }] } },
  })
  assert.ok(files, reason)
  assert.equal(files.property.parcel_identifier, '7')
  assert.equal(files.sales_history_0, undefined)
})
