import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'
import { runCli } from './run_cli.mjs'

const PARCEL = '123456780'
const run = (transform, fields) => runHandler('AZ/Pima/transforms/' + transform, { parcel: {
  request: { method: 'GET', url: 'https://gisdata.pima.gov/arcgis1/rest/services/GISOpenData/LandRecords/MapServer/12/query',
    multiValueQueryString: { where: ["PARCEL='" + PARCEL + "'"], outFields: ['*'], returnGeometry: ['true'], outSR: ['4326'], f: ['json'] } },
  body: { features: [{ attributes: {
    PARCEL, ADR_STATUS: 'ONE', ADDRESS_OL: '100 E SAMPLE OAK ST', LAT: 32, LON: -111, LEGAL1: 'SAMPLE ESTATES LOT 5 BLK 2', LEGAL2: null,
    LEGAL3: null, LEGAL4: null, LOT_R: '5', LOT: '00005', RECORDDATE: '20200102', SEQ_NUM_D: 20200020001, DOCKET: null, PAGE: null, ...fields,
  } }] },
} }, { captures: { request_identifier: PARCEL } })

for (const transform of ['property', 'sales']) {
  test('Pima ' + transform + ': a zero-padded or multi-lot legal text is no lot conflict', async () => {
    for (const [LEGAL1, subdivision, block] of [
      ['SAMPLE ESTATES LOT 5 BLK 2', 'SAMPLE ESTATES', '2'], ['SAMPLE ESTATES    LOT 0005 BLK 002', 'SAMPLE ESTATES', '002'],
      ["SAMPLE ESTATES LOT 5 & W30' LOT 4 BLK 2", null, null], ["SAMPLE ESTATES LOT 5& W30' LOT 4", null, null], ['SAMPLE RESUB OF LOTS 1 2 & 3 LOT 5 BLK 2', 'SAMPLE RESUB OF LOTS 1 2 & 3', '2'],
      ['SAMPLE ESTATES LOT 4 BLK 1 & LOT 005 BLK 2', null, null],
      ["SAMPLE ESTATES LOTS 4 5 & N7' LOT 6 BLK 2", null, null], ["SAMPLE ESTATES LOTS 5,6 & 7 & LOT 8", null, null], ["SAMPLE ESTATES W30' OF L 5 & E13' OF LOT 6 BLK 2", null, null],
      ["SAMPLE RESUB LOT 5 & S2.67' OF LOT 6", null, null], ["SAMPLE RESUB E42' LOT 5 & W2' LOT 4 BLK 2", null, null], ['SAMPLE CONDOMINIUM LOT 5 & UND .15 INT IN COMMON AREAS OLDER PLAT RESUB LOT 1 BLK 6', null, null],
      ["SAMPLE RESUB OF LOTS 13 14 & PT OF 12 BLK 2 AMENDED LOT 5 & W7' LOT 6", null, null], ["SAMPLE RESUB LOTS 4 5 & 6 BLK 6 LOT 5 & N1' LOT 6", null, null], ["SAMPLE RESUB OF BLKS 1 & 3 L 5 6 & W2 OF LOT 7 BLK 3", null, null],
    ]) {
      const { files } = await run(transform, { LEGAL1 })
      assert.deepEqual([files?.location.lot, files?.property.subdivision, files?.location.block], ['5', subdivision, block], LEGAL1)
    }
    const { files } = await run(transform, { LOT_R: '005', LEGAL1: 'SAMPLE ESTATES LOT 005 BLK 2' })
    assert.deepEqual([files.location.lot, files.location.block], ['005', '2'])
    for (const LEGAL1 of ['SAMPLE ESTATES LOT 6', 'SAMPLE RESUB OF LOTS 1 2 & 3 LOT 6', 'SAMPLE RESUB OF LOT 5 LOT 6', 'SAMPLE REPLAT OF LOT 5 LOT 6', 'SAMPLE SUBDIVISION OF LOT 5 LOT 6', 'SAMPLE ESTATES LOT 5 -A & LOT 4', 'SAMPLE ESTATES LOT 5-A & LOT 4',
      'SAMPLE RESUB OF LOTS 5 & 9 LOT 9', 'SAMPLE RESUB LOTS 4 5 & PTN LOT 3 BLK 2 AMENDED LOT 6', 'SAMPLE RESUB OF LOTS 4 & PTN LOT 5 BLK 2 LOT 6', 'SAMPLE RESUB LOT 5 BLK 2 LOT 6', "SAMPLE ESTATES 5' OF LOT 6",
      "SAMPLE ESTATES LOTS 4 & 5' OF LOT 6", 'SAMPLE ESTATES LOT 7 EXC LOT 5 & LOT 6', 'SAMPLE ESTATES UNIT 5 LOT 6', 'SAMPLE ESTATES LOT 55 & LOT 6', 'SAMPLE ESTATES BLK 5 LOT 6'])
      assert.equal((await run(transform, { LEGAL1 })).reason, 'CONFLICTING_LOTS', LEGAL1)
  })
}

