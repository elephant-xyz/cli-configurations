// Offline tests for the tax bills of a Jefferson, CO parcel: the download and the transform together, on invented bills.
import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateSync } from 'node:zlib'
import { runHandler } from './run_handler.mjs'

const id = '99-999-99-999'
const keys = { ain: id, pin: '300000001', uniquePropertyId: 'key-1' }
const place = { propertyAddress: '100 SAMPLE ST', propertyCityStateZip: 'SAMPLEVILLE, CO 80000' }
const ok = data => ({ success: true, responseStatus: 200, ...data })
const money = n => n.toLocaleString('en-US', { minimumFractionDigits: 2 })
const LEGAL = 'Section 10 Township 03 Range 69 Qtr NE SubdivisionCd 123400 SubdivisionName SAMPLE PARK FLG # 2 Block 001 Lot 0031 Size: 8526 Tract Value: .196'
const HINT = ' FOR FULL LEGAL DESCRIPTION CONTACT THE ASSESSORS OFFICE'
const pay = (...list) => list.map(([paymentTypeDescription, paymentAmount]) => ({ paymentTypeDescription, paymentAmount }))

// One page of a tax statement as the county prints it: a compressed list of texts.
function statement({ pin = keys.pin, ain = id, year, payable = year + 1, tax = 400, address = place.propertyAddress, tag = '0001', legal = LEGAL, exemption }) {
  const texts = [
    'REAL PROPERTY', 'TAX STATEMENT', 'PIN:', pin, 'AIN:', ain, 'Property Address:', address, 'Tax Year / Payable', String(payable), String(year), 'TAG:', tag,
    legal, '(PH) 000-000-0000', 'Sub Total', money(tax), money(tax - 100), '100.00', 'Total', '5,000', '80,000', '80.0000', '60.0000', '20.0000', 'Valuation', 'Actual', 'Assessed',
    ...(exemption ? ['Exemptions/Credits', `A property tax exemption has been applied, a reduction in tax of $${money(exemption)}`] : []),
    'Messages', money(tax), exemption ? '-' + money(exemption) : 'Original',
  ]
  const page = deflateSync(Buffer.from(texts.map(t => `(${t.replace(/[()\\]/g, '\\$&')}) Tj`).join('\n')))
  return Buffer.concat([Buffer.from(`%PDF-1.4\n<< /Length ${page.length} /Filter [ /FlateDecode ] >> stream\n`), page, Buffer.from('\nendstream\n%%EOF\n')])
}

// The current year is 2025. `past` is the bill of 2024.
async function bills({ now = {}, charges = {}, past, history = {}, index = {} } = {}) {
  const row = { ...keys, propertyAddress: place.propertyAddress, city: 'SAMPLEVILLE', postalCode: '80000', tagShortDescription: '0001', ...index }
  const all = {
    ain: ok({ uri: 'api/ain?ain=' + id, totalCount: 1, filteredCount: 1, items: [row] }),
    property: ok({ propertyDetails: { ...keys, ...place, addressNumber: 100, taxYear: 2025 } }),
    taxChargeAndPayment: ok({ taxChargeAndPaymentDetails: { fullOriginalBill: 400, fullAbatement: 0, fullAmountPaid: 400, fullGeneralDue: 0, fullSidBilled: 0, totalMillLevy: '80.0000', tagShortDescription: '0001', ...charges } }),
    taxAllocation: ok({ taxAllocationDetailsList: [] }),
    taxPayment: ok({ showTaxStatementLink: true, taxChargeSummaryByYearId: 1, taxPaymentDetailsList: [] }),
    propertyHistory: ok({ propertyHistoryDetails: { ...keys, ...place, taxYears: past ? [{ value: 2024, name: '2024' }] : [], ...history } }),
    taxPaymentHistory: ok({ showTaxStatementLink: true, taxChargeSummaryByYearId: 2, baseTax: past?.base ?? 400, items: past?.items === undefined ? pay(['General Tax', 400]) : past.items }),
  }
  const { fetch } = await import(new URL('../states/CO/Jefferson/sources/treasurerpropertysearch/prepare/handler.js', import.meta.url))
  const captures = {}
  const http = { request: async request => {
    const [name, ...path] = request.url.split('/api/')[1].split('/')
    const body = name === 'taxStatement' ? (path.at(-1) === '1' ? statement({ year: 2025, ...now }) : statement({ year: 2024, ...past })) : all[name]
    return { status: 200, json: () => body, request, body }
  } }
  await fetch({ input: { parcel_id: id }, tools: { http, capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } } } })
  return (await runHandler('CO/Jefferson/transforms/tax_treasurerpropertysearch', captures, { captures: { request_identifier: id } })).files
}
const values = tax => [tax.yearly_tax_amount, tax.property_market_value_amount, tax.property_assessed_value_amount, tax.millage_rate]
const PLAIN = [400, 80000, 5000, 80]

test('Jefferson tax: a plain bill has its amount and values', async () => {
  const { tax_2025, tax_2024 } = await bills({ past: {} })
  assert.deepEqual([values(tax_2025), values(tax_2024)], [PLAIN, PLAIN])
})

test('Jefferson tax: a bill keeps its district when the parcel moves to another one', async () => {
  assert.deepEqual(values((await bills({ index: { tagShortDescription: '0002' } })).tax_2025), PLAIN)
  // The statement has to be of the district that the bill has.
  await assert.rejects(bills({ now: { tag: '0002' } }), /Statement district mismatch/)
  await assert.rejects(bills({ now: { tag: '0002' }, index: { tagShortDescription: '0002' } }), /Statement district mismatch/)
  await assert.rejects(bills({ charges: { tagShortDescription: null } }), /Invalid tax bill or district/)
})

