import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const AIN = '2000000001'
const api = 'https://portal.assessor.lacounty.gov/api/'
const get = (endpoint, body) => ({ request: { method: 'GET', url: api + endpoint, multiValueQueryString: { ain: [AIN] } }, body })
const sale = { DocumentTypeDesc: 'Sale for Consideration - Full DTT', DocumentReasonCodeDesc: 'Good Transfer', RecordingDate: '01/02/2020', DocumentNumber: '1' }

const roll = { TaxYear: '2026', BillType: 'R', BillTypeDesc: 'Regular Roll', BillStatusCode: 'A', LandValue: '5', ImpValue: '0' }

const run = (transform, detail, transfers = [sale], bills = [roll]) =>
  runHandler('CA/Los_Angeles/transforms/' + transform, {
    detail: get('parceldetail', {
      Parcel: {
        AIN, SitusStreet: '100 SAMPLE AVE', SitusCity: 'LANCASTER CA', SitusZipCode: '93534-1234', UseType: 'Vacant Land',
        LegalDescription: 'SAMPLE TRACT LOT 5 BLK 2', ZoningPDB: 'R1', SqftLot: 6000, Latitude: 34.5, Longitude: -118.1, ...detail,
      },
    }),
    assessment: get('parcel_assessmenthistory', { AIN, Parcel_AssessmentHistory: bills }),
    ownership: get('parcel_ownershiphistory', { AIN, Parcel_OwnershipHistory: transfers }),
  })

for (const transform of ['county', 'tax', 'sales_history']) {
  const address = async (detail) => {
    const result = await run(transform, detail)
    assert.ok(result.files, JSON.stringify([detail, result]))
    const { street_number, street_pre_directional_text, street_name, street_suffix_type, street_post_directional_text, unit_identifier, city_name, postal_code } =
      result.files.normalized_address
    return [street_number, street_pre_directional_text, street_name, street_suffix_type, street_post_directional_text, unit_identifier, city_name, postal_code]
  }

  test(`Los Angeles ${transform}: the note on vacant land names its street`, async () => {
    for (const [SitusStreet, ...street] of [
      ['VAC/AVE R/VIC 22ND STW', 'AVENUE R', null, null],
      ['VAC/AVENUE S12(DRT)/VIC 111TH STE', 'AVENUE S12', null, null],
      ['VAC/AVE N/VIC 22ND STW', 'AVENUE N', null, null],
      ['VAC/15TH STW/VIC AVE O', '15TH', 'St', 'W'],
      ['VAC/182 STE(NOG)/VIC AVE P8', '182ND', 'St', 'E'],
      ['VAC/111 STE/VIC AVE O', '111TH', 'St', 'E'],
      ['VAC/SAMPLE FARGO AVE/VIC 164TH ST', 'SAMPLE FARGO', 'Ave', null],
      ['VAC/25TH PL EAST/VIC AVE R8', '25TH', 'Pl', 'E'],
      ['SAMPLE DR/VIC SPANISH DAGGER', 'SAMPLE', 'Dr', null], ['SAMPLE RD', 'SAMPLE', 'Rd', null],
    ]) for (const SqftMain of [0, 900]) // a building needs its number, but that is for `validate` to say
      assert.deepEqual(await address({ SitusStreet, SqftMain }), [null, null, ...street, null, 'LANCASTER', '93534'], SitusStreet)
  })

  test(`Los Angeles ${transform}: without one clear street only the city and ZIP are written`, async () => {
    for (const [SitusStreet, detail, city = 'LANCASTER', zip = '93534'] of [
      [''], [null], [123], ['0 SAMPLE AVE'], ['(PRIV STREET AND YARD IMPS)'],
      // near a street, or at two streets, and not clearly on one
      ['VAC/VIC AVE P8/77TH STE'], ['VAC/1 MILE W SAMPLE DR/Q8'], ['VAC/NEAR SAMPLE DR/VIC Q8'], ['VAC/COR AVE R5/5TH STE'],
      ['VAC/COR AVE R5/VIC 5TH STE'], ['VAC/70TH STE/AVE R'], ['VAC/(VIC) AVE R/VIC 22ND STW'], ['VAC/SAMPLE MESA(DRT)/VIC 113 STE'],
      ['VAC/PB HWY/VIC 190TH STE'], ['VAC/0 MAIN ST/VIC ELM RD'], ['VAC/NONE ST/VIC ELM RD'],
      ['VAC/AVE 08/190 STE'], // 08 may be O8
      ['', { SitusZipCode: ' ' }, 'LANCASTER', null],
      ['', { SitusCity: ' ' }, null],
      ['', { SitusCity: 'LAS VEGAS NV' }, null],
    ])
      assert.deepEqual(await address({ SitusStreet, ...detail }), [null, null, null, null, null, null, city, zip], JSON.stringify([SitusStreet, detail]))
    for (const SitusStreet of ['', 'VAC/VIC AVE P8/77TH STE'])
      assert.equal((await run(transform, { SitusStreet, SitusCity: ' ', SitusZipCode: ' ' })).reason, 'NO_LOCAL_ADDRESS')
  })

  test(`Los Angeles ${transform}: addresses the assessor abbreviates`, async () => {
    assert.deepEqual(await address({}), ['100', null, 'SAMPLE', 'Ave', null, null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '34230 198TH STE' }), ['34230', null, '198TH', 'St', 'E', null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '100-A SAMPLE ST' }), ['100-A', null, 'SAMPLE', 'St', null, null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '100 SAMPLE ST STE 5' }), ['100', null, 'SAMPLE', 'St', null, '5', 'LANCASTER', '93534'])
    for (const SitusStreet of ['100 SAMPLE AVE, 302', '100 SAMPLE AVE, NO 302', '100 SAMPLE AVE, #302'])
      assert.deepEqual(await address({ SitusStreet, SitusCity: 'STUDIO CITY' }), ['100', null, 'SAMPLE', 'Ave', null, '302', 'STUDIO CITY', '93534'])
    for (const [SitusStreet, ...unit] of [['100 SAMPLE AVE, 12B', '12B'], ['100 SAMPLE AVE, C', 'C']])
      assert.deepEqual(await address({ SitusStreet }), ['100', null, 'SAMPLE', 'Ave', null, ...unit, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '100 SAMPLE PARK E, NO 303-S' }), ['100', null, 'SAMPLE PARK', null, 'E', '303-S', 'LANCASTER', '93534'])
    for (const [SitusCity, city] of [['VENICE, CA', 'VENICE'], ['VENICE CA.', 'VENICE'], ['N. HOLLYWOOD CA', 'N HOLLYWOOD']])
      assert.equal((await address({ SitusCity }))[6], city)
    // One unknown part does not cost the others.
    assert.deepEqual(await address({ SitusCity: '', SitusZipCode: '' }), ['100', null, 'SAMPLE', 'Ave', null, null, null, null])
    assert.deepEqual(await address({ SitusCity: 'LAS VEGAS NV' }), ['100', null, 'SAMPLE', 'Ave', null, null, null, '93534'])
    assert.deepEqual(await address({ SitusStreet: 'VAC/AVE R/VIC 22ND STW', SitusCity: 'LAS VEGAS NV' }), [null, null, 'AVENUE R', null, null, null, null, '93534'])
    assert.equal((await address({ SitusCity: 'LAS VEGAS, NV.' }))[6], null)
    for (const zip of ['93534', '93534-1234', '935341234'])
      assert.deepEqual((await address({ SitusStreet: '100 SAMPLE AVE, ' + zip })).slice(0, 6), ['100', null, 'SAMPLE', 'Ave', null, null])
    for (const [unit, read] of [[',APT 5', '5'], [', NO 12345', '12345'], [' UNIT 4,5', '4,5']])
      assert.deepEqual((await address({ SitusStreet: '100 SAMPLE AVE' + unit })).slice(0, 6), ['100', null, 'SAMPLE', 'Ave', null, read])
    for (const line of ['100 E AVE N', '100 E AVENUE N'])
      assert.deepEqual(await address({ SitusStreet: line }), ['100', 'E', 'AVENUE N', null, null, null, 'LANCASTER', '93534'])
    for (const unit of [' APT UNKNOWN', ', APT UNKNOWN', ' APT', ' #'])
      assert.deepEqual(await address({ SitusStreet: '100 SAMPLE AVE' + unit, SitusCity: 'LANCASTER' }), ['100', null, 'SAMPLE', 'Ave', null, null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '100 SAMPLE AVE UNIT 3, LANCASTER', SitusCity: 'LANCASTER' }), [null, null, null, null, null, null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '100 EAST BLVD' }), ['100', null, 'EAST', 'Blvd', null, null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '100 EAST SAMPLE BLVD' }), ['100', 'E', 'SAMPLE', 'Blvd', null, null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusCity: 'STUDIO CITY' }), ['100', null, 'SAMPLE', 'Ave', null, null, 'STUDIO CITY', '93534'])
  })
}

