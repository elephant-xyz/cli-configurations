const clean = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
function parcel(v) {
  if (typeof v !== 'string' || !/^[A-Z0-9][A-Z0-9+-]{3,29}$/.test(v) || !/[1-9]/.test(v))
    throw Error('Invalid Marion parcel identifier')
  return v
}
function situs(line, second = '', city = '', zip = '') {
  // `100 NE SAMPLE ST ALL UNITS` is the whole building.
  let street = clean(line).toUpperCase().replace(/\./g, '').replace(/ ALL UNITS$/, '')
  const unknown =
    /\b(?:UNKNOWN|UNASSIGNED|UNNAMED|NONE|NULL|TBD|VACANT|REDACTED|CONFIDENTIAL|EXEMPT|NO ADDRESS|N\/A|UNK|UNAVAILABLE|NO SITUS|NO STREET|UNDETERMINED|UNDISCLOSED|UNDEFINED|INVALID|NOT AVAILABLE|NOT ASSIGNED|NOT APPLICABLE|NO LOCATION|NO SITE ADDRESS|UNADDRESSED|UNDEVELOPED|UNRATED|UNLOCATED|NOT PROVIDED|NOT KNOWN|NO ROAD|NO ADDRESS ASSIGNED|TO BE DETERMINED|NO NAME|NO PHYSICAL ADDRESS|WITHHELD)\b/
  city = clean(city).toUpperCase()
  zip = clean(zip)
  if (
    unknown.test(street) ||
    unknown.test(city) ||
    (city && !/^[A-Z][A-Z '-]+$/.test(city)) ||
    (zip && !/^(?!00000|99999)\d{5}$/.test(zip))
  )
    throw Error('Invalid situs')
  let unit = null
  const u = /(?:^|\s)(?:(?:UNIT|APT|STE|SUITE|APARTMENT)\s+|#)\s*#?([A-Z0-9-]+)$/
  const extra = clean(second).toUpperCase()
  const onStreet = street.match(u)
  if (onStreet) {
    unit = onStreet[1]
    street = street.slice(0, onStreet.index)
  }
  // The second line can be another whole address on the parcel, such as a second house or the next
  // unit. The first line is used then: the lowest number, and nearly always the one on the state's roll.
  const another = /^[1-9]\d*[A-Z]? (?!(?:UNIT|APT|STE|SUITE|APARTMENT|BLDG|LOT)\b|#).*[A-Z]/.test(extra)
  if (extra && !another) {
    const m = extra.match(u)
    if (unit || !m || m.index !== 0) throw Error('Conflicting or unsupported secondary address')
    unit = m[1]
  }
  if (unit && (unknown.test(unit) || !/[A-Z0-9]/.test(unit))) throw Error('Ambiguous unit')
  if (/#|\b(?:UNIT|APT|STE|SUITE|APARTMENT|BLDG|LOT|PO BOX|BARN \d+)\b/.test(street) || !/^[A-Z0-9 '-]+$/.test(street))
    throw Error('Ambiguous street')
  const words = street.split(' '),
    number = words.shift()
  if (!/^[1-9]\d*[A-Z]?$/.test(number)) throw Error('Missing street number')
  const dir = /^(?:N|NE|E|SE|S|SW|W|NW)$/
  const pre = words.length > 1 && dir.test(words[0]) ? words.shift() : null
  const post = words.length > 1 && dir.test(words.at(-1)) ? words.pop() : null
  const long = {
    LANE: 'LN',
    ROAD: 'RD',
    PLACE: 'PL',
    COURSE: 'CRSE',
    AVENUE: 'AVE',
    DRIVE: 'DR',
    BOULEVARD: 'BLVD',
    CIRCLE: 'CIR',
    STREET: 'ST',
    COURT: 'CT',
    TERRACE: 'TER',
    TRAIL: 'TRL',
    HIGHWAY: 'HWY',
  }
  const last = words.at(-1)
  const suffix =
    words.length > 1 &&
    'Ave Blvd Cir Ct Crse Dr Hwy Ln Loop Pl Pkwy Rd St Ter Trl Way Run Pass Sq Trce Path Xing Plz Gln'
      .split(' ')
      .find((k) => k.toUpperCase() === (long[last] || last))
  if (suffix) words.pop()
  if (
    !words.length ||
    /^(?:0+|NA|NONE|N A|TEST|TBD|TBA|NOT ON FILE)$/.test(words.join(' ')) ||
    words.some((w) => dir.test(w)) ||
    !/[A-Z1-9]/.test(words.join(''))
  )
    throw Error('Invalid street name')
  return {
    street_number: number,
    street_name: words.join(' '),
    street_pre_directional_text: pre,
    street_suffix_type: suffix || null,
    street_post_directional_text: post,
    unit_identifier: unit,
    route_number: null,
    city_name: city || null,
    postal_code: zip || null,
    plus_four_postal_code: null,
    county_name: 'Marion',
    state_code: 'FL',
    country_code: 'US',
  }
}
// Type a parcel by its Florida DOR use code: 02 mobile home, 04 condominium and 05 cooperative units, else land.
// A Unit must carry its unit number, so a unit whose situs has none stays LandParcel.
function typeOf(code, address) {
  const type = { 2: 'ManufacturedHome', 4: 'Unit', 5: 'Unit' }[Number(code)] || 'LandParcel'
  return type === 'Unit' && !address.unit_identifier ? 'LandParcel' : type
}
const url = 'https://gis.marionfl.org/public/rest/services/General/ParcelsAndSubdivisions/MapServer/0/query'
const where = (id) => "PARCEL='" + id + "'"
function one(data) {
  if (data.error || data.exceededTransferLimit || !Array.isArray(data.features) || data.features.length !== 1)
    throw Error('Expected one complete Marion parcel')
  const row = data.features[0].attributes
  const id = parcel(row.PARCEL)

  return { row, id, address: situs(row.SITUS_1, row.SITUS_2) }
}
// Map the attribute behind each written address field. A unit comes from the second line when that line is only a unit.
function mapSitus(from, address, row, line, second, city, zip) {
  const street = [
    'street_number',
    'street_name',
    'street_pre_directional_text',
    'street_suffix_type',
    'street_post_directional_text',
  ]
  from(line, 'normalized_address', ...street.filter((f) => address[f]))
  if (address.unit_identifier)
    from(second && /^\D/.test(clean(row[second])) ? second : line, 'normalized_address', 'unit_identifier')
  if (address.city_name) from(city, 'normalized_address', 'city_name')
  if (address.postal_code) from(zip, 'normalized_address', 'postal_code')
}
export async function handler({ input, map, readCapture, writeJson, writeRelationship }) {
  const caps = input.captures.captures
  if (caps.length !== 1 || caps[0].name !== 'record' || caps[0].request.method !== 'GET')
    throw Error('Unexpected record capture')
  const request = caps[0].request
  const { id, row, address } = one(JSON.parse(await readCapture('record')))
  const q = request.multiValueQueryString
  if (request.url !== url || q?.where?.length !== 1 || q.where[0] !== where(id) || q.outFields?.[0] !== '*')
    throw Error('Mismatched parcel request')
  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  await writeJson('source_http_request', request)
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.record)
  async function emit(type, row, name = type, cite = true) {
    await writeJson(name, row)
    if (cite) await link(type + '_has_source_http_request', name, 'source_http_request')
  }
  // Record that attribute `key` of the parcel fed each listed field. Call it only for written fields: a mapped field
  // missing from its output fails the transform.
  const from = (key, entity, ...fields) => {
    for (const field of fields) map('record', ['features', 0, 'attributes', key], { entity, field })
  }
  mapSitus(from, address, row, 'SITUS_1', 'SITUS_2')
  await emit('normalized_address', address)
  // ZIP and ADD_* accompany owner correspondence. Only SITUS_* describes the property.
  const g = row
  const home = g.TYPE1 === '1F' && g.RESBLDS === 1 && g.BLDS === 1
  const built = home && g.YRBLT1 >= 1700 && g.YRBLT1 < 3000 ? g.YRBLT1 : undefined
  const zones = [...new Set([g.ZONE1, g.ZONE2, g.ZONE3].map(clean).filter(Boolean))]
  from('PARCEL', 'property', 'parcel_identifier')
  if (clean(g.PC)) from('PC', 'property', 'property_type')
  if (built) from('YRBLT1', 'property', 'property_structure_built_year')
  if (home) for (const k of ['TYPE1', 'RESBLDS', 'BLDS']) from(k, 'property', 'property_usage_type')
  if (g.BLDS > 0) from('BLDS', 'property', 'build_status')
  for (const k of ['ZONE1', 'ZONE2', 'ZONE3']) if (clean(g[k])) from(k, 'property', 'zoning')
  await emit('property', {
    parcel_identifier: id,
    property_type: typeOf(clean(g.PC), address),
    property_legal_description_text: null,
    property_structure_built_year: built,
    property_usage_type: home ? 'Residential' : undefined,
    build_status: g.BLDS > 0 ? 'Improved' : undefined,
    zoning: zones.join(', ') || undefined,
  })
  const location = {
    township: clean(g.TWP) || null,
    range: clean(g.RGE) || null,
    section: clean(g.SEC) || null,
    block: null,
  }
  for (const [k, f] of [['TWP', 'township'], ['RGE', 'range'], ['SEC', 'section']])
    if (location[f]) from(k, 'location', f)
  // The group requires a location. Cite the parcel only when the location holds a value read from it.
  await emit('location', location, 'location', Boolean(location.township || location.range || location.section))
  await link('property_has_address', 'property', 'normalized_address')
  await link('property_has_location', 'property', 'location')
  await emit('file', {
    name: 'Marion County parcel assessment',
    original_url: input.captures.sourceUrl.replaceAll('*', '%2A'),
  })
  await link('property_has_file', 'property', 'file')
  // Only month and year are published. Keep the price without synthesizing a day.
  if (g.PR_1 > 0) {
    from('PR_1', 'sales_history', 'purchase_price_amount')
    await emit('sales_history', { purchase_price_amount: g.PR_1, ownership_transfer_date: null })
    await link('property_has_sales_history', 'property', 'sales_history')
    await link('sales_history_has_file', 'sales_history', 'file')
  } else throw Error('No priced transfer')
}
