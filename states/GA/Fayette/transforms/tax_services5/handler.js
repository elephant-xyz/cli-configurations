// Fayette County's historical 2017 CAMA edition. The underlying polygon layer
// is named for its export date in 2018, not the assessment vintage.
const url =
  'https://services5.arcgis.com/Hg5aLg4LtSINzVWa/arcgis/rest/services/2017_CAMA/FeatureServer/0/query'
const clean = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
const missing =
  /\b(?:TBD|UNK|UNKNOWN|UNASSIGNED|UNNAMED|NONE|VACANT|NULL|NOT ASSIGNED|NO ADDRESS|N\/A|UNAVAILABLE|UNDEFINED)\b/
function parcelQuery(id) {
  if (typeof id !== 'string' || !/^\d{4}[A-Z0-9 ]{2}[A-Z0-9]{3,6}$/.test(id))
    throw invalidSourceRecord;
  return {
    where: ["PARID='" + id + "'"],
    outFields: ['*'],
    returnCentroid: ['true'],
    returnGeometry: ['true'],
    outSR: ['4326'],
    f: ['json'],
  }
}
function address(a) {
  const pre = clean(a.ADRDIR),
    post = clean(a.ADRSUF2),
    name = clean(a.ADRSTR),
    suf = clean(a.ADRSUF)
  const unit = clean(a.UNITNO),
    kind = clean(a.UNITDESC),
    dir = /^(?:N|S|E|W|NE|NW|SE|SW)?$/
  const number = String(a.ADRNO) + clean(a.ADRADD)
  const full = [number, pre, name, suf, post, kind, unit].filter(Boolean).join(' ')
  const legalUnit = /\b(?:UNIT|SUITE)\s*#?\s*([A-Z0-9-]+)/.exec(clean(a.PROP_LOC))
  if (
    ![
      'PHYSICAL_ADDRESS',
      'ADRNO',
      'ADRADD',
      'ADRDIR',
      'ADRSTR',
      'ADRSUF',
      'ADRSUF2',
      'UNITNO',
      'UNITDESC',
      'UNIT',
    ].every((k) => Object.hasOwn(a, k)) ||
    !Number.isSafeInteger(a.ADRNO) ||
    a.ADRNO <= 0 ||
    !/^\d+[A-Z]?$/.test(number) ||
    !dir.test(pre) ||
    !dir.test(post) ||
    !/^[A-Z0-9 .'-]+$/.test(name) ||
    !/[A-Z]/.test(name) ||
    /\b(?:UNIT|APT|STE|SUITE|BLDG|LOT)\b/.test(name) ||
    (suf && !/^[A-Z]+$/.test(suf)) ||
    missing.test(full) ||
    clean(a.PHYSICAL_ADDRESS) !== full ||
    (kind && !/^(UNIT|STE|SUITE|APT|#)$/.test(kind)) ||
    (kind && !unit) ||
    (unit && !/^[A-Z0-9][A-Z0-9-]*$/.test(unit)) ||
    (legalUnit && legalUnit[1] !== unit) ||
    (!unit && a.UNIT > 0)
  )
    throw invalidSourceRecord;
  // CITY, STATE and ZIP5 are owner mailing fields. This layer has no situs locality.
  return {
    country_code: 'US',
    county_name: 'Fayette',
    state_code: 'GA',
    city_name: null,
    postal_code: null,
    plus_four_postal_code: null,
    street_number: number,
    street_name: name,
    street_suffix_type: suf ? suf[0] + suf.slice(1).toLowerCase() : null,
    street_pre_directional_text: pre || null,
    street_post_directional_text: post || null,
    unit_identifier: unit || null,
    route_number: null,
  }
}
function unpack(data, id) {
  const feature = data.features?.[0],
    a = feature?.attributes
  if (
    data.error ||
    data.exceededTransferLimit ||
    data.features?.length !== 1 ||
    a?.PARID !== id ||
    a.PARCEL_NO !== id ||
    !(a.OBJECTID > 0)
  )
    throw invalidSourceRecord;
  address(a)
  return feature
}
function assessment(a) {
  if (
    ![a.LAND_TOTAL, a.BLDG_TOTAL, a.ASSD_VALUE, a.MKT_VALUE].every(
      (v) => Number.isFinite(v) && v >= 0,
    ) ||
    a.MKT_VALUE <= 0 ||
    a.LAND_TOTAL + a.BLDG_TOTAL !== a.MKT_VALUE ||
    a.ASSD_VALUE > a.MKT_VALUE
  )
    throw Error('Missing or inconsistent 2017 assessment')
  return {
    tax_year: 2017,
    property_building_amount: a.BLDG_TOTAL,
    property_land_amount: a.LAND_TOTAL,
    property_assessed_value_amount: a.ASSD_VALUE,
    property_market_value_amount: a.MKT_VALUE,
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  }
}
async function mapPreparedRecord({ input, writeRelationship, writeJson, readCaptureBytes, map }) {
  const captures = input.captures.captures
  const id = /^PARID='([^']+)'$/.exec(
    captures.find((c) => c.name === 'parcel')?.request?.multiValueQueryString?.where?.[0],
  )?.[1]
  const link = (type, from, to) =>
    writeRelationship({ name: 'rel_' + type + '_' + from + '_' + to, type, from, to })
  const source = (name) => 'source_http_request_' + name
  const seen = new Set()
  async function read(name, want) {
    const request = captures.find((c) => c.name === name)?.request,
      q = request?.multiValueQueryString
    if (
      seen.has(name) ||
      request?.method !== 'GET' ||
      request.url !== url ||
      Object.keys(request).some((k) => !['url', 'method', 'multiValueQueryString'].includes(k)) ||
      !q ||
      Object.keys(q).length !== Object.keys(want).length ||
      Object.entries(want).some(
        ([k, v]) => !Array.isArray(q[k]) || q[k].length !== 1 || q[k][0] !== v[0],
      )
    )
      throw Error('Unexpected Fayette capture ' + name)
    seen.add(name)
    await writeJson(source(name), request)
    const doc = input.capture_documents?.[name]
    if (doc) await link('source_http_request_has_source_document', source(name), doc)
    return JSON.parse(readCaptureBytes(name).toString())
  }
  async function entity(type, value, suffix = '', cite = true) {
    const name = type + suffix
    await writeJson(name, value)
    if (cite) await link(type + '_has_source_http_request', name, source('parcel'))
    return name
  }
  // Record which parcel attribute (or centroid/ring) fed each written field. Map only written fields.
  const trace = (key, value, type, suffix, ...fields) => {
    const selector = ['features', 0, ...(Array.isArray(key) ? key : ['attributes', key])]
    for (const field of fields)
      if (value[field] != null) map('parcel', selector, { entity: type + suffix, field, class: type })
  }
  const data = await read('parcel', parcelQuery(id))
  const feature = unpack(data, id),
    a = feature.attributes,
    site = address(a)
  const legal = clean(a.PROP_LOC)
  const property = {
    parcel_identifier: id,
    property_type: site.unit_identifier ? 'Unit' : 'LandParcel',
    property_legal_description_text:
      /\b(?:LOT|TRACT|UNIT|ACRES?|ACS|BLK|BLOCK)\b/.test(legal) && !missing.test(legal)
        ? legal
        : null,
  }
  if (clean(a.SUBDIVISION) && !missing.test(clean(a.SUBDIVISION)))
    property.subdivision = clean(a.SUBDIVISION)
  if (clean(a.ZONING) && !missing.test(clean(a.ZONING))) property.zoning = clean(a.ZONING)
  if (a.YRBLT) {
    if (!Number.isInteger(a.YRBLT) || a.YRBLT < 1600 || a.YRBLT > 2018)
      throw Error('Invalid building year')
    property.property_structure_built_year = a.YRBLT
  }
  if (a.YRBLT && a.BLDG_TOTAL > 0) property.build_status = 'Improved'
  const usage = { R: 'Residential', C: 'Commercial', I: 'Industrial', A: 'Agricultural' }
  if (/^[RCIA]\d$/.test(a.BLDG_CODE) && a.BLDG_CODE[0] === a.LAND_CODE?.[0])
    property.property_usage_type = usage[a.BLDG_CODE[0]]
  trace('PARID', property, 'property', '', 'parcel_identifier')
  if (site.unit_identifier) trace('UNITNO', property, 'property', '', 'property_type')
  trace('PROP_LOC', property, 'property', '', 'property_legal_description_text')
  trace('SUBDIVISION', property, 'property', '', 'subdivision')
  trace('ZONING', property, 'property', '', 'zoning')
  trace('YRBLT', property, 'property', '', 'property_structure_built_year', 'build_status')
  trace('BLDG_TOTAL', property, 'property', '', 'build_status')
  trace('BLDG_CODE', property, 'property', '', 'property_usage_type')
  trace('LAND_CODE', property, 'property', '', 'property_usage_type')
  await entity('property', property)
  trace('ADRNO', site, 'normalized_address', '', 'street_number')
  if (clean(a.ADRADD)) trace('ADRADD', site, 'normalized_address', '', 'street_number')
  trace('ADRSTR', site, 'normalized_address', '', 'street_name')
  trace('ADRSUF', site, 'normalized_address', '', 'street_suffix_type')
  trace('ADRDIR', site, 'normalized_address', '', 'street_pre_directional_text')
  trace('ADRSUF2', site, 'normalized_address', '', 'street_post_directional_text')
  trace('UNITNO', site, 'normalized_address', '', 'unit_identifier')
  await link('property_has_address', 'property', await entity('normalized_address', site))
  const original_url =
    url +
    '?' +
    Object.entries(parcelQuery(id))
      .map(
        ([k, v]) =>
          k + '=' + encodeURIComponent(v[0]).replaceAll("'", '%27').replaceAll('*', '%2A'),
      )
      .join('&')
  const file = await entity('file', { name: 'Fayette GA 2017 CAMA ' + id, original_url })
  await link('property_has_file', 'property', file)
  const lot = /\bLOT\s+([A-Z0-9-]+)/.exec(legal)?.[1],
    block = /\b(?:BLK|BLOCK)\s+([A-Z0-9-]+)/.exec(legal)?.[1]
  const { x: longitude, y: latitude } = feature.centroid ?? {}
  if (
    data.spatialReference?.wkid !== 4326 ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    longitude < -84.7 ||
    longitude > -84.3 ||
    latitude < 33.2 ||
    latitude > 33.6
  )
    throw invalidSourceRecord;
  trace(['centroid'], { longitude, latitude }, 'location', '', 'longitude', 'latitude')
  trace('PROP_LOC', { lot, block }, 'location', '', 'lot', 'block')
  await link(
    'property_has_location',
    'property',
    await entity('location', {
      longitude,
      latitude,
      lot: lot || null,
      block: block || null,
      township: null,
      range: null,
      section: null,
    }),
  )
  const tax = assessment(a)
  trace('BLDG_TOTAL', tax, 'tax', '', 'property_building_amount')
  trace('LAND_TOTAL', tax, 'tax', '', 'property_land_amount')
  trace('ASSD_VALUE', tax, 'tax', '', 'property_assessed_value_amount')
  trace('MKT_VALUE', tax, 'tax', '', 'property_market_value_amount')
  await link('property_has_tax', 'property', await entity('tax', tax))
  const exempt = /^L[A-Z0-9]+$/.test(clean(a.HSTD_EXEMP))
  if (exempt) trace('HSTD_EXEMP', { exemption_type: 1 }, 'tax_exemption', '', 'exemption_type')
  if (exempt) await entity('tax_exemption', { tax_year: 2017, exemption_type: 'Homestead' })
  await link('tax_has_file', 'tax', file)
  if (exempt) await link('tax_has_exemptions', 'tax', 'tax_exemption')

  if (seen.size !== captures.length) throw invalidSourceRecord;
}

const invalidSourceRecord = Symbol("invalidSourceRecord")


export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  // Other consumers use these captures from the same unchanged source archive.
  const other = new Set(["last","prev"])
  const captures = archive.captures.filter(capture => !other.has(capture.name.replace(/\d+/g, '#')))
  if (!captures.length) return context.reject('MISSING_REQUIRED_CAPTURE')
  const input = { ...context.input, captures: { ...archive, captures } }

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
      map: (...args) => { pending.push(['map', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
