function clean(value) {
  return String(value ?? '').trim() || null
}

const streetTypes = 'ST|STREET|AVE|AVENUE|RD|ROAD|BLVD|BOULEVARD|WAY|DR|DRIVE|PL|PLACE|CT|COURT|LN|LANE|CIR|CIRCLE|PKWY|PARKWAY|TER|TERRACE|LOOP|TRL|TRAIL|SQ|ALY|EXPY|PLZ|MALL|WALK|PATH'
const trailingUnit = new RegExp('^(\\d+[A-Z]? .+ (?:' + streetTypes + ')) (\\d{1,5}[A-Z]?)$')
const inlineNumber = new RegExp('\\b(?:' + streetTypes + ') \\d')

// What cannot be read stays null. Only `validate` decides whether the rest is enough.
function parseAddress(line, city, postal) {
  const town = clean(city)?.toUpperCase()
  const zip = /^(?!0{5})(\d{5})(?:-?(\d{4}))?$/.exec(clean(postal))
  const invalid = /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|UNDETERMINED|UNNAMED|NONE|NULL|TBD|TBA|N\/A|NO ADDRESS|NO SITUS|NO STREET|NOT ASSIGNED|NOT PROVIDED|NOT APPLICABLE|UNSPECIFIED|N A|NOT AVAILABLE|VACANT|PLACEHOLDER|DUMMY|INVALID)\b/
  let street = String(line ?? '').toUpperCase().trim().replace(/(?<!\d)\.|\.(?!\d)/g, '').replace(/\s+/g, ' ')
  street = street.replace(/, ?LOT# ?[A-Z0-9-]+$/, '') // The lot of a subdivision is not a unit.
  const secondary = /^(.+?), ?(?:APT|UNIT|STE)# ?([A-Z0-9-]+(?: ?[,/&] ?(?:[A-Z]?\d[A-Z0-9-]*|[A-Z]))*)$/.exec(street) ?? // also a list, as printed: APT# 4,5,6
    /^(.*?),?\s+(?:NO\s*#|#|(?:APT|UNIT|STE|SUITE|SPACE)(?:\s+#?|#))\s*([A-Z0-9-]+)$/.exec(street)
  let identifier = secondary?.[2] ?? null
  if (secondary) {
    street = secondary[1]
  } else {
    const building = /^(.+), ?BLDG# ?([A-Z0-9-]+)$/.exec(street)
    // "100 OAK ST 12": a number after the street type is the unit, except a ZIP code or "COUNTY RD 12".
    const trailing = /\b(?:COUNTY|CO|STATE|RURAL) (?:RD|ROAD) /.test(street) ? null : trailingUnit.exec(street)
    if (building || (trailing && !/^9(?:42|5[678])\d\d$/.test(trailing[2]))) {
      street = (building ?? trailing)[1]
      identifier = building ? 'BLDG ' + building[2] : trailing[2]
    }
  }
  const local = {
    street_number: null, street_pre_directional_text: null, street_post_directional_text: null,
    street_name: null, street_suffix_type: null, route_number: null, unit_identifier: null,
    city_name: /^[A-Z][A-Z '-]*$/.test(town) && !invalid.test(town) ? town : null,
    county_name: 'Sacramento', state_code: 'CA', country_code: 'US',
    postal_code: zip?.[1] ?? null, plus_four_postal_code: zip?.[2] ?? null,
  }
  const numberless = !/^\d(?!\d*(?:ST|ND|RD|TH) )/.test(street)
  if (!(numberless ? /^[A-Z0-9 '-]+$/ : /^[1-9]\d*[A-Z]?(?: 1\/2)? [A-Z0-9][A-Z0-9 '-]*$/).test(street) || invalid.test(street) || /\b(?:APT|UNIT|SUITE|STE|SPACE)\b/.test(street))
    return local
  if (/^0+$/.test(identifier) || invalid.test(identifier)) identifier = null
  const tokens = street.split(' ')
  const number = numberless ? null : tokens.splice(0, tokens[1] === '1/2' ? 2 : 1).join(' ')
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const post = tokens.length > 1 && direction.test(tokens.at(-1)) ? tokens.pop() : null
  const expanded = { STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', BOULEVARD: 'Blvd', DRIVE: 'Dr', PLACE: 'Pl',
    COURT: 'Ct', LANE: 'Ln', CIRCLE: 'Cir', HIGHWAY: 'Hwy', PARKWAY: 'Pkwy', TERRACE: 'Ter', TRAIL: 'Trl' }
  const suffixes = 'St Ave Rd Blvd Way Dr Pl Ct Ln Cir Hwy Pkwy Ter Loop Trl Sq Aly Expy Plz Mall Walk Path'.split(' ')
  const suffix = expanded[tokens.at(-1)] ?? suffixes.find(s => s.toUpperCase() === tokens.at(-1))
  if (suffix) tokens.pop()
  const pre = tokens.length > 1 && direction.test(tokens[0]) ? tokens.shift() : null
  const name = tokens.join(' ')
  const trailingNumber = !suffix && /(?:^| )\d+(?:-[A-Z0-9]+|[A-Z])?$/.test(name) &&
    !/^(?:(?:US|STATE|CA|CALIFORNIA)\s+)?(?:HWY|HIGHWAY|SR|US|I|INTERSTATE|RTE|ROUTE)\s+\d+[A-Z]?$/.test(name)
  // Without a number only a clear road is a street.
  if (numberless && (!suffix || /^(?:(?:US|STATE|COUNTY)$|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:AND|AT|OFF?|NEAR) )/.test(name)) || !/[A-Z]/.test(name) || !(suffix && /^[NSEW]$/.test(name)) && tokens.some(s => direction.test(s)) || trailingNumber ||
      inlineNumber.test(name)) {
    return local
  }
  return {
    ...local, street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix ?? null, unit_identifier: identifier,
  }
}

const endpoint = 'https://services1.arcgis.com/5NARefyPVtAeuJPU/arcgis/rest/services/Permits/FeatureServer/0/query'

// Pacific time under the US DST rules in force since 2007.
function issueDate(ms) {
  if (ms == null) return { ok: true, value: null }
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return { ok: false, reason: 'INVALID_PERMIT_DATE' }
  const year = new Date(ms).getUTCFullYear()
  if (!(year >= 2007 && year <= 9999)) return { ok: false, reason: 'UNSUPPORTED_PERMIT_YEAR' }
  const sunday = (month, day, hour) => {
    const start = Date.UTC(year, month, day, hour)
    return start + ((7 - new Date(start).getUTCDay()) % 7) * 86400000
  }
  const daylight = ms >= sunday(2, 8, 10) && ms < sunday(10, 1, 9)
  return { ok: true, value: new Date(ms - (daylight ? 7 : 8) * 3600000).toISOString().slice(0, 10) }
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const captures = input?.captures?.captures
  if (!Array.isArray(captures)) throw Error('Expected permit capture list')
  const permitCaptures = captures.filter(c => c?.name === 'permit')
  const request = permitCaptures.length === 1 ? permitCaptures[0]?.request : null
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw Error('Expected single permit capture with originating request')
  }
  const captureDoc = input?.capture_documents?.permit
  if (typeof captureDoc !== 'string' || !captureDoc) {
    throw Error('Expected embedded source_document for permit (--embed-captures)')
  }
  if (input?.parcel?.parcel_identifier != null && typeof input.parcel.parcel_identifier !== 'string') {
    throw Error('input.parcel.parcel_identifier must be a string')
  }
  const where = request.multiValueQueryString?.where
  if (request.url !== endpoint || request.method !== 'GET' || !Array.isArray(where) ||
      where.length !== 1 || typeof where[0] !== 'string' || !/^OBJECTID=[1-9]\d*$/.test(where[0])) {
    throw Error('Permit capture request contract mismatch')
  }

  const data = JSON.parse(await readCapture('permit'))
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw Error('Permit capture must be a JSON object')
  }
  if (data.error) return reject('ARCGIS_ERROR_RESPONSE')
  if (data.exceededTransferLimit) return reject('TRUNCATED_PERMIT_CAPTURE')
  if (!Array.isArray(data.features)) return reject('MALFORMED_PERMIT_CAPTURE')
  if (data.features.length === 0) return reject('MISSING_PERMIT_RECORD')
  if (data.features.length > 1) return reject('MULTIPLE_PERMIT_RECORDS')
  const record = data.features[0]?.attributes
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return reject('MALFORMED_PERMIT_CAPTURE')
  }
  if (!Number.isSafeInteger(record.OBJECTID) || where[0] !== 'OBJECTID=' + record.OBJECTID) {
    return reject('OBJECTID_MISMATCH')
  }
  if (typeof record.Application !== 'string' || !record.Application.trim()) {
    return reject('MISSING_PERMIT_NUMBER')
  }
  if (typeof record.Parcel_Number !== 'string' || !/^\d{14}$/.test(record.Parcel_Number)) {
    return reject('INVALID_PARCEL_IDENTIFIER')
  }
  if (input?.parcel?.parcel_identifier && input.parcel.parcel_identifier !== record.Parcel_Number) {
    return reject('PARCEL_IDENTIFIER_MISMATCH')
  }

  const issuedRes = issueDate(record.ISSUED_DATE)
  if (!issuedRes.ok) {
    return reject(issuedRes.reason === 'INVALID_PERMIT_DATE' ? 'INVALID_ISSUE_DATE' : issuedRes.reason)
  }
  if (!issuedRes.value) return reject('INVALID_ISSUE_DATE')
  const appliedRes = issueDate(record.APPLIED_DATE)
  if (!appliedRes.ok) return reject(appliedRes.reason)
  const finaledRes = issueDate(record.FINALED_DATE)
  if (!finaledRes.ok) return reject(finaledRes.reason)

  const applied = appliedRes.value
  const issued = issuedRes.value
  const finaled = finaledRes.value
  if ((applied && applied > issued) || (finaled && finaled < issued)) {
    return reject('INCONSISTENT_PERMIT_DATES')
  }

  if (record.Address == null) return reject('MISSING_SITUS_ADDRESS')
  if (typeof record.Address !== 'string') return reject('INVALID_SITUS_ADDRESS')
  const rawAddress = record.Address.trim()
  if (!rawAddress) return reject('MISSING_SITUS_ADDRESS')
  const parts = /^([^]*?)(?:(?:,(?!\s*(?:(?:CA|APT|UNIT|STE|SUITE|SPACE|LOT|BLDG)\b|[A-Z]\s*,))\s*([^,#\d]+))?,\s*CA(?:\s+(\S+))?)?$/i.exec(rawAddress)
  const site = parseAddress(parts[1], parts[2], parts[3])
  if (!site.street_name && !site.city_name && !site.postal_code) return reject('NO_LOCAL_ADDRESS')

  const activity = String(record.ActivityCode || '')
  const categories = [
    [/demolition|wreck/i, 'Demolition'], [/re-?roof/i, 'Roofing'], [/solar/i, 'Solar'],
    [/electric/i, 'Electrical'], [/plumbing/i, 'Plumbing'], [/hvac/i, 'MechanicalHVAC'],
    [/pool|spa\b/i, 'PoolSpaInstallation'], [/^\s*(?:[A-Z0-9]+\s+)?(?:BUILDING )?ADDITION\b/i, 'BuildingAddition'],
  ]
  const matches = categories.filter(([pattern]) => pattern.test(activity))
  const type = matches.length === 1 && !activity.includes('/') ? matches[0][1] : null
  const statuses = {
    Completed: 'Completed', Finaled: 'Completed', Issued: 'Permitted', Cancelled: 'Cancelled',
    Withdrawn: 'Cancelled', 'On Hold': 'OnHold', 'In Progress': 'InProgress',
  }
  const status = Object.hasOwn(statuses, record.Application_Status) ? statuses[record.Application_Status] : null

  async function source(name, entities) {
    const key = 'source_http_request_' + name
    await writeJson(key, request)
    await link('source_http_request_has_source_document', key, captureDoc)
    for (const entity of entities) await link(entity + '_has_source_http_request', entity, key)
  }

  await writeJson('property_improvement', {
    permit_number: record.Application,
    application_received_date: applied,
    permit_issue_date: issued,
    permit_close_date: finaled,
    improvement_type: type ?? null,
    improvement_status: status,
    completion_date: null,
    contractor_type: null,
  })
  await writeJson('normalized_address', site)
  await writeJson('parcel', { parcel_identifier: record.Parcel_Number })
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  await source('permit', ['property_improvement', 'parcel', 'normalized_address'])
}
