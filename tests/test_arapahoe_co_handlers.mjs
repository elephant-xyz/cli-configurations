// Offline tests for the Arapahoe, CO scripts. All names, places and numbers are invented.
import assert from 'node:assert/strict'
import test from 'node:test'
import { runCli } from './run_cli.mjs'
import { fetch as fetchTax } from '../states/CO/Arapahoe/sources/taxsearch/prepare/handler.js'

const ID = '1234-56-7-89-012'
const PIN = '030000001'
const span = (id, value) => `<span id="${id}">${value}</span>`
const row = cells => '<tr>' + cells.map(c => `<td>${c}</td>`).join('') + '</tr>'
const HOUSE = [['First Floor', '1000'], ['Bldg Total Area:', '1000']]

function card(group, { site = '100 S Sample St', legal = 'Lot 1 Blk 2 Sample Sub', use = 'Traditional', owner = 'Sample Robin', mail = '100 S Sample St', areas = HOUSE, ref = 'D312 4142', link } = {}) {
  const header = { Ain: ID, Pin: PIN, SitusAddress: site, SitusCity: 'Sampleville', LegalDesc: legal, LandUse: use, OwnershipType: 'Sole Ownership', FullOwnerList: owner, OwnerAddress: mail, OwnerCSZ: 'Sampleville, CO 80000', Acreage: '0.2' }
  const html = Object.entries(header).map(([k, v]) => span(`ucParcelHeader_lbl${k}Txt`, v)).join('')
    + '<table>' + row(['', '1', span('rptrResdBuild_lblQualityGradeTitle_0', 'Quality Grade'), 'Good']) + row(['', '', 'Year Built', '1990']) + '</table>'
    + '<table id="tblAreasResidential">' + areas.map(([name, size], i) => row(['', i ? '' : '1', name, size])).join('') + '</table>'
    + '<table>' + row(['Sale', span('ucParcelSale_rptrSale_lblBookPageTitle', 'Book Page'), 'Date', 'Price', 'Type'])
    + row(['', link ? `<a href='https://example.com/results?searchValue=${link}'>${ref}</a>` : ref, '01-02-2020', '100,000', '']) + '</table>'
  return runCli('CO/Arapahoe/transforms/' + (group === 'County' ? 'county' : 'sales_history') + '_parcelsearch', group,
    { card: { request: { method: 'GET', url: 'https://parcelsearch.arapahoegov.com/PPINum.aspx', multiValueQueryString: { PPINum: [ID] } }, body: `<html><body>${html}</body></html>` } })
}
const rooms = (files, type) => Object.entries(files).filter(([k, v]) => /^layout_\d+$/.test(k) && v.space_type === type).map(([, v]) => v)
const parts = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]

test('Arapahoe County: a negative area corrects the row of the same name', () => {
  const { files } = card('County', { areas: [['First Floor', '1000'], ['Second Floor', '900'], ['Second Floor', '-90'], ['Patio slab or Terrace', '300'], ['Patio slab or Terrace', '-50'], ['Deck', '100'], ['Deck', '80'], ['Deck', '-10'], ['Covered Porch', '40'], ['Bldg Total Area:', '1810']] })
  assert.deepEqual([files.structure.finished_base_area, files.structure.finished_upper_story_area], [1000, 810])
  assert.deepEqual(rooms(files, 'Patio').map(r => r.size_square_feet), [250])
  assert.deepEqual(rooms(files, 'Deck').map(r => r.size_square_feet), [null, null])
  assert.deepEqual(rooms(files, 'Porch').map(r => r.size_square_feet), [40])
  assert.throws(() => card('County', { areas: [['First Floor', '-10'], ['Bldg Total Area:', '10']] }), /Negative area/)
})

test('Arapahoe County: more finished than total basement leaves the basement out', () => {
  const basement = finished => card('County', { areas: [...HOUSE, ['Basement Total', '600'], ['Basement Finish', finished]] }).files
  assert.deepEqual([basement('602').structure.finished_basement_area, rooms(basement('602'), 'Basement')], [undefined, []])
  assert.equal(rooms(basement('600'), 'Basement')[0].is_finished, true)
  assert.deepEqual([basement('200').structure.finished_basement_area, basement('200').structure.unfinished_basement_area, rooms(basement('200'), 'Basement')[0].is_finished], [200, 400, false])
})

