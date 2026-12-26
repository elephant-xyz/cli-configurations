import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const ID = '012345000000010010'
const query = layer => ({ method: 'GET', url: 'https://map.polkflpa.gov/proxy.ashx', multiValueQueryString: {
  ['https://gissrvr/arcgis/rest/services/WebSite/WebSiteQueryNew/MapServer/' + layer + '/query?f']: ['json'],
  where: ["PARCELID='" + ID + "'"], outFields: ['*'],
} })
const day = date => Date.parse(date)
const deed = { PARCEL_ID: ID, TRNS_DSCR: 'WARRANTY DEED', PRICE: 1000, SALEDT: day('2020-01-02') }

function parcel(transform, fields, sales = [deed]) {
  return runHandler('FL/Polk/transforms/' + transform, {
    parcel: { request: query(0), body: { features: [{ attributes: {
      PARCELID: ID, PROP_LOCATION: '100 SAMPLE OAK RD  LAKELAND 33801', DOR_USECD: '0000 (Vacant)',
      VLS_FRMTXRLL: '2026 Final', ASSESSVAL: 5, TOT_BLD_VAL: 0, ...fields,
    } }] } },
    sales: { request: query(3), body: { features: sales.map(attributes => ({ attributes })) } },
  }, { captures: { request_identifier: ID, assembly: { dataset: 'parcel_history', assembler: 'group_parcels', record_key: ID } } })
}