for (const transform of ['property', 'sales']) {
  test('Pima ' + transform + ': PASS, LOOP and WAY may be part of a street name with its own suffix', async () => {
    for (const [ADDRESS_OL, name, suffix] of [
      ['100 W SAMPLE PASS BL', 'SAMPLE PASS', 'Blvd'], ['100 N SAMPLE OAK LOOP RD', 'SAMPLE OAK LOOP', 'Rd'], ['100 S SAMPLE WAY PL', 'SAMPLE WAY', 'Pl'],
      ['100 W SAMPLE PASS ESTATES CT', 'SAMPLE PASS ESTATES', 'Ct'], ['100 E SAMPLE PASS', 'SAMPLE', 'Pass'],
    ]) {
      const { files } = await run(transform, { ADDRESS_OL })
      assert.deepEqual([files?.normalized_address.street_name, files?.normalized_address.street_suffix_type], [name, suffix], ADDRESS_OL)
    }
    for (const ADDRESS_OL of ['100 W SAMPLE PASS ESTATES', '100 W SAMPLE ST OAK AV', '100 W SAMPLE RD PL', '100 W SAMPLE S ST'])
      assert.equal((await run(transform, { ADDRESS_OL })).reason, 'MISSING_OR_AMBIGUOUS_SITUS', ADDRESS_OL)
  })
}

test('Pima sales: older deeds are read with a short sequence or without one', async () => {
  for (const [fields, name] of [
    [{}, ', sequence 20200020001'], [{ RECORDDATE: '19920102', SEQ_NUM_D: 92000001 }, ', sequence 92000001'],
    [{ RECORDDATE: '19800102', SEQ_NUM_D: 0 }, ''], [{ RECORDDATE: '19800102', SEQ_NUM_D: 0, DOCKET: '12', PAGE: 3 }, ', docket 12, page 3'],
    [{ RECORDDATE: '19920102', SEQ_NUM_D: 92000001, DOCKET: '12', PAGE: 3 }, ', docket 12, page 3'],
  ]) {
    const { files } = await run('sales', fields)
    assert.equal(files?.file.name, 'Pima County Assessor ownership record' + name)
    assert.equal(files.sales_history.ownership_transfer_date, (fields.RECORDDATE ?? '20200102').replace(/(....)(..)(..)/, '$1-$2-$3'))
  }
  assert.equal((await run('sales', { RECORDDATE: '19930102', SEQ_NUM_D: 92000001 })).reason, 'DEED_YEAR_MISMATCH')
  for (const fields of [{ SEQ_NUM_D: 12345 }, { RECORDDATE: '19920102', SEQ_NUM_D: 92000000 }, { RECORDDATE: '20920102', SEQ_NUM_D: 92000001 }, { RECORDDATE: '20000102', SEQ_NUM_D: '00000000' }, { RECORDDATE: '19800102', SEQ_NUM_D: 0, DOCKET: '12' }])
    assert.equal((await run('sales', fields)).reason, 'INCOMPLETE_DEED', JSON.stringify(fields))
})

test('Pima sales: a dated transfer without a reference is published, a parcel without any transfer is skipped', async () => {
  for (const RECORDDATE of ['20200102', '20010102', '19920102'])
    for (const SEQ_NUM_D of [0, null]) {
      const { files } = await run('sales', { RECORDDATE, SEQ_NUM_D })
      assert.equal(files?.file.name, 'Pima County Assessor ownership record', RECORDDATE)
      assert.deepEqual(files.sales_history, { ownership_transfer_date: RECORDDATE.replace(/(....)(..)(..)/, '$1-$2-$3') })
    }
  for (const RECORDDATE of [null, ' '])
    for (const SEQ_NUM_D of [0, null])
      assert.deepEqual(await run('sales', { RECORDDATE, SEQ_NUM_D }), { kind: 'skip', reason: 'NO_QUALIFYING_SALE' })
  // A number without a date, half a reference, a date that cannot be and a missing column are no empty history.
  for (const fields of [{ RECORDDATE: null }, { RECORDDATE: null, SEQ_NUM_D: 92000001 }, { RECORDDATE: null, SEQ_NUM_D: 0, DOCKET: '12' },
    { RECORDDATE: null, SEQ_NUM_D: 0, PAGE: 3 }, { SEQ_NUM_D: 0, DOCKET: '12' }, { SEQ_NUM_D: null, PAGE: 3 }, { RECORDDATE: '20920102', SEQ_NUM_D: 0 },
    { RECORDDATE: '18920102', SEQ_NUM_D: 0 }, { SEQ_NUM_D: undefined }, { RECORDDATE: null, SEQ_NUM_D: undefined }, { RECORDDATE: undefined, SEQ_NUM_D: 0 }])
    assert.deepEqual(await run('sales', fields), { kind: 'reject', reason: 'INCOMPLETE_DEED' }, JSON.stringify(fields))
})

