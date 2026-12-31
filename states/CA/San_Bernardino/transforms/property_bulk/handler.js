const text = (value) => String(value ?? '').trim() || null

// Some street names hold the unit: "SAMPLE OAK UNIT 73", "SAMPLE OAK - UNIT 9", "SAMPLE OAK #20".
function splitUnit(name) {
  const [, street, unit] = /^(.*[A-Z0-9])[ -]+(?:UNIT +|# *)(\d{1,4}[A-Z]?|[A-Z]\d*)$/.exec(text(name)?.toUpperCase()) ?? []
  return unit && !/^0+$/.test(unit) ? [street, unit] : [name, null]
}

const inName = { ST: 'ST', STREET: 'ST', AVE: 'AVE', AVENUE: 'AVE', RD: 'RD', ROAD: 'RD', BLVD: 'BLVD', DR: 'DR', DRIVE: 'DR', LN: 'LN', LANE: 'LN',
  CT: 'CT', COURT: 'CT', PL: 'PL', PLACE: 'PL', CIR: 'CIR', CIRC: 'CIR', CIRCLE: 'CIR', WAY: 'WAY', HWY: 'HWY', PKWY: 'PKWY', TRL: 'TRL', RTE: 'RTE' }

function address(number, direction, name, suffix, city, zip, vacant) {
  let street = text(name)?.toUpperCase()
  let dir = text(direction)?.toUpperCase() ?? null
  // TR is Trail: the county file writes most of these streets with TRL as well, none but one with TER.
  let type = text(suffix)?.toUpperCase().replace(/^TR$/, 'TRL')
  let post = null
  // One source leaves an unknown ZIP empty, the other prints 00000.
  const noZip = /^(?:0{5})?$/.test(text(zip) ?? '')
  const noNumber = /^0?$/.test(text(number) ?? '')
  // The name can hold the direction or the street type of an empty field: "N SAMPLE", "SAMPLE CIRCLE W".
  const [, before, rest] = (!dir && /^([NSEW]) +([A-Z0-9].*)$/.exec(street)) || []
  if (before && !Object.hasOwn(inName, rest) && !/^(?:OF|AND|HALF|SIDE)\b|^\d+\//.test(rest)) [dir, street] = [before, rest]
  const [, stem, kind, after] = (!type && /^(.*[^ ]) +([A-Z]{2,})(?: +([NSEW]))?$/.exec(street)) || []
  // Only where an address without a number or ZIP needs the type is a plain "SAMPLE DR" taken apart.
  if (after ? /^(?:CIR|DR|PKWY)$/.test(inName[kind]) : (noNumber || noZip) && Object.hasOwn(inName, kind ?? ''))
    [street, type, post] = [stem, inName[kind], after ?? null]
  // The whole name of a street, not its type.
  const lettered = !type && /^AVE(?:NUE)? [A-Z]$/.test(street)
  // The county files write Twentynine Palms with a number and cut "SILVER LAKES (HELENDALE)" short.
  const town = text(city)
    ?.toUpperCase()
    .replace(/^29 PALMS$/, 'TWENTYNINE PALMS')
    .replace(/^FT\. IRWIN$/, 'FORT IRWIN')
    .replace(/^SILVER LAKES \(HELEND(?:ALE\)?)?$/, 'SILVER LAKES')
  const postal = /^(\d{5})(?:-?(\d{4}))?$/.exec(text(zip))
  const suffixes =
    'St Ave Blvd Cir Ct Dr Ln Pkwy Pl Rd Ter Trl Way Aly Hwy Sq Loop Path Pass Row Walk Cmn Cv Expy Trce Grv Vw Pt Run Vis Cres Plz Fwy Xing Rdg Gln Mtn Rte'.split(
      ' ',
    )
  const typeCode = suffixes.find((s) => s.toUpperCase() === type)
  // An address without a number or ZIP needs a clear street: no unit label, other number,
  // cut route name, intersection or relative place.
  const clear =
    (typeCode || lettered) &&
    !/[^A-Z0-9 '-]|^(?:(?:US|STATE|COUNTY)$|(?:UNNAMED|UNKNOWN|PRIVATE)\b|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:AND|AT|OFF?|NEAR) )/.test(street)
  // The lexicon accepts a missing house number for a LandParcel without a building only.
  const numberless = vacant && clear && noNumber
  const missing =
    /^(?:UNKNOWN|UNASSIGNED|NONE|NULL|N\/?A|NOT AVAILABLE|VACANT|NO ADDRESS|UNNAMED|TBD|PRIVATE|ADDRESS NOT ASSIGNED)$|PROTECTED|GOV\.? CODE/
  if (
    !(numberless || /^[1-9]\d*[A-Z]?$/.test(text(number) ?? '')) ||
    !street ||
    !/[A-Z0-9]/.test(street) ||
    missing.test(street) ||
    /#|\b(?:APT|UNIT|SUITE|STE|E|N|NE|NW|S|SE|SW|W)\b/.test(street) ||
    (dir && !/^(N|S|E|W|NE|NW|SE|SW)$/.test(dir)) ||
    (type && !typeCode) ||
    (typeCode === 'Rte' && /^(?:US|STATE|COUNTY)$/.test(street)) ||
    !town ||
    !/^[A-Z][A-Z '-]*$/.test(town) ||
    missing.test(town) ||
    // The post office of Sandy Valley is in Nevada.
    !((noZip && clear) || /^9[0-6]\d{3}$/.test(postal?.[1]) || (town === 'SANDY VALLEY' && postal?.[1] === '89019'))
  )
    return null
  return {
    street_number: numberless ? null : text(number),
    street_pre_directional_text: dir,
    street_name: street,
    street_suffix_type: typeCode ?? null,
    street_post_directional_text: post,
    unit_identifier: null,
    route_number: null,
    city_name: town,
    county_name: 'San Bernardino',
    state_code: 'CA',
    country_code: 'US',
    postal_code: noZip ? null : postal[1],
    plus_four_postal_code: postal?.[2] ?? null,
  }
}

const parcels =
  'https://services.arcgis.com/aA3snZwJfFkVyDuP/arcgis/rest/services/Internal_SB_County_Parcels_ForPublicView/FeatureServer/0/query'

// Read an Assessor use code (0530, 530 or "0530 | CONDO"): 0530 condominium and 0536 detached condominium are
// units when the situs names the unit; 0520, 0525 and 0526 are mobile homes (on fee land, in a subdivision,
// affixed under H&S Code 18551). Everything else, and a condominium without a unit, is the parcel.
function propertyType(code, unit) {
  const use = /^0?(\d{3})(?:\s*\|.*)?$/.exec(text(code) ?? '')?.[1]
  if (!use) return null
  if (['530', '536'].includes(use) && unit) return 'Unit'
  return ['520', '525', '526'].includes(use) ? 'ManufacturedHome' : 'LandParcel'
}

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject }) {
  const link = (type, from, to) =>
    writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const captures = input.captures?.captures
  const capture = captures?.[0]
  const selector = input.captures?.request_identifier
  if (captures?.length !== 1 || capture?.name !== 'parcel' || !capture.request)
    return reject('INVALID_PARCEL_CAPTURE')
  const raw = await readCapture('parcel')
  let data
  try {
    data = JSON.parse(raw)
  } catch (error) {
    if (error instanceof SyntaxError) return reject('INVALID_PARCEL_JSON')
    throw error
  }
  const request = capture.request
  const p = data?.features?.[0]?.attributes
  const apn = p?.APN
  if (
    data?.error ||
    data?.exceededTransferLimit ||
    !Array.isArray(data?.features) ||
    data.features.length !== 1 ||
    typeof apn !== 'string' ||
    !/^\d{9}$/.test(apn)
  )
    return reject('INVALID_PARCEL_RESULTS')
  const query = request.multiValueQueryString
  const matches = (key, value) =>
    Array.isArray(query?.[key]) && query[key].length === 1 && query[key][0] === value
  // Verify the exact page selector and assembled APN. The offline split has
  // already checked ordering and uniqueness across the entire county export.
  const where = query?.where?.[0]
  const oid = p.OBJECTID
  const lower = typeof where === 'string' && /^OBJECTID > ([1-9]\d*)$/.exec(where)
  const subset = typeof where === 'string' && /^APN IN \('\d{9}'(?:,'\d{9}'){0,99}\)$/.test(where)
  if (
    request.method !== 'GET' ||
    request.url !== parcels ||
    Object.keys(query ?? {}).length !== 9 ||
    !matches('where', where) ||
    !(where === '1=1' || (lower && oid > Number(lower[1])) || (subset && where.includes("'" + apn + "'"))) ||
    !Number.isSafeInteger(oid) || oid < 1 ||
    !matches('outFields', '*') ||
    !matches('orderByFields', 'OBJECTID ASC') ||
    !matches('resultType', 'standard') ||
    !matches('resultRecordCount', '10000') ||
    !matches('returnGeometry', 'false') ||
    !matches('returnCentroid', 'true') ||
    !matches('outSR', '4326') ||
    !matches('f', 'json') ||
    data.spatialReference?.wkid !== 4326 ||
    selector !== apn ||
    input.parcel?.parcel_identifier !== apn
  )
    return reject('PARCEL_CAPTURE_MISMATCH')
  const [name, unit] = splitUnit(p.SITUS_NAME)
  const situs = address(
    p.SITUS_NBR,
    p.SITUS_PREDIR,
    name,
    p.SITUS_TYPE,
    p.SITUS_CITY,
    p.SITUS_ZIP,
    // Vacant, flood plain, open space, greenbelt and street.
    /^(?:000|0?90[1235])$/.test(p.TYPEUSE) && text(p.IMPR_VALUE) === '0',
  )
  if (!situs || (unit && !situs.street_number)) return reject('MISSING_OR_AMBIGUOUS_SITUS')
  situs.unit_identifier = unit
  // Two spaces inside a name can stand before a unit or a remark: "SAMPLE  F", "SAMPLE   REAR", "HALF  -  SAMPLE".
  const spaced = /\s\s/.test(text(name))
  const remark = /[^A-Z0-9 ']|\b(?:REAR|HALF|LANDLOCKED|NO)\b|(?:^| )[A-Z](?: |$)|(?<!HWY *) \d+$/.test(situs.street_name) ||
    (text(p.SITUS_TYPE) && Object.hasOwn(inName, situs.street_name.split(' ').at(-1)))
  // The component fields have no separate unit. Reject extra text in the full situs.
  const full = [
    situs.street_number ?? '0',
    text(p.SITUS_PREDIR),
    text(p.SITUS_NAME),
    text(p.SITUS_TYPE),
    text(p.SITUS_CITY),
    'CA',
    text(p.SITUS_ZIP),
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .toUpperCase()
  if (
    (spaced && remark) ||
    text(p.SITUS_ADDRESS)?.toUpperCase().replace(/\s+/g, ' ') !== full ||
    text(p.SITUS_UNIT) ||
    text(p.SITUS_APT) ||
    text(p.SITUS_POSTDIR)
  )
    return reject('CONFLICTING_SITUS')
  const centroid = data.features[0].centroid
  if (
    !(
      Number.isFinite(centroid?.x) &&
      Number.isFinite(centroid?.y) &&
      centroid.x >= -180 &&
      centroid.x < 0 &&
      centroid.y > 0 &&
      centroid.y <= 90
    )
  )
    return reject('INVALID_PARCEL_CENTROID')
  // Record that attribute `key` of the parcel feature fed `entity.field` in the work ledger. Call it only for written fields.
  const from = (key, entity, ...fields) => {
    const selector = key === 'x' || key === 'y' ? ['features', 0, 'centroid', key] : ['features', 0, 'attributes', key]
    for (const field of fields) map('parcel', selector, { entity, field })
  }
  from('APN', 'parcel', 'parcel_identifier')
  from('APN', 'property', 'parcel_identifier')
  if (situs.street_number) from('SITUS_NBR', 'normalized_address', 'street_number')
  // The name can also hold the direction, street type, unit and post direction.
  from('SITUS_NAME', 'normalized_address', 'street_name')
  if (situs.street_pre_directional_text)
    from(text(p.SITUS_PREDIR) ? 'SITUS_PREDIR' : 'SITUS_NAME', 'normalized_address', 'street_pre_directional_text')
  if (situs.street_suffix_type) from(text(p.SITUS_TYPE) ? 'SITUS_TYPE' : 'SITUS_NAME', 'normalized_address', 'street_suffix_type')
  if (situs.street_post_directional_text) from('SITUS_NAME', 'normalized_address', 'street_post_directional_text')
  if (situs.unit_identifier) from('SITUS_NAME', 'normalized_address', 'unit_identifier')
  from('SITUS_CITY', 'normalized_address', 'city_name')
  if (situs.postal_code) from('SITUS_ZIP', 'normalized_address', 'postal_code')
  if (situs.plus_four_postal_code) from('SITUS_ZIP', 'normalized_address', 'plus_four_postal_code')
  for (const entity of ['location', 'geometry']) {
    from('y', entity, 'latitude')
    from('x', entity, 'longitude')
  }
  const parcelSource = 'source_http_request_parcel'
  await writeJson(parcelSource, capture.request)
  await link('source_http_request_has_source_document', parcelSource, input.capture_documents.parcel)
  await writeJson('parcel', { parcel_identifier: apn })
  await writeJson('normalized_address', situs)
  await link('parcel_has_source_http_request', 'parcel', parcelSource)
  await link('normalized_address_has_source_http_request', 'normalized_address', parcelSource)
  // ArcGIS drops the leading zero from the assessor's 0510 (SFR) code.
  const residential = /^0?510$/.test(text(p.TYPEUSE))
  const amount = (value) => {
    const raw = text(value)
    return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw) ? Number(raw.replace(/,/g, '')) : null
  }
  const land = amount(p.LAND_VALUE)
  const building = amount(p.IMPR_VALUE)
  const exemption = amount(p.EXEM_VALUE)
  const propertyKind = propertyType(p.TYPEUSE, situs.unit_identifier)
  if (propertyKind) from('TYPEUSE', 'property', 'property_type')
  if (propertyKind === 'Unit') from('SITUS_NAME', 'property', 'property_type')
  if (residential) {
    from('TYPEUSE', 'property', 'property_usage_type')
    if (building > 0) for (const key of ['TYPEUSE', 'IMPR_VALUE']) from(key, 'property', 'build_status')
  }
  await writeJson('property', {
    parcel_identifier: apn,
    property_type: propertyKind ?? 'LandParcel',
    ...(residential && { property_usage_type: 'Residential' }),
    ...(residential && building > 0 && { build_status: 'Improved' }),
    property_legal_description_text: null,
  })
  await link('property_has_source_http_request', 'property', parcelSource)
  await link('property_has_address', 'property', 'normalized_address')
  await link('property_has_parcel', 'property', 'parcel')
  await writeJson('location', {
    township: null,
    range: null,
    section: null,
    block: null,
    latitude: centroid?.y ?? null,
    longitude: centroid?.x ?? null,
  })
  await link('property_has_location', 'property', 'location')
  await link('location_has_source_http_request', 'location', parcelSource)

  await writeJson('geometry', { latitude: centroid.y, longitude: centroid.x })
  await link('parcel_has_geometry', 'parcel', 'geometry')
  await link('geometry_has_source_http_request', 'geometry', parcelSource)
  // This layer is an undated assessment snapshot. BASE_YEAR is a valuation
  // base, not a roll year. Only sum components for real-property-only rows.
  if (land != null && building != null && amount(p.PERS_VALUE) === 0) {
    const total = land + building
    from('LAND_VALUE', 'tax', 'property_land_amount', 'property_assessed_value_amount')
    from('IMPR_VALUE', 'tax', 'property_building_amount', 'property_assessed_value_amount')
    if (exemption != null) from('EXEM_VALUE', 'tax', 'property_exemption_amount')
    await writeJson('tax', {
      tax_year: null,
      period_start_date: null,
      period_end_date: null,
      monthly_tax_amount: null,
      property_land_amount: land,
      property_building_amount: building,
      property_assessed_value_amount: total,
      property_exemption_amount: exemption,
    })
    await link('property_has_tax', 'property', 'tax')
    await link('tax_has_source_http_request', 'tax', parcelSource)
  }
  if (Number(p.ACREAGE) > 0) {
    const acres = Number(p.ACREAGE)
    from('ACREAGE', 'lot', 'lot_size_acre', 'lot_type', ...(Math.round(acres * 43560) ? ['lot_area_sqft'] : []))
    await writeJson('lot', {
      lot_size_acre: acres,
      lot_area_sqft: Math.round(acres * 43560) || null,
      lot_type: acres > 0.25 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
      lot_length_feet: null,
      lot_width_feet: null,
      landscaping_features: null,
      view: null,
      fencing_type: null,
      fence_height: null,
      fence_length: null,
      driveway_material: null,
      driveway_condition: null,
      lot_condition_issues: null,
    })
    await link('property_has_lot', 'property', 'lot')
    await link('lot_has_source_http_request', 'lot', parcelSource)
  }
}