for (const transform of ['county_bulk', 'tax_bulk', 'sales_history_bulk']) {
  test('Polk ' + transform + ': a street without a house number', async () => {
    for (const [line, name, suffix, post] of [
      ['SAMPLE OAK RD N', 'SAMPLE OAK', 'Rd', 'N'], ['HWY 60 E', 'HWY 60', null, 'E'], ['COUNTY ROAD 540A', 'COUNTY ROAD 540A', null, null],
      ['5TH ST', '5TH', 'St', null], ['AVENUE S NW', 'AVENUE S', null, 'NW'], ['E ST', 'E', 'St', null],
    ]) {
      const { files } = await parcel(transform, { PROP_LOCATION: line + '  FORT MEADE 33841', TOT_BLD_VAL: 5 })
      assert.equal(files?.property.property_type, 'LandParcel', line)
      assert.equal(files.address.street_number, null)
      assert.deepEqual([files.address.street_name, files.address.street_suffix_type, files.address.street_post_directional_text], [name, suffix, post])
    }
    assert.equal((await parcel(transform, { PROP_LOCATION: 'SAMPLE OAK RD LOT 5  FORT MEADE 33841' })).files.address.unit_identifier, '5')
  })

  test('Polk ' + transform + ': without a clear street only the city and ZIP are written', async () => {
    for (const [line, city_name = 'FORT MEADE', postal_code = '33841'] of [
      ...['SAMPLE OAK', 'AVENUE', 'I 4 AND SR 33', '0 SAMPLE OAK RD', '100-110SAMPLE RD', 'LOT5 SAMPLE RD', 'N 0 SAMPLE RD', 'N OF LAKE SAMPLE RD',
        'OFF SAMPLE RD', 'SAMPLE OAK RD & ELM RD', 'SAMPLE OAK RD AND ELM RD', 'UNKNOWN RD', 'US HWY', '100 SAMPLE ST E A', '100 SAMPLE ST NE 1-4',
        '100 HWY 27 LN 38', '100 S S B SAMPLE RD', '100 COUNTY RD 5 E A', '100 E', '100 OAK ST N & ELM RD', '100 CO RD 123', '100 ST RD 60', '100 SAMPLE RD 17/92',
      ].map(street => [street + '  FORT MEADE 33841']),
      [' FROSTPROOF 33843', 'FROSTPROOF', '33843'],
      ['100 SAMPLE OAK RD  WINTER  HAVEN 33880', null, '33880'], ['100 SAMPLE OAK RD LAKELAND 33801', null, '33801'],
    ]) assert.deepEqual((await parcel(transform, { PROP_LOCATION: line })).files?.address, {
      county_name: 'Polk', state_code: 'FL', country_code: 'US', city_name, postal_code, plus_four_postal_code: null,
      street_number: null, street_pre_directional_text: null, street_post_directional_text: null,
      street_name: null, street_suffix_type: null, unit_identifier: null, route_number: null,
    }, line)
    const at = async line => {
      const { files } = await parcel(transform, { PROP_LOCATION: line })
      return [files?.address.street_name, files?.address.city_name, files?.address.postal_code]
    }
    assert.deepEqual(await at('100 SAMPLE RD  LAKELAND'), ['SAMPLE', 'LAKELAND', null])
    assert.deepEqual(await at('100 SAMPLE RD  '), ['SAMPLE', null, null])
    assert.deepEqual(await at('100 SAMPLE RD  Unit A'), ['SAMPLE', null, null])
    assert.deepEqual(await at('100 SAMPLE RD  BLDG A UNIT B LAKELAND 33801'), [null, 'LAKELAND', '33801'])
    assert.deepEqual(await at('100 SAMPLE RD  Unit A 33801'), ['SAMPLE', null, '33801'])
    assert.deepEqual(await at('100 SAMPLE RD  33801'), ['SAMPLE', null, '33801'])
    // The number of a unit is not a ZIP.
    for (const line of [' ', '100 SAMPLE RD UNIT 33801', '100 SAMPLE RD Unit 33801', '100 SAMPLE RD UNIT A-33801 ', ' UNIT SAMPLE RD']) assert.equal((await parcel(transform, { PROP_LOCATION: line })).reason, 'NO_LOCAL_ADDRESS')
  })

  test('Polk ' + transform + ': the address forms of the roll', async () => {
    for (const [line, number, pre, name, suffix, post, unit, building = 5] of [
      ['100 SAMPLE RD 263', '100', null, 'SAMPLE', 'Rd', null, '263'], ['100 NW 21ST ST 68', '100', 'NW', '21ST', 'St', null, '68'],
      ['100 SAMPLE DR E J9', '100', null, 'SAMPLE', 'Dr', 'E', 'J9'], ['100 SAMPLE OAK DR NW 2C', '100', null, 'SAMPLE OAK', 'Dr', 'NW', '2C'],
      ['100 SAMPLE RD E-6', '100', null, 'SAMPLE', 'Rd', null, 'E-6'], ['100 OLD ROAD 9 APT 9', '100', null, 'OLD ROAD 9', null, null, '9'],
      ['100 OLD STATE ROAD 9', '100', null, 'OLD STATE ROAD 9', null, null, null], ["100 SAMPLE'S MNR", '100', null, "SAMPLE'S MNR", null, null, null],
      ['100 R E SAMPLE RD', '100', null, 'R E SAMPLE', 'Rd', null, null], ['100 1/2 SAMPLE ST E', '100 1/2', null, 'SAMPLE', 'St', 'E', null],
      ['100 SAMPLE NE', '100', null, 'SAMPLE', null, 'NE', null], ['100 AVENUE E SW', '100', null, 'AVENUE E', null, 'SW', null],
      ['100 AVENUE E', '100', null, 'AVENUE E', null, null, null], ['100 E ST', '100', null, 'E', 'St', null, null], ["100 SAMPLE'S AVE", '100', null, "SAMPLE'S", 'Ave', null, null],
      ['100 SAMPLE ST S C & D', '100', null, 'SAMPLE', 'St', 'S', 'C & D'], ['100 SAMPLE CT 3485/6', '100', null, 'SAMPLE', 'Ct', null, '3485/6'],
      ['100 SAMPLE DR A/B', '100', null, 'SAMPLE', 'Dr', null, 'A/B'], ['100 SAMPLE ST 1,2,3', '100', null, 'SAMPLE', 'St', null, '1,2,3'], ['100 US HIGHWAY 17/92 N', '100', null, 'US HIGHWAY 17/92', null, 'N', null],
      ['100 6TH TER E WAHNETA', '100', null, '6TH', 'Ter', 'E', null], ['100 AVENUE A W WAHNETA', '100', null, 'AVENUE A', null, 'W', null],
      ['AVENUE K SE', null, null, 'AVENUE K', null, 'SE', null, 0], ['AVE T NE', null, null, 'AVE T', null, 'NE', null, 0],
      ['INTERSTATE 4 W', null, null, 'INTERSTATE 4', null, 'W', null, 0], ['I 4 W', null, null, 'I 4', null, 'W', null, 0],
      ['U S HIGHWAY 27', null, null, 'U S HIGHWAY 27', null, null, null, 0], ['US HIGHWAY 17 92 W', null, null, 'US HIGHWAY 17 92', null, 'W', null, 0],
      ['SAMPLE CUT OFF RD', null, null, 'SAMPLE CUT OFF', 'Rd', null, null, 0], ['HWY27', null, null, 'HWY27', null, null, null, 0],
      ['I-4 W', null, null, 'I-4', null, 'W', null, 0], ['US HIGHWAY 557 A', null, null, 'US HIGHWAY 557 A', null, null, null, 0],
      ['SR 557-A', null, null, 'SR 557-A', null, null, null, 0], ['OLD HWY 37 S', null, null, 'OLD HWY 37', null, 'S', null, 0],
    ]) {
      const { files } = await parcel(transform, { PROP_LOCATION: line + '  WINTER HAVEN 33880', TOT_BLD_VAL: building })
      const at = files?.address ?? {}
      assert.deepEqual([at.street_number, at.street_pre_directional_text, at.street_name, at.street_suffix_type, at.street_post_directional_text, at.unit_identifier],
        [number, pre, name, suffix, post, unit], line)
    }
    assert.equal((await parcel(transform, { PROP_LOCATION: '100 SAMPLE EAST  LAKELAND 33801' })).files.address.street_name, 'SAMPLE EAST')
  })

  test('Polk ' + transform + ': reads ZIP+4', async () => {
    const { files } = await parcel(transform, { PROP_LOCATION: '100 SAMPLE OAK RD  LAKE WALES 33898-1234', TOT_BLD_VAL: 5 })
    assert.deepEqual([files.address.postal_code, files.address.plus_four_postal_code], ['33898', '1234'])
  })
}

