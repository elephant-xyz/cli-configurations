import test from 'node:test'
import assert from 'node:assert/strict'
import { runHandler } from './run_handler.mjs'

const root = 'CA/Orange/'
const id = '123-456-78'
const ring = [[-117.8, 33.7], [-117.8, 33.71], [-117.79, 33.71], [-117.79, 33.7], [-117.8, 33.7]]
const layers = {
  ocgis: ['county_ocgis', 'ASSESSMENT_NO', 'Map_Layers/Parcels/FeatureServer/0', a => ({ SITE_ADDRESS: a })],
  ocgis_tax: ['tax_ocgis_tax', 'assessment', 'Treasurer_Tax_Collector/TTC/MapServer/0', a => ({
    situs: a, apn2: '12345678', alv: '100', aiv: '50', tav: '150', ta: '2.50',
  })],
}

// Prepare and transform read the page with the same rules: run both, as the node does.
async function both(source, transform, input, reply, step) {
  const { fetch } = await import('../states/' + root + 'sources/' + source + '/prepare/handler.js')
  const captures = {}
  const send = (url, query) => {
    const u = new URL(url)
    const all = query ?? {}
    for (const [k, v] of u.searchParams) (all[k] ??= []).push(v)
    const body = reply(u)
    return { status: 200, json: () => body, body, request: { method: 'GET', url: u.origin + u.pathname, multiValueQueryString: all } }
  }
  await fetch({ input, params: {}, tools: {
    http: { get: async url => send(url), request: async r => send(r.url, r.multiValueQueryString) },
    capture: { save: async (name, { request, body }) => { captures[name] = { request, body } } },
  } })
  if (step === 'prepare') return
  if (step) captures.parcel.body = step(captures.parcel.body)
  const { files, mapped, links } = await runHandler(root + 'transforms/' + transform, captures)
  // Which source value fed which field, hidden so that a test can compare the files alone.
  return Object.defineProperties(files, { mapped: { value: mapped }, links: { value: links } })
}
// One row for each piece: the fields it states differently and its rings.
const parcel = (source, address, fields, pieces = [{}], page, step) => both(source, layers[source][0], { parcel_id: id }, url =>
  url.pathname.endsWith('/query')
    ? { spatialReference: { wkid: 4326 }, geometryType: 'esriGeometryPolygon', features: pieces.map(({ rings = [ring], centroid, ...own }) => ({
      attributes: { [layers[source][1]]: id, ...layers[source][3](address), ...fields, ...own },
      geometry: { rings }, centroid: centroid ?? { x: -117.795, y: 33.705 },
    })), ...page }
    : { id: 0, name: '2025-2026 Secured Property Tax Information', displayField: 'assessment' }, step)
const fedBy = ({ mapped }, entity) => mapped.filter(m => m.entity === entity).map(m => m.selector.at(-1) + ' > ' + m.field)
const day = s => Date.parse(s)
const permit = fields => {
  const a = {
    OBJECTID: 7, casenumber: 'BLD2020-00001', address: '100 E Sample Ave Anaheim, Ca 92805', parcel: '12345678',
    casestatus: 'Finaled', applicationreceived: day('2020-01-02'), permitissued: day('2020-01-05'), permitfinalized: day('2020-02-01'), ...fields,
  }
  return both('services3', 'property_improvement_services3', { request_identifier: '7', permit_number: a.casenumber, issued: '2020-01-05' }, () => ({ features: [{ attributes: a }] }))
}
const read = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type, a.street_post_directional_text, a.unit_identifier]

