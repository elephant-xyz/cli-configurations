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

// The street qualifier is the unit of the address: "UNIT 120", "# 5", "STE 102", "U-9", "204". The unit of the legal
// description numbers the condominium plan, so it counts only as a sign of a shared house number: a detached
// condominium has its own. undefined: the unit is unclear.
function unitOf(p) {
  if ([p.f_STREET_FRA, p.f_UNIT, p.f_UNIT_NBR, p.f_APT].some(text)) return undefined
  const qualifier = text(p.f_STREET_QUAL)?.toUpperCase()
  const named = splitUnit(p.f_STREET_NAME)[1]
  if (named) return qualifier ? undefined : named
  if (!qualifier) return !text(p.p_LEGL_UNIT) || /^0536\s*\|\s*DET CONDO$/.test(text(p.p_USE_CODE)) ? null : undefined
  const marked = /^(?:(?:UNIT|APT|STE|SUITE|SPACE|SP|NO\.?|U)(?=[ #\d-])[ -]*(?:# *)?|# *)([A-Z]?\d+[A-Z]?|\d+-\d+|\d+-[A-Z]|[A-Z]-?\d+|[A-Z])$/.exec(qualifier)
  // A bare N, S, E or W can be a direction.
  const unit = marked?.[1] ?? /^(?:\d{1,4}[A-Z]?|[A-Z]\d+|[A-DF-MO-RT-VX-Z])$/.exec(qualifier)?.[0]
  return unit && !/^0+$/.test(unit) ? unit : undefined
}

// Read an Assessor use code (0530, 530 or "0530 | CONDO"): 0530 condominium and 0536 detached condominium are
// units when the situs names the unit; 0520, 0525 and 0526 are mobile homes (on fee land, in a subdivision,
// affixed under H&S Code 18551). Everything else, and a condominium without a unit, is the parcel.
function propertyType(code, unit) {
  const use = /^0?(\d{3})(?:\s*\|.*)?$/.exec(text(code) ?? '')?.[1]
  if (!use) return null
  if (['530', '536'].includes(use) && unit) return 'Unit'
  return ['520', '525', '526'].includes(use) ? 'ManufacturedHome' : 'LandParcel'
}

export async function handler({ input, map, readCapture, writeJson, writeRelationship, skip, reject }) {
  const link = (type, from, to) =>
    writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const captures = input.captures?.captures
  const capture = captures?.[0]
  const selector = input.captures?.request_identifier
  if (captures?.length !== 1 || capture?.name !== 'report' || !capture.request)
    return reject('INVALID_REPORT_CAPTURE')
  const raw = await readCapture('report')
  let report
  try {
    report = JSON.parse(raw)
  } catch (error) {
    if (error instanceof SyntaxError) return reject('INVALID_REPORT_JSON')
    throw error
  }
  const { url, method, json } = capture.request
  const p = report?.parcelMainData?.[0]
  const apn = p?.f_PARCEL_NBR
  if (
    method !== 'POST' ||
    url !== 'https://arcportal.sbcounty.gov:2031/api/SQLData/SQLGatherParcelReportDataFromAPN' ||
    !Array.isArray(report?.parcelMainData) ||
    report.parcelMainData.length !== 1 ||
    typeof apn !== 'string' ||
    !/^\d{9}0000$/.test(apn) ||
    apn !== json?.apn ||
    (selector != null && selector !== apn && selector !== apn.slice(0, 9))
  )
    return reject('REPORT_CAPTURE_MISMATCH')
  // Street fractions, qualifiers and unit identifiers cannot be silently
  // discarded.
  const unit = unitOf(p)
  if (p.f_ADDR_TYPE !== 'ST' || p.f_STATE !== 'CA' || unit === undefined)
    return reject('UNSUPPORTED_SITUS_OR_UNIT')
  const rolls = Array.isArray(report.rollValueHistoryList)
    ? report.rollValueHistoryList.filter((row) => row?.rvh_ParcelNumber === apn)
    : []
  const situs = address(
    p.f_STREET_NBR,
    p.f_STREET_DIR,
    splitUnit(p.f_STREET_NAME)[0],
    p.f_STREET_SUFF,
    p.f_CITY,
    p.f_ZIP_CODE,
    // Vacant, flood plain, open space, greenbelt and street.
    /^(?:0000\s*\|\s*VACANT$|090[1235]\s*\|)/.test(text(p.p_USE_CODE)) &&
      rolls.length > 0 &&
      rolls.every((row) => text(row.rvh_ImprovementValue) === '0') &&
      !report.sfrCharacteristicsList?.length,
  )
  if (!situs || (unit && !situs.street_number)) return reject('MISSING_OR_AMBIGUOUS_SITUS')
  situs.unit_identifier = unit
  // Assessments only. Exclude supplement deltas and foreign parcels.
  // Detect conflicting years before writing any part of the group.
  function amount(value) {
    const raw = text(value)
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null
    const n = Number(raw.replace(/,/g, ''))
    return Number.isFinite(n) ? n : null
  }
  if (!Array.isArray(report.rollValueHistoryList)) return reject('INVALID_ASSESSMENT_HISTORY')
  if (!report.rollValueHistoryList.length) return skip('NO_ASSESSMENT_HISTORY')
  const years = new Map()
  for (const row of report.rollValueHistoryList) {
    if (typeof row?.rvh_ParcelNumber !== 'string') return reject('INVALID_ASSESSMENT_PARCEL')
    if (row.rvh_ParcelNumber !== apn) continue
    if (!['NO', 'YES'].includes(row.rvh_Supplement)) return reject('INVALID_ASSESSMENT_TYPE')
    const year = text(row.rvh_RollYear)
    if (!/^(?:18|19|20)\d{2}$/.test(year)) return reject('INVALID_ASSESSMENT_YEAR')
    const total = amount(row.rvh_TotalValue),
      net = amount(row.rvh_NetValue)
    if (net == null || total == null) return reject('INVALID_ASSESSMENT_VALUE')
    if (years.has(year)) return reject('AMBIGUOUS_ANNUAL_ASSESSMENT')
    years.set(year, { row, total, net })
  }
  if (!years.size) return reject('ASSESSMENT_PARCEL_MISMATCH')
  const publicText = (value) => (/protected|gov\.? code/i.test(value) ? null : text(value))
  for (const rows of [report.sfrCharacteristicsList, report.landCharacteristicsList]) {
    if (rows == null) continue
    if (
      !Array.isArray(rows) ||
      rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))
    )
      return reject('INVALID_PARCEL_CHARACTERISTICS')
  }
  const homes = (report.sfrCharacteristicsList ?? []).filter(
    (row) => row.sfr_SFRS_PARCEL_NBR === apn && row.sfr_SFRS_THRU === '',
  )
  const home = homes.length === 1 ? homes[0] : null
  const year = text(home?.sfr_SFRS_CONST_YEAR)
  const parcel_identifier = apn.slice(0, 9)
  const lands = (report.landCharacteristicsList ?? []).filter(
    (row) => row.lc_LAND_PARCEL_NBR === apn && row.lc_LAND_THRU === '',
  )
  const land = lands.length === 1 ? lands[0] : null
  const tract = p.p_LEGL_TRC_MAP_IND === 'T' && publicText(p.p_LEGL_TRACT)
  const residential = /^0510\s*\|\s*SFR$/i.test(text(p.p_USE_CODE))
  const location = {
    township: null,
    range: null,
    section: null,
    block: publicText(p.p_LEGL_BLOCK),
    lot: publicText(p.p_LEGL_LOT),
  }
  const x = Number(p.p_CoordinateX),
    y = Number(p.p_CoordinateY)
  if (x >= -180 && x < 0 && y > 0 && y <= 90) Object.assign(location, { longitude: x, latitude: y })
  if (!location.lot && !location.block && location.longitude == null)
    return reject('MISSING_ASSESSOR_LOCATION')
  // Record that `key` of a report row fed `entity.field` in the work ledger. Call it only for written fields.
  const from = (list, row, key, entity, ...fields) => {
    const at = list === 'parcelMainData' ? 0 : report[list].indexOf(row)
    for (const field of fields) map('report', [list, at, key], { entity, field })
  }
  const main = (key, entity, ...fields) => from('parcelMainData', p, key, entity, ...fields)
  main('f_PARCEL_NBR', 'property', 'parcel_identifier')
  if (publicText(p.p_LEGL_LEGAL_DESC)) main('p_LEGL_LEGAL_DESC', 'property', 'property_legal_description_text')
  if (residential) main('p_USE_CODE', 'property', 'property_usage_type')
  const propertyKind = propertyType(p.p_USE_CODE, situs.unit_identifier)
  if (propertyKind) main('p_USE_CODE', 'property', 'property_type')
  if (propertyKind === 'Unit') main(text(p.f_STREET_QUAL) ? 'f_STREET_QUAL' : 'f_STREET_NAME', 'property', 'property_type')
  if (home && Number(home.sfr_SFRS_SIZE) > 0) from('sfrCharacteristicsList', home, 'sfr_SFRS_SIZE', 'property', 'build_status')
  if (/^(?:18|19|20)\d{2}$/.test(year))
    from('sfrCharacteristicsList', home, 'sfr_SFRS_CONST_YEAR', 'property', 'property_structure_built_year')
  if (tract) main('p_LEGL_TRACT', 'property', 'subdivision')
  if (publicText(land?.lc_LAND_ZONING)) from('landCharacteristicsList', land, 'lc_LAND_ZONING', 'property', 'zoning')
  // The street name can also hold the direction, street type, post direction and unit.
  if (situs.street_number) main('f_STREET_NBR', 'normalized_address', 'street_number')
  main('f_STREET_NAME', 'normalized_address', 'street_name')
  if (situs.street_pre_directional_text)
    main(text(p.f_STREET_DIR) ? 'f_STREET_DIR' : 'f_STREET_NAME', 'normalized_address', 'street_pre_directional_text')
  if (situs.street_suffix_type)
    main(text(p.f_STREET_SUFF) ? 'f_STREET_SUFF' : 'f_STREET_NAME', 'normalized_address', 'street_suffix_type')
  if (situs.street_post_directional_text) main('f_STREET_NAME', 'normalized_address', 'street_post_directional_text')
  if (situs.unit_identifier)
    main(text(p.f_STREET_QUAL) ? 'f_STREET_QUAL' : 'f_STREET_NAME', 'normalized_address', 'unit_identifier')
  main('f_CITY', 'normalized_address', 'city_name')
  if (situs.postal_code) main('f_ZIP_CODE', 'normalized_address', 'postal_code')
  if (situs.plus_four_postal_code) main('f_ZIP_CODE', 'normalized_address', 'plus_four_postal_code')
  if (location.block) main('p_LEGL_BLOCK', 'location', 'block')
  if (location.lot) main('p_LEGL_LOT', 'location', 'lot')
  if (location.longitude != null) {
    main('p_CoordinateX', 'location', 'longitude')
    main('p_CoordinateY', 'location', 'latitude')
  }
  const req = 'source_http_request_report'
  await writeJson(req, capture.request)
  await link('source_http_request_has_source_document', req, input.capture_documents.report)
  await writeJson('property', {
    parcel_identifier,
    property_type: propertyKind ?? 'LandParcel',
    property_legal_description_text: publicText(p.p_LEGL_LEGAL_DESC),
    ...(residential && { property_usage_type: 'Residential' }),
    ...(home && Number(home.sfr_SFRS_SIZE) > 0 && { build_status: 'Improved' }),
    ...(/^(?:18|19|20)\d{2}$/.test(year) && { property_structure_built_year: Number(year) }),
    ...(tract && { subdivision: 'Tract ' + tract }),
    zoning: publicText(land?.lc_LAND_ZONING),
  })
  await writeJson('normalized_address', situs)
  await writeJson('location', location)
  await writeJson('file', {
    name: 'San Bernardino County public assessor parcel report',
    original_url: url,
  })
  await link('property_has_address', 'property', 'normalized_address')
  await link('property_has_location', 'property', 'location')
  await link('property_has_file', 'property', 'file')
  for (const entity of ['property', 'normalized_address', 'location', 'file']) {
    await link(entity + '_has_source_http_request', entity, req)
  }
  let latestYear
  let latestExemption
  for (const [year, { row, total, net }] of years) {
    const homeowner = amount(row.rvh_HOXValue),
      special = amount(row.rvh_SpecialExemptionsValue)
    const name = 'tax_' + year
    const roll = (key, ...fields) => from('rollValueHistoryList', row, key, name, ...fields)
    roll('rvh_RollYear', 'tax_year')
    if (amount(row.rvh_ImprovementValue) != null) roll('rvh_ImprovementValue', 'property_building_amount')
    if (amount(row.rvh_LandValue) != null) roll('rvh_LandValue', 'property_land_amount')
    roll('rvh_TotalValue', 'property_assessed_value_amount')
    roll('rvh_NetValue', 'property_taxable_value_amount')
    if (homeowner != null && special != null) {
      roll('rvh_HOXValue', 'property_exemption_amount')
      roll('rvh_SpecialExemptionsValue', 'property_exemption_amount')
    }
    await writeJson(name, {
      tax_year: Number(year),
      period_start_date: null,
      period_end_date: null,
      monthly_tax_amount: null,
      property_building_amount: amount(row.rvh_ImprovementValue),
      property_land_amount: amount(row.rvh_LandValue),
      property_assessed_value_amount: total,
      property_taxable_value_amount: net,
      property_exemption_amount: homeowner == null || special == null ? null : homeowner + special,
    })
    if (homeowner > 0) {
      const exemption = 'tax_exemption_' + year
      from('rollValueHistoryList', row, 'rvh_RollYear', exemption, 'tax_year')
      from('rollValueHistoryList', row, 'rvh_HOXValue', exemption, 'exemption_value')
      from('rollValueHistoryList', row, 'rvh_NetValue', exemption, 'taxable_value_amount')
      await writeJson(exemption, {
        tax_year: Number(year),
        exemption_value: homeowner,
        // HOX is the assessor's homeowner exemption. No legal subtype is given.
        exemption_type: null,
        taxable_value_amount: net,
      })
      if (!latestExemption || year > latestExemption.year)
        latestExemption = { year, name, exemption }
      await link('tax_exemption_has_source_http_request', exemption, req)
    }
    if (!latestYear || year > latestYear) latestYear = year
    await link('property_has_tax', 'property', name)
    await link('tax_has_file', name, 'file')
    await link('tax_has_source_http_request', name, req)
  }
  // The Tax group permits just one direct exemption link. Each annual
  // exemption also carries its own year, taxable value and report link.
  if (latestExemption)
    await link('tax_has_exemptions', latestExemption.name, latestExemption.exemption)
  if (/\|\s*ASSESSED BY COUNTY$/i.test(p.p_TAX_STATUS)) {
    // The name and category are constants, not values read from the report, so the authority cites no source.
    await writeJson('tax_authority', {
      authority_name: 'San Bernardino County',
      authority_category: 'County',
      authority_account_identifier: null,
    })
    await link('property_has_tax_authority', 'property', 'tax_authority')
    await link('tax_has_authority', 'tax_' + latestYear, 'tax_authority')
  }
}
