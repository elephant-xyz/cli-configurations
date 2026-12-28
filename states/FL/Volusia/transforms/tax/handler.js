const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const suffixes =
  /^(?:ST|DR|CT|CIR|LN|AVE|BLVD|PKWY|HWY|RD|PL|WAY|TER|TRL|LOOP|RUN|CV|SQ|PT|PATH|TRCE|PASS|XING|WALK|LNDG|GLN|PLZ|ROW|BND|HOLW|PARK|BLF|PLN|BR|KY|HBR|LKS|CSWY|GRV|LK|RTE|VW|RDG|MDWS|ML|GDNS|COR|HTS|SHRS|TRAK|IS|VLG|GTWY|PNE|VIS|EST|BCH)$/
// The lexicon's own rule for street_name: no direction words, except in AVENUE E.
const lexiconStreet =
  /^(?:AVE(?:NUE)? )?[ENSW]$|^(?!.*\b(?:NE|NW|SE|SW)\b)(?!(?:E|N|S|W)\b(?! [A-Z]\b))(?!(?:N|S) (?:E|W)\b)(?!.*[^\w'](?:E|N|S|W)$)/
// Notes VCPA types instead of a street, and what land without a number may lie on instead.
const noStreet =
  /^$|^NO (?:ST(?:R?E+T|RESET)?|ROAD|SITUS|PHYSICAL ADDRESS)\b| - NO (?:ROAD|NAME)$|\bNOT AVAIL|^VACANT$|^MULTIPLE LOCATIONS$|^ALL (?:SUBDIVISION )?STREETS$|^RIGHT OF WAY$/
const waterOrRail = /\bRETENTION AREA$|^LAKE \w+$|\b(?:LAKES?|RIVER|CANAL|RR)$/
const unitLabel = /^(?:(?:UNIT|UT|APT|STE|SUITE) |# ?)/
// What the source does not say clearly stays null. Only `validate` decides whether the rest is enough.
function address(r) {
  const [number, pre, street, suffix, unitText, cityText, zip, printed] = [
    'ADRNO',
    'ADRDIR',
    'ADRSTR',
    'ADRSUF',
    'UNITNO',
    'CITYNAME',
    'ZIP1',
    'ADDRFULL',
  ].map((k) => clean(r[k]).toUpperCase())
  // The number 0 means none and is not always printed.
  const full = printed.replace(/(^|-)0 /, '$1')
  const placeholder =
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|UNNAMED|TBD|VACANT|NONE|NULL|NO ADDRESS|NOT ASSIGNED|P\.?O\.? BOX|REDACTED|MULTIPLE|CONFIDENTIAL)\b/
  // COUNTY means outside any city.
  const city = /^(?!COUNTY$)[A-Z][A-Z '-]+$/.test(cityText) && !placeholder.test(cityText)
  const postal = /^(3[2-4]\d{3})(?:-?(\d{4}))?$/.exec(zip)
  const inFlorida = !clean(r.STATECODE) || clean(r.STATECODE) === 'FL'
  const local = {
    street_number: null,
    street_name: null,
    street_pre_directional_text: null,
    street_post_directional_text: null,
    street_suffix_type: null,
    city_name: inFlorida && city ? cityText : null,
    postal_code: (inFlorida && postal?.[1]) || null,
    plus_four_postal_code: (inFlorida && postal?.[2]) || null,
    state_code: 'FL',
    county_name: 'Volusia',
    country_code: 'US',
    unit_identifier: null,
    route_number: null,
  }
  const no = number === '0' ? '' : number
  // (PAPER) marks a platted street that was never built.
  const name = street.replace(/ \(PAPER\)$/, '')
  const unit = unitText.replace(unitLabel, '')
  if (
    noStreet.test(clean(street + ' ' + suffix)) ||
    (!no && !suffix && waterOrRail.test(street)) ||
    clean(r.ADRPRE) ||
    (no && !/^[1-9]\d*[A-Z]?$/.test(no)) ||
    (pre && !/^(?:N|NE|E|SE|S|SW|W|NW)$/.test(pre)) ||
    !/^[A-Z0-9][A-Z0-9 .'-]*$/.test(name) ||
    !/[A-Z]/.test(name) ||
    !lexiconStreet.test(name) ||
    // In VCPA street names TR is always Trail; Terrace is TER.
    (suffix && !/^(?:TR|ALY|FWY)$/.test(suffix) && !suffixes.test(suffix)) ||
    !inFlorida ||
    placeholder.test(placeholder.test(unit) ? name : name + ' ' + full)
  )
    return local
  // VCPA prints the unit first (5D-110 CYPRESS WOODS CT) and a direction last (US HWY 1 N).
  // Words printed first are not units: AV-100 ..., ETAL-1180 ...
  const line = [no, pre, street, suffix].filter(Boolean).join(' ')
  const unitFirst = unitText && full.startsWith(unitText + '-' + line)
  const isUnit =
    /^(?:[A-Z0-9]+(?:-[A-Z0-9]+)*|1\/2)$/.test(unit) &&
    !/^(?:0+|NA)$/.test(unit) &&
    !placeholder.test(unit) &&
    (!unitFirst || unit !== unitText || /^[A-Z]$|[1-9]/.test(unit))
  const start = unitFirst ? unitText + '-' + line : line
  const rest = full.startsWith(start) ? full.slice(start.length) : null
  const unitLast =
    unit && !unitFirst && rest?.[0] === ' ' && rest.slice(1).replace(unitLabel, '') === unit
  const post = unitLast ? null : /^ (N|NE|E|SE|S|SW|W|NW)$/.exec(rest)?.[1]
  if (full && rest !== '' && !unitLast && !post) return local
  return {
    ...local,
    street_number: no || null,
    street_name: name,
    street_pre_directional_text: pre || null,
    street_post_directional_text: post || null,
    street_suffix_type:
      suffix === 'TR' ? 'Trl' : suffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
    unit_identifier: isUnit ? unit : null,
  }
}
function parcel(r) {
  const use = clean(r.PC).slice(0, 2)
  const count = Number(r.BLDGCOUNT)
  const property = {
    parcel_identifier: r.ALT_ID,
    // VCPA splits a continuous legal description at fixed-width boundaries, including mid-word.
    property_legal_description_text: clean([r.LEGAL1, r.LEGAL2, r.LEGAL3].join('')) || null,
    property_type: ['04', '05'].includes(use)
      ? 'Unit'
      : use === '02' && count === 1
        ? 'ManufacturedHome'
        : count > 0
          ? 'Building'
          : 'LandParcel',
  }
  if (['01', '02', '03', '04', '05', '08'].includes(use))
    property.property_usage_type = 'Residential'
  if (/^[1-3]\d$/.test(use)) property.property_usage_type = 'Commercial'
  if (/^4\d$/.test(use)) property.property_usage_type = 'Industrial'
  if (count > 0) property.build_status = 'Improved'
  if (/^[1-9]\d*$/.test(clean(r.LIVUNIT))) property.number_of_units = Number(r.LIVUNIT)
  if (use === '08' && count === 1 && property.number_of_units > 1)
    property.structure_form =
      { 2: 'Duplex', 3: 'Triplex', 4: 'Quadplex' }[property.number_of_units] ?? 'MultiFamily5Plus'
  if (clean(r.SUBDIV)) property.subdivision = clean(r.SUBDIV)
  return property
}
// VCPA exports every field quoted, occasionally with unescaped interior quotes
// in data fields (e.g. bearings or quoted plat text in LEGAL3). Try strict
// RFC-4180 first; otherwise keep header strict and recover data rows only when
// per-field and "," boundaries agree (rejecting ambiguous merge+split rows).
function strictRows(text) {
  const result = []
  const field = /"((?:[^"]|"")*)"(,|\r?\n|$)/y
  let i = 0,
    row = []
  while (i < text.length) {
    field.lastIndex = i
    const part = field.exec(text)
    if (!part) return null
    i = field.lastIndex
    row.push(part[1].replace(/""/g, '"'))
    if (part[2] !== ',') {
      result.push(row)
      row = []
    }
  }
  return row.length ? null : result
}
function rows(text) {
  const parsed = strictRows(text)
  if (parsed) return parsed
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/)
  const header = lines.length ? strictRows(lines[0]) : null
  if (header?.length !== 1) return null
  const field = /"((?:[^"]|"")*)"(,(?=")|\r?\n|$)/y
  const unescaped = /"([^\r\n]*?)"(,(?=")|\r?\n|$)/y
  const strictCols = new Set([
    'PARID', 'ALT_ID', 'ROLL', 'TAXYR', 'PC', 'BLDGCOUNT', 'LIVUNIT', 'ADRNO',
    'ADRDIR', 'ADRSUF', 'CITYNAME', 'STATECODE', 'ZIP1', 'LANDJUST', 'IMPRJUST',
    'TOTJUST', 'STXBL', 'NSTXBL', 'COTXBL', 'CITXBL',
  ])
  const result = [header[0]]
  for (const line of lines.slice(1)) {
    if (line.length < 2 || !line.startsWith('"') || !line.endsWith('"')) return null
    const byDelim = line.slice(1, -1).split('","').map((v) => v.replace(/""/g, '"'))
    const byField = []
    let i = 0
    while (i < line.length) {
      field.lastIndex = i
      let part = field.exec(line)
      if (part) {
        i = field.lastIndex
      } else {
        if (strictCols.has(header[0][byField.length])) return null
        unescaped.lastIndex = i
        part = unescaped.exec(line)
        if (!part || /",[^ ]/.test(part[1])) return null
        i = unescaped.lastIndex
      }
      byField.push(part[1].replace(/""/g, '"'))
    }
    result.push(
      byField.length === byDelim.length && byField.every((v, k) => v === byDelim[k]) ? byField : [],
    )
  }
  return result
}
export async function handler({
  input,
  readCapture,
  writeJson,
  writeRelationship,
  skip,
  reject,
  block,
}) {
  const captures = input.captures.captures
  const request = captures[0]?.request
  const match = request?.body?.match(
    /^search_type=rpc&(?:short_parcel_id=(\d{4}[A-Z0-9]{8})|altkey=(\d{7}))$/,
  )
  if (
    captures.length !== 1 ||
    captures[0].name !== 'roll' ||
    request?.method !== 'POST' ||
    request.url !== 'https://vcpa.vcgov.org/api/export/parcel' ||
    request.headers?.['content-type'] !== 'application/x-www-form-urlencoded' ||
    request.multiValueQueryString ||
    !match
  )
    return reject('UNEXPECTED_ROLL_REQUEST')
  const selected = match[1] || match[2]
  const data = rows(await readCapture('roll'))
  if (
    !data?.length ||
    new Set(data[0]).size !== data[0].length ||
    ![
      'PARID',
      'ALT_ID',
      'ROLL',
      'TAXYR',
      'PC',
      'BLDGCOUNT',
      'ADDRFULL',
      'ADRNO',
      'ADRSTR',
      'CITYNAME',
      'ZIP1',
      'LANDJUST',
      'IMPRJUST',
      'TOTJUST',
      'STXBL',
      'COTXBL',
      'CITXBL',
    ].every((k) => data[0].includes(k))
  )
    return block('UNEXPECTED_ROLL_COLUMNS')
  if (data.length === 1) return skip('NO_ROLL_MATCH')
  if (data.length !== 2 || data[0].length !== data[1].length) return reject('AMBIGUOUS_ROLL_MATCH')
  const r = Object.fromEntries(data[0].map((k, i) => [k, data[1][i]]))
  if (r.ROLL !== 'REAL' || (match[1] ? r.ALT_ID : r.PARID) !== selected)
    return reject('MISMATCHED_ROLL_PARCEL')
  if (!/^(?:19|20)\d{2}$/.test(r.TAXYR)) return reject('INVALID_ROLL_YEAR')
  const tax = {
    tax_year: Number(r.TAXYR),
    property_building_amount: null,
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  }
  // Working-roll figures only. No bill, exemption or certified assessment is implied.
  for (const [key, field] of Object.entries({
    LANDJUST: 'property_land_amount',
    IMPRJUST: 'property_building_amount',
    TOTJUST: 'property_market_value_amount',
    STXBL: 'school_taxable_value_amount',
    COTXBL: 'county_taxable_value_amount',
    CITXBL: 'city_taxable_value_amount',
  })) {
    if (!r[key]) continue
    if (!/^\d+(?:\.\d{1,2})?$/.test(r[key]) || !Number.isFinite(Number(r[key])))
      return reject('INVALID_ROLL_AMOUNT')
    tax[field] = Number(r[key])
  }
  if (tax.property_market_value_amount == null) return skip('NO_WORKING_VALUE')
  const report =
    'Volusia County Property Appraiser provisional working roll ' + r.TAXYR + ' ' + r.ALT_ID
  const capture = 'roll'
  const original_url = request.url
  if (
    typeof r.ALT_ID !== 'string' ||
    !/^\d{4}[A-Z0-9]{8}$/.test(r.ALT_ID) ||
    /^0+$/.test(r.ALT_ID) ||
    !/^\d{7}$/.test(r.PARID)
  )
    return reject('INVALID_PARCEL_IDENTIFIERS')
  const supplied = input.captures.request_identifier
  if (
    supplied != null &&
    (typeof supplied !== 'string' || supplied.trim().toUpperCase().replace(/-/g, '') !== selected)
  )
    return reject('PARCEL_SELECTOR_MISMATCH')
  if (!/^\d+$/.test(clean(r.BLDGCOUNT))) return reject('MISSING_BUILDING_COUNT')
  const property = parcel(r)
  const site = address(r)
  // Rejected, not skipped: the node deletes a skipped parcel's input.
  if (!site.street_name && !site.city_name && !site.postal_code) return reject('NO_LOCAL_ADDRESS')
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'relationship_' + from + '_' + to })
  await writeJson('source_http_request', request)
  if (input.capture_documents)
    await link(
      'source_http_request_has_source_document',
      'source_http_request',
      input.capture_documents[capture],
    )
  async function emit(type, record, key = type) {
    await writeJson(key, record)
    await link(type + '_has_source_http_request', key, 'source_http_request')
  }
  await emit('property', property)
  await emit('normalized_address', site)
  await link('property_has_address', 'property', 'normalized_address')
  await emit('file', { name: report, original_url })
  await link('property_has_file', 'property', 'file')
  const location = {
    township: r.TOWNSHIP || null,
    range: r.RANGE || null,
    section: r.SECTION_PLSS || r.SECTION || null,
    block: r.BLOCK || null,
    lot: r.LOT || null,
  }
  if (Object.values(location).some(Boolean)) {
    await emit('location', location)
    await link('property_has_location', 'property', 'location')
  }
  await emit('tax', tax)
  await link('property_has_tax', 'property', 'tax')
  await link('tax_has_file', 'tax', 'file')
}