// The same lines in all three sources, each with its own copy of the rules.
const good = {
  '100 E SAMPLE AVE': ['100', 'E', 'SAMPLE', 'Ave', null, null],
  '100 SAMPLE DR APT 4': ['100', null, 'SAMPLE', 'Dr', null, '4'],
  '100 VIA SAMPLE': ['100', null, 'VIA SAMPLE', null, null, null],
  '100 W AVE DE LA SAMPLE': ['100', 'W', 'AVE DE LA SAMPLE', null, null, null],
  '100 SAMPLEWOOD': ['100', null, 'SAMPLEWOOD', null, null, null],
  '100 SAMPLE ST 12': ['100', null, 'SAMPLE', 'St', null, '12'],
  '100 SAMPLE ST A1': ['100', null, 'SAMPLE', 'St', null, 'A1'],
  '100 SAMPLE ST B': ['100', null, 'SAMPLE', 'St', null, 'B'],
  '100 SAMPLE DR H 4': ['100', null, 'SAMPLE', 'Dr', null, 'H 4'],
  '100 1/2 SAMPLE ST': ['100 1/2', null, 'SAMPLE', 'St', null, null],
  '100 SAMPLE CIR EAST': ['100', null, 'SAMPLE', 'Cir', 'E', null],
  '100 SAMPLE DRIVE W': ['100', null, 'SAMPLE', 'Dr', 'W', null],
  '100 SAMPLE PARK ST 4': ['100', null, 'SAMPLE PARK', 'St', null, '4'],
}
for (const [word, type] of Object.entries({
  ST: 'St', STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', DRIVE: 'Dr', COURT: 'Ct', PLACE: 'Pl', LANE: 'Ln', CIRCLE: 'Cir', BOULEVARD: 'Blvd', BND: 'Bnd', RDG: 'Rdg', IS: 'Is',
})) good['100 SAMPLE ' + word] = ['100', null, 'SAMPLE', type, null, null]
const bad = [
  '100 CALLE', '100 AVENIDA', '100 CAMINO', '100 PASEO', '100 SAMPLE ST 4 UNIT 5', '100 SAMPLE ST 4 E', '100 SAMPLE CIR EAST UNIT 5',
  '100', 'VIA SAMPLE', '100 VIA', '100 AVE', '100 VIA SAMPLE 3', '100 SAMPLE CMN', '100 SAMPLE ST PRO SHOP', '100 SAMPLE ST 92602',
  '100 SAMPLE ST N 4', '100 SAMPLE W DR 1', '100 UNKNOWN', '100 VIA SAMPLE A',
]
const sources = {
  ocgis: line => parcel('ocgis', line + ' SANTA ANA'),
  ocgis_tax: line => parcel('ocgis_tax', line + ' SANTA ANA'),
  services3: line => permit({ address: line + ' Anaheim, Ca 92805' }),
}
for (const [source, run] of Object.entries(sources)) {
  test('Orange CA ' + source + ': reads streets without a type and units without a mark', async () => {
    for (const [line, expected] of Object.entries(good))
      assert.deepEqual(read((await run(line)).normalized_address), expected, line)
    for (const line of bad) await assert.rejects(run(line), /street|situs|unit/, line)
  })
}

for (const source of Object.keys(layers)) {
  test('Orange CA ' + source + ': saints, buildings and Modjeska', async () => {
    const at = async line => { const { normalized_address: a } = await parcel(source, line); return [...read(a), a.city_name] }
    assert.deepEqual(await at('100 ST SAMPLE LAGUNA NIGUEL'), ['100', null, 'ST SAMPLE', null, null, null, 'LAGUNA NIGUEL'])
    assert.deepEqual(await at('100 SAMPLE ST BLDG 4 ANAHEIM'), ['100', null, 'SAMPLE', 'St', null, 'BLDG 4', 'ANAHEIM'])
    assert.deepEqual(await at('100 SAMPLE CIR BLDG C ANAHEIM'), ['100', null, 'SAMPLE', 'Cir', null, 'BLDG C', 'ANAHEIM'])
    assert.deepEqual(await at('100 SAMPLE ST BLDG E ANAHEIM'), ['100', null, 'SAMPLE', 'St', null, 'BLDG E', 'ANAHEIM'])
    assert.deepEqual(await at('100 SAMPLE CIR W BLDG 2 ANAHEIM'), ['100', null, 'SAMPLE', 'Cir', 'W', 'BLDG 2', 'ANAHEIM'])
    assert.deepEqual(await at('100 N VIA SAMPLE BLDG 12A ANAHEIM'), ['100', 'N', 'VIA SAMPLE', null, null, 'BLDG 12A', 'ANAHEIM'])
    assert.deepEqual(await at('100 MODJESKA RD MODJESKA'), ['100', null, 'MODJESKA', 'Rd', null, null, 'MODJESKA'])
    for (const line of ['100 ST OF THE SAMPLE', '100 ST', '100 BR SAMPLE', '100 SAMPLE ST BLDG', '100 SAMPLE ST BLDG 0', '100 SAMPLE ST BLDG SHOP', '100 SAMPLE ST BLDG 4 UNIT 5', '100 BLDG 4', '100 SAMPLE ST UNIT 5 BLDG 4'])
      await assert.rejects(parcel(source, line + ' ANAHEIM'), /street|situs|unit/, line)
  })
  test('Orange CA ' + source + ': an address that ends with a space has no city', async () => {
    const city = async line => (await parcel(source, line)).normalized_address.city_name
    assert.equal(await city('100 VIA SAMPLE '), null)
    assert.equal(await city('100 VIA SAMPLE SAN CLEMENTE'), 'SAN CLEMENTE')
    assert.equal(await city('100 OLD IRVINE '), null)
    for (const line of ['100 VIA SAMPLE', '100 SAMPLE ST ELSEWHERE', 'ADDRESS NOT AVAILABLE', ' ', '', null])
      await assert.rejects(parcel(source, line), /situs/, String(line))
  })
}