test('Los Angeles sales_history: a transfer without a type or a real date does not cost the others', async () => {
  const blank = { ...sale, DocumentTypeDesc: '', DocumentReasonCodeDesc: 'Unknown or Unused Code', RecordingDate: '07/19/1966', DocumentNumber: '' }
  const unreal = { ...sale, RecordingDate: '02/45/1967', DocumentNumber: '2' }
  const { files } = await run('sales_history', {}, [sale, blank, unreal])
  assert.deepEqual(files.sales_history, { ownership_transfer_date: '2020-01-02' })
  assert.equal(files.sales_history_2, undefined)
  // newest first: a newer transfer that cannot be read must not make an older one look like the latest
  assert.equal((await run('sales_history', {}, [blank, sale])).reason, 'INCOMPLETE_TRANSFER_TYPE')
  assert.equal((await run('sales_history', {}, [unreal, sale])).reason, 'INVALID_TRANSFER_DATE')
  assert.equal((await run('sales_history', {}, [blank])).reason, 'INCOMPLETE_TRANSFER_TYPE')
  // the full sale is the primary one, so nothing unclear may come before it either
  const other = { ...sale, DocumentTypeDesc: 'Reappraisal Transfer - No DTT', RecordingDate: '01/02/2021' }
  assert.equal((await run('sales_history', {}, [other, blank, sale])).reason, 'INCOMPLETE_TRANSFER_TYPE')
  assert.equal((await run('sales_history', {}, [other, blank])).files.sales_history.ownership_transfer_date, '2021-01-02')
})

test('Los Angeles tax: a bill without a status is not active and does not cost the others', async () => {
  const none = { BillStatusCode: ' ', LandValue: '0' }
  const bills = [roll, { ...roll, ...none, BillType: 'T' }, { ...roll, ...none, BillType: 'C', BillTypeDesc: 'Correction to Bill Type R' }]
  const { files } = await run('tax', {}, [], bills)
  assert.equal(files.tax_2026.property_land_amount, 5)
  assert.equal((await run('tax', {}, [], bills.slice(1))).reason, 'NO_ACTIVE_ANNUAL_ASSESSMENTS')
  assert.equal((await run('tax', {}, [], [roll, { ...roll, BillType: '' }])).reason, 'INCOMPLETE_ASSESSMENT_STATUS')
})
