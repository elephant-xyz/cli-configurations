const root = 'https://css.forsythco.com/EnerGov_Prod/SelfService/api/energov/'
const tenant = {
  tenantId: '1',
  tenantName: 'ForsythCountyGAProd',
  'Tyler-TenantUrl': 'ForsythCountyGAProd',
  'Tyler-Tenant-Culture': 'en-US',
}
const guid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (s) => clean(s).toUpperCase()
// The permit key that supplied each field of a value built here, keyed by the returned object.
const keysOf = new WeakMap()
const title = (s) => s.toLowerCase().replace(/(^|[-' ])[a-z]/g, (v) => v.toUpperCase())
// EnerGov detail uses UTC. Forsyth observes US Eastern time.
function localDay(value) {
  if (!value) return null
  const t = Date.parse(value)
  const y = +value.slice(0, 4)
  if (!Number.isFinite(t) || !/Z$/.test(value) || y < 2007) throw Error('Unsupported permit timestamp')
  const sunday = (m, d, h) => Date.UTC(y, m, d + ((7 - new Date(Date.UTC(y, m, d)).getUTCDay()) % 7), h)
  const hours = t >= sunday(2, 8, 7) && t < sunday(10, 1, 6) ? 4 : 5
  return new Date(t - hours * 3600000).toISOString().slice(0, 10)
}
// The old system called the address of the work "Billing". Its numbers have no dashes.
// In the new system, since June 2020, people choose the type: it can be a real billing address.
const oldBilling = (r) =>
  upper(r.MainAddressInfo.AddressType) === 'BILLING' &&
  /^[A-Z]*\d+$/.test(r.PermitNumber) &&
  r.IssueDate < '2020-06' &&
  clean(r.MainParcelNumber)
function address(r) {
  const a = r.MainAddressInfo
  const norm = (s) => upper(s).replace(/,/g, '').replace(/\s+/g, ' ')
  // The printed address labels the unit. The address fields do not.
  const labelled = / UNIT\/SUITE: /.test(upper(r.MainAddress))
  const printed = norm(upper(r.MainAddress).replace(/ UNIT\/SUITE: /, ' '))
  if (
    !a ||
    a.AddressProtected ||
    (upper(a.AddressType) !== 'LOCATION' && !oldBilling(r)) ||
    a.POBox ||
    a.RuralRoute ||
    clean(a.AddressLine3) ||
    !/^([1-9]\d*[A-Z]?)$/.test(upper(a.AddressLine1)) ||
    !/[A-Z]/.test(upper(a.AddressLine2)) ||
    !clean(a.City) ||
    /\b(?:UNK|NULL|NONE|UNKNOWN|TBD|UNINCORPORATED|UNASSIGNED)\b/.test(upper(a.City)) ||
    upper(a.State) !== 'GA' ||
    !/^(?:(?!00000)\d{5}(?:-\d{4})?)?$/.test(clean(a.PostalCode)) ||
    /\b(UNKNOWN|VACANT|UNASSIGNED|NONE|NULL|N\/A|UNNAMED|TBD|NO ADDRESS|NOT ASSIGNED|UNAVAILABLE)\b/.test(
      upper(r.MainAddress),
    )
  )
    throw invalidSourceRecord;
  const line = [
    a.AddressLine1,
    a.PreDirection,
    a.AddressLine2,
    a.StreetType,
    a.PostDirection,
    a.UnitOrSuite,
    a.City,
    a.State,
    a.PostalCode,
  ].join(' ')
  if (printed !== norm(line)) throw Error('Conflicting street, unit or locality')
  // Newer records place the suffix and the directions inside AddressLine2.
  const words = upper(a.AddressLine2).split(' ')
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const post = upper(a.PostDirection) || (words.length > 1 && direction.test(words.at(-1)) ? words.pop() : null)
  const pre = upper(a.PreDirection) || (words.length > 1 && direction.test(words[0]) ? words.shift() : null)
  let suffix = title(clean(a.StreetType)) || null
  if (
    !suffix &&
    words.length > 1 &&
    /^(ST|AVE|BLVD|CIR|CT|DR|LN|PKWY|PL|RD|TER|TRL|WAY|HWY|LOOP|PATH|PASS|WALK|CV|TRCE|GRV|PT|RUN|XING|RDG|GLN|MTN)$/.test(
      words.at(-1),
    )
  )
    suffix = title(words.pop())
  if (/\b(?:APT|STE|SUITE|UNIT)\b|#/.test(words.join(' '))) throw invalidSourceRecord;
  const [postal_code, plus] = clean(a.PostalCode).split('-')
  const unit = upper(a.UnitOrSuite)
  const site = {
    street_number: upper(a.AddressLine1),
    street_name: words.join(' '),
    street_suffix_type: suffix,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    city_name: upper(a.City).replace(oldBilling(r) ? /,? GA$/ : /, GA$/, ''),
    state_code: upper(a.State),
    postal_code: postal_code || null,
    plus_four_postal_code: plus || null,
    // Without the label the unit keeps the form these records always had.
    unit_identifier: (labelled ? unit.replace(/^(?:SUITE|STE|UNIT|APT)\b[ .:#-]*(?=\S)/, '') : unit) || null,
    route_number: null,
    county_name: 'Forsyth',
    country_code: 'US',
  }
  keysOf.set(site, {
    street_number: 'AddressLine1',
    street_name: 'AddressLine2',
    street_suffix_type: clean(a.StreetType) ? 'StreetType' : 'AddressLine2',
    street_pre_directional_text: upper(a.PreDirection) ? 'PreDirection' : 'AddressLine2',
    street_post_directional_text: upper(a.PostDirection) ? 'PostDirection' : 'AddressLine2',
    city_name: 'City',
    state_code: 'State',
    postal_code: 'PostalCode',
    plus_four_postal_code: 'PostalCode',
    unit_identifier: 'UnitOrSuite',
  })
  return site
}
function classification(r) {
  const type = upper(r.PermitType),
    desc = upper(r.Description),
    work = upper(r.WorkClassName)
  const improvement_type = /\b(PV PANELS|SOLAR PANELS|PHOTOVOLTAIC)\b/.test(desc)
    ? 'Solar'
    : work === 'ADDITION'
      ? 'BuildingAddition'
      : /\bELECTRICAL\b/.test(type)
        ? 'Electrical'
        : /\bMECHANICAL\b/.test(type)
          ? 'MechanicalHVAC'
          : /\bPLUMBING\b/.test(type)
            ? 'Plumbing'
            : /BUILDING \(COMMERCIAL\)/.test(type)
              ? 'CommercialConstruction'
              : /BUILDING \(RESIDENTIAL\)/.test(type)
                ? 'ResidentialConstruction'
                : /^GRADING\b/.test(type)
                  ? 'SiteDevelopment'
                  : null // Such as a sign permit. The lexicon has no value for it.
  const improvement_action = /\b(?:REPLACE|REPLACEMENT|CHANGE OUT)\b/.test(desc)
    ? 'Replacement'
    : /RENOVATION|ALTERATION/.test(work) || /\bUPGRADE\b/.test(desc)
      ? 'Alteration'
      : /\bADDITIONAL\b/.test(desc) || /\bADDITION\b/.test(work)
        ? 'Addition'
        : /^NEW /.test(work)
          ? 'New'
          : null
  const result = { improvement_type, improvement_action }
  keysOf.set(result, {
    improvement_type: /\b(PV PANELS|SOLAR PANELS|PHOTOVOLTAIC)\b/.test(desc)
      ? 'Description'
      : work === 'ADDITION'
        ? 'WorkClassName'
        : 'PermitType',
    improvement_action: /\b(?:REPLACE|REPLACEMENT|CHANGE OUT)\b/.test(desc)
      ? 'Description'
      : /RENOVATION|ALTERATION/.test(work)
        ? 'WorkClassName'
        : /\bUPGRADE\b/.test(desc) || /\bADDITIONAL\b/.test(desc)
          ? 'Description'
          : 'WorkClassName',
  })
  return result
}
function hasInspection(row) {
  return Boolean(
    row.InspectionId ||
      row.InspectionNumber ||
      row.RequestedDate ||
      row.ScheduledStartDate ||
      row.ActualDate,
  )
}
async function mapPreparedRecord({ input, map, readCapture, writeJson, writeRelationship }) {
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  async function emit(type, name, value, source = 'permit') {
    await writeJson(name, value)
    await link(type + '_has_source_http_request', name, 'source_http_request_' + source)
  }
  // Record which key of a capture's Result supplied each written field. Call it only for written fields.
  const from = (capture, path, entity, ...names) => {
    for (const field of names) map(capture, ['Result', ...path], { entity, field })
  }
  // Map each written field of value to the permit key that keysOf names for it.
  const fromKeys = (value, entity, prefix = []) => {
    for (const [field, key] of Object.entries(keysOf.get(value)))
      if (value[field] != null) from('permit', [...prefix, key], entity, field)
  }
  const data = {}
  let id
  for (const [name, route] of [
    ['permit', 'permits/permitdetail'],
    ['inspections', 'entity/inspections/search/search'],
  ]) {
    const request = input.captures.captures.find((c) => c.name === name)?.request
    const payload = JSON.parse(await readCapture(name))
    const key = request?.json?.EntityId
    if (
      request?.url !== root + route ||
      request.method !== 'POST' ||
      request.json.ModuleId !== 1 ||
      !guid.test(key) ||
      (id && id !== key)
    )
      throw invalidSourceRecord;
    id = key
    if (
      !payload.Success &&
      !(name !== 'permit' && payload.StatusCode === 204 && payload.Result === null)
    )
      throw invalidSourceRecord;
    data[name] = payload.Result ?? []
    if (
      name === 'inspections' &&
      (!Array.isArray(data[name]) ||
        // EnerGov includes empty workflow options alongside inspection records.
        data[name].filter(hasInspection).length !== (payload.TotalFound ?? 0) ||
        data[name].some((row) => row.ModuleId !== 1 || row.EntityId?.toLowerCase() !== id.toLowerCase()))
    )
      throw Error('Incomplete or conflicting ' + name)
    // CLI 2.7 omits public tenant routing headers from the manifest. Replay requires them.
    const source = 'source_http_request_' + name
    await writeJson(source, { ...request, headers: { ...request.headers, ...tenant } })
    const doc = input.capture_documents?.[name]
    if (doc) await link('source_http_request_has_source_document', source, doc)
  }
  const { permit: r, inspections } = data
  if (
    r.PermitId?.toLowerCase() !== id.toLowerCase() ||
    !r.Issued ||
    !/^[-A-Z0-9.]+$/i.test(r.PermitNumber || '') ||
    !r.IssueDate
  )
    throw invalidSourceRecord;
  if (input.captures.captures.length !== 2) throw invalidSourceRecord;
  if (upper(r.PermitType) === 'FILM PERMIT') throw notAnImprovement
  const site = address(r)
  const pin = r.MainParcelNumber?.trim()
  if (
    pin &&
    (!/^[A-Z0-9]{3,5} [A-Z0-9]{3,6}$/.test(clean(pin)) ||
      (r.MainAddressInfo.ParcelNumber && clean(r.MainAddressInfo.ParcelNumber) !== clean(pin)))
  )
    throw invalidSourceRecord;
  const issued = localDay(r.IssueDate)
  const applied = localDay(r.ApplyDate)
  const closed = localDay(r.FinalizeDate)
  const improvement = 'property_improvement'
  const status =
    {
      COMPLETE: 'Completed',
      COMPLETED: 'Completed',
      ISSUED: 'Permitted',
      'CERTIFICATE ISSUED': 'Permitted',
      CANCELLED: 'Cancelled',
      'ON HOLD': 'OnHold',
    }[upper(r.PermitStatus)] || null
  const classes = classification(r)
  const work = {
    permit_number: r.PermitNumber,
    permit_issue_date: issued,
    ...(applied && applied <= issued ? { application_received_date: applied } : {}),
    ...(closed && closed >= issued ? { permit_close_date: closed } : {}),
    ...classes,
    improvement_status: status,
    contractor_type: null,
    completion_date: null,
  }
  await emit(improvement, improvement, work)
  from('permit', ['PermitNumber'], improvement, 'permit_number')
  from('permit', ['IssueDate'], improvement, 'permit_issue_date')
  if (work.application_received_date) from('permit', ['ApplyDate'], improvement, 'application_received_date')
  if (work.permit_close_date) from('permit', ['FinalizeDate'], improvement, 'permit_close_date')
  fromKeys(classes, improvement)
  if (status) from('permit', ['PermitStatus'], improvement, 'improvement_status')
  await emit('normalized_address', 'normalized_address', site)
  fromKeys(site, 'normalized_address', ['MainAddressInfo'])
  await link('property_improvement_has_address', improvement, 'normalized_address')
  if (pin) {
    await emit('parcel', 'parcel', { parcel_identifier: pin })
    from('permit', ['MainParcelNumber'], 'parcel', 'parcel_identifier')
    await link('parcel_has_property_improvement', 'parcel', improvement)
    await emit('property', 'property', {
      parcel_identifier: pin,
      property_type: 'LandParcel',
      property_legal_description_text: null,
    })
    from('permit', ['MainParcelNumber'], 'property', 'parcel_identifier')
    await link('property_has_property_improvement', 'property', improvement)
  }
  await emit('file', 'file', {
    name: r.PermitNumber + ' ' + r.PermitType,
    original_url: 'https://css.forsythco.com/EnerGov_Prod/SelfService#/permit/' + r.PermitId,
  })
  await link('property_improvement_has_file', improvement, 'file')
  for (const [i, row] of inspections.entries()) {
    if (!hasInspection(row)) continue
    if (row.EntityNumber !== r.PermitNumber || upper(row.Address) !== upper(r.MainAddress))
      throw invalidSourceRecord;
    const name = 'inspection_' + i
    const item = { permit_number: r.PermitNumber }
    if (row.InspectionNumber) item.inspection_number = row.InspectionNumber
    if (row.RequestedDate) item.requested_date = localDay(row.RequestedDate)
    if (row.ScheduledStartDate) item.scheduled_date = localDay(row.ScheduledStartDate)
    if (row.ActualDate && row.IsCompletedFlag) item.completed_date = localDay(row.ActualDate)
    if (
      ['Passed', 'Failed', 'Scheduled', 'Cancelled', 'Pending', 'In Progress'].includes(
        row.InspectionStatus,
      )
    )
      item.inspection_status = row.InspectionStatus
    if (Object.keys(item).length === 1) throw Error('Unsupported inspection')
    await emit('inspection', name, item, 'inspections')
    // The permit number is the row's own EntityNumber, checked equal above.
    from('inspections', [i, 'EntityNumber'], name, 'permit_number')
    for (const [field, key] of [['inspection_number', 'InspectionNumber'], ['requested_date', 'RequestedDate'],
      ['scheduled_date', 'ScheduledStartDate'], ['completed_date', 'ActualDate'], ['inspection_status', 'InspectionStatus']])
      if (item[field]) from('inspections', [i, key], name, field)
    await link('property_improvement_has_inspection', improvement, name)
  }
}

const invalidSourceRecord = Symbol("invalidSourceRecord")
const notAnImprovement = Symbol('notAnImprovement')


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
    if (error === notAnImprovement) return context.skip('NOT_AN_IMPROVEMENT')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