test('Orange CA county_ocgis: a year of zeros is no year', async () => {
  for (const year of ['0', '0000', '', null])
    assert.ok(await parcel('ocgis', '100 SAMPLE ST SANTA ANA', { YEAR_BUILT: year }), String(year))
  for (const year of ['1005', '197', '2999'])
    await assert.rejects(parcel('ocgis', '100 SAMPLE ST SANTA ANA', { YEAR_BUILT: year }), /year/, year)
})

test('Orange CA county_ocgis: a year of one or two digits is left out', async () => {
  for (const year of ['1', '20', '91']) {
    const { property, normalized_address } = await parcel('ocgis', '100 SAMPLE ST SANTA ANA', { YEAR_BUILT: year })
    assert.deepEqual([property.property_structure_built_year, property.build_status, normalized_address.street_name], [undefined, undefined, 'SAMPLE'], year)
  }
  const [unclear, clear] = [await parcel('ocgis', '100 SAMPLE ST SANTA ANA', { YEAR_BUILT: '91' }), await parcel('ocgis', '100 SAMPLE ST SANTA ANA', { YEAR_BUILT: '1991' })]
  assert.equal(clear.property.property_structure_built_year, 1991)
  assert.deepEqual(fedBy(unclear, 'property'), ['ASSESSMENT_NO > parcel_identifier'])
  assert.deepEqual(fedBy(clear, 'property'), ['ASSESSMENT_NO > parcel_identifier', 'YEAR_BUILT > build_status', 'YEAR_BUILT > property_structure_built_year'])
  for (const year of ['199', '2999', '1700', '91A', ' ']) await assert.rejects(parcel('ocgis', '100 SAMPLE ST SANTA ANA', { YEAR_BUILT: year }), /Invalid year built/, year)
})

