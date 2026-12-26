// All parcels, names, addresses and amounts here are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateSync } from 'node:zlib'
import { runHandler } from './run_handler.mjs'

const local = '1000001', id = '49-01-01-100-001.000-101'
const endpoint = 'https://maps.indy.gov/AssessorPropertyCards/handler/proxy.ashx'
const service = 'https://maps.indy.gov/AssessorPropertyCards.Reports.Service/Service.svc/'
// A text PDF as the assessor makes it: one compressed stream of placed texts per page.
// A checked box is a small picture that the script knows by its hash. These seven letters have the same hash.
const picture = Buffer.from('7 0 obj << /Subtype /Image /Width 59 /Height 59 /Length 7 >> stream\nVXCVUDP\nendstream\n')
const pdf = (pages, ticks = []) => new Uint8Array(Buffer.concat([picture, ...pages.flatMap((cells, i) => {
  const text = deflateSync(Buffer.from((i === 1 ? ticks.map(([x, y]) => `${x} ${y} cm /Im7 Do\n`).join('') : '') + cells.map(([x, y, s]) => `${x} ${y} Td (${s.replace(/([()\\])/g, '\\$1')}) Tj`).join('\n'), 'latin1'))
  return [Buffer.from(`<< /Type /Page >>\n<< /Length ${text.length} /Filter /FlateDecode >> stream\n`), text, Buffer.from('\nendstream\n')]
})]))
const facts = {
  'Parcel #': local, 'State Parcel #': id, 'Use Code': '510', 'Property Address': '12 N MAPLE ST', City: 'INDIANAPOLIS', State: 'IN', Zip: '46201',
  'Year Built': '1950', Year: '2026', 'Land Assessment': '$10,000.00', Improvements: '$20,000.00', 'Gross Assessment': '$30,000.00',
  'Deductions/Exemptions': '$0.00', 'Net Assessment': '$30,000.00', 'Tax Rate': '2.000000%', 'Gross Tax': '$600.00', 'Net Annual Tax': '$600.00',
  Location: '12 N MAPLE ST', 'Tax District': '101',
}
const deed = ['Deed Type: WARRANTY DEED', 'Deed Date: 1/2/2020 12:00:00 AM', 'File Date: 1/3/2020 12:00:00 AM']
const legal = ['Legal Description: MAPLE ADD L1', 'Section: 01', 'Township: 15', 'Range: 03']
function run(transform, { history = {}, text = [...legal, ...deed, 'Type'], card = {}, dwelling = {}, floors = [], ticks = [], more = [], tail, past } = {}) {
  const f = { ...facts, ...history }, c = { city: 'INDIANAPOLIS, IN 46201', street: f['Property Address'], ...card }, d = { finished: '900', air: '1,000', ...dwelling }
  const pages = [[
    [11, 587, local], [74, 577.5, 'Marion, IN'], [74, 523.5, id], [74, 514.5, f['Use Code']], [74, 505.5, '101'],
    [11, 477, 'Property Address'], [11, 467.2, c.street], [11, 458.2, c.city], ...more,
  ], [
    [11, 560, local], [10, 400, 'Residential'], [250, 250, 'Dwelling'], [364, 250, '1950'], [386, 250, '1950'], [518, 250, '1000'],
    [104, 523, '1,000'], [143, 523, '1.00'], [185, 523, d.finished], [110, 296, d.air], [131, 296, 'Air Conditioning'], ...floors,
  ], ...(tail ? [tail] : [])]
  const capture = (kind, body) => ({ request: { method: 'GET', url: endpoint, multiValueQueryString: { [`${service}${kind}/${local}`]: [''] } }, body })
  return runHandler('IN/Marion/transforms/' + transform, {
    history: capture('TaxHistoryReport', pdf([[...Object.entries(f).map(([k, v]) => [1, 1, v ? `${k}: ${v}` : `${k}:`]), ...text.map(s => [1, 1, s])], ...(past ? [past.map(s => [1, 1, s])] : [])])),
    report: capture('PropertyCard', pdf(pages.map((p, i) => [...p, [400, 10, `Page ${i + 1} of ${pages.length}`]]), ticks)),
  })
}
const all = ['county_maps', 'sales_history_maps', 'tax_maps']
const line = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.city_name, a.postal_code].map(v => v ?? '-').join('|')