test('Polk sales_history_bulk: leaves out an older row without a transfer type', async () => {
  const untyped = SALEDT => ({ ...deed, TRNS_DSCR: null, PRICE: 100, SALEDT })
  const { files } = await parcel('sales_history_bulk', {}, [untyped(day('1965-03-01')), deed])
  assert.equal(files.sales_history.ownership_transfer_date, '2020-01-02')
  assert.equal(files.sales_history_2, undefined)
  for (const rows of [[untyped(deed.SALEDT), deed], [untyped(day('2021-01-01')), deed], [untyped(null), deed], [untyped(day('1965-03-01'))]])
    assert.equal((await parcel('sales_history_bulk', {}, rows)).reason, 'MISSING_TRANSFER_TYPE')
})

test('Polk sales_history_bulk: several deeds on the latest day', async () => {
  const at = (PRICE, TRNS_DSCR = 'WARRANTY DEED', date = '2020-01-02') => ({ ...deed, PRICE, TRNS_DSCR, SALEDT: day(date) })
  const old = at(500, 'WARRANTY DEED', '1999-05-06')
  // the same date and price make one record; a nominal price of up to 100 is not the sale
  const same = (await parcel('sales_history_bulk', {}, [at(1000), at(1000, 'CORRECTIVE DEED'), old])).files
  assert.equal(same?.sales_history.purchase_price_amount, 1000)
  assert.equal(same.sales_history_2.ownership_transfer_date, '1999-05-06')
  assert.equal(same.sales_history_3, undefined)
  const nominal = (await parcel('sales_history_bulk', {}, [at(100, 'QUIT CLAIM'), at(1000), old])).files
  assert.deepEqual([nominal?.sales_history, nominal?.sales_history_2, nominal?.sales_history_3].map(s => s?.purchase_price_amount), [1000, 100, 500])
  for (const rows of [[at(1000), at(2000)], [at(100), at(1000), at(2000)]])
    assert.equal((await parcel('sales_history_bulk', {}, rows)).reason, 'AMBIGUOUS_LATEST_DEED')
})