const moved = ring.map(([x, y]) => [x + 0.02, y])
const hole = [[-117.798, 33.702], [-117.792, 33.702], [-117.792, 33.708], [-117.798, 33.708], [-117.798, 33.702]]
const points = ring => ring.map(([longitude, latitude]) => ({ longitude, latitude }))
for (const [source, change] of [['ocgis', ['SITE_ADDRESS', 'YEAR_BUILT', 'NBR_BEDROOMS']], ['ocgis_tax', ['situs', 'alv', 'aiv', 'tav', 'ta', 'apn2', 'VPB']]]) {
  const drawn = (...pieces) => parcel(source, '100 SAMPLE ST SANTA ANA', {}, pieces)
  test('Orange CA ' + source + ': a parcel in several pieces is one parcel without a single place', async () => {
    const [one, two, same, open] = [await drawn({}), await drawn({ OBJECTID: 1 }, { OBJECTID: 2, rings: [moved] }), await drawn({ OBJECTID: 1 }, { OBJECTID: 2 }), await drawn({ rings: [ring, hole] })]
    assert.deepEqual([one.location.longitude.toFixed(3), one.location.latitude.toFixed(3)], ['-117.795', '33.705'])
    assert.deepEqual({ ...same }, { ...one })
    for (const files of [two, open]) {
      assert.deepEqual(files.location, { ...one.location, longitude: null, latitude: null })
      assert.deepEqual(fedBy(files, 'location'), [])
      assert.deepEqual([files.property, files.normalized_address, files.tax], [one.property, one.normalized_address, one.tax])
    }
    assert.equal(fedBy(one, 'location').length, 2)
    const shapes = files => Object.fromEntries(Object.entries(files).filter(([name]) => /^geometry/.test(name)))
    const linked = files => files.links.filter(link => /geometry/.test(link))
    const place = files => files.links.filter(link => /location/.test(link)).sort()
    assert.deepEqual([one, two, open].map(place), [['location > source_http_request_parcel', 'property > location'], ['property > location'], ['property > location']])
    if (source === 'ocgis_tax') return assert.deepEqual(shapes(two), {})
    assert.deepEqual(shapes(one), { geometry: { longitude: -117.795, latitude: 33.705, polygon: points(ring) } })
    assert.deepEqual(shapes(two), { geometry_1: { polygon: points(ring) }, geometry_2: { polygon: points(moved) } })
    assert.deepEqual([linked(one), linked(two), linked(open)], [
      ['parcel > geometry', 'geometry > source_http_request_parcel'],
      ['parcel > geometry_1', 'geometry_1 > source_http_request_parcel', 'parcel > geometry_2', 'geometry_2 > source_http_request_parcel'], []])
    assert.deepEqual(two.mapped.filter(m => /^geometry/.test(m.entity)).map(m => [m.entity, m.field, m.selector.join('.')]), [['geometry_1', 'polygon', 'features.0.geometry.rings'], ['geometry_2', 'polygon', 'features.1.geometry.rings']])
    assert.deepEqual(shapes(open), {})
    const late = await drawn({}, {}, { rings: [moved] })
    assert.deepEqual(late.mapped.filter(m => /^geometry/.test(m.entity)).map(m => m.selector[1]), [0, 2])
    assert.deepEqual(shapes(await drawn({}, { rings: [moved, hole] })), {})
  })
  // Each step has its own copy of the check: test them one at a time.
  test('Orange CA ' + source + ': both steps check the pieces', async () => {
    const pages = [
      [[{}, { [change[0]]: 'other', rings: [moved] }], {}, /conflicting parcel/],
      [[{}, { [layers[source][1]]: 'other', rings: [moved] }], {}, /conflicting parcel/],
      [[{}], { exceededTransferLimit: true }, /conflicting parcel/],
      [[{}, { rings: [] }], {}, /boundary/],
      [[{}, { rings: [moved.slice(0, 4)] }], {}, /boundaries/],
      [[{}, { rings: [moved.map(([x, y]) => [x + 5, y])] }], {}, /boundaries/],
      [[{}, { rings: [[moved[0], moved[1], moved[0]]] }], {}, /boundaries/],
    ]
    const address = '100 SAMPLE ST SANTA ANA'
    for (const [pieces, page, error] of pages) {
      let bad
      await assert.rejects(parcel(source, address, {}, pieces, page, 'prepare'), error, JSON.stringify(pieces))
      const row = ({ rings = [ring], ...own }) => ({ attributes: { [layers[source][1]]: id, ...layers[source][3](address), ...own }, geometry: { rings }, centroid: { x: -117.795, y: 33.705 } })
      await assert.rejects(parcel(source, address, {}, [{}], {}, body => (bad = { ...body, features: pieces.map(row), ...page })), error, JSON.stringify(pieces))
      assert.ok(bad)
    }
  })
  test('Orange CA ' + source + ': pieces that disagree are refused', async () => {
    for (const field of [layers[source][1], ...change])
      await assert.rejects(drawn({}, { [field]: 'other', rings: [moved] }), /conflicting parcel/, field)
    await assert.rejects(drawn(), /conflicting parcel/)
    await assert.rejects(parcel(source, '100 SAMPLE ST SANTA ANA', {}, [{}, { rings: [moved] }], { exceededTransferLimit: true }), /conflicting parcel/)
    for (const rings of [[], null, [moved.slice(0, 4)], [[moved[0], moved[1], moved[0]]], [moved.map(([x, y]) => [x + 5, y])], [moved, hole.slice(1)]])
      await assert.rejects(drawn({}, { rings }), /boundar/, JSON.stringify(rings))
    for (const centroid of [{ x: -117.7, y: 33.705 }, { x: -117.795, y: 33.8 }, {}])
      await assert.rejects(parcel('ocgis', '100 SAMPLE ST SANTA ANA', {}, [{ centroid }]), /centroid/, JSON.stringify(centroid))
  })
}

