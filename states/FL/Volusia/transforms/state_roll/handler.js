// Volusia parcels from the statewide parcel layer: numbers the county has retired, and parcels
// whose own county record is no longer stored.
const url =
  'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query'
const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const empty = (names) => Object.fromEntries(names.trim().split(/\s+/).map((name) => [name, null]))
const emptyLot = `
  lot_type lot_length_feet lot_width_feet lot_area_sqft landscaping_features view
  fencing_type fence_height fence_length driveway_material driveway_condition
  lot_condition_issues`
const emptyStructure = `
  architectural_style_type attachment_type exterior_wall_material_primary
  exterior_wall_material_secondary exterior_wall_condition exterior_wall_insulation_type
  flooring_material_primary flooring_material_secondary subfloor_material flooring_condition
  interior_wall_structure_material interior_wall_surface_material_primary
  interior_wall_surface_material_secondary interior_wall_finish_primary
  interior_wall_finish_secondary interior_wall_condition roof_covering_material
  roof_underlayment_type roof_structure_material roof_design_type roof_condition
  roof_age_years gutters_material gutters_condition roof_material_type foundation_type
  foundation_material foundation_waterproofing foundation_condition
  ceiling_structure_material ceiling_surface_material ceiling_insulation_type
  ceiling_height_average ceiling_condition exterior_door_material interior_door_material
  window_frame_material window_glazing_type window_operation_type window_screen_material
  primary_framing_material secondary_framing_material structural_damage_indicators`

// The address rules of transforms/property_roll, for a street printed in one line.
const suffixed =
  /^(.+) (ST|DR|CT|CIR|LN|AVE|BLVD|PKWY|HWY|RD|PL|WAY|TER|TRL|LOOP|RUN|CV|SQ|PT|PATH|TRCE|PASS|XING|WALK|LNDG|GLN|PLZ|ROW|BND|HOLW|PARK|BLF|PLN|BR|KY|HBR|LKS|CSWY|GRV|LK|RTE|VW|RDG|MDWS|ML|GDNS|COR|HTS|SHRS|TRAK|IS|VLG|GTWY|PNE|VIS|EST|BCH|TR|ALY|FWY)(?: (\S+))?$/
