const endpoint =
  'https://gis.gastoncountync.gov/publicgis/rest/services/PublicGIS/Parcels/MapServer/11/query'
const clean = (value) =>
  String(value ?? '')
    .toUpperCase()
    .trim()
    .replace(/\s+/g, ' ')
const suffixes = {
  ROAD: 'Rd',
  STREET: 'St',
  LANE: 'Ln',
  COURT: 'Ct',
  BOULEVARD: 'Blvd',
  AVENUE: 'Ave',
  TERRACE: 'Ter',
  CIRCLE: 'Cir',
  HIGHWAY: 'Hwy',
  DRIVE: 'Dr',
  PARKWAY: 'Pkwy',
  PLACE: 'Pl',
  TRAIL: 'Trl',
  LOOP: 'Loop',
  WAY: 'Way',
  RUN: 'Run',
  PATH: 'Path',
  WALK: 'Walk',
  CROSSING: 'Xing',
  RIDGE: 'Rdg',
  TRACE: 'Trce',
  ALLEY: 'Aly',
  SQUARE: 'Sq',
  POINT: 'Pt',
  EXTENSION: 'Ext',
  COVE: 'Cv',
}
function address(street, city, state, zip, unit = '') {
  const line = clean(street).replace(/\./g, '')
  const secondary = /^(.+) (?:SUITE |STE |APT |UNIT |#)\s*([A-Z0-9-]+)$/.exec(line)
  if (secondary && clean(unit)) throw invalidSourceRecord;
  const parts = (secondary ? secondary[1] : line).split(' ')
  const unitId = secondary ? secondary[2] : clean(unit).replace(/^#/, '')
  const placeholder =
    /\b(?:UNK|UNKNOWN|NONE|NULL|UNASSIGNED|UNNAMED|TBD|NA|N\/A|NO ADDRESS|NO SITUS|NOT AVAILABLE|NOT ASSIGNED|VACANT)\b/
  const number = parts.shift()
  const direction = /^(?:N|S|W|E|NE|NW|SE|SW)$/
  const pre = direction.test(parts[0]) ? parts.shift() : null
  const post = direction.test(parts[parts.length - 1]) ? parts.pop() : null
  const last = parts.pop()
  const suffix = suffixes[last] || Object.values(suffixes).find((x) => x.toUpperCase() === last)
  if (
    !/^(?!0+[A-Z]?$)\d+[A-Z]?$/.test(number) ||
    !suffix ||
    !parts.length ||
    typeof city !== 'string' ||
    !/^[A-Z][A-Z '.-]*$/.test(clean(city)) ||
    placeholder.test(clean(city)) ||
    placeholder.test(line) ||
    !/^[A-Z0-9 '-]+$/.test(parts.join(' ')) ||
    !/[A-Z0-9]/.test(parts.join(' ')) ||
    (unitId && (!/^[A-Z0-9-]+$/.test(unitId) || placeholder.test(unitId))) ||
    /^(?:00000|99999)/.test(zip) ||
    !/^[A-Z]{2}$/.test(state) ||
    !/^\d{5}(?:-?\d{4})?$/.test(zip) ||
    /\b(?:UNIT|APT|STE)\b|#/.test(parts.join(' '))
  )
    throw invalidSourceRecord;
  const plus = String(zip).replace('-', '').slice(5)
  return {
    country_code: 'US',
    street_number: number,
    street_name: parts.join(' '),
    street_suffix_type: suffix,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    route_number: null,
    unit_identifier: unitId || null,
    city_name: clean(city),
    state_code: state,
    postal_code: String(zip).slice(0, 5),
    plus_four_postal_code: plus && plus !== '0000' ? plus : null,
  }
}
function readParcel(data, id) {
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1)
    throw invalidSourceRecord;
  const p = data.features[0].attributes
  if (
    !p ||
    p.PIN !== id ||
    !/^\d{4}-\d{2}-\d{4}$/.test(id) ||
    p.AKPAR !== p.PID ||
    typeof p.AKPAR !== 'string' ||
    !/^[0-9]+$/.test(p.AKPAR) ||
    /^0+$/.test(p.AKPAR) ||
    p.STATE !== 'NC' ||
    clean(p.WHOLE_ADDRESS) !== clean(p.PHYSSTRADD)
  )
    throw invalidSourceRecord;
  const situs = { ...address(p.PHYSSTRADD, p.POSTAL, p.STATE, p.ZIP), county_name: 'Gaston' }
  return { p, situs }
}

// Record that attribute `key` of the parcel row fed `entity.field`. Call it only for written fields.
// Pass [name, class] for an entity whose name does not reduce to its class.
const attribution = (map) => (key, entity, ...fields) => {
  const selector = key === 'rings' ? ['features', 0, 'geometry', 'rings'] : ['features', 0, 'attributes', key]
  const [name, type] = [].concat(entity)
  for (const field of fields) map('parcel', selector, { entity: name, field, ...(type ? { class: type } : {}) })
}
const streetFields = ['street_number', 'street_name', 'street_suffix_type', 'street_pre_directional_text',
  'street_post_directional_text', 'unit_identifier']
// Attribute the written parts of an address to its attributes. Pass `unit` only when that attribute held the unit.
function fromAddress(from, entity, value, { street, unit, city, state, zip }) {
  from(street, entity, ...streetFields.filter((f) => value[f] != null && !(unit && f === 'unit_identifier')))
  if (unit && value.unit_identifier) from(unit, entity, 'unit_identifier')
  from(city, entity, 'city_name')
  from(state, entity, 'state_code')
  from(zip, entity, 'postal_code', ...(value.plus_four_postal_code ? ['plus_four_postal_code'] : []))
}
// Attribute the written property fields to the roll attributes that decided them.
function fromProperty(from, p, property, manufactured) {
  from('PIN', 'property', 'parcel_identifier')
  for (const field of ['property_legal_description_text', 'subdivision'])
    if (property[field]) from('LEGDESC_1', 'property', field)
  from('DESC1_DESC', 'property', 'property_type')
  if (!manufactured) from('YEARBLT', 'property', 'property_type')
  if (property.build_status) from('VacantImpro', 'property', 'build_status')
  if (property.build_status === 'VacantLand') from('YEARBLT', 'property', 'build_status')
  if (property.property_usage_type) from(manufactured ? 'DESC1_DESC' : 'property_use', 'property', 'property_usage_type')
  if (property.number_of_units) for (const key of ['DESC1_DESC', 'VacantImpro']) from(key, 'property', 'number_of_units')
  if (property.structure_form) from('DESC1_DESC', 'property', 'structure_form')
  if (property.property_structure_built_year) from('YEARBLT', 'property', 'property_structure_built_year')
}
// Attribute the location to the roll and cite the row only when the location holds a value from it.
async function putLocation(from, put, writeJson, location) {
  if (location.latitude != null) from('Latitude', 'location', 'latitude')
  if (location.longitude != null) from('Longitude', 'location', 'longitude')
  for (const field of ['block', 'lot']) if (location[field]) from('LEGDESC_1', 'location', field)
  if (Object.values(location).some((v) => v != null)) await put('location', location)
  else await writeJson('location', location)
}

async function mapPreparedRecord({ input, map, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  if (captures.length !== 1 || captures[0].name !== 'parcel')
    throw invalidSourceRecord;
  const request = captures[0].request
  // The record is one row split out of a page of the whole layer.
  const id = input.parcel?.parcel_identifier
  const where = request.multiValueQueryString?.where
  if (
    request.method !== 'GET' ||
    request.url !== endpoint ||
    where?.length !== 1 ||
    !(where[0] === '1=1' || /^(?:PIN IN \([0-9',-]+\)|(?:\(PIN IN \([0-9',-]+\)\) AND )?OBJECTID > \d+)$/.test(where[0])) ||
    !id
  )
    throw invalidSourceRecord;
  const data = JSON.parse(await readCapture('parcel'))
  const { p, situs } = readParcel(data, id)
  const from = attribution(map)
  let sequence = 0
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + ++sequence, from, to })
  async function put(type, data, name = type) {
    await writeJson(name, data)
    await link(type + '_has_source_http_request', name, 'source_http_request')
    return name
  }
  await writeJson('source_http_request', request)
  await put('normalized_address', situs)
  fromAddress(from, 'normalized_address', situs, { street: 'PHYSSTRADD', city: 'POSTAL', state: 'STATE', zip: 'ZIP' })
  const legal = clean(p.LEGDESC_1)
  const lots = /^(.*?)\s+(?:BLK (\S+) )?L (\S+)\s/.exec(legal)
  const manufactured = /MANUFACTURED/i.test(p.DESC1_DESC)
  const residential = p.property_use === 'RES' || manufactured
  const property = {
    parcel_identifier: id,
    property_legal_description_text: legal || null,
    property_type: manufactured ? 'ManufacturedHome' : p.YEARBLT > 0 ? 'Building' : 'LandParcel',
  }
  if (p.VacantImpro === 'Improved') property.build_status = 'Improved'
  if (p.VacantImpro === 'Vacant' && !p.YEARBLT) property.build_status = 'VacantLand'
  if (residential) property.property_usage_type = 'Residential'
  if (p.DESC1_DESC === 'Residential 1 Family' && p.VacantImpro === 'Improved')
    property.number_of_units = 1
  if (manufactured)
    property.structure_form = /MULT/i.test(p.DESC1_DESC)
      ? 'ManufacturedHousingMultiWide'
      : 'ManufacturedHousing'
  if (p.YEARBLT > 0) property.property_structure_built_year = p.YEARBLT
  if (lots?.[1] && lots[1] !== '.') property.subdivision = lots[1]
  await put('property', property)
  fromProperty(from, p, property, manufactured)
  await link('property_has_address', 'property', 'normalized_address')
  await putLocation(from, put, writeJson, {
    latitude: p.Latitude,
    longitude: p.Longitude,
    block: lots?.[2] || null,
    lot: lots?.[3] || null,
    range: null,
    section: null,
    township: null,
  })
  await link('property_has_location', 'property', 'location')
  await put('file', {
    name: 'Gaston County CAMA parcel record',
    original_url: input.captures.sourceUrl.replaceAll('(', '%28').replaceAll(')', '%29'),
  })
  await link('property_has_file', 'property', 'file')
  if (
    !Number.isInteger(p.parcel_year) ||
    p.parcel_year < 1000 ||
    p.parcel_year > 9999 ||
    p.FMV_TOTAL !== p.FMV_IMPRV + p.FMV_LAND ||
    ![p.FMV_IMPRV, p.FMV_LAND, p.FMV_TOTAL, p.TOTVAL].every((v) => Number.isFinite(v) && v >= 0)
  )
    throw Error('Missing or inconsistent tax roll values')
  await put('tax', {
    tax_year: p.parcel_year,
    property_building_amount: p.FMV_IMPRV,
    property_land_amount: p.FMV_LAND,
    property_market_value_amount: p.FMV_TOTAL,
    property_taxable_value_amount: p.TOTVAL,
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  })
  await link('property_has_tax', 'property', 'tax')
  from('parcel_year', 'tax', 'tax_year')
  from('FMV_IMPRV', 'tax', 'property_building_amount')
  from('FMV_LAND', 'tax', 'property_land_amount')
  from('FMV_TOTAL', 'tax', 'property_market_value_amount')
  from('TOTVAL', 'tax', 'property_taxable_value_amount')
  await link('tax_has_file', 'tax', 'file')
  if (clean(p.TAX_DISTRI)) {
    await put('tax_authority', {
      authority_name: p.TAX_DISTRI,
      authority_account_identifier: null,
      authority_category: / CITY$/.test(p.TAX_DISTRI) ? 'Municipal' : null,
    })
    await link('property_has_tax_authority', 'property', 'tax_authority')
    from('TAX_DISTRI', 'tax_authority', 'authority_name', ...(/ CITY$/.test(p.TAX_DISTRI) ? ['authority_category'] : []))
    await link('tax_has_authority', 'tax', 'tax_authority')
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
