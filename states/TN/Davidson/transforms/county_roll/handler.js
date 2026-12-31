const clean = (x) =>
  String(x ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
const suffix = {
  DR: 'Dr',
  DRIVE: 'Dr',
  RD: 'Rd',
  ROAD: 'Rd',
  ST: 'St',
  STREET: 'St',
  LN: 'Ln',
  LANE: 'Ln',
  CT: 'Ct',
  COURT: 'Ct',
  AV: 'Ave',
  AVE: 'Ave',
  AVENUE: 'Ave',
  PL: 'Pl',
  PLACE: 'Pl',
  CV: 'Cv',
  COVE: 'Cv',
  PKWY: 'Pkwy',
  PARKWAY: 'Pkwy',
  CIR: 'Cir',
  CIRCLE: 'Cir',
  BLVD: 'Blvd',
  BOULEVARD: 'Blvd',
  WAY: 'Way',
  PIKE: 'Pike',
  TER: 'Ter',
  TERRACE: 'Ter',
  TRL: 'Trl',
  TRAIL: 'Trl',
  HWY: 'Hwy',
  HIGHWAY: 'Hwy',
  PT: 'Pt',
  POINT: 'Pt',
  SQ: 'Sq',
  SQUARE: 'Sq',
  XING: 'Xing',
  CROSSING: 'Xing',
  WALK: 'Walk',
  LOOP: 'Loop',
  TRCE: 'Trce',
  TRACE: 'Trce',
  PASS: 'Pass',
  ALY: 'Aly',
  ALLEY: 'Aly',
  RUN: 'Run',
  RDG: 'Rdg',
  RIDGE: 'Rdg',
  PARK: 'Park',
  GRV: 'Grv',
  GROVE: 'Grv',
}
function address(street, city, state, zip, unit = null) {
  const placeholder =
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|UNDETERMINED|UNDEFINED|UNADDRESSED|VACANT|TBA|UNNAMED|NONE|NULL|TBD|NA|N\/A|NOT (?:AVAILABLE|ASSIGNED)|NO ADDRESS|TEST|INVALID)\b/
  if (
    [street, city, unit].some((v) => placeholder.test(clean(v))) ||
    (clean(unit) && !/^[A-Z0-9]+(?:[- ]?[A-Z0-9]+)*$/.test(clean(unit)))
  )
    throw invalidSourceRecord;
  const parts = clean(street).replace(/\./g, '').split(' ')
  const number = parts.shift()
  const direction = /^(?:N|NE|E|SE|S|SW|W|NW)$/
  const post = parts.length > 2 && direction.test(parts.at(-1)) ? parts.pop() : null
  // Broadway is the named street. It has no separate suffix.
  const broadway = parts.length === 1 && parts[0] === 'BROADWAY'
  const type = broadway ? null : suffix[parts.pop()]
  const pre = parts.length > 1 && direction.test(parts[0]) ? parts.shift() : null
  const postal = /^(\d{5})(?:-?(\d{4}))?$/.exec(clean(zip))
  if (
    !/^\d+[A-Z]?$/.test(number) ||
    !/[1-9]/.test(number) ||
    (!type && !broadway) ||
    !parts.length ||
    !postal ||
    /^(?:00000|99999)$/.test(postal[1]) ||
    !/^[A-Z0-9][A-Z0-9 '-]*$/.test(parts.join(' ')) ||
    !/^[A-Z][A-Z '-]+$/.test(clean(city)) ||
    !/^[A-Z]{2}$/.test(clean(state))
  )
    throw invalidSourceRecord
  return {
    country_code: 'US',
    state_code: clean(state),
    city_name: clean(city),
    postal_code: postal[1],
    plus_four_postal_code: postal[2] ?? null,
    street_number: number,
    street_pre_directional_text: pre,
    street_name: parts.join(' '),
    street_suffix_type: type,
    street_post_directional_text: post,
    unit_identifier: clean(unit) || null,
    route_number: null,
  }
}
function person(given, family) {
  const title = (s) => s.toLowerCase().replace(/(^|[-' ])[a-z]/g, (x) => x.toUpperCase())
  const names = clean(given).split(' ')
  const suffix =
    { JR: 'Jr.', SR: 'Sr.', II: 'II', III: 'III', IV: 'IV' }[names.at(-1).replace(/\.$/, '')] ?? null
  if (suffix) names.pop()
  const first = names.shift()?.replace(/\.$/, '')
  if (
    !first ||
    !/^[A-Z]+(?:[-'][A-Z]+)*$/.test(first) ||
    !/^[A-Z]+(?:[ '-][A-Z]+)*$/.test(clean(family)) ||
    names.some((n) => !/^[-A-Z'.]+$/.test(n))
  )
    return null
  return {
    first_name: title(first),
    middle_name: names.length ? title(names.join(' ')) : null,
    last_name: title(clean(family)),
    suffix_name: suffix,
    prefix_name: null,
    birth_date: null,
    us_citizenship_status: null,
    veteran_status: null,
  }
}
async function mapPreparedRecord({ input, map, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  const parcel = captures.find((c) => c.name.startsWith('parcel-'))
  const id = parcel?.name.slice(7).toUpperCase()
  const assembly = input.captures.assembly
  if (!/^\d{5}[A-Z0-9]{6,10}$/.test(id) || captures.length !== 1 ||
      assembly?.dataset !== 'parcel_pages' || assembly.assembler !== 'by_parcel' ||
      assembly.record_key !== id || input.captures.request_identifier !== id ||
      assembly.sources?.length !== 1 || assembly.sources[0].source_id !== 'gis_pages' ||
      parcel.request.method !== 'GET' || parcel.request.url !== 'https://services2.arcgis.com/HdTo6HJqh92wn4D8/arcgis/rest/services/Parcels_view/FeatureServer/0/query')
    throw invalidSourceRecord
  const data = JSON.parse(await readCapture(parcel.name))
  const p = data.features?.[0]?.attributes
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1 ||
      data.spatialReference?.wkid !== 4326 || p?.STANPAR !== id ||
      !Number.isSafeInteger(p.ParID) || p.ParID <= 0 ||
      !Number.isSafeInteger(p.OBJECTID) || p.OBJECTID <= 0)
    throw invalidSourceRecord
  const where = parcel.request.multiValueQueryString?.where
  if (!Array.isArray(where) || where.length !== 1 || typeof where[0] !== 'string')
    throw invalidSourceRecord
  const parts = where[0].split(' AND OBJECTID > ')
  if (parts.length > 2 || (parts.length === 2 && (!/^[1-9]\d*$/.test(parts[1]) || Number(parts[1]) >= p.OBJECTID)) ||
      (parts[0] !== '1=1' && (!/^STANPAR IN \('\d{5}[A-Z0-9]{6,10}'(?:,'\d{5}[A-Z0-9]{6,10}')*\)$/.test(parts[0]) ||
        !parts[0].includes("'" + id + "'"))))
    throw invalidSourceRecord
  const fraction = clean(p.PropFraction)
  const street = clean(p.PropHouse + ' ' + p.PropStreet)
  const numbered = clean(p.PropHouse + ' ' + fraction + ' ' + p.PropStreet)
  // PropSuite is the unit in the situs address. UnitID is a separate parcel-layer
  // identifier (e.g. 9 for 2901 LAWRENCE CT #101), so it is not address evidence.
  const suite = clean(p.PropSuite)
  const full = clean(p.PropAddr)
  if (
    clean(p.PropState) !== 'TN' ||
    !p.PropHouse ||
    !p.PropStreet ||
    (fraction && !/^(?:[A-Z]|1\/[24]|3\/4)$/.test(fraction)) ||
    (suite
      ? full !== numbered + ' #' + suite && full !== numbered + ' ' + suite
      : full !== numbered)
  )
    throw invalidSourceRecord;
  const situs = {
    ...address(street, p.PropCity, p.PropState, p.PropZip, p.PropSuite),
    ...(fraction ? { street_number: clean(p.PropHouse + ' ' + fraction) } : {}),
    county_name: 'Davidson',
  }
  // Record which parcel attribute fed each written field. Call it only for written fields: a mapped field missing
  // from its output fails the transform.
  const from = (key, entity, ...fields) => {
    const selector = key === 'rings' ? ['features', 0, 'geometry', 'rings'] : ['features', 0, 'attributes', key]
    for (const field of fields) map(parcel.name, selector, { entity, field })
  }
  from('PropHouse', 'normalized_address', 'street_number')
  if (fraction) from('PropFraction', 'normalized_address', 'street_number')
  from('PropStreet', 'normalized_address', ...['street_pre_directional_text', 'street_name', 'street_suffix_type',
    'street_post_directional_text'].filter(field => situs[field] != null))
  if (situs.unit_identifier) from('PropSuite', 'normalized_address', 'unit_identifier')
  from('PropCity', 'normalized_address', 'city_name')
  from('PropState', 'normalized_address', 'state_code')
  from('PropZip', 'normalized_address', 'postal_code', ...(situs.plus_four_postal_code ? ['plus_four_postal_code'] : []))
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'relationship_' + from + '_' + to })
  const sources = {}
  for (const [i, c] of captures.entries()) {
    const name = 'source_http_request_' + i
    sources[c.name] = name
    await writeJson(name, c.request)
    const doc = input.capture_documents?.[c.name]
    if (doc) await link('source_http_request_has_source_document', name, doc)
  }
  async function entity(type, key, value, ...from) {
    await writeJson(key, value)
    for (const src of from) await link(type + '_has_source_http_request', key, sources[src])
  }
  await entity('normalized_address', 'normalized_address', situs, parcel.name)
  const use = clean(p.LUDesc)
  const propertyType = {
    'SINGLE FAMILY': 'SingleFamily',
    DUPLEX: 'Duplex',
    TRIPLEX: '3Units',
    QUADRUPLEX: '4Units',
    'ZERO LOT LINE': 'SingleFamily',
    'RESIDENTIAL CONDO': 'Condominium',
    APARTMENT: 'Apartment',
    'MOBILE HOME': 'MobileHome',
  }[use]
  const legal = clean(p.LegalDesc)
  const plat = /^LOT (\d+[A-Z]?) (?:BLK (\w+) )?(?:SEC \.?\d+ )?(.+?)(?: SEC\.? \d+)?$/.exec(legal)
  const property = {
    parcel_identifier: id,
    property_type: propertyType ?? (/VACANT/.test(use) ? 'VacantLand' : 'LandParcel'),
    property_legal_description_text: p.LegalDesc || null,
    zoning: p.Zoning || null,
  }
  if (propertyType) property.property_usage_type = 'Residential'
  if (plat && !/\b(?:LOT|LOTS|PT|PART|TRACT)\b/.test(plat[3])) property.subdivision = plat[3]
  from('STANPAR', 'property', 'parcel_identifier')
  if (use) from('LUDesc', 'property', 'property_type', ...(property.property_usage_type ? ['property_usage_type'] : []))
  if (property.property_legal_description_text) from('LegalDesc', 'property', 'property_legal_description_text')
  if (property.subdivision) from('LegalDesc', 'property', 'subdivision')
  if (property.zoning) from('Zoning', 'property', 'zoning')
  from('STANPAR', 'parcel', 'parcel_identifier')
  await entity('property', 'property', property, parcel.name)
  await entity('parcel', 'parcel', { parcel_identifier: id }, parcel.name)
  await link('property_has_parcel', 'property', 'parcel')
  const acres = p.Acres
  if (acres > 0 || p.Front > 0 || p.Side > 0) {
    const lot = {
      lot_type: null,
      lot_area_sqft: null,
      landscaping_features: null,
      view: null,
      fencing_type: null,
      fence_height: null,
      fence_length: null,
      driveway_material: null,
      driveway_condition: null,
      lot_condition_issues: null,
      lot_length_feet: p.Front > 0 ? Math.round(p.Front) : null,
      lot_width_feet: p.Side > 0 ? Math.round(p.Side) : null,
    }
    // Use Metro's acreage consistently for both units, not planar polygon area.
    if (acres > 0) {
      lot.lot_size_acre = acres
      lot.lot_area_sqft = Math.round(acres * 43560)
      lot.lot_type = acres > 0.25 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre'
      from('Acres', 'lot', 'lot_size_acre', 'lot_area_sqft', 'lot_type')
    }
    if (lot.lot_length_feet) from('Front', 'lot', 'lot_length_feet')
    if (lot.lot_width_feet) from('Side', 'lot', 'lot_width_feet')
    await entity('lot', 'lot', lot, parcel.name)
    await link('property_has_lot', 'property', 'lot')
  }
  // A single ring maps to a polygon without dropping holes or combining lots.
  const rings = data.features[0].geometry?.rings
  if (data.spatialReference?.wkid === 4326 && rings?.length === 1) {
    const polygon = rings[0].map(([longitude, latitude]) => ({ longitude, latitude }))
    if (polygon.length < 4 || JSON.stringify(polygon[0]) !== JSON.stringify(polygon.at(-1)))
      throw invalidSourceRecord
    from('rings', 'geometry', 'polygon')
    await entity('geometry', 'geometry', { polygon }, parcel.name)
    await link('parcel_has_geometry', 'parcel', 'geometry')
  }

  await link('property_has_address', 'property', 'normalized_address')
  // The group requires a location. Cite the layer only when the location holds a lot or block from it.
  const location = { lot: plat?.[1] ?? null, block: plat?.[2] ?? null, section: null, township: null, range: null }
  if (location.lot) from('LegalDesc', 'location', 'lot')
  if (location.block) from('LegalDesc', 'location', 'block')
  if (location.lot || location.block) await entity('location', 'location', location, parcel.name)
  else await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  // The daily view reports an appraisal, but no appraisal date or tax year.
  if ([p.LandAppr, p.ImprAppr, p.TotlAppr].every(v => Number.isFinite(v) && v >= 0) &&
      p.LandAppr + p.ImprAppr === p.TotlAppr && p.TotlAppr > 0) {
    from('LandAppr', 'tax_0', 'property_land_amount')
    from('ImprAppr', 'tax_0', 'property_building_amount')
    from('TotlAppr', 'tax_0', 'property_market_value_amount')
    await entity('tax', 'tax_0', {
      tax_year: null,
      property_land_amount: p.LandAppr,
      property_building_amount: p.ImprAppr,
      property_market_value_amount: p.TotlAppr,
      period_start_date: null,
      period_end_date: null,
      monthly_tax_amount: null,
    }, parcel.name)
    await link('property_has_tax', 'property', 'tax_0')
    const districts = { USD: 'Urban Service District', GSD: 'General Service District' }
    const district = districts[clean(p.TaxDist)]
    if (district) {
      from('TaxDist', 'tax_jurisdiction', 'jurisdiction_name')
      await entity('tax_jurisdiction', 'tax_jurisdiction',
        { jurisdiction_name: 'Metro Nashville ' + district }, parcel.name)
      await link('tax_has_tax_jurisdiction', 'tax_0', 'tax_jurisdiction')
    }
  }

  // Only the current owner and latest dated transfer are represented here.
  const ownerName = typeof p.Owner === 'string' ? p.Owner.trim() : ''
  const name = 'sales_history_0'
  const dated = Number.isSafeInteger(p.OwnDate) && p.OwnDate !== 0 &&
    Math.abs(p.OwnDate) <= 8640000000000000
  if (dated) {
    const sale = { ownership_transfer_date: new Date(p.OwnDate).toISOString().slice(0, 10) }
    if (Number.isFinite(p.SalePrice) && p.SalePrice > 0) sale.purchase_price_amount = p.SalePrice
    from('OwnDate', name, 'ownership_transfer_date')
    if (sale.purchase_price_amount) from('SalePrice', name, 'purchase_price_amount')
    await entity('sales_history', name, sale, parcel.name)
    await link('property_has_sales_history', 'property', name)
    const doc = /^([A-Z]+)-(\d{8}) (\d{7})$/.exec(p.OwnInstr)
    if (doc) {
      const deed = doc[2].startsWith('00')
        ? { book: doc[2], page: doc[3] }
        : { instrument_number: doc[2] + '-' + doc[3] }
      if (doc[1] === 'QC') deed.deed_type = 'Quitclaim Deed'
      if (doc[1] === 'TR') deed.deed_type = "Trustee's Deed"
      const key = 'deed_0'
      from('OwnInstr', key, ...Object.keys(deed))
      await entity('deed', key, deed, parcel.name)
      await link('sales_history_has_deed', name, key)
    }
  }
  if (!ownerName) return
  const company = /\b(?:LLC|INC|CORP|CO|LP|LLP|LTD|BANK|COMPANY)\.?$/i.test(ownerName)
  const parties = company ? [ownerName] : ownerName.split(/\s*&\s*/)
  let family
  for (const [j, party] of parties.entries()) {
    const type = company ? 'company' : 'person'
    const key = type + '_0_' + j
    let owner
    if (company) owner = { name: party, sunbiz_document_number: null }
    else {
      const entry = party.replace(/(?:,? TR\.| ET ?UX| ET AL)\.?$/i, '')
      const comma = entry.indexOf(',')
      let given = entry.slice(comma + 1).trim()
      if (comma !== -1) family = entry.slice(0, comma)
      else if (j > 0 && /^[A-Z]+ [A-Z]{2,}$/.test(given)) {
        const pair = given.split(' ')
        given = pair[0]
        family = pair[1]
      } else if (j === 0 || !family) continue
      if (/  /.test(given)) continue
      owner = person(given, family)
    }
    if (!owner) continue
    for (const field of Object.keys(owner).filter(field => owner[field] != null))
      map(parcel.name, ['features', 0, 'attributes', 'Owner'], { entity: key, field, class: type })
    await entity(type, key, owner, parcel.name)
    if (dated) await link('sales_history_has_' + type, name, key)
    await link(type + '_has_property', key, 'property')
  }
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
