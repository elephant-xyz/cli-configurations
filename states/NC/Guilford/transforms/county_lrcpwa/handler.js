// NCPTS omits .000 and prints the other PIN extensions after a dot.
function matchesPin(formattedPin, id) {
  const base = id.slice(0, 4) + '-' + id.slice(4, 6) + '-' + id.slice(6, 10)
  return formattedPin === base + '.' + id.slice(11) ||
    (id.endsWith('-000') && formattedPin === base)
}

// Split one leading compass token only when the source has no separate prefix.
function streetParts(value, prefix) {
  const street = clean(value)
  const match = /^(N|S|E|W|NE|NW|SE|SW) (.+)$/.exec(street)
  if (!prefix && match) return { street_name: match[2], street_pre_directional_text: match[1] }
  return { street_name: street, street_pre_directional_text: prefix || null }
}

const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
const title = (s) => (s ? s.replace(/ *- */g, '-').toLowerCase().replace(/(^|[ '-])[a-z]/g, (c) => c.toUpperCase()) : null)

async function context({ input, map, readCapture, writeJson, writeRelationship }) {
  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to })
  const captures = input.captures.captures
  const request = (name) => captures.find((c) => c.name === name).request
  const json = async (name) => JSON.parse(await readCapture(name))
  const key = (name) => 'source_http_request_' + name.replace(/-/g, '_')
  for (const { name, request } of captures) {
    await writeJson(key(name), request)
    await link('source_http_request_has_source_document', key(name), input.capture_documents[name])
  }
  // Write an entity, cite `source` unless it is null, and record which card keys fed its fields.
  async function entity(type, data, name = type, sources = {}, source = 'parcel') {
    await writeJson(name, data)
    if (source) await link(type + '_has_source_http_request', name, key(source))
    from(type, name, data, sources)
    return name
  }
  // Map each written field of `name` to the land card keys listed for it. Null fields and empty keys map nothing.
  function from(type, name, data, sources) {
    for (const [field, paths] of Object.entries(sources)) {
      if (data[field] == null) continue
      for (const path of paths) {
        const keys = [path].flat()
        const value = keys.reduce((o, k) => o?.[k], p)
        if (value != null && value !== '') map('parcel', keys, { entity: name, field, class: type })
      }
    }
  }

  if (!captures.some(c => c.name === 'parcel')) throw invalidSourceRecord
  const p = await json('parcel')
  const id = p.pin + '-' + p.pinExt
  const land = 'https://lrcpwa.ncptscloud.com/api/'
  const detail = request('parcel')
  const selector = input.captures.request_identifier
  const legacy = captures.some(c => c.name === 'search')
  if (legacy) {
    // Retain the original two-response consistency checks for queued archives.
    const search = await json('search')
    const rows = search.results.filter(r => matchesPin(r.formattedPin, id))
    if (
      captures.length !== 2 || (selector != null && selector !== id) ||
      request('search').method !== 'GET' || detail.method !== 'GET' ||
      request('search').url !== land + 'SimpleParcelSearch' ||
      request('search').multiValueQueryString?.query?.[0] !== id ||
      detail.url !== land + 'getParcelDetails' ||
      detail.multiValueQueryString?.ParcelId?.[0] !== p.id ||
      rows.length !== 1 ||
      p.formattedPin !== rows[0].formattedPin ||
      p.reid !== rows[0].reid ||
      rows[0].id !== p.id ||
      search.totalCount !== search.results.length ||
      rows[0].propertyDescription !== p.propertyDescription ||
      rows[0].totalPropertyValue !== p.totalPropertyValue ||
      rows[0].propertyAddress1 !== p.propertyAddress1 ||
      rows[0].propertyAddress2 !== p.propertyAddress2
    ) throw invalidSourceRecord
  } else if (
    captures.length !== 1 || selector !== id + ':' + p.reid ||
    detail.method !== 'POST' ||
    detail.url !== land + 'GetParcelDetailsByQueryParam' ||
    detail.json?.searchKey !== 'reid' ||
    detail.json.searchValue !== p.reid ||
    Object.keys(detail.json).length !== 2
  ) throw invalidSourceRecord
  if (
    !/^\d{10}-\d{3}$/.test(id) || !matchesPin(p.formattedPin, id) ||
    typeof p.id !== 'string' || !/^\d+$/.test(p.id) ||
    typeof p.reid !== 'string' || !/^\d+$/.test(p.reid) ||
    p.parcelId !== p.reid
  ) throw invalidSourceRecord
  // A part of the address that is missing, unclear or contradicted by the printed line stays null. `validate` decides.
  const locality =
    [p.physicalAddressCity, p.physicalAddressState, p.physicalAddressZip].filter(Boolean).join(' ') +
    (p.physicalAddressPlus ? '-' + p.physicalAddressPlus : '')
  const placed = clean(p.propertyAddress2) === clean(locality)
  const number = p.physicalAddressStreetNumber
  const name = clean(p.physicalAddressStreetName)
  // A unit, or a code such as ZZ or R1 that tells a lot without a house number
  // of its own from the parcel next to it. Keep either as printed. A word such
  // as OPEN (space) or NEAR is neither.
  const misc = p.physicalAddressStreetMisc
  const road = [
    p.physicalAddressDirectionPrefix,
    name,
    p.physicalAddressStreetType,
    p.physicalAddressDirectionSuffix,
  ]
  const joined = (...parts) => clean(parts.flat().filter(Boolean).join(' '))
  const baseStreet = joined(number, road)
  const street = joined(number, road, misc)
  const unknown =
    /^(UNKNOWN|NOT PROVIDED|UNASSIGNED ADDRESS|NOT ASSIGNED|UNNAMED|NO SITUS|NO STREET|NOT APPLICABLE|PENDING|TBA|UNASSIGNED|UNAVAILABLE|NONE|NULL|N\/?A|TBD|NO ADDRESS|NOT AVAILABLE|VACANT|GUILFORD)$/
  // NCPTS prints the unit last on the property line, but after the house number on the two location lines.
  const printed = street === clean(p.propertyAddress1) &&
    [p.locationAddress, p.formattedPhysicalAddress].every((v) => ['', street, joined(number, misc, road)].includes(clean(v)))
  // GUILFORD alone is the county, GUILFORD AVE is a street.
  const known = printed && /[A-Z]/.test(name) && !unknown.test(clean([name, p.physicalAddressStreetType].filter(Boolean).join(' ')))
  const city = clean(p.physicalAddressCity)
  const address = {
    street_number: printed && /^[1-9]/.test(number) ? String(number) : null,
    ...(known ? streetParts(name, p.physicalAddressDirectionPrefix) : { street_name: null, street_pre_directional_text: null }),
    street_post_directional_text: (known && p.physicalAddressDirectionSuffix) || null,
    street_suffix_type: known ? title(p.physicalAddressStreetType) : null,
    route_number: null,
    unit_identifier: (printed && !/^[A-Z]{4,}$/.test(misc || '') && misc?.replace(/^(UNIT |APT |#)/, '')) || null,
    // The county has no city or ZIP yet for some new streets.
    city_name: placed && /[A-Z]/.test(city) && !unknown.test(city) ? city : null,
    county_name: 'Guilford',
    state_code: 'NC',
    country_code: 'US',
    postal_code: placed && /^(?!00000)\d{5}$/.test(p.physicalAddressZip) ? p.physicalAddressZip : null,
    plus_four_postal_code: placed && /^\d{4}$/.test(p.physicalAddressPlus) ? p.physicalAddressPlus : null,
  }
  const situs = situsFrom(p)
  await entity('normalized_address', address, 'normalized_address', situs)
  if (legacy) await link('normalized_address_has_source_http_request', 'normalized_address', key('search'))
  return { p, id, address, situs, baseStreet, entity, link, request, captures, json, key }
}

// The land card keys each situs address field comes from.
const situsFrom = (p) => ({
  street_number: ['physicalAddressStreetNumber'],
  street_name: ['physicalAddressStreetName'],
  // A compass token split from the street name comes from the name.
  street_pre_directional_text: [p.physicalAddressDirectionPrefix ? 'physicalAddressDirectionPrefix' : 'physicalAddressStreetName'],
  street_post_directional_text: ['physicalAddressDirectionSuffix'],
  street_suffix_type: ['physicalAddressStreetType'],
  unit_identifier: ['physicalAddressStreetMisc'],
  city_name: ['physicalAddressCity'],
  postal_code: ['physicalAddressZip'],
  plus_four_postal_code: ['physicalAddressPlus'],
})

async function property({ p, id, entity, link, request }) {
  const b = p.buildings.length === 1 ? p.buildings[0] : null
  const data = {
    parcel_identifier: id,
    property_legal_description_text: p.propertyDescription || null,
    property_type: p.buildings.length || p.sectionBuildings.length ? 'Building' : 'LandParcel',
    zoning: p.zoning || null,
  }
  if (/^(RESIDENTIAL|TOWNHOUSE|MULTI-FAMILY)/.test(p.landClass)) data.property_usage_type = 'Residential'
  if (b) {
    if (b.units > 0 && !/DUPLEX|TRIPLEX/.test(b.description)) data.number_of_units = b.units
    if (/^[12]\d{3}$/.test(b.yearBuilt)) data.property_structure_built_year = Number(b.yearBuilt)
    if (/^[12]\d{3}$/.test(b.effectiveYear)) data.property_effective_built_year = Number(b.effectiveYear)
    if (Number(b.percentComplete) === 100) data.build_status = 'Improved'
    if (/TOWNHOME/.test(b.description)) data.structure_form = 'TownhouseRowhouse'
  }
  const cards = p.buildings.length ? 'buildings' : 'sectionBuildings'
  await entity('property', data, 'property', {
    parcel_identifier: ['pin', 'pinExt'],
    property_legal_description_text: ['propertyDescription'],
    property_type: [[cards, 0, 'buildingCardNumber']],
    zoning: ['zoning'],
    property_usage_type: ['landClass'],
    number_of_units: [['buildings', 0, 'units']],
    property_structure_built_year: [['buildings', 0, 'yearBuilt']],
    property_effective_built_year: [['buildings', 0, 'effectiveYear']],
    build_status: [['buildings', 0, 'percentComplete']],
    structure_form: [['buildings', 0, 'description']],
  })
  await link('property_has_address', 'property', 'normalized_address')
  // NC civil townships and plat sections are not PLSS coordinates.
  const location = {
    township: null,
    range: null,
    section: null,
    block: /(?:^| )(?:BLK |BLOCK |B(?=\d))([A-Z0-9-]+)\b/.exec(p.propertyDescription)?.[1] ?? null,
    lot:
      /\b(?:LO:|LOT ) *([A-Z0-9-]+)/.exec(p.propertyDescription)?.[1] ??
      /^(\d+) (?:S\d|PB ?\d|B\d)/.exec(p.propertyDescription)?.[1] ??
      null,
  }
  // The group requires a location. Cite the card only when the location holds a value read from it.
  const legal = { block: ['propertyDescription'], lot: ['propertyDescription'] }
  await entity('location', location, 'location', legal, location.block || location.lot ? 'parcel' : null)
  await link('property_has_location', 'property', 'location')
  await entity('file', {
    name: 'Guilford NCPTS land record ' + id,
    original_url: request('parcel').method === 'POST'
      ? request('parcel').url
      : 'https://lrcpwa.ncptscloud.com/api/getParcelDetails?ParcelId=' + p.id,
  })
  await link('property_has_file', 'property', 'file')
}

function blanks(fields) {
  return Object.fromEntries(fields.split(/\s+/).map((k) => [k, null]))
}

// Rooms and materials are known for one finished residential building only.
// Other parcels keep everything else.
function building(p, baseStreet) {
  const b = p.buildings[0]
  if (
    p.buildings.length !== 1 || p.sectionBuildings.length ||
    !/SFR|TOWNHOME|DUPLEX|TRIPLEX/.test(b.description) ||
    ![clean(p.propertyAddress1), baseStreet].includes(clean(b.address)) ||
    !/^[12]\d{3}$/.test(b.yearBuilt) ||
    !(b.heatedArea > 0) ||
    b.additionCount !== b.additions.length ||
    Number(b.percentComplete) !== 100
  )
    return null
  return b
}

function layout(b, index, type, finished, exterior, area = null) {
  return {
    ...blanks(
      'flooring_material_type has_windows window_design_type window_material_type window_treatment_type furnished paint_condition flooring_wear clutter_level visible_damage countertop_material cabinet_style fixture_finish_quality design_style natural_light_quality decor_elements pool_type pool_equipment spa_type safety_features view_type lighting_features condition_issues pool_condition pool_surface_type pool_water_quality',
    ),
    space_type: type,
    space_type_index: String(index),
    building_number: b.buildingCardNumber,
    is_finished: finished,
    is_exterior: exterior,
    size_square_feet: area,
  }
}

function structure(b) {
  const sum = (pattern) => {
    const rows = b.additions.filter((a) => pattern.test(a.code))
    return rows.length ? rows.reduce((n, a) => n + a.area, 0) : null
  }
  const upper = sum(/^FUS/)
  const basement = sum(/^FBM/)
  const unfinished = sum(/^UBM/)
  const data = {
    ...blanks(
      'architectural_style_type attachment_type exterior_wall_material_secondary exterior_wall_condition exterior_wall_insulation_type flooring_material_primary flooring_material_secondary subfloor_material flooring_condition interior_wall_structure_material interior_wall_surface_material_primary interior_wall_surface_material_secondary interior_wall_finish_primary interior_wall_finish_secondary interior_wall_condition roof_covering_material roof_underlayment_type roof_structure_material roof_design_type roof_condition roof_age_years gutters_material gutters_condition roof_material_type foundation_type foundation_material foundation_waterproofing foundation_condition ceiling_structure_material ceiling_surface_material ceiling_insulation_type ceiling_height_average ceiling_condition exterior_door_material interior_door_material window_frame_material window_glazing_type window_operation_type window_screen_material primary_framing_material secondary_framing_material structural_damage_indicators',
    ),
    number_of_stories: Number(/^(\d+(?:\.\d+)?) STORY$/.exec(b.style)?.[1]) || null,
    exterior_wall_material_primary:
      { 'FACE BRK': 'Brick', STUCCO: 'Stucco', 'WOOD SIDING': 'Wood Siding' }[b.exterior] ?? null,
    finished_upper_story_area: upper,
    finished_basement_area: basement,
    unfinished_basement_area: unfinished,
    unfinished_upper_story_area: sum(/^(UAT|UUS)/),
  }
  if (b.mainBodyFootprintArea + (upper || 0) + (basement || 0) === b.heatedArea)
    data.finished_base_area = b.mainBodyFootprintArea
  if (unfinished || basement)
    data.foundation_type =
      (unfinished || 0) + (basement || 0) === b.mainBodyFootprintArea ? 'Full Basement' : 'Partial Basement'
  if (/TOWNHOME/.test(b.description)) data.attachment_type = 'Attached'
  return data
}

// Keys of the one building card (buildings[0]) and of the miscellaneous improvements counted with it.
const card = (field) => ['buildings', 0, field]
const additionsFrom = (b, pattern) => b.additions.flatMap((a, k) => (pattern.test(a.code) ? [card('additions').concat(k, 'area')] : []))
const outbuildingsFrom = (p) =>
  p.miscImprovements.flatMap((m, k) => (['STORAGE BUILDING', 'GARAGE'].includes(m.item) ? [['miscImprovements', k, 'item']] : []))

async function construction({ p, entity, link }, b) {
  await entity('layout', {
    ...layout(b, 1, 'Building', true, false),
    heated_area_sq_ft: b.heatedArea,
    built_year: Number(b.yearBuilt),
  }, 'layout', {
    building_number: [card('buildingCardNumber')],
    space_type: [card('description')],
    is_finished: [card('percentComplete')],
    heated_area_sq_ft: [card('heatedArea')],
    built_year: [card('yearBuilt')],
  })
  await entity('structure', {
    ...structure(b),
    number_of_buildings:
      1 + p.miscImprovements.filter((m) => ['STORAGE BUILDING', 'GARAGE'].includes(m.item)).length,
  }, 'structure', {
    number_of_stories: [card('style')],
    exterior_wall_material_primary: [card('exterior')],
    finished_upper_story_area: additionsFrom(b, /^FUS/),
    finished_basement_area: additionsFrom(b, /^FBM/),
    unfinished_basement_area: additionsFrom(b, /^UBM/),
    unfinished_upper_story_area: additionsFrom(b, /^(UAT|UUS)/),
    finished_base_area: [card('mainBodyFootprintArea')],
    foundation_type: [...additionsFrom(b, /^(UBM|FBM)/), card('mainBodyFootprintArea')],
    attachment_type: [card('description')],
    number_of_buildings: [card('buildingCardNumber'), ...outbuildingsFrom(p)],
  })
  await entity('utility', {
    ...blanks(
      'public_utility_type sewer_type water_source_type plumbing_system_type plumbing_system_type_other_description electrical_panel_capacity electrical_wiring_type hvac_condensing_unit_present electrical_wiring_type_other_description solar_panel_type solar_panel_type_other_description smart_home_features smart_home_features_other_description hvac_unit_condition hvac_unit_issues',
    ),
    cooling_system_type: b.airConditioning === 'CENTRAL' ? 'CentralAir' : null,
    heating_system_type:
      { 'HEAT PUMP': 'HeatPump', BASEBOARD: 'Baseboard', 'FORCED AIR-DUCTED': 'Central' }[b.heating] ??
      null,
    plumbing_fixture_count: b.totalFixtures,
  }, 'utility', {
    cooling_system_type: [card('airConditioning')],
    heating_system_type: [card('heating')],
    plumbing_fixture_count: [card('totalFixtures')],
  })
  for (const type of ['layout', 'structure', 'utility'])
    await link('property_has_' + type, 'property', type)
  for (const type of ['structure', 'utility']) await link('layout_has_' + type, 'layout', type)
}
const company = /\b(?:LLC|INC|COMPANY|CORP|TRUST|LTD|BANK)\b/
const legalForm = '(?:LLC|INC|CORP|CORPORATION|LTD|LLP|LP)'
// A name that is no complete name of one company. A missing party is better than an invented one.
const unclear = new RegExp([
  // Two legal forms, or a bank or trust and somebody else, in one text: two names without a separator.
  `\\S \\b${legalForm}\\b (?!HOLDINGS LLC$).+ ${legalForm}\\b`,
  '\\bLLC (?!SERIES\\b|TRUST\\b|DBA\\b)\\S',
  `\\b${legalForm},? AN? .*LIMITED LIABILITY COMPANY$`,
  '\\bBANK (?!&|AND\\b|NATIONAL\\b).+ TRUST$|\\bBANK\\b.* TR (?!CO\\b)',
  // A bank or partnership and something behind its name, or "DOE JANE & DOE FAMILY TRUST".
  '\\bBANK (?!(?:&|AND|OF|NA|FSB|USA|NATIONAL|NTL|ASSOCIATION|TRUST|TR|MINNESOTA|NORTHWEST)(?: |$)|\\(USA\\)$)',
  '\\bBANK(?:ING)?\\b.*(?: (?:NA|CO|COMPANY|ASSOCIATION|TR) (?!(?:NA|ND|CO|AMERICAS)$)|\\bINC\\b|\\d{4}-)|\\bLIMITED PARTNERSHIP .*\\bBANK\\b',
  '^(?!THE )([A-Z]{3,}) [A-Z]+ \\S+ (?:.* )?\\1 .*(?:TRUST|PARTNERSHIP|INC)$',
  '\\bTRUST (?:[A-Z]+ )?[A-Z] [A-Z]{3,}(?: JR| SR)?$',
  // The rest of a longer name: "OF THE ACME TRUST", "TRUSTEE UNDER ...", "THE LIVING TRUST".
  '^(?:OF|AND|FOR THE|UNDER|DBA|DATED|DTD|(?:THE )?(?:WILL|ESTATE) OF)\\b|&$|HOLDERS OF\\b| BLDG$',
  '(?<!^)\\bTRUSTEES\\b|\\b(?:TRUSTEE|CUSTODIAN|C?FBO|UNKNOWN|HEIRS|ETAL)\\b|\\bUNDER .*\\b(?:WILL|TRUST)\\b',
  `^(?:THE )?(?:(?:IR)?REVOCABLE |LIVING |FAMILY )*(?:TRUST|BANK|COMPANY|${legalForm})$`,
  // Shares, a person's retirement account, and a person with a company: "DOE, JOHN & ACME LLC".
  `%|\\S IRA\\b(?! ${legalForm})|, .*&`,
].join('|'))

// "J/T R/S", "L/T", "LT" or "JTRS" after a name tells how the property is held.
const tenure = /(?<= |^)(?:J\/T|R\/S|L\/[TE]|T\/[CE]|JTRS|JTWROS|LT)(?=[ \/]|$)/g

// One entry of the register can name several parties.
function partyNames(entry, business) {
  const text = clean(entry).replace(/&AMP;/g, '&').replace(tenure, '')
  return text.split(/\/(?= |$)/).map(clean).filter((name) => name && !name.includes('/')).flatMap((name) => {
    if (!business && !company.test(name)) return [name]
    // "& ACME BANK TRUSTEE" or "ACME LLC SUITE C": the role and the address are not part of the name.
    const bare = name.replace(/^& */, '')
      // "ACME INC, A NEVADA CORP", but "ACME INC A NEVADA LLC" contradicts itself.
      .replace(/(?<=\b(?:INC|CORP|CORPORATION)),? AN? (?:[A-Z]+ ){1,2}(?:INC|CORP|CORPORATION)$|(?<=\bLLC),? AN? (?:[A-Z]+ ){1,2}(?:LLC|LIMITED LIABILITY COMPANY)$/, '')
      .replace(/(?: ETAL| (?:AS )?(?:(?:CO-?|SUCCESSOR |SUBSTITUTE )?(?:TRUSTEES?|TRS?)|CUSTODIAN(?: FBO)?))$/, '')
    // "JOHN DOE TRUSTEE" is filed as a business and is none.
    if (bare !== name && !company.test(bare) && !/\bCHURCH\b/.test(bare)) return []
    const names = bare.replace(/(?:(?<=\bAUTHORITY) .* BLDG)?,? (?:SUITE|STE|MAIL CODE|POB|PMB|ISAOA|ATTN)\b.*$/, '')
      .split(new RegExp(`(?<=\\b${legalForm}) *(?:&|\\bAND\\b) *`))
    return names.some((n) => unclear.test(n)) ||
      (names.length > 1 && !names.every((n) => new RegExp(`\\b${legalForm}$`).test(n))) ? [] : names
  })
}
// 1899-12-30 and 1900-01-01 are placeholders of the county's system, not dates.
const day = (stamp) => /^\d{4}-\d\d-\d\d/.test(stamp) && !/^(1899-12-3[01]|1900-01-01|0)/.test(stamp) ? stamp.slice(0, 10) : null
// Multiple owner history rows can refer to a single recorded deed.
function transfers(p) {
  const listed = new Map()
  for (const row of p.deeds.map((d, at) => ({ ...d, at, deedDate: day(d.deedDate) }))) {
    if (/DEATH CERT|ANNEXATION|^ERROR$|DEED OF TRUST|PLAT|CORRECTION|SATISFACTION/.test(row.deedType))
      continue
    if (!/DEED|QUITCLAIM|CONVEYANCE|TRANSFER/.test(row.deedType)) continue
    if (!row.deedDate && !(row.salePrice > 0)) continue
    const key = row.book && row.page ? row.book + '/' + row.page : String(row.deedPk)
    listed.set(key, [...(listed.get(key) ?? []), row])
  }
  const byDeed = new Map()
  for (const [key, all] of listed) {
    const datesOf = (rows) => new Set(rows.map((row) => row.deedDate).filter(Boolean))
    // Revenue stamps cost $1 per $500. A row whose stamps confirm its price is evidence of its own.
    // An entry of the same deed under another date does not contradict it, unless it has the same key.
    const sure = all.filter((row) => row.salePrice > 0 && Math.ceil(row.salePrice / 500) === row.revenueStamps)
    const rows = sure.length && datesOf(all).size > 1
      ? all.filter((row) => sure.some((s) => s.deedPk === row.deedPk || s.deedDate === row.deedDate)) : all
    const dates = datesOf(rows)
    const prices = new Set(all.map((row) => row.salePrice).filter((price) => price > 0))
    // A date or a price that differs between the rows is unknown. The sale stands.
    const t = { dates, date: dates.size === 1 ? [...dates][0] : null, price: prices.size === 1 ? [...prices][0] : undefined,
      repriced: prices.size > 1, mixed: rows.some((row) => row.deedType !== rows[0].deedType), owners: new Set(), row: rows[0], rows, all }
    t.named = new Map()
    for (const row of rows) for (const name of partyNames(row.ownerName)) {
      t.owners.add(name)
      t.named.set(name, [...(t.named.get(name) ?? []), ['deeds', row.at, 'ownerName']])
    }
    byDeed.set(key, t)
  }
  const lines = [
    [day(p.packageSaleDate), p.packageSalePrice, 'package'],
    [day(p.landSaleDate), p.landSalePrice, 'land'],
  ].filter(([date, price]) => date && price > 0)
  for (const [date, price, line] of lines) {
    let same = [...byDeed.values()].filter((t) => t.dates?.has(date))
    // An undated deed belongs to the line of its price, if there is only one of each.
    const undated = [...byDeed.values()].filter((t) => t.dates?.size === 0 && t.price === price)
    if (!same.length && undated.length === 1 && lines.every((l) => l[1] !== price || l[0] === date)) same = undated
    // The sale line of the parcel says which of two dates is the sale's.
    if (same.length === 1) Object.assign(same[0], { date, dateLine: line })
    if (same.some((t) => t.price === price)) continue
    if (same.length === 1) {
      same[0].price = same[0].price || same[0].repriced ? undefined : price
      if (same[0].price !== undefined) same[0].priceLine = line
    } else byDeed.set(date + ':' + price, { date, price, row: {}, owners: new Set(), dateLine: line, priceLine: line })
  }
  return Array.from(byDeed.values()).sort((a, b) =>
    (b.date ?? '').localeCompare(a.date ?? '') || a.row.seq - b.row.seq,
  )
}
// The card keys a transfer's date and price come from: its deed rows, or the sale line of the parcel that settled them.
const saleFrom = (t) => ({
  ownership_transfer_date: [
    ...(t.rows ?? []).filter((row) => row.deedDate === t.date).map((row) => ['deeds', row.at, 'deedDate']),
    ...(t.dateLine ? [t.dateLine + 'SaleDate'] : []),
  ],
  purchase_price_amount: t.priceLine
    ? [t.priceLine + 'SalePrice']
    : (t.all ?? []).filter((row) => row.salePrice === t.price).map((row) => ['deeds', row.at, 'salePrice']),
})

// Words that no person's name has here. A missing person is better than a false one.
const notPerson =
  /\b(?:AND|OR|AS|OF|FOR|TRUST|(?:CO)?TRUSTEES?|TRS?|ESTATE|HEIRS|ESTAT|LIFE|LIVING|ETALS?|TRT|DDS|(?:IR)?REVOCABLE|FAMILY|AKA|FBO|CLUB|TOWN(?:SHIP)?|EXECUT(?:OR|RIX)|ADMINISTRAT(?:OR|RIX)|GUARDIAN|CUSTODIAN|SURVIVORSHIP|DIOCESE|EMPLOYEES|COUNTY|CITY|AUTHORITY|DEPARTMENT|DEPT|DIVISION|DISTRICT|COMMISSION|BOARD|SCHOOLS?|HOUSING|WATER|FEDERAL|NATIONAL|INTERNATIONAL|ASSOC|ASSN|ASSOCIATION|MORTGAGE|MTG|SAVINGS|LOAN|CREDIT|FUND|CORPORATION|CO|LLP|LP|BANK|LEAS(?:E|ING)|HOMES|PROPERT(?:Y|IES)|REALTY|INVEST(?:MENTS?|ORS)|HOLDINGS|PARTNERS(?:HIP)?|GROUP|VENTURES?|ENTERPRISES|DEVELOP(?:MENT|ERS)|BUILDERS|CONSTRUCTION|SERVICES?|CHURCH|MINISTRIES|FOUNDATION|UNIVERSITY|COLLEGE|HOSPITAL|REALTORS?|RESTAURANT|DESIGNS|KIDS|UNIT)\b|, (?:WIFE|HUSBAND|JR|SR|BROTHERS)\b|, \S.* IRA$/

async function ownership({ p, address, situs, entity, link }) {
  const parties = new Map()
  // `origin` is the owner entry ['owners', n] for a current owner, else the deed rows that name the party.
  async function party(key, owner, origin) {
    // The register puts ENTPAKA or ENTPDBA in the middle of some names and cuts them there.
    if (/\bENTP(?:AKA|DBA)\b/.test(key)) return
    if (parties.has(key)) return parties.get(key)
    let type, value, sources
    if (owner?.businessName || company.test(key)) {
      type = 'company'
      value = { name: key, sunbiz_document_number: null }
      sources = { name: owner ? [[...origin, 'completeName']] : origin }
    } else {
      const m = /^([A-Z '-]+), *([A-Z'-]+)(?: ([A-Z '.-]+))?$/.exec(key)
      if (!owner && !m) return
      if (notPerson.test(key)) return
      const first = owner ? owner.firstName : m[2]
      const last = owner ? owner.lastName : m[1]
      // Many names carry the suffix after the middle name. More than two middle
      // names are a second person.
      const split = /^(.*?)(?:(?:^| )(JR|SR|II|III|IV))?$/.exec(clean(clean(owner ? owner.middleName : m[3]).replace(tenure, '')))
      const [, middle, suffix = owner?.nameSuffix] = split
      if (!first || !last || / (?:JR|SR)$/i.test(first) || middle.split(' ').length > 2) return
      // The register has a few names with a stray quote.
      const [first_name, last_name, middle_name] = [first, last, middle].map((v) => title(clean(v).replace(/['-]+$/, '')))
      if ([first_name, last_name].some((v) => !/^[A-Z][a-z]*([ \-',.][A-Za-z][a-z]*)*$/.test(v)) ||
          !/^(?:[A-Z][A-Z '.-]*)?$/i.test(middle)) return
      type = 'person'
      value = {
        first_name,
        last_name,
        middle_name,
        suffix_name: { JR: 'Jr.', SR: 'Sr.', II: 'II', III: 'III', IV: 'IV' }[suffix] || null,
        birth_date: null,
        prefix_name: null,
        us_citizenship_status: null,
        veteran_status: null,
      }
      const at = (field) => (owner ? [[...origin, field]] : origin)
      sources = { first_name: at('firstName'), last_name: at('lastName'), middle_name: at('middleName'),
        suffix_name: at(split[2] ? 'middleName' : 'nameSuffix') }
    }
    const name = await entity(type, value, type + '_' + parties.size, sources)
    const who = { type, name }
    parties.set(key, who)
    return who
  }

  const current = []
  for (const [n, owner] of p.owners.entries())
    for (const name of partyNames(owner.completeName, owner.businessName)) {
      const who = await party(name, owner, ['owners', n])
      if (who && !current.includes(who)) current.push(who)
    }
  let mail
  const m = /^(\d+[A-Z]?) (?:(N|S|E|W|NE|NW|SE|SW) (?![A-Z]\b))?(.+?)(?: (AVE|ST|DR|CT|RD|LN|CIR|PL|WAY|BLVD))?(?: (N|S|E|W|NE|NW|SE|SW))?(?: (?:APT |UNIT |STE |#)([A-Z0-9-]+))?$/.exec(clean(p.mailingAddress1).replace(/ ([NS]) ([EW]) (?=\S+ \S)/, ' $1$2 '))
  // The mail of many owners goes to the property. Then the street is known.
  const { street_number, street_name, street_suffix_type, street_pre_directional_text,
    street_post_directional_text, unit_identifier } = address
  const atProperty = clean(p.mailingAddress1) === clean(p.propertyAddress1)
  const street = atProperty
    ? { street_number, street_name, street_suffix_type, street_pre_directional_text, street_post_directional_text, unit_identifier }
    : m && !/^[NSEW]\b(?! [A-Z]\b)|^[NS] [EW]\b|\b[NS][EW]\b|\b[NSEW]$/.test(m[3]) && {
        street_number: m[1],
        street_name: m[3],
        street_suffix_type: title(m[4]),
        street_pre_directional_text: m[2] || null,
        street_post_directional_text: m[5] || null,
        unit_identifier: m[6] || null,
      }
  if (
    current.length &&
    street &&
    !p.mailingAddress2 &&
    !p.mailingAddress3 &&
    /^[A-Z '-]+$/.test(clean(p.mailingAddressCity)) &&
    p.mailingAddressState &&
    /^\d{5}$/.test(p.mailingAddressZip)
  ) {
    const same =
      p.mailingAddress1 === p.propertyAddress1 &&
      p.mailingAddressState === 'NC' &&
      p.mailingAddressZip === p.physicalAddressZip
    mail = await entity(
      'normalized_address',
      {
        ...street,
        route_number: null,
        city_name: clean(p.mailingAddressCity),
        ...(same ? { county_name: 'Guilford' } : {}),
        state_code: p.mailingAddressState,
        country_code: 'US',
        postal_code: p.mailingAddressZip,
        plus_four_postal_code: /^\d{4}$/.test(p.mailingAddressZipPlus) ? p.mailingAddressZipPlus : null,
      },
      'normalized_address_mail',
      {
        // A mailing street that is the property's comes from the situs keys, otherwise from the mailing line.
        ...(atProperty ? situs : Object.fromEntries(Object.keys(street).map((field) => [field, ['mailingAddress1']]))),
        city_name: ['mailingAddressCity'],
        state_code: ['mailingAddressState'],
        postal_code: ['mailingAddressZip'],
        plus_four_postal_code: ['mailingAddressZipPlus'],
      },
    )
  }
  for (const who of current) {
    await link(who.type + '_has_property', who.name, 'property')
    if (mail) await link(who.type + '_has_mailing_address', who.name, mail)
  }

  for (const [i, t] of transfers(p).entries()) {
    const sale = await entity(
      'sales_history',
      { ownership_transfer_date: t.date, purchase_price_amount: t.price },
      'sales_history_' + i,
      saleFrom(t),
    )
    await link('property_has_sales_history', 'property', sale)
    const r = t.row
    if (r.book && r.page) {
      const kinds = {
        'WARRANTY DEED': 'Warranty Deed',
        'TRUSTEE DEED': "Trustee's Deed",
        QUITCLAIM: 'Quitclaim Deed',
        'QUITCLAIM DEED': 'Quitclaim Deed',
        'SPECIAL WARRANTY DEED': 'Special Warranty Deed',
      }
      const deed = await entity(
        'deed',
        {
          book: r.book,
          page: r.page,
          deed_type: (!t.mixed && kinds[r.deedType]) || 'Miscellaneous',
          instrument_number: r.documentNumber || undefined,
        },
        'deed_' + i,
        {
          book: [['deeds', r.at, 'book']],
          page: [['deeds', r.at, 'page']],
          deed_type: (t.mixed ? t.rows : [r]).map((row) => ['deeds', row.at, 'deedType']),
          instrument_number: [['deeds', r.at, 'documentNumber']],
        },
      )
      await link('sales_history_has_deed', sale, deed)
    }
    for (const name of t.owners) {
      const who = await party(name, undefined, t.named.get(name))
      if (who) await link('sales_history_has_' + who.type, sale, who.name)
    }
  }
}

async function spaces({ p, entity, link }, b) {
  let index = 1
  async function add(type, finished, exterior, area, year, sources) {
    const data = layout(b, ++index, type, finished, exterior, area)
    if (year) data.built_year = Number(year)
    const name = await entity('layout', data, 'layout_' + index, { building_number: [card('buildingCardNumber')], ...sources })
    await link('layout_has_layout', 'layout', name)
    await link('property_has_layout', 'property', name)
  }
  for (const [type, count, field] of [
    ['Bedroom', b.bedrooms, 'bedrooms'],
    ['Full Bathroom', b.bathFull, 'bathFull'],
    ['Half Bathroom / Powder Room', b.bathHalf, 'bathHalf'],
  ])
    for (let j = 0; j < count; j++) await add(type, true, false, null, null, { space_type: [card(field)] })
  const codes = {
    FUS: ['Second Floor', true, false],
    FGR0: ['Attached Garage', true, false],
    FCP0: ['Attached Carport', true, true],
    FOP0: ['Open Porch', true, true],
    FST0: ['Storage Room', true, false],
    WDD0: ['Deck', true, true],
    PTO0: ['Patio', true, true],
    STP0: ['Stoop', true, true],
    UBM0: ['Basement', false, false],
    FBM0: ['Basement', true, false],
    UAT0: ['Attic', false, false],
  }
  for (const [k, a] of b.additions.entries()) {
    const spec = codes[a.code]
    const code = card('additions').concat(k, 'code')
    if (spec) await add(...spec, a.area, undefined,
      { space_type: [code], is_finished: [code], is_exterior: [code], size_square_feet: [card('additions').concat(k, 'area')] })
  }
  for (const [k, m] of p.miscImprovements.entries()) {
    const size = /^(\d+)x(\d+)$/i.exec(m.units)
    const area = size && m.unitDescription === 'DIMENSIONS' ? Number(size[1]) * Number(size[2]) : null
    if (m.item === 'STORAGE BUILDING' || m.item === 'GARAGE')
      await add(m.item === 'GARAGE' ? 'Detached Garage' : 'Shed', false, true, area, m.yearBuilt, {
        space_type: [['miscImprovements', k, 'item']],
        size_square_feet: [['miscImprovements', k, 'units']],
        built_year: [['miscImprovements', k, 'yearBuilt']],
      })
  }
}

// NCPTS includes miscellaneous improvements in the gross building amount.
// Its land card reports the building component and miscellaneous value separately.
function buildingValue(p) {
  const gross = p.totalBuildingValueAssessed
  const misc = p.totalMiscImprovementValueAssessed ?? (p.miscImprovements.length ? null : 0)
  if (!Number.isSafeInteger(gross) || !Number.isSafeInteger(misc) ||
      misc < 0 || gross < misc) return null
  return gross - misc
}

// The land card keys each tax field comes from.
const assessedFrom = (p) => ({
  tax_year: ['taxYear'],
  property_assessed_value_amount: ['totalPropertyValue', ...(p.otherExempt ? ['otherExempt'] : [])],
  property_land_amount: [p.totalDeferredValue ? 'landUseValue' : 'totalLandValueAssessed'],
  property_building_amount: ['totalBuildingValueAssessed',
    ...(p.totalMiscImprovementValueAssessed ? ['totalMiscImprovementValueAssessed'] : [])],
  property_exemption_amount: ['otherExempt'],
  property_taxable_value_amount: ['totalPropertyValue'],
  building_depreciated_value_amount: [['buildings', 0, 'totalDepreciatedValue']],
  building_replacement_cost_amount: [['buildings', 0, 'totalAdjustedReplacementValue']],
})

// The total value of the card is what is left after the use-value or historic
// deferral and the exemption. Farm land is assessed at its use value.
function assessed(p) {
  const whole = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null)
  // A new parcel has no value yet.
  const total = whole(p.totalPropertyValue)
  const exempt = whole(p.otherExempt)
  const deferred = whole(p.totalDeferredValue)
  const land = whole(p.totalLandValueAssessed)
  // The parts add up to the total, apart from a rounded dollar. If they do not, only the total is known.
  const agrees = total === null || p.valueApproach !== 'VLAPCOST' ||
    Math.abs(land + whole(p.totalBuildingValueAssessed) - deferred - exempt - total) <= 1
  const values = {
    // The lexicon leaves an unknown assessed value out.
    property_assessed_value_amount: total === null ? undefined : total + exempt,
    property_land_amount: agrees ? land : null,
    property_building_amount: agrees ? buildingValue(p) : null,
  }
  if (agrees && deferred && land - deferred === p.landUseValue) values.property_land_amount = p.landUseValue
  else if (deferred) values.property_land_amount = values.property_building_amount = null
  if (exempt) {
    values.property_exemption_amount = exempt
    values.property_taxable_value_amount = total ?? undefined
  }
  return values
}

async function assessment({ p, entity, link }, b) {
  await entity('tax', {
    tax_year: Number(p.taxYear) || null,
    ...assessed(p),
    building_depreciated_value_amount: b?.totalDepreciatedValue ?? undefined,
    building_replacement_cost_amount: b?.totalAdjustedReplacementValue ?? undefined,
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  }, 'tax', assessedFrom(p))
  await link('property_has_tax', 'property', 'tax')
  const districts = [
    ['Guilford', 'County'],
    [p.city, 'Municipal', 'city'],
    [p.fireDistrict, 'Fire District', 'fireDistrict'],
  ]
  for (const name of p.specialDistrict?.split(',') || []) districts.push([name, 'Special District', 'specialDistrict'])
  for (const [i, [name, type, field]] of districts.entries()) {
    if (!name) continue
    // The county itself is a constant of this source, not read from the card, so it cites no source.
    const key = await entity(
      'tax_jurisdiction',
      { jurisdiction_name: name, jurisdiction_type: type },
      'tax_jurisdiction_' + i,
      // The card field that names a district also decides its type.
      field ? { jurisdiction_name: [field], jurisdiction_type: [field] } : {},
      field ? 'parcel' : null,
    )
    await link('tax_has_tax_jurisdiction', 'tax', key)
  }
}

async function mapPreparedRecord(helpers) {
  const ctx = await context(helpers)
  const { p, id, entity, link } = ctx
  await property(ctx)
  await entity('parcel', { parcel_identifier: id }, 'parcel', { parcel_identifier: ['pin', 'pinExt'] })
  await link('property_has_parcel', 'property', 'parcel')
  if (p.acreage > 0) {
    await entity('lot', {
      lot_size_acre: p.acreage,
      lot_area_sqft: Math.round(p.acreage * 43560),
      lot_type: p.acreage > 0.25 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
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
    }, 'lot', { lot_size_acre: ['acreage'], lot_area_sqft: ['acreage'], lot_type: ['acreage'] })
    await link('property_has_lot', 'property', 'lot')
  }
  await ownership(ctx)
  let b
  // A condo card describes a unit. Its floor area and number of rooms
  // cannot be promoted to facts about the entire residential building.
  if (p.landClass === 'CONDO' && p.buildings.length === 1 &&
      !p.sectionBuildings.length && /^\d+-CONDO$/.test(p.buildings[0].description)) {
    b = p.buildings[0]
  } else if ((b = building(p, ctx.baseStreet))) {
    await construction(ctx, b)
    await spaces(ctx, b)
  }
  await assessment(ctx, b)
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
  const input = context.input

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