test('a complete report is read', async () => {
  for (const transform of all) {
    const { files, reason } = await run(transform)
    assert.ok(files, transform + ': ' + reason)
    assert.equal(line(files.normalized_address), '12|N|MAPLE|St|INDIANAPOLIS|46201')
    assert.equal(files.property.property_legal_description_text, 'MAPLE ADD L1')
    assert.equal(files.location.section, '01')
  }
  const { files } = await run('county_maps')
  const floor = Object.values(files).find(v => v.space_type === 'Floor'), house = Object.values(files).find(v => v.space_type === 'Building')
  assert.deepEqual([floor.size_square_feet, floor.livable_area_sq_ft, house.area_under_air_sq_ft], [1000, 900, 1000])
  assert.equal(files.deed.deed_type, 'Warranty Deed')
  assert.equal(files.sales_history_1.ownership_transfer_date, '2020-01-02')
})

test('missing city, state, ZIP or street does not cost the parcel its record', async () => {
  for (const [history, card, expected] of [
    [{ City: '', State: '' }, { city: ', 46201-1234' }, '12|N|MAPLE|St|-|46201'],
    [{ City: '', State: '', Zip: '' }, { city: ',' }, '12|N|MAPLE|St|-|-'],
    [{ Zip: '45201' }, { city: 'INDIANAPOLIS, IN 45201' }, '12|N|MAPLE|St|INDIANAPOLIS|-'],
    [{ 'Property Address': 'COMMON AREA', Location: 'COMMON AREA' }, {}, '-|-|-|-|INDIANAPOLIS|46201'],
  ]) for (const transform of all) {
    const { files, reason } = await run(transform, { history, card })
    assert.ok(files, transform + ' ' + JSON.stringify(history) + ': ' + reason)
    assert.equal(line(files.normalized_address), expected)
  }
})

test('a unit on its own line of the card belongs to the street', async () => {
  const history = { 'Property Address': '1 MAPLE AVE #1', Location: '1 MAPLE AVE #1' }
  const { files } = await run('county_maps', { history, card: { street: '1 MAPLE AVE', city: '#1' } })
  assert.equal(files.normalized_address.unit_identifier, '1')
})

test('a parcel without a deed keeps its other facts', async () => {
  for (const transform of ['county_maps', 'tax_maps']) assert.ok((await run(transform, { text: [...legal, 'Type'] })).files, transform)
  assert.equal((await run('sales_history_maps', { text: [...legal, 'Type'] })).reason, 'NO_QUALIFYING_SALE')
})

test('charges directly behind the legal description are not part of it', async () => {
  const charges = ['12/13 Fall Tax', '31.40', '0.00', '0.00', '31.40']
  for (const first of ['Penalty - 12/13 Fall Tax', 'Penalty - Spring SA Base:', 'Fall SA Base: AB12345678']) for (const transform of all) {
    const { files } = await run(transform, { text: [legal[0], first, '56.52', ...charges, ...charges, ...charges, ...legal.slice(1), ...deed, 'Type'] })
    assert.equal(files.property.property_legal_description_text, 'MAPLE ADD L1')
    assert.equal(files.location.section, '01')
  }
})

test('one impossible area leaves only that area out', async () => {
  const layouts = async dwelling => {
    const { files, links } = await run('county_maps', { dwelling })
    assert.ok(files.property.property_structure_built_year)
    assert.ok(!links.some(l => l.includes('undefined')))
    return ['Floor', 'Building'].map(type => Object.values(files).find(v => v.space_type === type))
      .map(v => v && [v.size_square_feet, v.livable_area_sq_ft, v.is_finished, v.area_under_air_sq_ft])
  }
  assert.deepEqual(await layouts({ air: '1,001' }), [[1000, 900, false, undefined], [1000, 900, true, undefined]])
  // More finished area than the floor has: it is not known whether the floor or the house is finished.
  assert.deepEqual(await layouts({ finished: '1,001' }), [undefined, undefined])
})

