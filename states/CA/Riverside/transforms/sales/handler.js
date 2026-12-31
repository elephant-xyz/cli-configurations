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

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject, skip }) {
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

  const selected = row.sales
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

  if (!sales.size) return skip('NO_QUALIFYING_SALE')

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
      input.capture_documents.assessment,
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

  await writeJson('file', {
    name: 'RivCoView property report ' + id,
    original_url: 'https://rivcoview.rivcoacr.org/#/Property-Search/' + id,
  })
  await link('property_has_file', 'property', 'file')
  await link('file_has_source_http_request', 'file', 'source_http_request')
  // Only the latest transfer can own the direct
  // property link. Each distinct transfer retains the report as its source.
  const ordered = Array.from(sales.values()).sort((a, b) =>
    a.date < b.date ? 1 : a.date > b.date ? -1 : 0,
  )
  for (const [index, sale] of ordered.entries()) {
    const name = index ? 'sales_history_' + (index + 1) : 'sales_history'
    from(['sales', sale.at, 'saledate'], name, 'ownership_transfer_date')
    if (sale.entity.purchase_price_amount) from(['sales', sale.at, 'SalePrice'], name, 'purchase_price_amount')
    await writeJson(name, sale.entity)
    await link('sales_history_has_source_http_request', name, 'source_http_request')
  }
  await link('property_has_sales_history', 'property', 'sales_history')
  await link('sales_history_has_file', 'sales_history', 'file')
}