test('Pima: a property goes without a deed whose number and date are of different years', async () => {
  const { files, links } = await run('property', {})
  assert.deepEqual([files.sales_history.ownership_transfer_date, files.deed.instrument_number], ['2020-01-02', '20200020001'])
  for (const fields of [{ RECORDDATE: '19900102' }, { RECORDDATE: '20210102' }, { RECORDDATE: '19900102', DOCKET: '12', PAGE: 3 }]) {
    const other = await run('property', fields)
    assert.equal(other.files?.parcel.parcel_identifier, PARCEL, JSON.stringify(fields))
    assert.deepEqual([other.files.sales_history, other.files.deed], [undefined, undefined])
    assert.deepEqual(other.links, links.filter(link => !/sales_history|deed/.test(link)))
    assert.equal((await run('sales', fields)).reason, 'DEED_YEAR_MISMATCH')
  }
  assert.equal((await run('property', { RECORDDATE: '20201302' })).reason, 'INVALID_DEED_DATE')
})

test('Pima taxes: a legal text without a lot is published without one', () => {
  for (const [legal, lot] of [['SAMPLE ESTATES LOT 5', '5'], ['S100 FT OF W200 FT NW4 NE4 1 AC SEC 1-2-3', null]]) {
    const { files } = runCli('AZ/Pima/transforms/taxes', 'Tax', { inquiry: {
      request: { method: 'GET', url: 'https://www.to.pima.gov/propertyInquiry', multiValueQueryString: { stateCode: [PARCEL] } },
      body: '<h4><b>' + PARCEL + '</b></h4><h6 class="card-title">PROPERTY ADDRESS</h6><p>100 E SAMPLE OAK ST</p>' +
        '<h6 class="card-title">LEGAL DESCRIPTION</h6><p>' + legal + '</p><div class="yearlyCollapse">' +
        [['STATE CODE', PARCEL], ['TAX YEAR', '2025'], ['TOTAL TAX', '$1,000.50']].map(([key, value]) =>
          '<div class="card-header">' + key + '</div><div class="card-body">' + value + '</div>').join('') + '</div>',
    } })
    assert.deepEqual([files?.location.lot, files?.tax_2025.yearly_tax_amount], [lot, 1000.5], legal)
  }
})

test('Pima taxes: a building before the unit is part of the unit, as in the permits', () => {
  const at = place => {
    const { files, reason } = runCli('AZ/Pima/transforms/taxes', 'Tax', { inquiry: {
      request: { method: 'GET', url: 'https://www.to.pima.gov/propertyInquiry', multiValueQueryString: { stateCode: [PARCEL] } },
      body: '<h4><b>' + PARCEL + '</b></h4><h6 class="card-title">PROPERTY ADDRESS</h6><p>' + place + '</p><div class="yearlyCollapse">' +
        [['STATE CODE', PARCEL], ['TAX YEAR', '2025'], ['TOTAL TAX', '$1,000.50']].map(([key, value]) =>
          '<div class="card-header">' + key + '</div><div class="card-body">' + value + '</div>').join('') + '</div>',
    } })
    const a = files?.normalized_address
    return a ? [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.unit_identifier].join('|') : reason
  }
  for (const [place, read] of [
    ['100 E SAMPLE OAK RD  BLDG 7 UNIT 207', '100|E|SAMPLE OAK|Rd|BLDG 7 UNIT 207'], ['100 E SAMPLE RD BLDG G UNIT 5', '100|E|SAMPLE|Rd|BLDG G UNIT 5'],
    ['100 E SAMPLE HY BLDG E UNIT 4-B', '100|E|SAMPLE|Hwy|BLDG E UNIT 4-B'], ['100 W SAMPLE PASS BL BLDG 12', '100|W|SAMPLE PASS|Blvd|BLDG 12'],
    ['100 E SAMPLE RD UNIT 5', '100|E|SAMPLE|Rd|5'], ['100 E SAMPLE RD', '100|E|SAMPLE|Rd|'],
  ]) assert.equal(at(place), read, place)
  for (const place of ['NO LOCATION DATA AVAILABLE', '100 E SAMPLE RD BLDG', '100 E SAMPLE RD BLDG UNIT 5', '100 E SAMPLE RD BLDG 7 UNIT', '100 E SAMPLE RD BLDG 0 UNIT 5',
    '100 E SAMPLE RD BLDG 7 UNIT 000', '100 E SAMPLE RD BLDG 7 BLDG 8', '100 E SAMPLE RD BLDG 7 & 8', '100 E SAMPLE RD UNIT 5 BLDG 7', '100 E SAMPLE ST OAK AV BLDG 7 UNIT 5',
    'SAMPLE RD BLDG 7 UNIT 5', '0 E SAMPLE RD BLDG 7 UNIT 5', '100 E SAMPLE S ST BLDG 7 UNIT 5'])
    assert.equal(at(place), 'MISSING_OR_AMBIGUOUS_SITUS', place)
})