test('only a drawing page may have no parcel number', async () => {
  assert.ok((await run('county_maps', { tail: [[100, 300, 'OMP'], [100, 290, '120'], [100, 280, 'Total Sqft.'], [1, 1, 'INDIANA PROPERTY RECORD CARD']] })).files)
  for (const transform of ['county_maps', 'sales_history_maps']) for (const tail of [
    [[11, 577, 'Parcel Number'], [11, 564, '1000002']],
    // The card of another parcel without the caption.
    [[11, 564, '1000002'], [10, 400, 'Residential'], [250, 250, 'Dwelling'], [104, 523, '700'], [143, 523, '1.00'], [100, 280, 'Total Sqft.']],
    [[10, 400, 'Residential'], [250, 250, 'Dwelling'], [104, 523, '700'], [143, 523, '1.00']],
  ]) assert.equal((await run(transform, { tail })).kind, 'reject')
})

test('an entry that the report repeats is read once', async () => {
  for (const transform of all) {
    const repeated = await run(transform, { text: [...legal, ...deed, 'City: INDIANAPOLIS', 'Type'] })
    assert.equal(repeated.files?.normalized_address.city_name, 'INDIANAPOLIS')
    const other = await run(transform, { text: [...legal, ...deed, 'City: SPEEDWAY', 'Type'] })
    assert.equal(other.files?.normalized_address.city_name, null)
  }
})

test('the homestead deduction belongs to the current year only', async () => {
  const text = [...legal, 'Standard Deduction (Homestead) Homestead Amount: $600.00', 'Type']
  const past = { 'Parcel#': local, 'Land Assessment': '$1.00', Improvements: '$1.00', 'Gross Assessment': '$2.00', 'Deductions/Exemptions': '$0.00',
    'Net Assessment': '$2.00', 'Tax Rate': '2.0', 'Gross Tax': '$1.00', 'Net Annual Tax': '$1.00', 'Half Year Tax': '$0.50' }
  const tail = ['Tax Year:', '2024', ...Object.entries(past).flatMap(([k, v]) => [k + ':', v])]
  assert.equal((await run('tax_maps', { text, past: tail })).files.tax_exemption.tax_year, 2026)
  const { files } = await run('tax_maps', { text, past: tail, history: { Year: '' } })
  assert.equal(files.tax_1.tax_year, 2024)
  assert.equal(files.tax_exemption, undefined)
})

test('an unreadable day or tax year is left out', async () => {
  const text = [...legal, deed[0], 'Deed Date: 2/30/2020 12:00:00 AM', deed[2], 'Type']
  assert.equal((await run('county_maps', { text })).files.sales_history_1, undefined)
  assert.equal((await run('tax_maps', { history: { Year: '' } })).files.tax_1, undefined)
})

test('the floor material belongs to its own floor', async () => {
  const floors = [[104, 514, '528'], [143, 514, '2.00'], [185, 514, '528']], ticks = [[62, 349]]
  const materials = async dwelling => Object.values((await run('county_maps', { dwelling, floors, ticks })).files)
    .filter(v => v.space_type === 'Floor').map(v => [v.size_square_feet, v.flooring_material_type])
  assert.deepEqual(await materials({}), [[1000, 'Wood'], [528, null]])
  // The first floor has an impossible area and is left out. Its material does not move to the second.
  assert.deepEqual(await materials({ finished: '1,001' }), [[528, null]])
})

test('two different values leave only that value out', async () => {
  const facts = async (transform, more, history) => {
    const { files, reason } = await run(transform, { history, text: [...legal, ...deed, more, 'Type'] })
    assert.ok(files, transform + ' ' + more + ': ' + reason)
    return [files.property.property_type, files.property.build_status]
  }
  for (const transform of all) {
    assert.deepEqual(await facts(transform, 'Year Built: 1951'), ['Building', 'Improved'])
    // It is not known whether the land has a building.
    assert.equal((await facts(transform, 'Improvements: $0.00', { 'Use Code': '500' }))[1], undefined)
    assert.deepEqual(await facts(transform, 'Improvements: $1.00', { 'Use Code': '500', 'Year Built': '' }), ['LandParcel', undefined])
  }
  for (const transform of ['county_maps', 'tax_maps']) {
    const { tax_1 } = (await run(transform, { text: [...legal, ...deed, 'Improvements: $0.00', 'Type'] })).files
    assert.deepEqual([tax_1.property_building_amount, tax_1.property_land_amount, tax_1.yearly_tax_amount], [null, 10000, 600])
  }
})
