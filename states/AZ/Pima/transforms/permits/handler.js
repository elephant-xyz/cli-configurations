// Parse only the situs printed on this record. No city or ZIP is inferred.
function normalize(raw, separateUnit) {
  const suffixes = {
    RD: 'Rd',
    TE: 'Ter',
    TER: 'Ter',
    PW: 'Pkwy',
    PK: 'Pkwy',
    BV: 'Blvd',
    LOOP: 'Loop',
    SQ: 'Sq',
    CV: 'Cv',
    PT: 'Pt',
    PS: 'Pass',
    PASS: 'Pass',
    ST: 'St',
    AV: 'Ave',
    AVE: 'Ave',
    BL: 'Blvd',
    BLVD: 'Blvd',
    DR: 'Dr',
    WY: 'Way',
    WAY: 'Way',
    LN: 'Ln',
    CT: 'Ct',
    PL: 'Pl',
    CI: 'Cir',
    CIR: 'Cir',
    TR: 'Trl',
    TRL: 'Trl',
    LP: 'Loop',
    PKWY: 'Pkwy',
    HY: 'Hwy',
    HWY: 'Hwy',
  }

  const clean = (s) =>
    String(s ?? '')
      .toUpperCase()
      .replace(/\./g, '')
      .trim()
      .replace(/\s+/g, ' ')
  const line = clean(raw)
  const unitPattern = /(?:,?\s+)(?:UNIT\s+|APT\s+|STE\s+|SUITE\s+|#\s*)([A-Z0-9-]+)$/
  const printed = unitPattern.exec(line)?.[1]
  const unit = clean(separateUnit).replace(/^(?:UNIT |APT |STE |SUITE |#\s*)/, '')
  if (/^(?:0+|NULL|NONE|NA|UNKNOWN|TBD)$/.test(unit || printed)) return null
  if (
    (unit && !/^(?:BLDG [A-Z0-9-]+|(?:BLDG [A-Z0-9-]+ UNIT )?[A-Z0-9]+(?:-[A-Z0-9]+)*)$/.test(unit)) ||
    (printed && unit && printed !== unit)
  )
    return null
  const words = line.replace(unitPattern, '').split(' ')
  const number = words.shift()
  const dir = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const pre = dir.test(words[0]) ? words.shift() : null
  const post = dir.test(words.at(-1)) ? words.pop() : null
  const suffix =
    words.length > 1 && Object.hasOwn(suffixes, words.at(-1)) ? suffixes[words.pop()] : null
  const street = words.join(' ')
  if (
    !/^[1-9]\d*[A-Z]?$/.test(number) ||
    !/^[A-Z0-9][A-Z0-9 '\-]*$/.test(street) ||
    !/[A-Z]/.test(street) ||
    /^(?:NULL|NOT AVAILABLE|NO ADDRESS|NO SITUS|N A)$/.test(street) ||
    /\b(?:UNKNOWN|NOT ASSIGNED|NONE|TBD|NA|UNASSIGNED|UNNAMED|VACANT|UNIT|APT|STE|SUITE|PO BOX)\b/.test(
      street,
    ) ||
    words.some((word) => dir.test(word)) ||
    (!suffix && words.length === 1 && Object.hasOwn(suffixes, street)) ||
    // STARR PASS BL and TANQUE VERDE LOOP RD print their own suffix after the name.
    (!suffix && words.slice(1).some((word) => Object.hasOwn(suffixes, word)))
  )
    return null
  return {
    street_number: number,
    street_name: street,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix,
    unit_identifier: printed || unit || null,
    route_number: null,
    city_name: null,
    county_name: 'Pima',
    state_code: 'AZ',
    country_code: 'US',
    postal_code: null,
    plus_four_postal_code: null,
  }
}
function date(value) {
  return Number.isFinite(value) ? new Date(value).toISOString().slice(0, 10) : null
}

function permitType(work) {
  if (/demolition/i.test(work)) return 'Demolition'
  if (/solar/i.test(work)) return 'Solar'
  if (/fenc/i.test(work)) return 'Fencing'
  if (/\b(?:pool|spa)\b/i.test(work)) return 'PoolSpaInstallation'
  if (/fire (?:automatic extinguishing|alarm) system/i.test(work)) return 'FireProtectionSystem'
  if (/\bgrading\b/i.test(work)) return 'SiteDevelopment'
  if (/electrical/i.test(work)) return 'Electrical'
  if (/plumbing/i.test(work)) return 'Plumbing'
  if (/mechanical|hvac/i.test(work)) return 'MechanicalHVAC'
  if (/addition/i.test(work) && !/alteration/i.test(work)) return 'BuildingAddition'
  if (/manufactured home|mobile home|park model/i.test(work)) return 'MobileHomeRV'
  if (/new dwelling/i.test(work)) return 'ResidentialConstruction'
  if (/commercial new building/i.test(work)) return 'CommercialConstruction'
  return /building/i.test(work) ? 'GeneralBuilding' : null
}

const root = 'https://services3.arcgis.com/9coHY2fvuFjG9HQX/arcgis/rest/services/'
const endpoints = [
  root + 'PDSD_PermitsPlans_All/FeatureServer/0/query',
  root + 'Commercial_HFL/FeatureServer/81/query',
]

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject }) {
  const captures = input.captures?.captures
  const capture = captures?.[0]
  if (
    !Array.isArray(captures) ||
    captures.length !== 1 ||
    capture?.name !== 'permit' ||
    capture.request?.method !== 'GET' ||
    !endpoints.includes(capture.request.url)
  )
    return reject('INVALID_PERMIT_REQUEST')
  const row = JSON.parse(await readCapture('permit'))
  const number = input.captures.request_identifier
  if (
    typeof number !== 'string' ||
    !/^[A-Z0-9][A-Z0-9-]*$/i.test(number) ||
    row?.NUMBER?.trim() !== number
  )
    return reject('PERMIT_CAPTURE_MISMATCH')
  if (
    typeof row.ADDRESS !== 'string' ||
    (row.UNITORSUITE != null && typeof row.UNITORSUITE !== 'string')
  )
    return reject('INVALID_SITUS_ADDRESS')
  const address = normalize(row.ADDRESS, row.UNITORSUITE)
  if (!address) return reject('INVALID_SITUS_ADDRESS')
  if (
    (row.CITY != null && typeof row.CITY !== 'string') ||
    (row.POSTALCODE != null && typeof row.POSTALCODE !== 'string')
  )
    return reject('INVALID_SITUS_ADDRESS')
  if (row.CITY?.trim()) {
    if (!/^[A-Za-z][A-Za-z .'-]*$/.test(row.CITY.trim())) return reject('INVALID_CITY')
    address.city_name = row.CITY.trim().toUpperCase()
  }
  if (row.POSTALCODE?.trim()) {
    const zip = /^(\d{5})(?:-?(\d{4}))?$/.exec(row.POSTALCODE.trim())
    if (!zip) return reject('INVALID_POSTAL_CODE')
    address.postal_code = zip[1]
    address.plus_four_postal_code = zip[2] ?? null
  }
  // The city mixes midnight issue dates with application times on the same calendar day.
  const valid = (v) => Number.isSafeInteger(v) && v > 0 && v < 253402300800000
  if (
    !valid(row.ISSUEDATE) ||
    (row.APPLYDATE != null &&
      (!valid(row.APPLYDATE) || date(row.APPLYDATE) > date(row.ISSUEDATE))) ||
    (row.COMPLETEDATE != null &&
      (!valid(row.COMPLETEDATE) || date(row.COMPLETEDATE) < date(row.ISSUEDATE)))
  )
    return reject('INCONSISTENT_PERMIT_DATES')
  if (['STATUS', 'TYPE', 'WORKCLASS'].some((k) => row[k] != null && typeof row[k] !== 'string'))
    return reject('INVALID_PERMIT_FIELDS')
  const statuses = {
    issued: 'Permitted',
    inspections: 'InProgress',
    'stop work order': 'OnHold',
    complete: 'Completed',
    completed: 'Completed',
    canceled: 'Cancelled',
    cancelled: 'Cancelled',
    withdrawn: 'Cancelled',
    'on hold': 'OnHold',
  }
  const work = [row.TYPE, row.WORKCLASS].join(' ')
  const action = /addition\/alteration/i.test(work)
    ? null
    : /\bnew (?:dwelling|building)\b/i.test(work)
      ? 'New'
      : /\breplacement\b/i.test(work)
        ? 'Replacement'
        : /\brepair\b/i.test(work)
          ? 'Repair'
          : /\balteration\b/i.test(work)
            ? 'Alteration'
            : /\baddition\b/i.test(work)
              ? 'Addition'
              : null
  const status = row.STATUS?.trim().toLowerCase()
  const improvement = {
    permit_number: number,
    improvement_type: permitType(work),
    improvement_action: action,
    application_received_date: date(row.APPLYDATE),
    permit_issue_date: date(row.ISSUEDATE),
    improvement_status: Object.hasOwn(statuses, status) ? statuses[status] : null,
    // The city also dates the closing of cancelled, withdrawn and denied permits.
    completion_date: status === 'complete' ? date(row.COMPLETEDATE) : null,
    contractor_type: null,
  }
  // Record which permit attribute fed each written field. Call it only for written fields: a mapped field missing
  // from its output fails the transform.
  const from = (keys, entity, value, ...fields) => {
    for (const field of fields)
      if (value[field] != null) for (const key of [keys].flat()) map('permit', [key], { entity, field })
  }
  // ADDRESS holds the street; UNITORSUITE the unit when the street prints none; county, state and country are constants.
  from('ADDRESS', 'normalized_address', address, 'street_number', 'street_name', 'street_pre_directional_text',
    'street_post_directional_text', 'street_suffix_type')
  from(normalize(row.ADDRESS)?.unit_identifier ? 'ADDRESS' : 'UNITORSUITE', 'normalized_address', address, 'unit_identifier')
  from('CITY', 'normalized_address', address, 'city_name')
  from('POSTALCODE', 'normalized_address', address, 'postal_code', 'plus_four_postal_code')
  from('NUMBER', 'property_improvement', improvement, 'permit_number')
  from(['TYPE', 'WORKCLASS'], 'property_improvement', improvement, 'improvement_type', 'improvement_action')
  from('APPLYDATE', 'property_improvement', improvement, 'application_received_date')
  from('ISSUEDATE', 'property_improvement', improvement, 'permit_issue_date')
  from('STATUS', 'property_improvement', improvement, 'improvement_status')
  from(['COMPLETEDATE', 'STATUS'], 'property_improvement', improvement, 'completion_date')
  await writeJson('normalized_address', address)

  await writeJson('property_improvement', improvement)
  await writeRelationship({
    type: 'property_improvement_has_address',
    name: 'rel_improvement_address',
    from: 'property_improvement',
    to: 'normalized_address',
  })

  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  }
  const requestName = 'source_http_request_' + capture.name
  await writeJson(requestName, capture.request)
  const doc = input.capture_documents?.[capture.name]
  if (doc) await link('source_http_request_has_source_document', requestName, doc)
  const cite = (kind) => link(kind + '_has_source_http_request', kind, requestName)
  await cite('normalized_address')
  await cite('property_improvement')
  // The project valuation is not the permit fee, and the expiry date is not a close date.
  const page = row.PRO_URL?.trim()
  if (['activity_search/', 'permitdetails/'].some((path) => page === 'https://pro.tucsonaz.gov/' + path + number)) {
    await writeJson('file', { name: 'Tucson permit ' + number, original_url: page })
    await link('property_improvement_has_file', 'property_improvement', 'file')
    await cite('file')
  }
  if (typeof row.PARCEL !== 'string' || !/^\d{8}[A-Z0-9]$/.test(row.PARCEL)) return
  await writeJson('parcel', { parcel_identifier: row.PARCEL })
  map('permit', ['PARCEL'], { entity: 'parcel', field: 'parcel_identifier' })
  await cite('parcel')
  await writeRelationship({
    type: 'parcel_has_property_improvement',
    name: 'rel_parcel_improvement',
    from: 'parcel',
    to: 'property_improvement',
  })
}
