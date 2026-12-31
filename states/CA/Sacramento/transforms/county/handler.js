function clean(value) {
  return String(value ?? '').trim() || null
}

function address(line, city, postal, unit, vacant) {
  if (!clean(line)) return { reason: 'MISSING_SITUS_ADDRESS' }
  const town = clean(city)?.toUpperCase()
  const zip = /^(\d{5})(?:-?(\d{4}))?$/.exec(clean(postal))
  const invalid = /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|UNDETERMINED|UNNAMED|NONE|NULL|TBD|TBA|N\/A|NO ADDRESS|NO SITUS|NO STREET|NOT ASSIGNED|NOT PROVIDED|NOT APPLICABLE|UNSPECIFIED|N A|NOT AVAILABLE|VACANT|PLACEHOLDER|DUMMY|INVALID)\b/
  let street = String(line ?? '').toUpperCase().trim().replace(/(?<!\d)\.|\.(?!\d)/g, '')
  // The unit has its own column, sometimes without a sign: "100 OAK RD     2".
  const secondary = /(?:,?\s+(?:NO\s*#|#|(?:APT|UNIT|STE|SUITE|SPACE)\s+#?)\s*|(?<!\b(?:HWY|HIGHWAY|INTERSTATE) *) {3,}(?=[A-Z]?\d+[A-Z]?$))([A-Z0-9-]+)$/.exec(street)
  // The roll prints 0 in Unit for "no unit".
  const noUnit = /^0+$/.test(clean(unit))
  const separate = noUnit ? null : clean(unit)?.toUpperCase().replace(/^(?:APT |UNIT |STE |SUITE |SPACE |#)\s*/, '')
  // Unit is the unit of the condominium plan, as in the legal description. The unit in the address line comes first.
  const identifier = secondary?.[1] ?? separate ?? null
  street = street.slice(0, secondary?.index).replace(/\s+/g, ' ')
  // A leading blank is an empty house number. The lexicon accepts that for land without a building only.
  const numberless = vacant && /^\s/.test(line) && !/^\d(?!\d*(?:ST|ND|RD|TH) )/.test(street)
  if (!town || !/^[A-Z][A-Z '-]*$/.test(town) || invalid.test(town) || !zip || !/^9[56]/.test(zip[1]) ||
      !(numberless ? /^[A-Z0-9 '-]+$/ : /^[1-9]\d*[A-Z]?(?: 1\/2)? [A-Z0-9][A-Z0-9 '-]*$/).test(street) || invalid.test(street) ||
      /\b(?:APT|UNIT|SUITE|STE|SPACE)\b/.test(street) ||
      (identifier != null && (/^0+$/.test(identifier) || ((noUnit || secondary && separate && separate !== identifier) && !/\d|^[A-Z]{1,2}$/.test(identifier)) || !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(identifier) || invalid.test(identifier))))
    return { reason: 'INVALID_SITUS_ADDRESS' }
  const tokens = street.split(' ')
  const number = numberless ? null : tokens[1] === '1/2' ? tokens.splice(0, 2).join(' ') : tokens.shift()
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const post = tokens.length > 1 && direction.test(tokens.at(-1)) ? tokens.pop() : null
  const expanded = { STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', BOULEVARD: 'Blvd', DRIVE: 'Dr', PLACE: 'Pl',
    COURT: 'Ct', LANE: 'Ln', CIRCLE: 'Cir', HIGHWAY: 'Hwy', PARKWAY: 'Pkwy', TERRACE: 'Ter', TRAIL: 'Trl' }
  const suffixes = 'St Ave Rd Blvd Way Dr Pl Ct Ln Cir Hwy Pkwy Ter Loop Trl Sq Aly Expy Plz Mall Walk Path'.split(' ')
  // Land without a number has more short forms.
  const short = { WY: 'Way', AV: 'Ave', BL: 'Blvd', CR: 'Cir', PW: 'Pkwy', PWY: 'Pkwy', BYP: 'Byp' }
  const last = tokens.at(-1)
  const suffix = expanded[last] ?? (numberless ? short[last] : null) ?? suffixes.find(s => s.toUpperCase() === last)
  if (suffix) tokens.pop()
  const pre = tokens.length > 1 && direction.test(tokens[0]) ? tokens.shift() : null
  const name = tokens.join(' ')
  if ((numberless && (!(suffix || /^(?:BROADWAY|INTERSTATE \d+|(?:(?:U ?S|STATE) )?(?:HWY|HIGHWAY) \d+)$/.test(name)) || /^(?:(?:US|STATE|COUNTY)$|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:AND|AT|OFF?|NEAR) )/.test(name))) || /^(?!(?:U ?S|STATE|CA|CALIFORNIA|OLD) ).+ (?:HWY|HIGHWAY) \d/.test(name) || !/[A-Z]/.test(name) || (suffix ? /\b[NS][EW]\b|^[NSEW]\b|\b[NSEW]$/ : /\b(?:[NS]?[EW]|[NS])\b/).test(name.replace(/^U S /, '')) || /\b(?:ST|STREET|AVE|AVENUE|RD|ROAD|BLVD|BOULEVARD|WAY|DR|DRIVE|PL|PLACE|CT|COURT|LN|LANE|CIR|CIRCLE|PKWY|PARKWAY|TER|TERRACE|LOOP|TRL|TRAIL|SQ|ALY|EXPY|PLZ|MALL|WALK|PATH) \d/.test(name))
    return { reason: 'AMBIGUOUS_STREET_NAME' }
  const site = {
    street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix ?? null, route_number: null, unit_identifier: identifier,
    city_name: town, county_name: 'Sacramento', state_code: 'CA', country_code: 'US',
    postal_code: zip[1], plus_four_postal_code: zip[2] ?? null,
  }
  // Remember, without writing it, whether the unit came from the Unit column rather than the address line.
  return Object.defineProperty(site, 'unitFromColumn', { value: identifier != null && !secondary })
}

// Read the Assessor land use code: A1F is a single-family condominium and B?X a retail condominium (Unit),
// AT a mobile home. PUDs, row houses, condo common areas and mobile home parks stay LandParcel.
function propertyType(code) {
  const value = clean(code)?.toUpperCase()
  if (!value || !/^[A-Z][A-Z0-9]{3,6}$/.test(value)) return null
  if (/^(?:A1F|B[A-F]X)/.test(value)) return 'Unit'
  return value.startsWith('AT') ? 'ManufacturedHome' : 'LandParcel'
}

// Return the names of the fields of `object` that are written (not null).
const present = (object, ...fields) => fields.filter(field => object[field] != null)

// Record which parcel attributes fed the property, its address and its location. Map only written fields.
function mapParcel(from, parcel, site, location) {
  from('APN', 'property', 'parcel_identifier')
  if (clean(parcel.LongLegalDescription)) from('LongLegalDescription', 'property', 'property_legal_description_text')
  if (clean(parcel.SubdivisionName)) from('SubdivisionName', 'property', 'subdivision')
  if (propertyType(parcel.LandUseCode)) from('LandUseCode', 'property', 'property_type')
  from('SitusAddress1', 'normalized_address', ...present(site, 'street_number', 'street_pre_directional_text',
    'street_post_directional_text', 'street_name', 'street_suffix_type'))
  if (site.unit_identifier != null) from(site.unitFromColumn ? 'Unit' : 'SitusAddress1', 'normalized_address', 'unit_identifier')
  from('City', 'normalized_address', 'city_name')
  from('SitusZip', 'normalized_address', ...present(site, 'postal_code', 'plus_four_postal_code'))
  if (location.block) from('Block', 'location', 'block')
  if (location.lot) from('Lot', 'location', 'lot')
  if (location.latitude != null) {
    from(['Geometry', 'centroid', 'Y'], 'location', 'latitude')
    from(['Geometry', 'centroid', 'X'], 'location', 'longitude')
  }
}

function situs(parcel, expectedId, vacant) {
  if (typeof parcel?.APN !== 'string' || !/^\d{14}$/.test(parcel.APN) || /^0+$/.test(parcel.APN) ||
      parcel.APN !== expectedId || (parcel.APN_DASH &&
      (typeof parcel.APN_DASH !== 'string' || parcel.APN_DASH.replace(/-/g, '') !== parcel.APN)))
    return { reason: 'PARCEL_IDENTIFIER_MISMATCH' }
  const site = address(parcel.SitusAddress1, parcel.City, parcel.SitusZip, parcel.Unit, vacant)
  if (site.reason) return site
  if (clean(parcel.FullAddress)) {
    const full = address(parcel.FullAddress, parcel.City, parcel.SitusZip, parcel.Unit, vacant)
    if (full.reason) return full
    if (Object.keys(site).some(key => full[key] !== site[key])) return { reason: 'CONFLICTING_SITUS_ADDRESS' }
  }
  const locality = clean(parcel.SitusAddress2)?.toUpperCase()
  const cityZip = /^([A-Z '-]+),?\s+CA\s+(\d{5})(?:-?(\d{4}))?$/.exec(locality)
  if (locality && (!cityZip || cityZip[1].trim() !== site.city_name || cityZip[2] !== site.postal_code ||
      (cityZip[3] && site.plus_four_postal_code && cityZip[3] !== site.plus_four_postal_code)))
    return { reason: 'CONFLICTING_LOCALITY' }
  return site
}

function transferDate(parcel) {
  const description = String(parcel.DocumentTypeDescription ?? '').toUpperCase().trim()
  const types = description.split(/\s*\/\s*/)
  if (!types.every(type => /^(?:GRANT|CORP\.?|CORPORATION|JNT TEN|JOINT TENANCY|QUIT ?CLAIM|TRUSTEE'?S?|GIFT|TAX) DEED$/.test(type))) return null
  const date = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.exec(parcel.DocumentDate)?.[1]
  if (!date || !Number.isFinite(Date.parse(parcel.DocumentDate)) || new Date(date).toISOString().slice(0, 10) !== date ||
      (/^\d{8}$/.test(parcel.DocumentBook) && parcel.DocumentBook !== date.replace(/-/g, ''))) return null
  return date
}

export async function handler({ input, readCapture, writeJson, writeRelationship, map, reject }) {
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  // Record that `key` of capture `name` fed each listed field of `entity`.
  const mapFrom = name => (key, entity, ...fields) => {
    for (const field of fields) map(name, Array.isArray(key) ? key : [key], { entity, field })
  }
  const fromParcel = mapFrom('parcel')
  const captures = input?.captures?.captures
  const requestFor = name => captures.find(c => c.name === name)?.request
  if (!Array.isArray(captures) || captures.length !== 2 ||
      !['parcel', 'assessment'].every(name => requestFor(name)?.method === 'GET' && input.capture_documents?.[name]))
    throw Error('Expected embedded Sacramento parcel and assessment captures with GET requests')
  const base = 'https://assessorparcelviewer.saccounty.gov/GISWebService/api/gisapps/parcels/'
  const expectedId = requestFor('parcel').url?.slice((base + 'public/').length)
  if (!/^\d{14}$/.test(expectedId) || requestFor('parcel').url !== base + 'public/' + expectedId ||
      requestFor('assessment').url !== base + expectedId + '/assessmentvaluescurrentyear')
    throw Error('Unexpected Sacramento capture request')
  async function source(name, entities) {
    const key = 'source_http_request_' + name
    await writeJson(key, requestFor(name))
    await link('source_http_request_has_source_document', key, input.capture_documents[name])
    for (const entity of entities) await link(entity + '_has_source_http_request', entity, key)
  }
  const parcel = JSON.parse(await readCapture('parcel'))
  const id = parcel?.APN
  const roll = JSON.parse(await readCapture('assessment'))
  const site = situs(parcel, expectedId, roll?.ParcelNumber === id && roll.Structure === 0 &&
    /^\d{4}$/.test(roll.RollYear) && String(roll.RollYear) === String(parcel.LastRollYear))
  if (site.reason) return reject(site.reason)
  if (parcel.GISType !== 'Parcels') return reject('INVALID_PARCEL_TYPE')
  const location = { block: clean(parcel.Block), lot: clean(parcel.Lot), township: null, range: null, section: null }
  const center = parcel.Geometry?.centroid
  if (Number.isFinite(center?.X) && Number.isFinite(center.Y) && Math.abs(center.X) <= 180 && Math.abs(center.Y) <= 90) {
    location.latitude = center.Y
    location.longitude = center.X
  }
  if (!location.block && !location.lot && location.latitude == null) return reject('MISSING_PARCEL_LOCATION')
  await writeJson('property', {
    parcel_identifier: id, property_type: propertyType(parcel.LandUseCode) ?? 'LandParcel',
    property_legal_description_text: clean(parcel.LongLegalDescription),
    subdivision: clean(parcel.SubdivisionName),
  })
  await writeJson('normalized_address', site)
  await link('property_has_address', 'property', 'normalized_address')
  mapParcel(fromParcel, parcel, site, location)

  await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  const propertyEntities = ['property', 'normalized_address', 'location']
  await writeJson('parcel', { parcel_identifier: id })
  fromParcel('APN', 'parcel', 'parcel_identifier')
  await link('property_has_parcel', 'property', 'parcel')
  propertyEntities.push('parcel')

  if (Number.isFinite(parcel.LotSize) && parcel.LotSize >= 1) {
    await writeJson('lot', {
      lot_area_sqft: Math.round(parcel.LotSize), lot_size_acre: parcel.LotSize / 43560,
      lot_type: parcel.LotSize > 10890 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
      lot_length_feet: null, lot_width_feet: null, landscaping_features: null, view: null,
      fencing_type: null, fence_height: null, fence_length: null, driveway_material: null,
      driveway_condition: null, lot_condition_issues: null,
    })
    await link('property_has_lot', 'property', 'lot')
    fromParcel('LotSize', 'lot', 'lot_area_sqft', 'lot_size_acre', 'lot_type')
    propertyEntities.push('lot')
  }
  // A single polygon cannot represent holes or disjoint parcel components.
  const rings = parcel.Geometry?.polygons?.flatMap(p => p.rings) ?? []
  const points = rings[0]?.coordinates ?? []
  if (rings.length === 1 && points.length >= 3 && points.every(p =>
      Number.isFinite(p.X) && Number.isFinite(p.Y) && Math.abs(p.X) <= 180 && Math.abs(p.Y) <= 90)) {
    await writeJson('geometry', { polygon: points.map(p => ({ latitude: p.Y, longitude: p.X })) })
    await link('parcel_has_geometry', 'parcel', 'geometry')
    fromParcel(['Geometry', 'polygons', 0, 'rings', 0, 'coordinates'], 'geometry', 'polygon')
    propertyEntities.push('geometry')
  }
  // The assessor describes the most recent transfer, separately from the
  // recorder's trust deed. A slash-delimited family is not an exact subtype.
  const description = clean(parcel.DocumentTypeDescription)?.toUpperCase()
  const date = transferDate(parcel)
  if (date) {
    await writeJson('sales_history', { ownership_transfer_date: date })
    await link('property_has_sales_history', 'property', 'sales_history')
    fromParcel('DocumentDate', 'sales_history', 'ownership_transfer_date')
    propertyEntities.push('sales_history')
    const types = {
      'GRANT DEED': 'Grant Deed', 'QUITCLAIM DEED': 'Quitclaim Deed', 'QUIT CLAIM DEED': 'Quitclaim Deed',
      "TRUSTEE'S DEED": "Trustee's Deed", 'TRUSTEES DEED': "Trustee's Deed", 'TRUSTEE DEED': "Trustee's Deed",
      'GIFT DEED': 'Gift Deed', 'TAX DEED': 'Tax Deed',
    }
    const book = clean(parcel.DocumentBook)
    const page = clean(parcel.DocumentPage)
    const deed = {}
    if (book) deed.book = book
    if (page) deed.page = page
    if (types[description]) deed.deed_type = types[description]
    if (Object.keys(deed).length) {
      await writeJson('deed', deed)
      await link('sales_history_has_deed', 'sales_history', 'deed')
      if (deed.book) fromParcel('DocumentBook', 'deed', 'book')
      if (deed.page) fromParcel('DocumentPage', 'deed', 'page')
      if (deed.deed_type) fromParcel('DocumentTypeDescription', 'deed', 'deed_type')
      propertyEntities.push('deed')
    }
  }

  // This parcel snapshot identifies a roll and district, but has no bill.
  const jurisdiction = clean(parcel.TaxJurisdiction)
  if (jurisdiction && /^(?:19|20)\d{2}$/.test(parcel.LastRollYear) && parcel.TaxRollStatus === 'ACTIVE') {
    await writeJson('tax', {
      tax_year: Number(parcel.LastRollYear), property_building_amount: null,
      monthly_tax_amount: null, period_start_date: null, period_end_date: null,
    })
    await writeJson('tax_jurisdiction', { jurisdiction_name: jurisdiction })
    await link('property_has_tax', 'property', 'tax')
    await link('tax_has_tax_jurisdiction', 'tax', 'tax_jurisdiction')
    fromParcel('LastRollYear', 'tax', 'tax_year')
    fromParcel('TaxJurisdiction', 'tax_jurisdiction', 'jurisdiction_name')
    propertyEntities.push('tax', 'tax_jurisdiction')
  }
  // The assessment only shows that the land is vacant; no address value is read from it, so it is not cited.
  await source('parcel', propertyEntities)
}
