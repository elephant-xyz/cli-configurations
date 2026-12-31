const tidy = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const upper = (s) => tidy(s).toUpperCase()
const isSuffix = (s) =>
  /^(ST|RD|PL|DR|TRCE|CIR|AVE|CT|LN|BLVD|TRL|PKWY|HWY|TER|WAY|PT|CV|XING|PASS|RDG|PLZ|WALK|PATH|RUN|SQ|BND|GLN|LOOP|VW|HL|CRK|GRV|MNR|MDW|VLY|PARK|HTS|LNDG|SPGS|LK)$/.test(s)
// "UNIT 3", "PHASE 2 UNIT 1 & 2", "PH II-A", "BLOCK E": names and numbers of plat sections only.
const isPlatSection = (unit) => {
  const words = unit.split(/[ &-]+/)
  const word = /^(?:UNIT|PHASE|PH|SECTION|SEC|BLOCK|LOT|PARCEL|TRACT|TR)?(\d+[A-Z]?|[IVX]+[A-Z]?|[A-Z]\d*|ONE)?$/
  return /^(?:UNIT|PH|SEC|BLOCK|LOT|PARCEL|TR)/.test(unit) && words.every((w) => word.test(w)) && words.some((w) => word.exec(w)[1])
}
function street(line) {
  const tokens = upper(line).replace(/\./g, '').split(' ')
  // Vacant land has a street but no number, or the number 0.
  const street_number = /^\d+[A-Z]?$/.test(tokens[0]) ? tokens.shift().replace(/^0$/, '') || null : null
  if (
    (street_number !== null && !/^[1-9]\d*[A-Z]?$/.test(street_number)) ||
    !tokens.length ||
    !/[A-Z]/.test(tokens.join('')) ||
    /\b(?:UNASSIGNED|UNKNOWN|NONE|NULL|TBD|VACANT|NO ADDRESS|UNAVAILABLE|N\/A|UNDETERMINED|NOT ASSIGNED|UNNAMED)\b|[,&/]/.test(
      upper(line),
    ) ||
    /\b(APT|STE|UNIT|SUITE)\b|#/.test(upper(line))
  )
    throw invalidSourceRecord
  const dir = (s) => /^(N|S|E|W|NE|NW|SE|SW)$/.test(s)
  const post = dir(tokens[tokens.length - 1]) ? tokens.pop() : null
  const suffixes = {
    STREET: 'ST',
    ROAD: 'RD',
    PLACE: 'PL',
    DRIVE: 'DR',
    TRACE: 'TRCE',
    CIRCLE: 'CIR',
    AVENUE: 'AVE',
    COURT: 'CT',
    LANE: 'LN',
    BOULEVARD: 'BLVD',
    TRAIL: 'TRL',
    PARKWAY: 'PKWY',
    HIGHWAY: 'HWY',
    TERRACE: 'TER',
  }
  const last = tokens[tokens.length - 1]
  const suffix = suffixes[last] || last
  const hasSuffix = tokens.length > 1 && isSuffix(suffix)
  if (hasSuffix) tokens.pop()
  const pre = tokens.length > 1 && dir(tokens[0]) ? tokens.shift() : null
  // A single letter inside a name with a street type is an initial.
  const initial = (s, i) => hasSuffix && s.length === 1 && i > 0 && i < tokens.length - 1
  if (!tokens.length || tokens.some((s, i) => dir(s) && !initial(s, i))) throw invalidSourceRecord
  // Without a number only a suffix or a highway number shows that this is a street.
  if (!street_number && !hasSuffix && !/^(?:(?:STATE )?(?:HIGHWAY|HWY|ROUTE) \d+|I-\d+)$/.test(tokens.join(' ')))
    throw invalidSourceRecord
  return {
    street_number,
    street_name: tokens.join(' '),
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: hasSuffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
  }
}

