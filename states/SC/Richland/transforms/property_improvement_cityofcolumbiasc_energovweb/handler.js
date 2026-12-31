const clean = (v) => (v ?? '').trim().toUpperCase().replace(/\s+/g, ' ')
// Returns the address and, per written field, the Address keys that fed it.
function address(row) {
  const a = row.Address
  if (
    a?.AddressTypeName !== 'Site Address' ||
    a.IsMain !== true ||
    !/^(?:SC)?$/.test(clean(a.StateName)) ||
    a.CountryTypeName !== 'US' ||
    a.POBox ||
    a.RuralRoute
  )
    throw invalidSourceRecord;
  let number = clean(a.AddressLine1),
    name = clean(a.AddressLine2),
    suffix = clean(a.StreetTypeName),
    qualifier = clean(a.AddressLine3),
    unit = clean(a.UnitOrSuite)
  const pre = clean(a.PreDirection),
    post = clean(a.PostDirection)
  let city = clean(a.City),
    zip = clean(a.PostalCode)
  const line = [number, pre, name, suffix, post, qualifier]
  const render = (u) => [...line, u, city, clean(a.StateName), zip].filter(Boolean).join(' ')
  if (
    clean(a.FullAddress) !== render(unit) ||
    clean(row.AddressDisplay) !== render(unit ? 'UNIT: ' + unit : '')
  )
    throw invalidSourceRecord;
  const from = { number: 'AddressLine1', name: 'AddressLine2', suffix: 'StreetTypeName', qualifier: 'AddressLine3' }
  const unitFrom = new Set(unit ? ['UnitOrSuite'] : [])
  suffix = suffix.replace('.', '')
  qualifier = qualifier.replace('.', '')
  // Some permits have the whole street in the first line: "2474 Millwood Avenue Unit A".
  const whole = !name && !suffix && !pre && !post && number.match(/^(\d+[A-Z]?) (.+) (STREET|ST|AVENUE|AVE|ROAD|RD|DRIVE|DR|LANE|LN)(?: (UNIT|APT|STE) (\S+))?$/)
  if (whole) {
    const [, , , , word = '', id = ''] = whole
    ;[, number, name, suffix] = whole
    // Two different units: none is certain.
    from.name = from.suffix = 'AddressLine1'
    if ((id && unit && id !== unit) || (word && qualifier && word !== qualifier)) unit = qualifier = ''
    else {
      if (!qualifier && word) from.qualifier = 'AddressLine1'
      qualifier ||= word
      if (!unit && id) unitFrom.add('AddressLine1')
      unit ||= id
    }
  }
  // "Plowden (Bldg 31)" and "Plowden- Building 1" have the building in the street. Another note in parentheses is no part of it.
  const [, street, word, id] = name.match(/^(.+?)(?: *\(|- *)(BLDG|BUILDING|UNIT)(?: (\w+))?\)?$/) ?? []
  if (street) {
    name = street
    if (id && (word !== 'UNIT' || !unit)) unitFrom.add(from.name)
    if (id && word === 'UNIT') unit ||= id
    else if (id) unit = [word + ' ' + id, unit.replace(/^UNIT /, '')].filter(Boolean).join(' UNIT ')
  }
  name = name.replace(/ *\([^)]*\)$/, '')
  unit = unit.replace(/\./g, '').replace(/ *\([^)]*\)$/, '')
  number = number.replace(/^(\d+)\.5$/, '$1 1/2')
  // "901 S" is the number and the direction of the street.
  const [, digits, side] = (!pre && number.match(/^(\d+) ([NSEW])$/)) || []
  if (side) number = digits
  const dir = /^(N|S|E|W|NE|NW|SE|SW)?$/
  const unknown = /\b(UNKNOWN|TBD|UNASSIGNED|UNAVAILABLE|VACANT|NONE|NULL|NO ADDRESS|NOT AVAILABLE)\b/
  // "1 Cottontown" and "SC State Fairgrounds" name no street.
  const named = /^[A-Z0-9 '\-]+$/.test(name) && /[A-Z]/.test(name) && !unknown.test(name) && !/\b(APT|UNIT|STE|SUITE)\b/.test(name)
  if (!/^[1-9]\d*[A-Z]?(?: ?[-\/&;] ?\d+[A-Z]?(?:\/\d+)?| \d+\/\d+)*$/.test(number) || !name) number = ''
  if (!/^[A-Z][A-Z '\-]*$/.test(city) || unknown.test(city)) city = ''
  if (!/^29\d{3}(-\d{4})?$/.test(zip)) zip = ''
  if (!/^[A-Z0-9](?:[A-Z0-9 &,\/-]*[A-Z0-9])?$/.test(unit) || unknown.test(unit) || (qualifier && !/^(?:[A-Z]+|#)$/.test(qualifier))) unit = ''
  // A building, garage or floor is not an apartment: keep the word ("BLDG 20").
  if (unit && qualifier && !/^(?:APT|UNIT|STE|SUITES?|#)$/.test(qualifier)) {
    unit = qualifier + ' ' + unit
    unitFrom.add(from.qualifier)
  }
  // The schema has no street type for an arch.
  const arch = suffix === 'ARCH'
  if (arch) {
    name += ' ' + suffix
    suffix = ''
  }
  suffix =
    { STREET: 'ST', AVENUE: 'AVE', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', TRAIL: 'TRL', TRC: 'TRCE',
      PLAZA: 'PLZ', ALLEY: 'ALY', PKW: 'PKWY', BOULEVARD: 'BLVD' }[suffix] ?? suffix
  const sources = {
    city_name: ['City'],
    postal_code: ['PostalCode'],
    plus_four_postal_code: ['PostalCode'],
    street_number: ['AddressLine1'],
    street_name: [from.name, ...(arch ? [from.suffix] : [])],
    street_pre_directional_text: [pre ? 'PreDirection' : 'AddressLine1'],
    street_post_directional_text: ['PostDirection'],
    street_suffix_type: [from.suffix],
    unit_identifier: [...unitFrom],
  }
  return [{
    country_code: 'US',
    state_code: 'SC',
    county_name: 'Richland',
    city_name: city || null,
    postal_code: zip.slice(0, 5) || null,
    plus_four_postal_code: zip.slice(6) || null,
    street_number: number || null,
    street_name: named ? name : null,
    street_pre_directional_text: (named && dir.test(pre) && (pre || side)) || null,
    street_post_directional_text: (named && dir.test(post) && post) || null,
    street_suffix_type: named && /^[A-Z]+$/.test(suffix) ? suffix[0] + suffix.slice(1).toLowerCase() : null,
    unit_identifier: unit || null,
    route_number: null,
  }, sources]
}

function date(text) {
  if (text == null) return null
  if (
    typeof text !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text) ||
    !Number.isFinite(Date.parse(text + 'Z')) ||
    new Date(text + 'Z').toISOString().slice(0, 10) !== text.slice(0, 10)
  )
    return null
  return text.slice(0, 10)
}

function workType(description) {
  for (const [pattern, type] of [
    [/\bELECTRICAL\b/, 'Electrical'],
    [/\b(MECHANICAL|HVAC)\b/, 'MechanicalHVAC'],
    [/\bPLUMBING\b/, 'Plumbing'],
    [/\bGAS\b/, 'GasInstallation'],
    [/\bROOFING\b/, 'Roofing'],
    [/\bFENCE\b/, 'Fencing'],
    [/\bDEMOLITION\b/, 'Demolition'],
    [/\bSOLAR\b/, 'Solar'],
    [/\bADDITION\b/, 'BuildingAddition'],
    [/\bRESIDENTIAL (NEW|RENOVATION|BUILDING)\b/, 'ResidentialConstruction'],
    [/\bCOMMERCIAL (NEW|RENOVATION|BUILDING)\b/, 'CommercialConstruction'],
  ])
    if (pattern.test(description)) return type
  return null
}

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const [capture] = input.captures.captures
  if (input.captures.captures.length !== 1) throw invalidSourceRecord;
  const request = capture.request,
    query = request.json
  const { Success, Result: r } = JSON.parse(await readCapture(capture.name))
  const row = r?.EntityResults?.[0]
  if (
    !Success ||
    r?.TotalPages !== 1 ||
    r.TotalFound !== 1 ||
    r.PermitsFound !== 1 ||
    r.EntityResults?.length !== 1 ||
    row.ModuleName !== 2 ||
    request.method !== 'POST' ||
    request.headers?.tenantName !== 'ColumbiaSCProd' ||
    request.headers?.['Tyler-TenantUrl'] !== 'ColumbiaSCProd' ||
    request.url !==
      'https://cityofcolumbiasc-energovweb.tylerhost.net/apps/selfservice/api/energov/search/search' ||
    query?.SearchModule !== 1 ||
    query.FilterModule !== 2 ||
    query.ExactMatch !== true ||
    row.CaseNumber !== query.Keyword ||
    !/^[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(row.CaseNumber) ||
    row.CaseId !== input.captures.request_identifier ||
    capture.name !== 'permit-' + row.CaseId.toLowerCase() ||
    !/^R?\d{5}-\d{2}-\d{2}[A-Z]?$/.test(row.MainParcel) ||
    /^R?00000-00-00$/.test(row.MainParcel)
  )
    throw invalidSourceRecord;
  const [site, siteFrom] = address(row)
  const issued = date(row.IssueDate)
  const [applied, completed, closed] = [row.ApplyDate, row.CompleteDate, row.ClosedDate].map(date)
  const work = clean(row.CaseWorkclass)
  const improvement = {
    permit_number: row.CaseNumber,
    // Leave out a date that contradicts the issue date.
    application_received_date: !issued || applied <= issued ? applied : null,
    permit_issue_date: issued,
    // A permit final date does not establish an approved inspection.
    completion_date: !issued || completed >= issued ? completed : null,
    permit_close_date: !issued || closed >= issued ? closed : null,
    improvement_status:
      { Issued: 'Permitted', Completed: 'Completed', Cancelled: 'Cancelled', 'On Hold': 'OnHold' }[
        row.CaseStatus
      ] ?? null,
    improvement_type: workType(clean(row.CaseType)),
    contractor_type: /\b(ELECTRICAL|MECHANICAL|PLUMBING) SUBCONTRACTOR$/.test(clean(row.CaseType))
      ? 'Specialist'
      : null,
    improvement_action: /^NEW\b/.test(work)
      ? 'New'
      : ({
          'RENOVATION/ALTERATION': 'Alteration',
          ADDITION: 'Addition',
          REPAIR: 'Repair',
          REPLACEMENT: 'Replacement',
        }[work] ?? null),
  }
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  // Record which permit row key fed each written field. A mapped field missing from its output fails the transform.
  const from = (keys, entity, value, ...fields) => {
    for (const field of fields)
      if (value[field] != null)
        for (const key of [].concat(keys)) map(capture.name, ['Result', 'EntityResults', 0, ...[].concat(key)], { entity, field })
  }
  for (const [field, keys] of Object.entries(siteFrom))
    from(keys.map((key) => ['Address', key]), 'normalized_address', site, field)
  from('CaseNumber', 'property_improvement', improvement, 'permit_number')
  from('ApplyDate', 'property_improvement', improvement, 'application_received_date')
  from('IssueDate', 'property_improvement', improvement, 'permit_issue_date')
  from('CompleteDate', 'property_improvement', improvement, 'completion_date')
  from('ClosedDate', 'property_improvement', improvement, 'permit_close_date')
  from('CaseStatus', 'property_improvement', improvement, 'improvement_status')
  from('CaseType', 'property_improvement', improvement, 'improvement_type', 'contractor_type')
  from('CaseWorkclass', 'property_improvement', improvement, 'improvement_action')
  const src = 'source_http_request'
  await writeJson(src, request)
  await link('source_http_request_has_source_document', src, input.capture_documents[capture.name])
  const parcel_identifier = 'R' + row.MainParcel.replace(/^R/, '')
  for (const [key, value] of Object.entries({
    parcel: { parcel_identifier },
    property: { parcel_identifier, property_type: 'LandParcel', property_legal_description_text: null },
    normalized_address: site,
    property_improvement: improvement,
    file: { name: 'City of Columbia permit record ' + row.CaseNumber, original_url: request.url },
  })) {
    await writeJson(key, value)
    await link(key + '_has_source_http_request', key, src)
  }
  from('MainParcel', 'parcel', { parcel_identifier }, 'parcel_identifier')
  from('MainParcel', 'property', { parcel_identifier }, 'parcel_identifier')
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  await link('property_has_property_improvement', 'property', 'property_improvement')
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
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