test('Polk permit: the units and half numbers of the Lakeland list', async () => {
  const id = '00000000-0000-0000-0000-000000000001'
  const permit = (SITE_ADDR, place) => {
    const row = {
      GLOBALID: id, TYPE: 'Permit', PERMIT_NO: 'BLD20-00001', ISSUED: Date.UTC(2020, 5, 11, 12), PERMITORPROJECTTYPE: 'ROOF', APPLIED: null,
      APPROVED: null, JOBVALUE: 1, SITE_ADDR, SITE_CITY: 'Lakeland', SITE_STATE: 'FL', SITE_ZIP: '33801', ...place,
    }
    return runHandler('FL/Polk/transforms/permit', { permit: {
      request: {
        method: 'GET', url: 'https://services1.arcgis.com/mcbQY5xNGGGM1vBX/arcgis/rest/services/IMS_Projects_Permits/FeatureServer/6/query',
        multiValueQueryString: { f: ['json'], where: ["TYPE = 'Permit' AND GLOBALID = '" + id + "'"], returnGeometry: ['false'], outFields: [Object.keys(row).join()] },
      },
      body: { features: [{ attributes: row }] },
    } }, { captures: { request_identifier: id } })
  }
  for (const [line, number, name, suffix, post, unit] of [
    ['100 SAMPLE OAK RD # H-       4', '100', 'SAMPLE OAK', 'Rd', null, 'H-4'], ['100 SAMPLE AVE S # B      992', '100', 'SAMPLE', 'Ave', 'S', 'B 992'],
    ['100 SAMPLE AVE # 8 VCTRY', '100', 'SAMPLE', 'Ave', null, '8 VCTRY'], ['100 SAMPLE AVE APT 5', '100', 'SAMPLE', 'Ave', null, '5'],
    ['100 1/2 SAMPLE ST W', '100 1/2', 'SAMPLE', 'St', 'W', null], ['100 SAMPLE  N', '100', 'SAMPLE', null, 'N', null],
    ['100 E ST', '100', 'E', 'St', null, null], ['SAMPLE OAK', null, null, null, null, null], ['100 AVENUE N SW', '100', 'AVENUE N', null, 'SW', null],
    ['SAMPLE RD', null, 'SAMPLE', 'Rd', null, null], ['AVENUE N SW', null, 'AVENUE N', null, 'SW', null], ['US HWY 98 N', null, 'US HWY 98', null, 'N', null], ['100 SAMPLE- RD', '100', 'SAMPLE-', 'Rd', null, null], ['100 UNKNOWN RD', null, null, null, null, null],
  ]) {
    const at = (await permit(line)).files?.address ?? {}
    assert.deepEqual([at.street_number, at.street_name, at.street_suffix_type, at.street_post_directional_text, at.unit_identifier, at.city_name, at.postal_code],
      [number, name, suffix, post, unit, 'LAKELAND', '33801'], line)
  }
  assert.equal((await permit('100 SAMPLE RD', { SITE_CITY: ' ', SITE_ZIP: '' })).files.address.street_name, 'SAMPLE')
  assert.equal((await permit('100 SAMPLE RD', { SITE_CITY: null, SITE_STATE: null, SITE_ZIP: null })).files.address.street_name, 'SAMPLE')
  assert.equal((await permit('100 SAMPLE RD', { SITE_ZIP: 33801 })).files.address.postal_code, '33801')
  assert.equal((await permit('100 SAMPLE RD', { SITE_STATE: 12 })).files?.address.street_name ?? null, null)
  for (const SITE_STATE of ['', ' ', 'fl'])
    assert.equal((await permit('100 SAMPLE RD', { SITE_STATE })).files.address.street_name, 'SAMPLE')
  assert.equal((await permit(null)).files.address.city_name, 'LAKELAND')
  for (const place of [{ SITE_CITY: ' ', SITE_ZIP: '' }, { SITE_STATE: 'GA' }])
    assert.equal((await permit(' ', place)).reason, 'NO_LOCAL_ADDRESS')
})