// The GIS PIN and assessor PIN contain a literal space. Do not trim or compact it.
async function mapPreparedRecord({ input, map, readCapture, writeJson, writeRelationship }) {
  const { captures, assembly, request_identifier: id } = input.captures
  const [parcel] = captures
  if (captures.length !== 1 || parcel.name !== 'parcel' ||
      typeof id !== 'string' || !/^\d{5}[A-Z]? [A-Z0-9]{4,7}$/.test(id) ||
      assembly?.dataset !== 'parcel_pages' || assembly.assembler !== 'by_parcel' ||
      assembly.record_key !== id || (input.parcel && input.parcel.parcel_identifier !== id) ||
      assembly.sources?.length !== 1 || assembly.sources[0].source_id !== 'gis_pages' ||
      parcel.request.method !== 'GET' || parcel.request.url !== 'https://services5.arcgis.com/m528W8U8YDYeMPrQ/ArcGIS/rest/services/Clayton_GIS_SD_TAXPARCELS/FeatureServer/0/query')
    throw invalidSourceRecord
  const data = JSON.parse(await readCapture(parcel.name))
  const p = data.features?.[0]?.attributes
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1 ||
      data.spatialReference?.wkid !== 4326 || p?.PARCELID !== id ||
      // The link drops the last letter of a few parcel numbers.
      ![id, id.replace(/[A-Z]$/, '')].some((pin) =>
        p.PROPCARD === 'https://publicaccess.claytoncountyga.gov/Datalets/Datalet.aspx?mode=&UseSearch=no&pin=' + encodeURIComponent(pin)) ||
      !Number.isSafeInteger(p.OBJECTID) || p.OBJECTID <= 0)
    throw invalidSourceRecord
  const where = parcel.request.multiValueQueryString?.where
  if (!Array.isArray(where) || where.length !== 1 || typeof where[0] !== 'string')
    throw invalidSourceRecord
  const parts = where[0].split(' AND OBJECTID > ')
  if (parts.length > 2 ||
      (parts.length === 2 && (!/^[1-9]\d*$/.test(parts[1]) || Number(parts[1]) >= p.OBJECTID)) ||
      (parts[0] !== '1=1' && (!/^PARCELID IN \('\d{5}[A-Z]? [A-Z0-9]{4,7}'(?:,'\d{5}[A-Z]? [A-Z0-9]{4,7}')*\)$/.test(parts[0]) ||
        !parts[0].includes("'" + id + "'"))))
    throw invalidSourceRecord

  const city = upper(p.SITECITY)
  const zip = tidy(p.SITEZIP5)
  // UNIT is paired with LOT in the assessor's subdivision data. It usually names the plat
  // section, not a suite. Anything else, or a condominium's UNIT, can be a real unit.
  const unit = upper(p.UNIT)
  const realUnit = unit && (/CONDO/.test(upper(p.LANDUSED)) || !isPlatSection(unit))
  const full = upper(p.SITEADDRES)
  const streetName = upper(p.STREETNAME)
  const number = upper(p.STREETNO)
  // STREETNAME holds 20 characters. The full address may only finish the cut word and add the street type.
  const printed = tidy(number + ' ' + streetName)
  const [, wordEnd, type] = /^([A-Z]*)(?: ([A-Z]+))?$/.exec(full.slice(printed.length)) ?? []
  const wasCut = p.STREETNAME?.length === 20 && full.startsWith(printed) && (type ? isSuffix(type) : wordEnd) &&
    (wordEnd || !isSuffix(streetName.split(' ').at(-1)))
  if (!streetName || realUnit || !(full === printed || wasCut) ||
      (zip && !/^3\d{4}$/.test(zip)) ||
      (city && (!/^[A-Z][A-Z '-]+$/.test(city) || /^(UNKNOWN|NONE|NULL|TBD|VACANT|NA)$/.test(city))))
    throw invalidSourceRecord
  const address = {
    ...street(p.SITEADDRES),
    city_name: city || null,
    postal_code: zip || null,
    plus_four_postal_code: null,
    state_code: 'GA',
    country_code: 'US',
    county_name: 'Clayton',
    route_number: null,
    unit_identifier: null,
  }
  if ((address.street_number ?? '') !== number.replace(/^0$/, '')) throw invalidSourceRecord
  // A Single Family Residential Condominium is a Unit when its address carries the unit; every other land use is land.
  const property_type =
    upper(p.LANDUSED) === 'SINGLE FAMILY RESIDENTIAL CONDOMINIUM' && address.unit_identifier ? 'Unit' : 'LandParcel'
  const property = {
    parcel_identifier: id,
    property_type,
    property_legal_description_text: null,
    zoning: tidy(p.ZONE) || null,
  }
  if (/^RESIDENTIAL\b/.test(upper(p.LANDUSED))) property.property_usage_type = 'Residential'
  if (Number.isInteger(p.YEARBUILT) && p.YEARBUILT >= 1700 && p.YEARBUILT <= 2024) {
    property.property_structure_built_year = p.YEARBUILT
    property.build_status = 'Improved'
  }
  const lotNumber = /^LOT ([0-9]+[A-Z]?)$/.exec(upper(p.LOT))?.[1]
  // Record which parcel attribute fed each written field. Call it only for written fields: a mapped field missing
  // from its output fails the transform.
  const from = (key, entity, ...fields) => {
    const selector = key === 'rings' ? ['features', 0, 'geometry', 'rings'] : ['features', 0, 'attributes', key]
    for (const field of fields) map('parcel', selector, { entity, field })
  }
  from('PARCELID', 'property', 'parcel_identifier')
  if (property.zoning) from('ZONE', 'property', 'zoning')
  if (tidy(p.LANDUSED)) from('LANDUSED', 'property', 'property_type')
  if (property.property_usage_type) from('LANDUSED', 'property', 'property_usage_type')
  if (property.property_structure_built_year)
    from('YEARBUILT', 'property', 'property_structure_built_year', 'build_status')
  // SITEADDRES holds the whole situs street; county, state and country are constants.
  from('SITEADDRES', 'normalized_address', ...['street_number', 'street_name', 'street_suffix_type',
    'street_pre_directional_text', 'street_post_directional_text'].filter((field) => address[field] != null))
  if (address.city_name) from('SITECITY', 'normalized_address', 'city_name')
  if (address.postal_code) from('SITEZIP5', 'normalized_address', 'postal_code')
  if (lotNumber) from('LOT', 'location', 'lot')
  from('PARCELID', 'parcel', 'parcel_identifier')
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  const key = 'source_http_request_parcel'
  await writeJson(key, parcel.request)
  if (input.capture_documents?.parcel)
    await link('source_http_request_has_source_document', key, input.capture_documents.parcel)
  async function entity(type, value) {
    await writeJson(type, value)
    await link(type + '_has_source_http_request', type, key)
  }
  await entity('property', property)
  await entity('normalized_address', address)
  await link('property_has_address', 'property', 'normalized_address')
  // The group requires a location. Cite the layer only when the location holds its lot number.
  const location = { lot: lotNumber ?? null, block: null, section: null, township: null, range: null }
  if (lotNumber) await entity('location', location)
  else await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  await entity('parcel', { parcel_identifier: id })
  await link('property_has_parcel', 'property', 'parcel')
  // Zero acreage is common even on improved lots and is not a measured area.
  const acres = p.ACERAGE
  if (Number.isFinite(acres) && acres > 0) {
    const lot = {
      lot_type: acres > 0.25 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
      lot_size_acre: acres,
      lot_area_sqft: Math.round(acres * 43560),
      landscaping_features: null,
      view: null,
      fencing_type: null,
      fence_height: null,
      fence_length: null,
      driveway_material: null,
      driveway_condition: null,
      lot_condition_issues: null,
      lot_length_feet: null,
      lot_width_feet: null,
    }
    from('ACERAGE', 'lot', 'lot_type', 'lot_size_acre', 'lot_area_sqft')
    await entity('lot', lot)
    await link('property_has_lot', 'property', 'lot')
  }
  const rings = data.features[0].geometry?.rings
  // A single polygon can only represent a parcel with one complete exterior ring.
  if (Array.isArray(rings) && rings.length === 1) {
    if (!Array.isArray(rings[0]) || rings[0].some(point => !Array.isArray(point) || point.length !== 2))
      throw invalidSourceRecord
    const polygon = rings[0].map(([longitude, latitude]) => ({ longitude, latitude }))
    if (polygon.length < 4 || JSON.stringify(polygon[0]) !== JSON.stringify(polygon.at(-1)) ||
        polygon.some(({ longitude, latitude }) => !Number.isFinite(longitude) || !Number.isFinite(latitude) ||
          Math.abs(longitude) > 180 || Math.abs(latitude) > 90))
      throw invalidSourceRecord
    from('rings', 'geometry', 'polygon')
    await entity('geometry', { polygon })
    await link('parcel_has_geometry', 'parcel', 'geometry')
  }
}

const invalidSourceRecord = Symbol('invalidSourceRecord')

export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  const input = context.input

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = []
  const mapped = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
      map: (...args) => { mapped.push(args) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
  for (const args of mapped) await context.map(...args)
}
