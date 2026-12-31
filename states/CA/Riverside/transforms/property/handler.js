function clean(value) {
  return String(value ?? '').trim() || null
}

function parseAddress(line, city, postal, unit) {
  if (typeof line !== 'string') return null
  const town = clean(city)?.toUpperCase()
  const zip = /^(\d{5})(?:-?(\d{4}))?$/.exec(clean(postal))
  const invalid = /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|UNDETERMINED|UNNAMED|NONE|NULL|TBD|TBA|N\/A|NO ADDRESS|NO SITUS|NO STREET|NOT ASSIGNED|NOT PROVIDED|NOT APPLICABLE|UNSPECIFIED|N A(?! ST$)|NOT AVAILABLE|VACANT|PLACEHOLDER|DUMMY|INVALID)\b/
  let street = String(line ?? '').toUpperCase().trim().replace(/\./g, '').replace(/\s+/g, ' ')
  const secondary = /,?\s+(?:NO\s*#|#|(?:APT|UNIT|STE|SUITE|SPACE)\s+#?)\s*([A-Z0-9-]+)$/.exec(street)
  const separate = clean(unit)?.toUpperCase().replace(/^(?:APT |UNIT |STE |SUITE |SPACE |#)\s*/, '')
  if (secondary && separate && secondary[1] !== separate) return null
  const identifier = separate ?? secondary?.[1] ?? null
  if (secondary) street = street.slice(0, secondary.index)
  if ((town && (!/^[A-Z][A-Z '-]*$/.test(town) || invalid.test(town))) || (clean(postal) && !zip) ||
      // Two streets have a & in their name.
      !/^[1-9]\d*[A-Z]? [A-Z0-9 '-]+$/.test(street.replace(/ (?:TOWN & COUNTRY(?= DR$)|C ?& ?D(?= BLVD$))/, ' X')) || invalid.test(street) ||
      /\b(?:APT|UNIT|SUITE|STE|SPACE)\b/.test(street) ||
      (identifier != null && (/^0+$/.test(identifier) || !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(identifier) || invalid.test(identifier))))
    return null
  const tokens = street.split(' ')
  const number = tokens.shift()
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const post = tokens.length > 1 && direction.test(tokens.at(-1)) ? tokens.pop() : null
  const expanded = { STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', BOULEVARD: 'Blvd', DRIVE: 'Dr', PLACE: 'Pl',
    COURT: 'Ct', LANE: 'Ln', CIRCLE: 'Cir', HIGHWAY: 'Hwy', PARKWAY: 'Pkwy', TERRACE: 'Ter', TRAIL: 'Trl' }
  const suffixes = 'St Ave Rd Blvd Way Dr Pl Ct Ln Cir Hwy Pkwy Ter Loop Trl Sq Aly Expy Plz Mall Walk Path'.split(' ')
  const suffix = expanded[tokens.at(-1)] ?? suffixes.find(s => s.toUpperCase() === tokens.at(-1))
  if (suffix) tokens.pop()
  const pre = tokens.length > 1 && direction.test(tokens[0]) ? tokens.shift() : null
  const name = tokens.join(' ')
  // Numbered streets: "47 AVE", "12 ST" and "AVE 44".
  const numbered = /^(?:St|Ave)$/.test(suffix) && /^[1-9]\d?$/.test(name)
  if (!(numbered || /[A-Z]/.test(name)) || tokens.some(s => direction.test(s)) || /\b(?:ST|(?<!^)AVE|RD|BLVD|WAY|DR|CT|LN) \d/.test(name) ||
      (/^AVE \d/.test(name) && (suffix || !/^AVE \d\d(?:TH)?$/.test(name))))
    return null
  return {
    street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix ?? null, route_number: null, unit_identifier: identifier,
    city_name: town ?? null, county_name: 'Riverside', state_code: 'CA', country_code: 'US',
    postal_code: zip?.[1] ?? null, plus_four_postal_code: zip?.[2] ?? null,
  }
}

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject }) {
  const request = input.captures.captures.find((entry) => entry.name === 'assessment')?.request
  if (request?.method !== 'POST' || request.url !== 'https://rivcoview.rivcoacr.org/data/ajaxcalls/db/getData.php' ||
      typeof request.body !== 'string' || !/^qtype=assessment_info&field=mv_Location%3APIN&value=\d{9}$/.test(request.body))
    throw Error('Expected a RivCoView assessment request')
  const rows = JSON.parse(await readCapture('assessment'))
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]) return reject('INVALID_ASSESSMENT_CAPTURE')
  const row = rows[0]
  const id = row.Account
  if (typeof id !== 'string' || request.body.slice(-9) !== id)
    return reject('PARCEL_IDENTIFIER_MISMATCH')
  const address = parseAddress(row.address)
  if (!address) return reject('INVALID_SITUS_ADDRESS')
  if (![row.lat, row.lng].every(value => typeof value === 'number' || typeof value === 'string'))
    return reject('INVALID_COORDINATES')
  const lat = Number(row.lat)
  const lon = Number(row.lng)
  if (!clean(row.lat) || !clean(row.lng) || !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180))
    return reject('INVALID_COORDINATES')

  const amount = (value) => {
    const raw = String(value ?? '')
      .replace(/[$,]/g, '')
      .trim()
    return /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null
  }

  const selected = row.sales ?? []
  if (!Array.isArray(selected)) return reject('INVALID_SALES_HISTORY')
  const sales = new Map()
  for (const [at, sale] of selected.entries()) {
    if (sale?.id !== id) return reject('SALE_PARCEL_MISMATCH')
    const parts = /^(\d{2})-(\d{2})-(\d{4})$/.exec(sale.saledate)
    if (!parts) return reject('INVALID_SALE_DATE')
    const date = parts[3] + '-' + parts[1] + '-' + parts[2]
    const day = new Date(date + 'T00:00:00Z')
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date)
      return reject('INVALID_SALE_DATE')
    const price = amount(sale.SalePrice)
    const entity = { ownership_transfer_date: date }
    if (price !== null && price > 0) entity.purchase_price_amount = price
    const instrument = sale.DocNumber
    sales.set(JSON.stringify([date, price, instrument]), { date, entity, instrument, at })
  }

  // The tax summary may lag the annual roll by several years.
  const billedYear = row.tax?.[0]?.[0] === 'Tax Year' ? Number(row.tax[1]?.[0]) : null
  const bills = new Map()
  // The history entry that holds each year's annual roll.
  const rolls = new Map()
  const history = row.history ?? []
  if (!Array.isArray(history)) return reject('INVALID_ASSESSMENT_HISTORY')
  for (const [at, entry] of history.entries()) {
    if (typeof entry?.RollCaste !== 'string') return reject('INVALID_ASSESSMENT_HISTORY')
    if (entry.RollCaste !== 'Annual') continue
    if (!/^\d{4}$/.test(entry.TaxYear)) return reject('INVALID_TAX_YEAR')
    const year = Number(entry.TaxYear)
    if (bills.has(year)) return reject('AMBIGUOUS_ANNUAL_ASSESSMENT')
    const bill = {
      property_building_amount: amount(entry.AssessedStructure),
      property_land_amount: amount(entry.AssessedLand),
    }
    const assessed = amount(entry.AssessedTot)
    const taxable = amount(entry.NetTaxable)
    if (assessed !== null) bill.property_assessed_value_amount = assessed
    if (taxable !== null) bill.property_taxable_value_amount = taxable
    if (Object.values(bill).some((v) => v !== null)) {
      bills.set(year, bill)
      rolls.set(year, at)
    }
  }
  const total = amount(row.taxTotal)
  if (Number.isInteger(billedYear) && billedYear >= 1000 && billedYear <= 9999 && total !== null) {
    const bill = bills.get(billedYear) ?? { property_building_amount: null }
    bill.yearly_tax_amount = total
    bills.set(billedYear, bill)
  }

  // Record that the assessment value at `path` fed `entity.field` in the work ledger. Call it only for written fields.
  const from = (path, entity, ...fields) => {
    for (const field of fields) map('assessment', [0, ...path], { entity, field })
  }
  const link = (type, from, to) => writeRelationship({ type, name: from + '_has_' + to, from, to })
  await writeJson('source_http_request', request)
  if (input.capture_documents) {
    await link(
      'source_http_request_has_source_document',
      'source_http_request',
      input.capture_documents['assessment'],
    )
  }

  const legal = row.LegalDescription?.trim() || null
  // Restrict extraction to an unambiguous single-lot tract description.
  const plat =
    /^(?:[.\d]+ ACRES (?:M\/L )?IN )?LOT (\d+) MB \d+\/\d+ TR (\d+(?:-\d+)?)(?: & INT IN COMMON AREAS)?$/i.exec(
      legal,
    )
  const buildings = Array.isArray(row.imprv) ? row.imprv : []
  // A separately assessed residential garage is not a second dwelling.
  const candidates = buildings.filter(
    (b) =>
      !Array.isArray(b.details) ||
      !b.details.some(
        (item) => item.label === 'Building Type' && item.value === 'Residential Garage',
      ),
  )
  const building = candidates.length === 1 ? candidates[0] : null
  const detail = (label) => {
    if (!Array.isArray(building?.details)) return null
    const matches = building.details.filter((item) => item.label === label)
    return matches.length === 1 ? matches[0].value : null
  }
  // Locate the value of a detail that detail() returned.
  const detailPath = (label) =>
    ['imprv', buildings.indexOf(building), 'details', building.details.findIndex((item) => item.label === label), 'value']
  const built = detail('Year Built')
  const type = detail('Building Type')
  const manufactured = /Manufactured Home/i.test(type)
  const dwelling = manufactured || /Single Family Residence/i.test(type)
  const property = {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: legal,
  }
  if (plat) property.subdivision = 'TR ' + plat[2]
  if (dwelling) {
    property.property_type = manufactured ? 'ManufacturedHome' : 'SingleFamily'
    property.property_usage_type = 'Residential'
    if (/Double-Wide Manufactured Home/i.test(type))
      property.structure_form = 'ManufacturedHousingMultiWide'
    if (/^[1-9]\d{3}$/.test(built)) {
      property.property_structure_built_year = Number(built)
      property.build_status = 'Improved'
    }
  }
  from(['Account'], 'property', 'parcel_identifier')
  if (legal) from(['LegalDescription'], 'property', 'property_legal_description_text')
  if (plat) from(['LegalDescription'], 'property', 'subdivision')
  if (dwelling) {
    from(detailPath('Building Type'), 'property', 'property_type', 'property_usage_type')
    if (property.structure_form) from(detailPath('Building Type'), 'property', 'structure_form')
    if (property.property_structure_built_year)
      from(detailPath('Year Built'), 'property', 'property_structure_built_year', 'build_status')
  }
  await writeJson('property', property)
  await link('property_has_source_http_request', 'property', 'source_http_request')

  const street = ['street_number', 'street_pre_directional_text', 'street_post_directional_text', 'street_name',
    'street_suffix_type', 'unit_identifier']
  from(['address'], 'normalized_address', ...street.filter((field) => address[field] != null))
  await writeJson('normalized_address', address)
  await link(
    'normalized_address_has_source_http_request',
    'normalized_address',
    'source_http_request',
  )
  await link('property_has_address', 'property', 'normalized_address')
  from(['lat'], 'location', 'latitude')
  from(['lng'], 'location', 'longitude')
  if (plat) from(['LegalDescription'], 'location', 'lot')
  await writeJson('location', {
    latitude: lat,
    longitude: lon,
    township: null,
    range: null,
    section: null,
    block: null,
    ...(plat ? { lot: plat[1] } : {}),
  })
  await link('property_has_location', 'property', 'location')
  await link('location_has_source_http_request', 'location', 'source_http_request')

  from(['Account'], 'parcel', 'parcel_identifier')
  await writeJson('parcel', { parcel_identifier: id })
  await link('property_has_parcel', 'property', 'parcel')

  await link('parcel_has_source_http_request', 'parcel', 'source_http_request')
  // WKT is longitude-first. Never flatten holes or multiple polygon parts.
  const ring = /^MULTIPOLYGON\s*\(\(\(([^()]+)\)\)\)$/i.exec(row.shape?.trim())?.[1]
  if (ring) {
    const polygon = ring.split(',').map((vertex) => {
      const pair = /^(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/.exec(vertex.trim())
      if (!pair || Math.abs(pair[1]) > 180 || Math.abs(pair[2]) > 90) return null
      return { longitude: Number(pair[1]), latitude: Number(pair[2]) }
    })
    const first = polygon[0]
    const last = polygon[polygon.length - 1]
    if (
      polygon.length >= 4 &&
      polygon.every(Boolean) &&
      first.latitude === last.latitude &&
      first.longitude === last.longitude
    ) {
      from(['shape'], 'geometry', 'polygon')
      await writeJson('geometry', { polygon })
      await link('parcel_has_geometry', 'parcel', 'geometry')
      await link('geometry_has_source_http_request', 'geometry', 'source_http_request')
    }
  }

  const feet = String(row.SquareFeet ?? '').trim()
  const sqft = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(feet) ? Number(feet.replace(/,/g, '')) : null
  const acres = Number(row.acreage)
  const hasAcres = Number.isFinite(acres) && acres > 0
  const hasFeet = Number.isSafeInteger(sqft) && sqft > 0
  if (hasAcres || hasFeet) {
    const aboveQuarter = hasAcres ? acres > 0.25 : sqft > 10890
    if (hasAcres) from(['acreage'], 'lot', 'lot_size_acre')
    if (hasFeet) from(['SquareFeet'], 'lot', 'lot_area_sqft')
    from([hasAcres ? 'acreage' : 'SquareFeet'], 'lot', 'lot_type')
    await writeJson('lot', {
      lot_size_acre: hasAcres ? acres : null,
      lot_type: aboveQuarter ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
      lot_length_feet: null,
      lot_width_feet: null,
      lot_area_sqft: hasFeet ? sqft : null,
      landscaping_features: null,
      view: null,
      fencing_type: null,
      fence_height: null,
      fence_length: null,
      driveway_material: null,
      driveway_condition: null,
      lot_condition_issues: null,
    })
    await link('lot_has_source_http_request', 'lot', 'source_http_request')
    await link('property_has_lot', 'property', 'lot')
  }

  if (dwelling && property.property_structure_built_year) {
    // Layout requires explicit finish and interior/exterior flags.
    // Living area and bedroom totals do not establish both for each space.
    const structure = {
      number_of_buildings: buildings.length,
      architectural_style_type: null,
      attachment_type: null,
      exterior_wall_material_primary: null,
      exterior_wall_material_secondary: null,
      exterior_wall_condition: null,
      exterior_wall_insulation_type: null,
      flooring_material_primary: null,
      flooring_material_secondary: null,
      subfloor_material: null,
      flooring_condition: null,
      interior_wall_structure_material: null,
      interior_wall_surface_material_primary: null,
      interior_wall_surface_material_secondary: null,
      interior_wall_finish_primary: null,
      interior_wall_finish_secondary: null,
      interior_wall_condition: null,
      roof_covering_material: null,
      roof_underlayment_type: null,
      roof_structure_material: null,
      roof_design_type: null,
      roof_condition: null,
      roof_age_years: null,
      gutters_material: null,
      gutters_condition: null,
      roof_material_type: null,
      foundation_type: null,
      foundation_material: null,
      foundation_waterproofing: null,
      foundation_condition: null,
      ceiling_structure_material: null,
      ceiling_surface_material: null,
      ceiling_insulation_type: null,
      ceiling_height_average: null,
      ceiling_condition: null,
      exterior_door_material: null,
      interior_door_material: null,
      window_frame_material: null,
      window_glazing_type: null,
      window_operation_type: null,
      window_screen_material: null,
      primary_framing_material: null,
      secondary_framing_material: null,
      structural_damage_indicators: null,
    }
    // Every building of the parcel is counted.
    for (const at of buildings.keys()) from(['imprv', at, 'BuildingName'], 'structure', 'number_of_buildings')
    await writeJson('structure', structure)
    await link('property_has_structure', 'property', 'structure')
    await link('structure_has_source_http_request', 'structure', 'source_http_request')

    const utility = {
      cooling_system_type: null,
      heating_system_type: null,
      public_utility_type: null,
      sewer_type: null,
      water_source_type: null,
      plumbing_system_type: null,
      plumbing_system_type_other_description: null,
      electrical_panel_capacity: null,
      electrical_wiring_type: null,
      hvac_condensing_unit_present: null,
      electrical_wiring_type_other_description: null,
      solar_panel_type: null,
      solar_panel_type_other_description: null,
      smart_home_features: null,
      smart_home_features_other_description: null,
      hvac_unit_condition: null,
      hvac_unit_issues: null,
    }
    if (detail('Central Cooling') === 'Yes') utility.cooling_system_type = 'CentralAir'
    if (detail('Central Heating') === 'Yes') utility.heating_system_type = 'Central'
    if (detail('Solar') === 'Yes') utility.solar_panel_present = true
    if (detail('Solar') === 'No') utility.solar_panel_present = false
    if (Object.values(utility).some((value) => value !== null)) {
      if (utility.cooling_system_type) from(detailPath('Central Cooling'), 'utility', 'cooling_system_type')
      if (utility.heating_system_type) from(detailPath('Central Heating'), 'utility', 'heating_system_type')
      if (utility.solar_panel_present != null) from(detailPath('Solar'), 'utility', 'solar_panel_present')
      await writeJson('utility', utility)
      await link('property_has_utility', 'property', 'utility')
      await link('utility_has_source_http_request', 'utility', 'source_http_request')
    }
  }
  // County supports a property link and a recorded instrument for each sale.
  let index = 0
  for (const { entity, instrument, at } of sales.values()) {
    const name = 'sales_history_' + ++index
    from(['sales', at, 'saledate'], name, 'ownership_transfer_date')
    if (entity.purchase_price_amount) from(['sales', at, 'SalePrice'], name, 'purchase_price_amount')
    await writeJson(name, entity)
    await link('property_has_sales_history', 'property', name)
    await link('sales_history_has_source_http_request', name, 'source_http_request')
    if (/^\d{4}-\d+$/.test(instrument)) {
      const deed = 'deed_' + index
      from(['sales', at, 'DocNumber'], deed, 'instrument_number')
      await writeJson(deed, { instrument_number: instrument })
      await link('sales_history_has_deed', name, deed)
      await link('deed_has_source_http_request', deed, 'source_http_request')
    }
  }
  const rollFields = { property_building_amount: 'AssessedStructure', property_land_amount: 'AssessedLand',
    property_assessed_value_amount: 'AssessedTot', property_taxable_value_amount: 'NetTaxable' }
  for (const [year, bill] of bills) {
    const name = 'tax_' + year
    const roll = rolls.get(year)
    from(roll === undefined ? ['tax', 1, 0] : ['history', roll, 'TaxYear'], name, 'tax_year')
    for (const [field, key] of Object.entries(rollFields))
      if (bill[field] != null) from(['history', roll, key], name, field)
    if (bill.yearly_tax_amount != null) from(['taxTotal'], name, 'yearly_tax_amount')
    await writeJson(name, {
      tax_year: year,
      monthly_tax_amount: null,
      period_start_date: null,
      period_end_date: null,
      ...bill,
    })
    await link('property_has_tax', 'property', name)
    await link('tax_has_source_http_request', name, 'source_http_request')
  }

  // Bill columns mix levies and charges. Use only identifiable taxing bodies,
  // never a line-item code as an authority identifier or a charge as a tax base.
  const authorities = new Map()
  // The bill captions (and the district, for a city) that name each body.
  const named = new Map()
  const captioned = (body, ...paths) => named.set(body, [...(named.get(body) ?? []), ...paths])
  const city = /^\d{3}-\d{3}\s+([A-Z ']+)$/i.exec(row.District?.trim())?.[1]
  for (const [column, label] of (row.tax?.[0] ?? []).entries()) {
    if (!column) continue
    const caption = /^\d{2}-\d{4}\s+(.+?)\s+\(\$[\d,.]+\)$/.exec(label)?.[1]
    if (!caption) continue
    const school = /^(.+ UNIFIED(?: SCHOOL)?)(?: B&I)?$/.exec(caption)
    const district = /^(CFD \d{2,4}-\d+)(?:\s|$)/.exec(caption)
    const at = ['tax', 0, column]
    if (school) { authorities.set(school[1], 'School District'); captioned(school[1], at) }
    else if (/ JR COLLEGE$/.test(caption)) { authorities.set(caption, 'Community College District'); captioned(caption, at) }
    else if (district) { authorities.set(district[1], 'Special District'); captioned(district[1], at) }
    else if (
      city &&
      (caption.startsWith('CITY OF ' + city + ' ') || caption.startsWith('CITY OF ' + city + '-'))
    ) {
      authorities.set('CITY OF ' + city, 'Municipal')
      captioned('CITY OF ' + city, at, ['District'])
    }
  }

  if (bills.has(billedYear)) {
    let count = 0
    for (const [jurisdiction_name, jurisdiction_type] of authorities) {
      const name = 'tax_jurisdiction_' + ++count
      for (const path of named.get(jurisdiction_name)) from(path, name, 'jurisdiction_name', 'jurisdiction_type')
      await writeJson(name, { jurisdiction_name, jurisdiction_type })
      await link('tax_jurisdiction_has_source_http_request', name, 'source_http_request')
      await link('tax_has_tax_jurisdiction', 'tax_' + billedYear, name)
    }
  }
}