test('Orange CA tax: a bill with a tax and no values', async () => {
  const none = { alv: ' ', aiv: ' ', tav: ' ' }
  const tax = async fields => {
    const { tax: t } = await parcel('ocgis_tax', '100 SAMPLE ST SANTA ANA', fields)
    return [t.yearly_tax_amount, t.property_land_amount, t.property_building_amount, t.property_assessed_value_amount]
  }
  assert.deepEqual(await tax({}), [2.5, 100, 50, 150])
  assert.deepEqual(await tax({ ...none, ta: '1,339.00' }), [1339, undefined, null, undefined])
  assert.deepEqual(await tax({ ...none, ta: '.00' }), [0, undefined, null, undefined])
  assert.deepEqual(await tax({ alv: '0', aiv: '0', tav: '0' }), [2.5, 0, 0, 0])
  assert.deepEqual(await tax({ aiv: '.00', tav: '100', ta: '.00' }), [0, 100, 0, 100])
  const fed = async fields => fedBy(await parcel('ocgis_tax', '100 SAMPLE ST SANTA ANA', fields), 'tax')
  assert.deepEqual(await fed(none), ['name > tax_year', 'ta > yearly_tax_amount'])
  assert.deepEqual(await fed({}), ['name > tax_year', 'ta > yearly_tax_amount', 'alv > property_land_amount', 'aiv > property_building_amount', 'tav > property_assessed_value_amount'])
  for (const fields of [{ alv: ' ' }, { aiv: ' ' }, { tav: ' ' }, { alv: ' ', aiv: ' ' }, { ...none, tav: null }, { alv: undefined, aiv: undefined, tav: undefined }, { ...none, ta: ' ' }, { ta: '.' }, { ta: '.5' }, { ta: '-1.00' }])
    await assert.rejects(tax(fields), /Missing or invalid tax amount/, JSON.stringify(fields))
  await assert.rejects(tax({ tav: '151' }), /Conflicting assessment components/)
})

test('Orange CA permits: the printed status decides, the final date may be missing', async () => {
  const seen = async fields => {
    const { property_improvement: p } = await permit(fields)
    return [p.improvement_status, p.application_received_date, p.permit_close_date]
  }
  assert.deepEqual(await seen({}), ['Completed', '2020-01-02', '2020-02-01'])
  assert.deepEqual(await seen({ permitfinalized: null }), ['Completed', '2020-01-02', null])
  assert.deepEqual(await seen({ permitfinalized: day('2020-01-04') }), ['Completed', '2020-01-02', null])
  assert.deepEqual(await seen({ applicationreceived: day('2020-01-06') }), ['Completed', null, '2020-02-01'])
  const same = day('2020-01-05')
  assert.deepEqual(await seen({ applicationreceived: same, permitfinalized: same }), ['Completed', '2020-01-05', '2020-01-05'])
  for (const [casestatus, expected] of [['Issued', 'Permitted'], ['Void', 'Cancelled'], ['Withdrawn', 'Cancelled'], ['On Hold', 'OnHold'], ['Expired', null], ['Case Closed', null]])
    assert.deepEqual(await seen({ casestatus, permitfinalized: null }), [expected, '2020-01-02', null], casestatus)
  for (const casestatus of ['NSF', 'Ready to Issue', 'NULL', null, 'toString'])
    await assert.rejects(permit({ casestatus }), /issuance/, String(casestatus))
})

test('Orange CA permits: a missing ZIP is null, a joined number range is an error', async () => {
  const { normalized_address: a } = await permit({ address: '100 E Sample Ave Anaheim, Ca' })
  assert.deepEqual([a.city_name, a.postal_code], ['ANAHEIM', null])
  for (const address of ['100110 E Sample Ave Anaheim, Ca', '100110 E Sample Ave Anaheim, Ca 92805', ' Tract 100 Anaheim, Ca', '100 Sample Ave', '100 Sample Ave Anaheim, Ca 10001'])
    await assert.rejects(permit({ address }), /site|situs/, address)
})
