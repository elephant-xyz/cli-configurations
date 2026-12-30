function clean(value) {
  return String(value ?? '').trim() || null
}

const streetTypes = 'ST|STREET|AVE|AVENUE|RD|ROAD|BLVD|BOULEVARD|WAY|DR|DRIVE|PL|PLACE|CT|COURT|LN|LANE|CIR|CIRCLE|PKWY|PARKWAY|TER|TERRACE|LOOP|TRL|TRAIL|SQ|PLZ|MALL|WALK|PATH'
const trailingUnit = new RegExp('^(\\d+[A-Z]? .+ (?:' + streetTypes + ')) (\\d{1,5}[A-Z]?|\\d-[A-Z]|ADU|2ND DU)$')
const inlineNumber = new RegExp('\\b(?:' + streetTypes + ') \\d')

// Here the county prints the direction before the street type: "MEADOW GLEN E WAY" is Meadow Glen Way East.
// In LAZY S DR the letter is the name, and GIDEON N is printed as CIR and as CRK, so these are not read.
const directionBeforeType = /^(?:MEADOW GLEN [EW]|CUYAMACA COLLEGE E|SUNRISE E|BURMA N|ROADRUNNER S|FOURSOME E)$/

function parseAddress(line, city, postal, unit) {
  // Some permits have the town in the ZIP column. A number at the end could be a unit or part of the name.
  if (!clean(city) && !/\d[A-Z]?$/i.test(clean(line)) && /^(?:SAN DIEGO|EL CAJON|JAMUL)$/.test(clean(postal))) [city, postal] = [postal, null]
  const town = clean(city)?.toUpperCase()
  const zip = /^(\d{5})(?:-?(\d{4}))?$/.exec(clean(postal))
  const invalid = /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|UNDETERMINED|UNNAMED|NONE|NULL|TBD|TBA|N\/A|NO ADDRESS|NO SITUS|NO STREET|NOT ASSIGNED|NOT PROVIDED|NOT APPLICABLE|UNSPECIFIED|N A|NOT AVAILABLE|VACANT|PLACEHOLDER|DUMMY|INVALID)\b/
  // PARK is a whole mobile home park, SPRINT the owner of an antenna.
  let street = String(line ?? '').toUpperCase().trim().replace(/ (?:\/PARK|\(PARK\)|\(SPRINT\))$/, '').replace(/(?<!\d)\.|\.(?!\d)/g, '').replace(/\s+/g, ' ')
  const secondary = /,?\s+(?:NO\s*#|#|(?:APT|UNIT|STE|SUITE|SPACE)\s+#?)\s*([A-Z0-9-]+)$/.exec(street)
  const separate = clean(unit)?.toUpperCase().replace(/^(?:APT |UNIT |STE |SUITE |SPACE |#)\s*/, '')
  if (secondary && separate && secondary[1] !== separate) return { reason: 'CONFLICTING_UNIT' }
  let identifier = separate ?? secondary?.[1] ?? null
  if (secondary) street = street.slice(0, secondary.index)
  // "100 OAK ST 12", "100 1/2 OAK ST ADU": what follows the street type is the unit, except a ZIP code.
  const trailing = identifier == null && !/\b(?:COUNTY|CO|STATE|RURAL) (?:RD|ROAD) /.test(street) &&
    trailingUnit.exec(street)
  if (trailing && !/^9[12]\d{3}$/.test(trailing[2])) [, street, identifier] = trailing
  if ((town && (!/^[A-Z][A-Z '-]*$/.test(town) || invalid.test(town))) || (clean(postal) && !zip) ||
      !/^[1-9]\d*(?:[A-Z]| [1-3]\/[24])? (?:M & R RANCH RD|[A-Z0-9 '-]+)$/.test(street) || invalid.test(street) ||
      /\b(?:APT|UNIT|SUITE|STE|SPACE)\b/.test(street) ||
      (identifier != null && (/^0+$/.test(identifier) || !/^(?:2ND DU|[A-Z0-9]+(?:-[A-Z0-9]+)*)$/.test(identifier) || invalid.test(identifier))))
    return { reason: 'INVALID_SITUS_ADDRESS' }
  const tokens = street.split(' ')
  const number = tokens[1].includes('/') ? tokens.splice(0, 2).join(' ') : tokens.shift()
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  let post = tokens.length > 1 && direction.test(tokens.at(-1)) ? tokens.pop() : null
  const expanded = { STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', BOULEVARD: 'Blvd', DRIVE: 'Dr', PLACE: 'Pl',
    COURT: 'Ct', LANE: 'Ln', CIRCLE: 'Cir', HIGHWAY: 'Hwy', PARKWAY: 'Pkwy', TERRACE: 'Ter', TRAIL: 'Trl' }
  const suffixes = 'St Ave Rd Blvd Way Dr Pl Ct Ln Cir Hwy Pkwy Ter Loop Trl Sq Aly Expy Plz Mall Walk Path'.split(' ')
  const suffix = expanded[tokens.at(-1)] ?? suffixes.find(s => s.toUpperCase() === tokens.at(-1))
  if (suffix) tokens.pop()
  const pre = tokens.length > 1 && direction.test(tokens[0]) ? tokens.shift() : null
  if (suffix && !post && directionBeforeType.test(tokens.join(' '))) post = tokens.pop()
  const name = tokens.join(' ')
  if ((number.includes('/') && !suffix) || !/[A-Z]/.test(name) || (name !== 'JACK N JILL' && tokens.some(s => direction.test(s))) || inlineNumber.test(name))
    return { reason: 'AMBIGUOUS_STREET_NAME' }
  return {
    street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix ?? null, route_number: null, unit_identifier: identifier,
    city_name: town ?? null, county_name: 'San Diego', state_code: 'CA', country_code: 'US',
    postal_code: zip?.[1] ?? null, plus_four_postal_code: zip?.[2] ?? null,
  }
}

function permitType(record) {
  const scope = record.primary_scope_code || ''
  if (/photovoltaic|solar/i.test(scope)) return 'Solar'
  if (/re-?roof|roofing/i.test(scope)) return 'Roofing'
  if (/mechanical|HVAC/i.test(scope)) return 'MechanicalHVAC'
  if (/plumbing/i.test(scope)) return 'Plumbing'
  if (/electrical/i.test(scope)) return 'Electrical'
  if (/demolition/i.test(scope)) return 'Demolition'
  return null
}

// The selected PDS fields are scalar. Compare all returned keys, including
// nulls and omitted fields, without relying on JSON object key order.
function identicalRow(a, b) {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
}

function requestFor(input, name) {
  const hits = input.captures.captures.filter((c) => c.name === name)
  if (hits.length !== 1 || hits[0].request.method !== 'GET' || !input.capture_documents[name])
    throw Error('Missing or ambiguous source ' + name)
  return hits[0].request
}

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject }) {
  const request = name => requestFor(input, name)
  const body = await readCapture('permits')
  let permits
  try {
    permits = JSON.parse(body)
  } catch (error) {
    if (error instanceof SyntaxError) return reject('INVALID_CAPTURE_JSON')
    throw error
  }
  const permit = permits?.[0]
  const lookup = request('permits')
  const id = input.captures.request_identifier
  const query = lookup.multiValueQueryString
  const expected = {
    record_id: id,
    record_type: 'Building',
    $select: 'record_id,parcel_number,record_type,record_category,primary_scope_code,record_status,open_date,issued_date,street_address,city,state,zip_code',
    $limit: '101',
  }
  if (
    input.captures.captures.length !== 1 ||
    lookup.url !== 'https://data.sandiegocounty.gov/resource/red2-qccu.json' ||
    typeof id !== 'string' ||
    !/^PDS[A-Z0-9-]+$/.test(id) ||
    !query ||
    Object.keys(query).length !== Object.keys(expected).length ||
    Object.entries(expected).some(([key, value]) =>
      !Array.isArray(query[key]) || query[key].length !== 1 || query[key][0] !== value)
  )
    return reject('PERMIT_REQUEST_MISMATCH')
  if (!Array.isArray(permits) || !permits.length || permits.length > 100)
    return reject('INCOMPLETE_PERMIT_CAPTURE')
  if (permits.some((row) => row?.record_id !== id || row.record_type !== 'Building' ||
      (row.state && row.state !== 'CA')))
    return reject('PERMIT_RECORD_MISMATCH')
  if (!permits.every((row) => identicalRow(permit, row)))
    return reject('CONFLICTING_PERMIT_RECORDS')
  if (
    typeof permit.parcel_number !== 'string' ||
    !/^\d{3}-\d{3}-\d{2}-\d{2}$/.test(permit.parcel_number) ||
    permit.parcel_number === '000-000-00-00'
  )
    return reject('INVALID_PARCEL_IDENTIFIER')
  const date = (value) => {
    if (
      typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ||
      !Number.isFinite(Date.parse(value + 'Z')) ||
      new Date(value + 'Z').toISOString().slice(0, 10) !== value.slice(0, 10) ||
      Date.parse(value.slice(0, 10)) > Date.now()
    )
      return null
    return value.slice(0, 10)
  }
  const opened = date(permit.open_date),
    issued = permit.issued_date ? date(permit.issued_date) : null
  if (!opened || (permit.issued_date && !issued)) return reject('INVALID_PERMIT_DATE')
  if (issued && issued < opened) return reject('CONFLICTING_PERMIT_DATES')

  const link = (type, from, to) =>
    writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  async function source(name) {
    const stem = 'source_http_request_' + name
    await writeJson(stem, request(name))
    await link('source_http_request_has_source_document', stem, input.capture_documents[name])
    return stem
  }
  const statuses = {
    Completed: 'Completed',
    Issued: 'Permitted',
    Cancelled: 'Cancelled',
    Canceled: 'Cancelled',
    'On Hold': 'OnHold',
  }
  const siteAddress = parseAddress(permit.street_address, permit.city, permit.zip_code)
  if (siteAddress.reason) return reject(siteAddress.reason)
  // Record that column `key` of the first (all are identical) permit row fed the written fields of `entity`.
  // Map only written fields: a mapped field missing from its output fails the transform.
  const from = (key, entity, ...fields) => {
    for (const field of fields) map('permits', [0, key], { entity, field })
  }
  const addressKeys = { city_name: 'city', postal_code: 'zip_code', plus_four_postal_code: 'zip_code' }
  for (const [field, value] of Object.entries(siteAddress))
    if (value != null && !['county_name', 'state_code', 'country_code'].includes(field))
      from(addressKeys[field] ?? 'street_address', 'normalized_address', field)
  from('parcel_number', 'parcel', 'parcel_identifier')
  from('record_id', 'property_improvement', 'permit_number')
  from('open_date', 'property_improvement', 'application_received_date')
  if (issued) from('issued_date', 'property_improvement', 'permit_issue_date')
  if (permitType(permit)) from('primary_scope_code', 'property_improvement', 'improvement_type')
  if (statuses[permit.record_status]) from('record_status', 'property_improvement', 'improvement_status')
  const permitsSource = await source('permits')
  await writeJson('normalized_address', siteAddress)
  await link('normalized_address_has_source_http_request', 'normalized_address', permitsSource)
  await writeJson('parcel', { parcel_identifier: permit.parcel_number.replace(/-/g, '') })
  await link('parcel_has_source_http_request', 'parcel', permitsSource)
  const name = 'property_improvement'
  await writeJson(name, {
    permit_number: permit.record_id,
    permit_issue_date: issued,
    application_received_date: opened,
    improvement_type: permitType(permit),
    improvement_status: statuses[permit.record_status] ?? null,
    contractor_type: null,
    completion_date: null,
  })
  await link('parcel_has_property_improvement', 'parcel', name)
  await link('property_improvement_has_address', name, 'normalized_address')
  await link('property_improvement_has_source_http_request', name, permitsSource)
}