test('Arapahoe County: an unclear mailing address does not cost the parcel', () => {
  const suite = card('County', { mail: '200 E Sample Ave Suite 300' }).files
  assert.deepEqual(parts(suite.normalized_address_mail), ['200', 'E', 'SAMPLE', 'Ave', null, '300'])
  const unclear = card('County', { mail: '200 Sample Blvd Suite Fl 3' }).files
  assert.equal(unclear.normalized_address_mail, undefined)
  assert.equal(unclear.person_0.last_name, 'Sample')
  assert.throws(() => card('County', { site: '100 Sample St Suite Fl 3' }), /Ambiguous street address/)
  // A building alone is no unit, and it is not part of the street name.
  assert.throws(() => card('County', { site: '100 Sample St Bldg 3' }), /Ambiguous street address/)
  assert.equal(card('County', { mail: '100 Sample St Bldg 3' }).files.normalized_address_mail, undefined)
})

test('Arapahoe County: a cut or shortened owner name is left out', () => {
  assert.equal(card('County', { owner: 'Sample. Robin' }).files.person_0, undefined)
  assert.equal(card('County', { owner: 'Sample St. Robin' }).files.person_0, undefined)
  assert.equal(card('County', { owner: 'Sample Robin A.' }).files.person_0.middle_name, 'A.')
})

test('Arapahoe cards: the building and unit after Bldg are the unit, and a condo needs one', () => {
  const condo = { use: 'Condos, Res: Low Rise (3-)', legal: 'Unit 102 Bldg 1 As Per Condo Declaration Sample Condos' }
  for (const group of ['County', 'Sales History']) {
    const known = card(group, { ...condo, site: '100 Sample Cir E Bldg 1-102' }).files
    assert.deepEqual(parts(known.normalized_address), ['100', null, 'SAMPLE', 'Cir', 'E', '1-102'], group)
    assert.deepEqual([known.property.property_type, known.property.ownership_estate_type], ['Unit', 'Condominium'])
    for (const site of ['100 Sample Pl Bldg 36 A', '100 Sample Pl Bldg 5', '100 Sample Cir Uppr D-116']) assert.throws(() => card(group, { ...condo, site }), /Ambiguous street address/, site)
    assert.equal(card(group, { ...condo, site: '100 Sample Pl Suite 7' }).files.normalized_address.unit_identifier, '7', group)
    const unknown = card(group, condo).files
    assert.deepEqual([unknown.property.property_type, unknown.property.property_usage_type, unknown.property.ownership_estate_type], ['LandParcel', 'Residential', undefined])
  }
})

test('Arapahoe cards: a page may end in a letter or a part number', () => {
  for (const [ref, link, page] of [['D312 4142-1', 'D3124142-1', '4142-1'], ['1234 323A *Multi Sched', undefined, '323A'], ['D312 4142', 'D3124142', '4142']]) {
    const { files } = card('County', { ref, link })
    assert.deepEqual([files.deed_0.page, files.deed_0.instrument_number], [page, page === '4142' ? 'D3124142' : undefined], ref)
  }
  const { files } = card('Sales History', { ref: 'D312 4142-1', link: 'D3124142-1' })
  assert.equal(files.sales_history_0.ownership_transfer_date, '2020-01-02')
  for (const ref of ['D312- 4142', '1234 -649', 'CORRECT SAMPLE']) assert.throws(() => card('Sales History', { ref }), /Unexpected assessor book\/page/, ref)
  assert.throws(() => card('County', { ref: 'D312 4142-1', link: 'D3124142-2' }), /Inconsistent transfer reference/)
})