test('Jefferson tax: an earlier year may have an earlier address', async () => {
  const files = await bills({ past: { address: 'VACANT LAND' }, history: { propertyAddress: 'VACANT LAND', propertyCityStateZip: 'CO ' } })
  assert.deepEqual(values(files.tax_2024), PLAIN)
  assert.equal(files.normalized_address.street_name, 'SAMPLE')
  await assert.rejects(bills({ now: { address: '102 SAMPLE ST' } }), /Statement property or year mismatch/)
  await assert.rejects(bills({ past: { payable: 2026 } }), /Statement property or year mismatch/)
  await assert.rejects(bills({ past: { pin: '300000002' } }), /Statement property or year mismatch/)
  await assert.rejects(bills({ past: { ain: '99-999-99-998' } }), /Statement property or year mismatch/)
  await assert.rejects(bills({ past: { year: 2023 } }), /Statement property or year mismatch/)
  await assert.rejects(bills({ past: {}, history: { pin: '300000002' } }), /Conflicting parcel identifier/)
})

test('Jefferson tax: a corrected tax has the corrected amount and not the values of the original one', async () => {
  const fixed = pay(['General Tax', 300], ['General Tax', 400], ['Tax Correction', -400])
  const { tax_2025, tax_2024 } = await bills({ past: { base: 300, items: fixed } })
  assert.deepEqual([values(tax_2025), values(tax_2024)], [PLAIN, [300, undefined, undefined, 80]])
  // Interest is no tax.
  assert.deepEqual(values((await bills({ past: { base: 300, items: [...fixed, ...pay(['Interest', 5])] } })).tax_2024), [300, undefined, undefined, 80])
  // Cancelled later.
  assert.deepEqual(values((await bills({ past: { base: 0, items: pay(['General Tax', 400], ['Tax Correction', -400]) } })).tax_2024), [0, undefined, undefined, 80])
  // The current year: the original bill and the change, paid or still due.
  for (const [fullAmountPaid, fullGeneralDue] of [[0.1, 0], [0, 0.1], [0.06, 0.04]])
    assert.deepEqual(values((await bills({ charges: { fullAbatement: -399.9, fullAmountPaid, fullGeneralDue } })).tax_2025), [0.1, undefined, undefined, 80])
  // An exemption on the statement is no correction.
  const exempt = await bills({ past: { base: 300, exemption: 100, items: pay(['General Tax', 300]) } })
  assert.deepEqual([values(exempt.tax_2024), exempt.tax_exemption_2024.exemption_value], [[300, 80000, 5000, 80], 100])

  // An exemption that the county took back is not that of the corrected tax.
  const back = await bills({ past: { base: 400, exemption: 100, items: pay(['General Tax', 300], ['Tax Correction', -300], ['General Tax', 400]) } })
  assert.deepEqual([values(back.tax_2024), back.tax_exemption_2024], [[400, undefined, undefined, 80], undefined])
  const now = await bills({ now: { exemption: 100 }, charges: { fullOriginalBill: 300, fullAbatement: 100 } })
  assert.deepEqual([values(now.tax_2025), now.tax_exemption_2025], [[400, undefined, undefined, 80], undefined])

  // Nothing paid and nothing corrected does not show a tax of $0.00.
  for (const items of [[], null, pay(['Interest', 0])]) await assert.rejects(bills({ past: { base: 0, items } }), /Conflicting general tax amount/)
  await assert.rejects(bills({ past: { base: 300, items: pay(['General Tax', 400]) } }), /Conflicting general tax amount/)
  await assert.rejects(bills({ past: { base: 300, items: pay(['General Tax', 295], ['Interest', 5]) } }), /Conflicting general tax amount/)
  await assert.rejects(bills({ now: { tax: 500 } }), /Conflicting general tax amount/)
  await assert.rejects(bills({ charges: { fullOriginalBill: 0 } }), /Conflicting general tax amount/)
  await assert.rejects(bills({ charges: { fullAbatement: -400.01, fullAmountPaid: -0.01 } }), /Conflicting general tax amount/)
  await assert.rejects(bills({ charges: { fullAbatement: -100 } }), /Conflicting general tax amount/)
  await assert.rejects(bills({ charges: { fullAbatement: null } }), /Invalid tax bill or district/)
})

test('Jefferson tax: the legal description may be shortened, have a plat number or no value', async () => {
  const read = async legal => {
    const { property, location } = await bills({ now: { legal } })
    return [property.property_legal_description_text, property.subdivision, location.block, location.lot]
  }
  assert.deepEqual(await read(LEGAL + HINT), [LEGAL + HINT, 'SAMPLE PARK FLG # 2', '001', '0031'])
  const plat = LEGAL.replace(' Size:', ' PlatNumber 2015000001 Size:').replace(' Tract', '')
  assert.deepEqual(await read(plat), [plat, 'SAMPLE PARK FLG # 2', '001', '0031'])
  const unplatted = 'Section 10 Township 03 Range 69 SubdivisionCd 123400 SubdivisionName SAMPLE PARK PlatNumber 2015000001 Size: 8526'
  assert.deepEqual(await read(unplatted), [unplatted, 'SAMPLE PARK', null, null])
  const empty = LEGAL.replace(' .196', '')
  assert.deepEqual(await read(empty), [empty, 'SAMPLE PARK FLG # 2', '001', '0031'])
  for (const legal of [LEGAL + HINT + ' OR MORE', LEGAL + ' MORE', LEGAL.replace('Size: 8526', 'Size: 8526 PlatNumber 1'), 'Section 10 Township 03 Range 69 ' + LEGAL])
    await assert.rejects(read(legal), /Unsupported legal description/, legal)
})
