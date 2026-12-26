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
      ['VAC/15TH STW/VIC AVE O', '15TH', 'St', 'W'],
      ['VAC/182 STE(NOG)/VIC AVE P8', '182ND', 'St', 'E'],
      ['VAC/111 STE/VIC AVE O', '111TH', 'St', 'E'],
      ['VAC/SAMPLE FARGO AVE/VIC 164TH ST', 'SAMPLE FARGO', 'Ave', null],
      ['VAC/25TH PL EAST/VIC AVE R8', '25TH', 'Pl', 'E'],
      ['SAMPLE DR/VIC SPANISH DAGGER', 'SAMPLE', 'Dr', null],
    ])
      assert.deepEqual(await address({ SitusStreet }), [null, null, ...street, null, 'LANCASTER', '93534'], SitusStreet)
  })

  test(`Los Angeles ${transform}: no street, no address`, async () => {
    for (const detail of [
      { SitusStreet: '', SitusCity: ' ', SitusZipCode: ' ' }, { SitusStreet: null },
      // near a street, or at two streets, and not clearly on one
      { SitusStreet: 'VAC/VIC AVE P8/77TH STE' }, { SitusStreet: 'VAC/1 MILE W SAMPLE DR/Q8' }, { SitusStreet: 'VAC/NEAR SAMPLE DR/VIC Q8' },
      { SitusStreet: 'VAC/COR AVE R5/5TH STE' }, { SitusStreet: 'VAC/COR AVE R5/VIC 5TH STE' }, { SitusStreet: 'VAC/70TH STE/AVE R' },
      // the lexicon refuses a name that ends in N, S, E or W, and AVE 08 may be O8
      { SitusStreet: 'VAC/AVE N/VIC 22ND STW' }, { SitusStreet: 'VAC/AVE 08/190 STE' },
      { SitusStreet: 'VAC/SAMPLE MESA(DRT)/VIC 113 STE' }, { SitusStreet: 'VAC/PB HWY/VIC 190TH STE' }, { SitusStreet: '(PRIV STREET AND YARD IMPS)' }, { SitusStreet: '0 SAMPLE AVE' },
      { SitusStreet: 'VAC/AVE R/VIC 22ND STW', SitusCity: ' ' }, { SitusStreet: 'VAC/(VIC) AVE R/VIC 22ND STW' },
      { SitusStreet: 'VAC/0 MAIN ST/VIC ELM RD' }, { SitusStreet: 'VAC/NONE ST/VIC ELM RD' }, { SitusStreet: 123 },
      { SitusCity: 'LAS VEGAS NV' },
      // 302 may be a unit, but no unit in the legal text says so
      { SitusStreet: '100 SAMPLE ST, 302', SitusCity: 'STUDIO CITY', UseType: 'Condominium', LegalDescription: 'UNIT 8', SqftMain: 900 },
      // a building needs its number
      { SitusStreet: 'VAC/AVE R/VIC 22ND STW', SqftMain: 900 },
    ])
      assert.equal((await run(transform, detail)).reason, 'INVALID_SITUS_ADDRESS', JSON.stringify(detail))
  })

  test(`Los Angeles ${transform}: addresses the assessor abbreviates`, async () => {
    assert.deepEqual(await address({}), ['100', null, 'SAMPLE', 'Ave', null, null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '34230 198TH STE' }), ['34230', null, '198TH', 'St', 'E', null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '100-A SAMPLE ST' }), ['100-A', null, 'SAMPLE', 'St', null, null, 'LANCASTER', '93534'])
    assert.deepEqual(await address({ SitusStreet: '100 SAMPLE ST STE 5' }), ['100', null, 'SAMPLE', 'St', null, '5', 'LANCASTER', '93534'])
    const condominium = { SitusStreet: '100 SAMPLE AVE, 302', UseType: 'Condominium', LegalDescription: 'UNIT 302' }
    assert.deepEqual(await address({ ...condominium, SitusCity: 'STUDIO CITY' }), ['100', null, 'SAMPLE', 'Ave', null, '302', 'STUDIO CITY', '93534'])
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