test('Arapahoe Tax: a blank tax is unknown, and a small tax has no installments', () => {
  const field = (k, v) => span('ContentPlaceHolder1_lbl' + k, v)
  const bill = ({ tax = '$100.00', first = '$50.00', second = '$50.00', prior = '$90.00' } = {}) => {
    const page = (name, body) => ({ request: { method: 'GET', url: 'https://taxsearch.arapahoegov.com/' + name, multiValueQueryString: { PIN: [PIN] } }, body: '<html><body>' + field('AIN', ID) + field('PIN', PIN) + body + '</body></html>' })
    const { files } = runCli('CO/Arapahoe/transforms/tax_taxsearch', 'Tax', {
      bill: page('ReReport.aspx', field('Payable', 'Property Taxes for 2025 Payable 2026') + field('Address', '100 S SAMPLE ST') + field('City', 'SAMPLEVILLE') + field('OrigTaxAmt', tax) + field('Milllevy', '0.1') + field('TaxableValue', '$1,000') + field('FirstAssmtTax', first) + field('SecondAssmtTax', second)),
      prior: page('PrevYear.aspx', field('Payable', 'Property Taxes for 2024 Payable 2025') + field('OrigTaxAmt', prior) + field('TaxRate', '0.09')),
    })
    return [files.tax_2025.yearly_tax_amount, files.tax_2024.yearly_tax_amount, files.tax_2025.property_taxable_value_amount, files.tax_2024.millage_rate]
  }
  assert.deepEqual(bill(), [100, 90, 1000, 90])
  assert.deepEqual(bill({ tax: '', first: '', second: '' }), [undefined, 90, 1000, 90])
  assert.deepEqual(bill({ prior: '' }), [100, undefined, 1000, 90])
  assert.deepEqual(bill({ tax: '$15.53', first: '$0.00', second: '$0.00' }), [15.53, 90, 1000, 90])
  assert.throws(() => bill({ second: '$40.00' }), /installments disagree/)
  assert.throws(() => bill({ first: '$0.00', second: '$0.00' }), /installments disagree/)
  assert.throws(() => bill({ tax: '' }), /installments disagree/)
})

const taxField = (k, v) => span('ContentPlaceHolder1_lbl' + k, v)
const taxBill = (tax = '$0.00', half = '$0.00') => Object.entries({ Payable: 'Property Taxes for 2025 Payable 2026', PIN, AIN: ID, Address: '100 S SAMPLE ST', City: 'SAMPLEVILLE', OrigTaxAmt: tax, Milllevy: '0.1', TaxableValue: '$1,000', FirstAssmtTax: half, SecondAssmtTax: half }).map(([k, v]) => taxField(k, v)).join('')
const taxPrior = change => Object.entries({ Payable: '', PIN, AIN: '', TaxRate: '', OrigTaxAmt: '', PaidTotal: '', ...change }).filter(([, v]) => v != null).map(([k, v]) => taxField(k, v)).join('')
const LAST_YEAR = { Payable: 'Property Taxes for 2024 Payable 2025', AIN: ID, TaxRate: '0.09', OrigTaxAmt: '$90.00', PaidTotal: '$90.00' }
const NOT_EMPTY = [{ PIN: '030000009' }, { PIN: '' }, { AIN: ID }, { OrigTaxAmt: '$90.00' }, { ...LAST_YEAR, AIN: '1234-56-7-89-099' }, { PaidTotal: null }, { Payable: null, AIN: null, TaxRate: null, OrigTaxAmt: null, PaidTotal: null }]

test('Arapahoe Tax: without a bill last year only the bill of this year is published', () => {
  const page = (name, body) => ({ request: { method: 'GET', url: 'https://taxsearch.arapahoegov.com/' + name, multiValueQueryString: { PIN: [PIN] } }, body: '<html><body>' + body + '</body></html>' })
  const publish = (prior, bill = taxBill()) => runCli('CO/Arapahoe/transforms/tax_taxsearch', 'Tax', { bill: page('ReReport.aspx', bill), ...(prior && { prior: page('PrevYear.aspx', prior) }) }).files
  const kinds = files => Object.keys(files).filter(name => /^(?:tax|file)_\d+$/.test(name)).sort()
  const files = publish(taxPrior())
  assert.deepEqual(kinds(files), ['file_2025', 'tax_2025'])
  assert.deepEqual([files.tax_2025.yearly_tax_amount, files.tax_2025.millage_rate], [0, 100])
  // A new parcel can owe tax this year without a bill last year.
  assert.equal(publish(taxPrior(), taxBill('$80.00', '$40.00')).tax_2025.yearly_tax_amount, 80)
  assert.deepEqual(kinds(publish(taxPrior(LAST_YEAR))), ['file_2024', 'file_2025', 'tax_2024', 'tax_2025'])
  assert.throws(() => publish(taxPrior({ ...LAST_YEAR, Payable: 'Property Taxes for 2023 Payable 2024' })), /Nonconsecutive tax bills/)
  for (const change of NOT_EMPTY) assert.throws(() => publish(taxPrior(change)), /Treasurer parcel or year mismatch/, JSON.stringify(change))
  assert.throws(() => publish('Sorry, try again later'), /Treasurer parcel or year mismatch/)
  assert.throws(() => publish(), /Expected current and prior tax detail/)
})