// The lexicon's own rule for street_name: no direction words, except in AVENUE E.
const lexiconStreet =
  /^(?:AVE(?:NUE)? )?[ENSW]$|^(?!.*\b(?:NE|NW|SE|SW)\b)(?!(?:E|N|S|W)\b(?! [A-Z]\b))(?!(?:N|S) (?:E|W)\b)(?!.*[^\w'](?:E|N|S|W)$)/
// Notes VCPA types instead of a street, and what land without a number may lie on instead.
const noStreet =
  /^$|^NO (?:ST(?:R?E+T|RESET)?|ROAD|SITUS|PHYSICAL ADDRESS)\b| - NO (?:ROAD|NAME)$|\bNOT AVAIL|^VACANT$|^MULTIPLE LOCATIONS$|^ALL (?:SUBDIVISION )?STREETS$|^RIGHT OF WAY$/
const waterOrRail = /\bRETENTION AREA$|^LAKE \w+$|\b(?:LAKES?|RIVER|CANAL|RR)$/
// What the source does not say clearly stays null. Only `validate` decides whether the rest is enough.
function address(r) {
  const placeholder =
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|UNNAMED|NA|TBD|VACANT|NONE|NULL|NO ADDRESS|NO CITY|NOT (?:ASSIGNED|AVAILABLE|APPLICABLE)|P\.?O\.? BOX|REDACTED|MULTIPLE|CONFIDENTIAL|WITHHELD|PROTECTED)\b/
  const city = clean(r.PHY_CITY).toUpperCase()
  const zip = clean(r.PHY_ZIPCD)
  const local = {
    street_number: null,
    street_name: null,
    street_pre_directional_text: null,
    street_post_directional_text: null,
    street_suffix_type: null,
    // COUNTY means outside any city.
    city_name: /^(?!COUNTY$)[A-Z][A-Z '-]+$/.test(city) && !placeholder.test(city) ? city : null,
    postal_code: /^3[2-4]\d{3}$/.test(zip) ? zip : null,
    plus_four_postal_code: null,
    state_code: 'FL',
    county_name: 'Volusia',
    country_code: 'US',
    unit_identifier: null,
    route_number: null,
  }
  // (PAPER) marks a platted street that was never built. A second house number may follow: 98 IVY LN & 90.
  const line = clean(clean(r.PHY_ADDR1) + (/^\s*(?:(?:UNIT|UT|APT|STE|SUITE)(?![A-Z])|#)/i.test(r.PHY_ADDR2) ? ' ' + r.PHY_ADDR2 : ''))
    .toUpperCase()
    .replace(' (PAPER)', '')
    .replace(/(?<=^\d(?!.* (?:(?:UNIT|UT|APT|STE|SUITE) |#)).* [A-Z]+) & \d\S*$/, '')
  const labelled = / (?:(?:UNIT|UT|APT|STE|SUITE)(?: (?:# ?)?|(?=\d))|# ?)([A-Z0-9]+(?:(?:-| ?[&,/] ?)[A-Z0-9]+)*)$/.exec(line)
  const [, no, pre, rest] = /^(?:(0+|[1-9]\d*[A-Z]?) )?(?:(N|NE|E|SE|S|SW|W|NW) )?(.*)$/.exec(
    line.slice(0, labelled?.index),
  )
  const number = /^0/.test(no) ? undefined : no
  // In US HWY 17-92 the last word is the number of the road, not a unit.
  const [, street = rest, suffix, last] =
    (!/\b(?:US|STATE|COUNTY) (?:HWY|RD) \S+$/.test(rest) && suffixed.exec(rest)) || []
  const unit = labelled?.[1] ?? last
  if (
    noStreet.test(rest) ||
    (!number && !suffix && waterOrRail.test(rest)) ||
    (labelled && last) ||
    // A single N, E, S or W may be a unit or a direction, and OFF is not on the street.
    /^(?:[NESW]|OFF)$/.test(last) ||
    !/^[A-Z0-9][A-Z0-9 .'-]*$/.test(street) ||
    !/[A-Z]/.test(street) ||
    !lexiconStreet.test(street) ||
    // A note, a second unit, or a word after the number of a road (SR 44 202).
    / OFF$|\b(?:UNIT|UT|APT|STE|SUITE)\b|\b(?:SR|CR|HWY|RD|AVE|ST|DR|LN|BLVD|CT|CIR) \d\S* /.test(
      street,
    ) ||
    (number && !suffix && /(?<!^AVE(?:NUE)?) [A-Z]$/.test(street)) ||
    placeholder.test(rest)
  )
    return local
  // Other words last in the line are notes.
  const isUnit = labelled
    ? !/^(?:0+|N\/A)$/.test(unit) && !placeholder.test(unit)
    : /^(?:(?=.*[1-9]|[A-Z]$)[A-Z0-9]+(?:-[A-Z0-9]+)*|1\/2)$/.test(unit)
  return {
    ...local,
    street_number: number ?? null,
    street_name: street,
    street_pre_directional_text: pre ?? null,
    street_post_directional_text: null,
    // In Volusia street names TR is always Trail; Terrace is TER.
    street_suffix_type:
      suffix === 'TR' ? 'Trl' : suffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
    unit_identifier: isUnit ? unit : null,
  }
}

function parcel(r) {
  const use = r.DOR_UC.slice(1) // the state prints the county's use code 01 as 001
  const property = {
    parcel_identifier: r.PARCEL_ID,
    property_legal_description_text: clean(r.S_LEGAL) || null,
    property_type: ['04', '05'].includes(use)
      ? 'Unit'
      : use === '02' && r.NO_BULDNG === 1
        ? 'ManufacturedHome'
        : r.NO_BULDNG > 0
          ? 'Building'
          : 'LandParcel',
  }
  if (['01', '02', '03', '04', '05', '08'].includes(use))
    property.property_usage_type = 'Residential'
  if (/^[1-3]\d$/.test(use)) property.property_usage_type = 'Commercial'
  if (/^4\d$/.test(use)) property.property_usage_type = 'Industrial'
  if (r.NO_BULDNG > 0) property.build_status = 'Improved'
  if (r.NO_RES_UNT > 0) property.number_of_units = r.NO_RES_UNT
  const year = (value) =>
    r.NO_BULDNG === 1 && Number.isInteger(value) && value >= 1700 && value <= r.ASMNT_YR
  if (year(r.ACT_YR_BLT)) property.property_structure_built_year = r.ACT_YR_BLT
  if (year(r.EFF_YR_BLT)) property.property_effective_built_year = r.EFF_YR_BLT
  return property
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
  const { request_identifier: asked, captures } = input.captures
  const request = captures[0]?.request
  const id = /^CO_NO=74 AND PARCEL_ID='((?!0+')\d{4}[A-Z0-9]{8})'$/.exec(
    request?.multiValueQueryString?.where?.join(),
  )?.[1]
  if (
    captures.length !== 1 ||
    captures[0].name !== 'roll' ||
    request.method !== 'GET' ||
    request.url !== url ||
    !id ||
    (asked ?? id) !== id
  )
    return reject('UNEXPECTED_ROLL_REQUEST')
  const data = JSON.parse(await readCapture('roll'))
  const r = data.features?.[0]?.attributes
  if (
    data.features?.length !== 1 ||
    data.exceededTransferLimit ||
    data.spatialReference?.wkid !== 4326 ||
    r?.PARCEL_ID !== id ||
    r.PARCELNO !== id ||
    r.CO_NO !== 74 ||
    r.FILE_T !== 'R' ||
    typeof r.DOR_UC !== 'string' ||
    !/^0\d\d$/.test(r.DOR_UC) ||
    ![r.ASMNT_YR, r.NO_BULDNG, r.NO_RES_UNT, r.LND_SQFOOT].every((n) => Number.isInteger(n) && n >= 0)
  )
    return reject('INVALID_ROLL_ROW')
  const property = parcel(r)
  const site = address(r)
  if (!site.street_name && !site.city_name && !site.postal_code) return reject('NO_LOCAL_ADDRESS')

  // The lexicon supports one exterior ring. Never collapse parts or erase holes.
  const rings = data.features[0].geometry?.rings
  const ring = rings?.length === 1 ? rings[0] : null
  if (
    ring &&
    (ring.length < 4 ||
      !ring.every(
        ([x, y]) =>
          Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90,
      ) ||
      ring[0].join() !== ring.at(-1).join())
  )
    return reject('INVALID_PARCEL_GEOMETRY')

  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'relationship_' + from + '_' + to })
  const emit = async (type, record, parent = 'property', relation = `${parent}_has_${type}`) => {
    await writeJson(type, record)
    await link(type + '_has_source_http_request', type, 'source_http_request')
    if (parent) await link(relation, parent, type)
  }
  await writeJson('source_http_request', request)
  if (input.capture_documents)
    await link(
      'source_http_request_has_source_document',
      'source_http_request',
      input.capture_documents.roll,
    )
  await emit('property', property, null)
  await emit('normalized_address', site, 'property', 'property_has_address')
  await emit('parcel', { parcel_identifier: id })
  const part = (value, pattern) => pattern.exec(clean(value))?.[1] ?? null
  const location = {
    township: part(r.TWN, /^(\d{1,2})S$/),
    range: part(r.RNG, /^(\d{1,2})E$/),
    section: part(r.SEC, /^(\d{1,2})$/),
    block: null,
    lot: null,
  }
  if (Object.values(location).some(Boolean)) await emit('location', location)
  if (ring)
    await emit(
      'geometry',
      { polygon: ring.map(([longitude, latitude]) => ({ longitude, latitude })) },
      'parcel',
    )
  if (r.LND_SQFOOT > 0) await emit('lot', { ...empty(emptyLot), lot_area_sqft: r.LND_SQFOOT })
  if (r.NO_BULDNG > 0)
    await emit('structure', { ...empty(emptyStructure), number_of_buildings: r.NO_BULDNG })
}
