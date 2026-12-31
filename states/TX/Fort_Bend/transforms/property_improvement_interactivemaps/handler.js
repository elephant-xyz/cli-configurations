const endpoint = 'https://interactivemaps.sugarlandtx.gov/512/rest/services/Planning/Permits/MapServer/0/query'
const text = value => (value ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
function date(ms) {
  if (ms == null) return null
  if (!Number.isSafeInteger(ms) || ms <= 0) throw Error('Invalid permit date')
  return new Date(ms).toISOString().slice(0, 10)
}

// A unit goes with its building, or neither is published: unit numbers repeat across buildings. The description can name
// the building, or another unit. Then it is not clear which one the permit is for.
function unitOf(building, unit, description) {
  if (!unit) return building ? 'BLDG ' + building : ''
  const units = new Set([...description.matchAll(/\b(?:UNIT|SUITE|STE|APT)\s*#?\s*((?=[A-Z0-9-]*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*)\b/g)].map(m => m[1]))
  const buildings = new Set([...description.matchAll(/\b(?:BLDG|BUILDING)\b[., ]*#? ?0*([1-9]\d?)\b(?!,?\d| ?(?:SQ|SF|STORY|STORIES|UNITS|X)\b)/g)].map(m => m[1]))
  if (building) buildings.add(building)
  if (buildings.size === 1 && buildings.has(unit) && !units.size) return 'BLDG ' + unit
  if (buildings.size > 1 || buildings.has(unit) || units.size > 1 || (units.size && !units.has(unit))) return ''
  return [...[...buildings].map(b => 'BLDG ' + b), unit].join(' UNIT ')
}

function address(row) {
  // Some rows have the number and the street in one field.
  const lines = text(row.ADDRESSLINE1 + ' ' + (row.ADDRESSLINE2 ?? '')).split(' ')
  const number = lines.shift()
  // Some rows repeat the direction in the street.
  const lead = /^[NS][EW]?$|^[EW]$/.test(lines[0]) && lines.length > 1 ? lines.shift() : ''
  // The schema takes the S of "Annie's" at the end for a direction. Postal spelling has no apostrophe.
  const street = lines.join(' ').replace(/'S$/, 'S')
  const city = text(row.CITY)
  const zip = /^(\d{5})(?:-(\d{4}))?$/.exec(text(row.POSTALCODE))
  // "Level 2" and "GEN" (a generator) name no unit.
  const field = /^(?:BLDG (\w+)|(?:(?:BLDG (\w+) )?(?:STE|SUITE|UNIT|APT) |# ?)?([A-Z0-9][A-Z0-9-]*))$/.exec(text(row.UNITORSUITE)) ?? []
  const unit = unitOf(field[1] ?? field[2], field[3] === 'GEN' ? '' : field[3], text(row.DESCRIPTION))
  const pre = text(row.PREDIRECTION) || lead
  // A few rows have the street suffix in the direction field.
  const last = text(row.POSTDIRECTION)
  const suffix = { TRL: 'Trl', BLVD: 'Blvd', DR: 'Dr', LN: 'Ln', RD: 'Rd', ST: 'St', CT: 'Ct', WAY: 'Way', PKWY: 'Pkwy', AVE: 'Ave' }[last]
  const post = suffix || (lead && last === lead) ? '' : last
  const placeholder = /\b(?:UNKNOWN|UNASSIGNED|UNNAMED|UNAVAILABLE|INVALID|NONE|NULL|TBD|VACANT|PENDING|REDACTED|NO (?:SITUS|ADDRESS)|NOT (?:ASSIGNED|AVAILABLE))\b|^X+$/
  if (!/^[1-9]\d*[A-Z]?$/.test(number) || !/^[A-Z0-9][A-Z0-9 .'-]*$/.test(street) || !/[A-Z]/.test(street) ||
      /\b(?:UNIT|APT|SUITE|STE|LEVEL|NE|NW|SE|SW)\b|^[NSEW]\b|\b[NSEW]$/.test(street) || (lead && pre !== lead) ||
      placeholder.test(street) || placeholder.test(unit) ||
      [pre, post].some(d => d && !/^(?:[NS][EW]?|[EW])$/.test(d)) ||
      city !== 'SUGAR LAND' || text(row.STATE) !== 'TX' ||
      (!zip && text(row.POSTALCODE)) || /^(00000|99999)$/.test(zip?.[1]))
    throw invalidSourceRecord;
  // The map gives the base street name, directions and suite separately.
  // It does not publish a street suffix. Preserve the city and ZIP as given.
  // ADDRESSLINE3 is the subdivision.
  return {
    country_code: 'US', county_name: 'Fort Bend', state_code: text(row.STATE), city_name: city,
    street_number: number, street_name: street, street_suffix_type: suffix || null,
    street_pre_directional_text: pre || null, street_post_directional_text: post || null,
    postal_code: zip?.[1] || null, plus_four_postal_code: zip?.[2] || null, unit_identifier: unit || null, route_number: null,
  }
}

function improvement(row) {
  const kind = text(row.PERMITTYPE)
  const work = text(row.PERMITWORKCLASS)
  const status = text(row.PERMITSTATUS)
  const types = {
    'BUILDING - BUILDING RESIDENTIAL': 'ResidentialConstruction',
    'BUILDING - BUILDING COMMERCIAL': 'CommercialConstruction',
    'BUILDING - ELECTRICAL': 'Electrical', 'BUILDING - PLUMBING': 'Plumbing',
    'BUILDING - MECHANICAL': 'MechanicalHVAC', 'BUILDING - FENCE': 'Fencing', 'LAND DISTURBANCE': 'SiteDevelopment',
  }
  const specific = { 'ADDITION': 'BuildingAddition', 'POOL': 'PoolSpaInstallation',
    'DEMOLITION': 'Demolition', 'ROOF': 'Roofing', 'SOLAR': 'Solar' }
  const action = { 'NEW CONSTRUCTION': 'New', 'ADDITION': 'Addition', 'REMODEL': 'Alteration',
    'BUILDOUT': 'Alteration', 'DEMOLITION': 'Remove', 'REPLACEMENT': 'Replacement', 'FOUNDATION REPAIR': 'Repair' }
  const states = { COMPLETE: 'Completed', ISSUED: 'Permitted', CANCELLED: 'Cancelled', 'ON HOLD': 'OnHold',
    'PERMIT ISSUED-READY TO SCHEDULE INSPECTION': 'Permitted' }
  // Occupancy, banner and other permits have no matching type. They do not evidence construction.
  const type = specific[work] || types[kind] || null
  const applied = date(row.APPLYDATE)
  const issued = date(row.ISSUEDATE)
  const closed = date(row.FINALIZEDATE)
  if (!issued) throw invalidSourceRecord;
  return {
    permit_number: row.PERMITNUMBER, improvement_type: type, improvement_action: action[work] || null,
    improvement_status: states[status] || null, application_received_date: applied > issued ? null : applied, permit_issue_date: issued,
    // Finalization is the permit close date. No completion or inspection day is given.
    // A date on the wrong side of the issue date is left out.
    permit_close_date: closed < issued ? null : closed, completion_date: null, contractor_type: null,
  }
}

// The layer attributes that supplied each written address field.
function addressSources(row, situs) {
  const one = text(row.ADDRESSLINE1).split(' ').slice(1).join(' ')
  const lines = [...one ? ['ADDRESSLINE1'] : [], ...text(row.ADDRESSLINE2) ? ['ADDRESSLINE2'] : []]
  const unit = text(row.DESCRIPTION).match(/\b(?:BLDG|BUILDING)\b/) && /BLDG/.test(situs.unit_identifier || '')
  return {
    street_number: ['ADDRESSLINE1'], street_name: lines,
    street_pre_directional_text: text(row.PREDIRECTION) ? ['PREDIRECTION'] : lines.slice(0, 1),
    street_post_directional_text: ['POSTDIRECTION'], street_suffix_type: ['POSTDIRECTION'],
    city_name: ['CITY'], state_code: ['STATE'], postal_code: ['POSTALCODE'], plus_four_postal_code: ['POSTALCODE'],
    unit_identifier: ['UNITORSUITE', ...unit ? ['DESCRIPTION'] : []],
  }
}

// The layer attributes that supplied each written permit field.
function permitSources(row) {
  const specific = /^(?:ADDITION|POOL|DEMOLITION|ROOF|SOLAR)$/.test(text(row.PERMITWORKCLASS))
  return {
    permit_number: ['PERMITNUMBER'], improvement_type: [specific ? 'PERMITWORKCLASS' : 'PERMITTYPE'],
    improvement_action: ['PERMITWORKCLASS'], improvement_status: ['PERMITSTATUS'],
    application_received_date: ['APPLYDATE'], permit_issue_date: ['ISSUEDATE'], permit_close_date: ['FINALIZEDATE'],
  }
}

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures
  if (captures.length !== 1 || captures[0].name !== 'permit') throw invalidSourceRecord;
  const request = captures[0].request
  const result = JSON.parse(await readCapture('permit'))
  if (result.error || result.exceededTransferLimit || result.features?.length !== 1)
    throw invalidSourceRecord;
  const row = result.features[0].attributes
  const id = row.PERMITNUMBER
  const query = request.multiValueQueryString
  const where = query?.where
  if (request.method !== 'GET' || request.url !== endpoint || typeof id !== 'string' ||
      !/^[A-Z0-9]+(?:[ -][A-Z0-9]+)+$/.test(id) || !/[1-9]/.test(id) ||
      query?.outFields?.length !== 1 || query.outFields[0] !== '*' ||
      where?.length !== 1 || where[0] !== "PERMITNUMBER = '" + id + "'")
    throw invalidSourceRecord;
  const situs = address(row)
  const permit = improvement(row)
  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'relationship_' + from + '_' + to })
  async function entity(name, value) {
    await writeJson(name, value)
    await link(name + '_has_source_http_request', name, 'source_http_request')
  }
  await writeJson('source_http_request', request)
  const doc = input.capture_documents?.permit
  if (doc) await link('source_http_request_has_source_document', 'source_http_request', doc)
  // Attribute each written field to the permit attributes that supplied it.
  const cite = (name, value, sources) => {
    for (const [field, keys] of Object.entries(sources)) {
      if (value[field] == null) continue
      for (const key of keys) map('permit', ['features', 0, 'attributes', key], { entity: name, field })
    }
  }
  await entity('property_improvement', permit)
  cite('property_improvement', permit, permitSources(row))
  await entity('normalized_address', situs)
  cite('normalized_address', situs, addressSources(row, situs))
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  const parcel = text(row.PARCELNUMBER)
  if (parcel) {
    if (!/^\d{4}-\d{2}-\d{3}-\d{4}-\d{3}$/.test(parcel) || !/[1-9]/.test(parcel))
      throw invalidSourceRecord;
    await entity('parcel', { parcel_identifier: parcel })
    cite('parcel', { parcel_identifier: parcel }, { parcel_identifier: ['PARCELNUMBER'] })
    await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  }
  // Percent-encode the query wildcard for the lexicon's URI format.
  const url = endpoint + '?where=' + encodeURIComponent(where[0]).replace(/'/g, '%27') +
    '&outFields=%2A&returnGeometry=false&f=json'
  await entity('file', { name: 'City of Sugar Land permit ' + id, original_url: url, document_type: 'BuildingPermit' })
  await link('property_improvement_has_file', 'property_improvement', 'file')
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