// Enough of cheerio for pages made of spans.
const load = html => {
  const all = [...html.matchAll(/<span id="([^"]*)">([^<]*)<\/span>/g)].map(([, id, text]) => ({ id, text }))
  const wrap = list => ({ length: list.length, text: () => list.map(e => e.text).join(''), attr: () => list[0].id, toArray: () => list, each: () => {} })
  return q => wrap(typeof q !== 'string' ? [q] : q[0] === '#' ? all.filter(e => e.id === q.slice(1)) : q.startsWith('[id^=') ? all.filter(e => e.id.startsWith(q.slice(5, -1))) : [])
}
test('Arapahoe Tax download: an empty page of last year counts only if it is empty twice', async () => {
  const download = async (...priors) => {
    const saved = {}
    let asked = 0
    const page = text => ({ status: 200, headers: {}, text: () => text })
    await fetchTax({ input: { parcel_id: ID }, tools: { cheerio: { load }, capture: { save: async (name, r) => { saved[name] = r.text() } }, http: {
      get: async () => page(''),
      request: async ({ method, url }) => method === 'POST' ? { status: 302, headers: { location: '/ReReport.aspx?PIN=' + PIN } }
        : page(url.endsWith('ReReport.aspx') ? taxBill() : priors[Math.min(asked++, priors.length - 1)]),
    } } })
    return [saved.prior, asked]
  }
  const empty = taxPrior(), full = taxPrior(LAST_YEAR)
  assert.deepEqual(await download(empty), [empty, 2])
  assert.deepEqual(await download(full), [full, 1])
  assert.deepEqual(await download(empty, full), [full, 2])
  for (const change of NOT_EMPTY.filter(c => c.AIN !== ID)) await assert.rejects(download(taxPrior(change)), /Treasurer parcel or address mismatch/, JSON.stringify(change))
  await assert.rejects(download('Sorry, try again later'), /Treasurer parcel or address mismatch/)
})

test('Aurora permits: the last letter or number after the street type is the unit', () => {
  const issued = Date.parse('2024-01-02T00:00:00Z')
  const permit = Address => {
    const attributes = { Permit_: '24-0000001-000-00', FolderRSN: 1, IssueDate: issued, Address, FolderGroupDesc: 'Building', FolderDesc: 'Sample', SubDesc: 'Plumbing Permit', FolderDescription: '' }
    const where = "Permit_ = '24-0000001-000-00' AND FolderRSN = 1 AND IssueDate >= DATE '2024-01-02' AND IssueDate < DATE '2024-01-03'"
    const { files } = runCli('CO/Arapahoe/transforms/property_improvement_ags', 'Property Improvement', { permit: {
      request: { method: 'GET', url: 'https://ags.auroragov.org/aurora/rest/services/OpenData/MapServer/44/query', multiValueQueryString: { where: [where], outFields: ['*'], outSR: ['4326'], returnGeometry: ['true'] } },
      body: { spatialReference: { wkid: 4326 }, features: [{ geometry: { x: -104.7, y: 39.6 }, attributes }] } } }, { captures: { request_identifier: '24-0000001-000-00' } })
    return parts(files.normalized_address)
  }
  assert.deepEqual(permit('100 S SAMPLE CT B'), ['100', 'S', 'SAMPLE', 'Ct', null, 'B'])
  assert.deepEqual(permit('100 SAMPLE WAY 101'), ['100', null, 'SAMPLE', 'Way', null, '101'])
  assert.deepEqual(permit('100 S SAMPLE CIR # 5'), ['100', 'S', 'SAMPLE', 'Cir', null, '5'])
  // One of the four directions stays a direction.
  assert.deepEqual(permit('100 SAMPLE CIR E'), ['100', null, 'SAMPLE', 'Cir', 'E', null])
  for (const line of ['100 SAMPLE HWY 30', '100 SAMPLE CT B C', '100 AVE B', '100 SAMPLE B']) assert.throws(() => permit(line), /Ambiguous permit street or unit/, line)
})
