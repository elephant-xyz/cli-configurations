function clean(value) {
  return String(value ?? '').trim() || null
}

// Lists and notes such as SEE MAP or POR do not name one lot or block.
function single(value) {
  const text = clean(value)
  return /^(?!(?:POR|NONE|LOT)$)[A-Z0-9]+(?:-[A-Z0-9]+)*$/i.test(text ?? ' ') ? text : null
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

const uses = {
  'Light Industrial': 'Industrial', 'Retail - General': 'RetailStore', 'Department Store': 'DepartmentStore',
  'Office - General': 'OfficeBuilding', 'Office - Medical': 'MedicalOffice', Bank: 'FinancialInstitution',
  'Full Service Restaurant': 'Restaurant', 'Fast Food Restaurant': 'Restaurant', 'Place of Worship': 'Church',
  'Warehouse/Dry Storage': 'Warehouse', 'Manufactured Home Park': 'MobileHomePark',
  'Government Property': 'GovernmentProperty',
}
const types = {
  'Single Family Dwelling': 'SingleFamily', 'Factory Built SFD': 'SingleFamily',
  'MH on Foundation (MF)': 'ManufacturedHome',
}
const forms = { Duplex: 'Duplex', Triplex: 'Triplex', Fourplex: 'Quadplex' }

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject }) {
  const [capture, ...others] = input.captures.captures
  const request = capture?.request
  const id = input.parcel?.parcel_identifier
  if (others.length || capture?.name !== 'parcel' || request?.method !== 'GET' ||
      !/^https:\/\/hub\.arcgis\.com\/api\/v3\/datasets\/(?:47ad3e55e5c94243b1ecf1629d210452_50|f7a19782e3c84c6893f3469963283d06_30)\/downloads\/data$/
        .test(request.url.split('?')[0]) || capture.provenance?.source_id !== 'open_parcels')
    throw Error('Expected one row of the Riverside open parcel files')
  const row = JSON.parse(await readCapture('parcel'))
  if (typeof id !== 'string' || !/^\d{9}$/.test(id) || row.APN !== id) return reject('PARCEL_IDENTIFIER_MISMATCH')
  // SITUS_STREET drops the fraction of a house number such as 515 1/2.
  if (clean(row.STREET_SUFFIX)) return reject('UNSUPPORTED_HOUSE_NUMBER_FRACTION')
  // RivCoView gives no city or ZIP. Leave them out so that every group of a
  // parcel links the same address.
  // Some units are written with a label of their own, "##3" and "#NO 5", and some only in the line.
  const address = parseAddress(clean(row.SITUS_STREET)?.replace(/#(?:#|NO )(?=[A-Z0-9]+$)/i, '#'))
  const unit = clean(row.UNIT_NUMBER)?.toUpperCase().replace(/^(?:#|NO )(?=[A-Z0-9]+$)/, '')
  if (!address || address.street_number !== clean(row.STREET_NUMBER)?.toUpperCase() ||
      (unit && address.unit_identifier !== unit))
    return reject('INVALID_SITUS_ADDRESS')

  const link = (type, from, to) => writeRelationship({ type, name: from + '_has_' + to, from, to })
  await writeJson('source_http_request', request)
  if (input.capture_documents)
    await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.parcel)
  async function write(name, data) {
    await writeJson(name, data)
    await link(name + '_has_source_http_request', name, 'source_http_request')
  }
  // Record that column `key` of the parcel row fed `entity.field` in the work ledger. Call it only for written fields.
  const from = (key, entity, ...fields) => {
    for (const field of fields) map('parcel', [key], { entity, field })
  }

  // Prefixes such as CT- and MA- mark assessment programs, not the use.
  const use = clean(row.CLASS_CODE)?.replace(/^(?:AP|CT|MA|PI)-/, '')
  const property = {
    parcel_identifier: id,
    property_type: types[use] ?? 'LandParcel',
    property_legal_description_text: null,
  }
  // Cut off shares in the common area and map references. The files garble
  // some names with lower-case text, and end others after 20 characters where
  // the lot type is a letter or blank.
  const clipped = row.SUBDIVISION_NAME?.length === 20 && /^[LB]?$/.test(row.LOT_TYPE)
  const subdivision = clean(row.SUBDIVISION_NAME?.replace(/[ ,&(]*(?:\b(?:INT(?:ERE?ST)?\b|AREAS? IN COMMON|[CM][MB] ?\d+\/|(?:ALSO )?SEE\b|FOR CM\b).*)?$/, ''))
  if (subdivision && !clipped && !/^(?:C TR|TR|PM|RS|NONE)$|[a-z=]|\b(?:NAME|IN COM|COMM? LOT)/.test(subdivision))
    property.subdivision = subdivision
  if (forms[use]) property.structure_form = forms[use]
  if (forms[use] || /^(?:Single Family Dwelling|SFD with Secondary Unit\(s\)|Factory Built SFD|Condo or PUD|Residential Condominium|MH on Foundation \(MF\)|Multiple Living Units \(MH\)|Apartment\b.*|Residential Use Zoned Commercial|Vacant Residential\b.*)$/.test(use))
    property.property_usage_type = 'Residential'
  else if (uses[use]) property.property_usage_type = uses[use]
  from('APN', 'property', 'parcel_identifier')
  if (types[use]) from('CLASS_CODE', 'property', 'property_type')
  if (property.subdivision) from('SUBDIVISION_NAME', 'property', 'subdivision')
  if (property.structure_form) from('CLASS_CODE', 'property', 'structure_form')
  if (property.property_usage_type) from('CLASS_CODE', 'property', 'property_usage_type')
  await write('property', property)
  from('APN', 'parcel', 'parcel_identifier')
  await write('parcel', { parcel_identifier: id })
  await link('property_has_parcel', 'property', 'parcel')
  const street = ['street_number', 'street_pre_directional_text', 'street_post_directional_text', 'street_name',
    'street_suffix_type', 'unit_identifier']
  from('SITUS_STREET', 'normalized_address', ...street.filter((field) => address[field] != null))
  if (unit) from('UNIT_NUMBER', 'normalized_address', 'unit_identifier')
  await write('normalized_address', address)
  await link('property_has_address', 'property', 'normalized_address')
  const location = {
    township: null, range: null, section: null,
    block: single(row.BLOCK),
    // The file names only one of several lots.
    lot: /^L(?:ot)?$/i.test(row.LOT_TYPE) && row.MULTIPLE === 'Single' ? single(row.LOT) : null,
  }
  if (location.block) from('BLOCK', 'location', 'block')
  if (location.lot) from('LOT', 'location', 'lot')
  // The group requires a location. Cite the file only when the location holds a value read from it.
  if (location.block || location.lot) await write('location', location)
  else await writeJson('location', location)
  await link('property_has_location', 'property', 'location')

  const acres = Number(row.ACREAGE)
  if (acres > 0) {
    from('ACREAGE', 'lot', 'lot_size_acre', 'lot_type', 'lot_area_sqft')
    await write('lot', {
      lot_size_acre: acres,
      lot_type: acres > 0.25 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
      lot_length_feet: null,
      lot_width_feet: null,
      lot_area_sqft: Math.round(acres * 43560),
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
  }
}
