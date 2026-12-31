const root = 'https://claytoncountyga-energovweb.tylerhost.net/apps/selfservice/api/energov/'
const tenant = {
  tenantId: '1',
  tenantName: 'Clayton County Community Development',
  'Tyler-TenantUrl': 'home',
  'Tyler-Tenant-Culture': 'en-US',
}
const guid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (s) => clean(s).toUpperCase()
const title = (s) => s.toLowerCase().replace(/(^|[-' ])[a-z]/g, (v) => v.toUpperCase())
// EnerGov detail uses UTC. Clayton observes US Eastern time.
function localDay(value) {
  if (!value) return null
  const t = Date.parse(value)
  const y = +value.slice(0, 4)
  if (!Number.isFinite(t) || !/Z$/.test(value) || y < 2007) throw Error('Unsupported permit timestamp')
  const sunday = (m, d, h) => Date.UTC(y, m, d + ((7 - new Date(Date.UTC(y, m, d)).getUTCDay()) % 7), h)
  const hours = t >= sunday(2, 8, 7) && t < sunday(10, 1, 6) ? 4 : 5
  return new Date(t - hours * 3600000).toISOString().slice(0, 10)
}
// Lexicon street types. Others, such as TURN, belong to the name.
const suffixes = new Set('Aly Anx Arc Ave Bch Bg Bgs Blf Blfs Blvd Bnd Br Brg Brk Brks Btm Byp Byu Cir Cirs Clb Clf Clfs Cmn Cmns Cor Cors Cp Cpe Cres Crk Crse Crst Cswy Ct Ctr Ctrs Cts Curv Cv Cvs Cyn Dl Dm Dr Drs Dv Est Ests Expy Ext Exts Fall Fld Flds Fls Flt Flts Frd Frds Frg Frgs Frk Frks Frst Fry Ft Fwy Gdn Gdns Gln Glns Grn Grns Grv Grvs Gtwy Hbr Hbrs Hl Hls Holw Hts Hvn Hwy Inlt Is Isle Iss Jct Jcts Knl Knls Ky Kys Land Lck Lcks Ldg Lf Lgt Lgts Lk Lks Ln Lndg Loop Mall Mdw Mdws Mews Ml Mls Mnr Mnrs Msn Mt Mtn Mtns Mtwy Nck Opas Orch Oval Park Pass Path Pike Pkwy Pl Pln Plns Plz Pne Pnes Pr Prt Prts Psge Pt Pts Radl Ramp Rd Rdg Rdgs Rds Riv Rnch Row Rpd Rpds Rst Rte Rue Run Shl Shls Shr Shrs Skwy Smt Spg Spgs Spur Sq Sqs St Sta Stra Strm Sts Ter Tpke Trak Trce Trfy Trl Trlr Trwy Tunl Un Uns Upas Via Vis Vl Vlg Vlgs Vly Vlys Vw Vws Walk Wall Way Ways Wl Wls Xing Xrd Xrds'.split(' '))
const longForms = {
  STREET: 'St', ROAD: 'Rd', PLACE: 'Pl', DRIVE: 'Dr', TRACE: 'Trce', CIRCLE: 'Cir', AVENUE: 'Ave', COURT: 'Ct',
  LANE: 'Ln', BOULEVARD: 'Blvd', TRAIL: 'Trl', PARKWAY: 'Pkwy', HIGHWAY: 'Hwy', TERRACE: 'Ter',
}
const streetTypeOf = (word) => longForms[word] ?? (suffixes.has(title(word)) ? title(word) : null)
const directions = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', 'NORTH EAST': 'NE', 'NORTH WEST': 'NW', 'SOUTH EAST': 'SE', 'SOUTH WEST': 'SW' }
// A unit at the end of a street line. SHELTER RD is a street: a street type is no unit.
function unitOf(street) {
  const unit = / (?:(APT|STE|SUITE|UNIT|BLDG|BUILDING|LOT|SHELTER|UTIL)\.? (?:# ?)?|# ?)([^ #]+)$/.exec(street)
  return unit && !(unit[1] && streetTypeOf(unit[2])) ? unit : null
}
// Permits from before 2021 have the whole street line in the first field.
// Their other fields are empty or repeat a part of that line.
function separate(a) {
  const line = upper(a.AddressLine1)
  const parts = /^(0|[1-9]\d*[A-Z]?) (.+)$/.exec(line)
  if (!parts || !['', line].includes(upper(a.AddressLine2))) return a
  let street = parts[2].replace(/\b([A-Z]+) OR \1S\b/, '$1')
  let unit = upper(a.UnitOrSuite)
  const named = unitOf(street)
  if (named) {
    if (unit && unit.replace(/^# ?/, '') !== named[2]) throw invalidSourceRecord
    street = street.slice(0, named.index)
    unit = [named[1], named[2]].filter(Boolean).join(' ')
  }
  const building = /^BLDG \S+$/.exec(upper(a.AddressLine3))?.[0]
  // Two units or buildings in one address, or a unit that already has a label: do not guess.
  if (street.includes('#') || unitOf(street) || (building && (named || /[ #]/.test(unit))))
    throw invalidSourceRecord
  if (clean(a.StreetType) && upper(a.StreetType) !== named?.[1]) throw invalidSourceRecord
  const pre = upper(a.PreDirection)
  let post = upper(a.PostDirection)
  if ((pre && !street.startsWith(pre + ' ')) || (post && !street.endsWith(' ' + post))) throw invalidSourceRecord
  const words = street.slice(pre && pre.length + 1, post ? -post.length - 1 : undefined).split(' ')
  if (words.length === 1 && /^[NS]?[EW]?$/.test(words[0])) throw invalidSourceRecord
  if (!post && words.length > 2 && /^[NS]?[EW]$|^[NS]$/.test(words.at(-1)) && (streetTypeOf(words.at(-2)) || /^\d+$/.test(words.at(-2))))
    post = words.pop()
  return {
    ...a,
    AddressLine1: parts[1],
    PreDirection: directions[pre] ?? pre,
    StreetType: words.length > 1 && streetTypeOf(words.at(-1)) ? words.pop() : '',
    AddressLine2: words.join(' '),
    PostDirection: directions[post] ?? post,
    UnitOrSuite: building ? building + (unit && ' UNIT ' + unit) : unit,
    AddressLine3: building ? '' : a.AddressLine3,
  }
}
function address(r) {
  const printed = r.MainAddressInfo
  const a = printed && separate(printed)
  const norm = (s) => upper(s).replace(/,/g, '').replace(/\s+/g, ' ')
  if (
    !a ||
    a.AddressProtected !== false ||
    a.IsDeleted ||
    a.GeneralDelivery ||
    upper(a.AddressType) !== 'PROPERTY LOCATION' ||
    a.POBox ||
    a.RuralRoute ||
    clean(a.AddressLine3) ||
    // Work on a road without a site is filed under the number 0.
    !(/^[1-9]\d*[A-Z]?$/.test(upper(a.AddressLine1)) || (clean(a.AddressLine1) === '0' && clean(a.StreetType))) ||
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
    printed.AddressLine1,
    printed.PreDirection,
    printed.AddressLine2,
    printed.StreetType,
    printed.PostDirection,
    printed.UnitOrSuite,
    printed.AddressLine3,
    printed.City,
    printed.State,
    printed.PostalCode,
  ].join(' ')
  // The printed address labels the unit. The address fields do not.
  if (norm(upper(r.MainAddress).replace(/ UNIT\/SUITE: /, ' ')) !== norm(line)) throw invalidSourceRecord
  const [postal_code, plus] = clean(a.PostalCode).split('-')
  const streetType = upper(a.StreetType).replace(/\./g, '')
  const type = longForms[streetType] ?? title(streetType)
  const words = upper(a.AddressLine2).split(' ')
  const pre = upper(a.PreDirection).replace(/\./g, '') || (words.length > 1 && /^(?:N|S|E|W|NE|NW|SE|SW)\.?$/.test(words[0]) ? words.shift().replace('.', '') : null)
  if (type && !suffixes.has(type)) words.push(upper(type))
  return {
    street_number: upper(a.AddressLine1).replace(/^0$/, '') || null,
    street_name: words.join(' '),
    street_suffix_type: suffixes.has(type) ? type : null,
    street_pre_directional_text: pre,
    street_post_directional_text: upper(a.PostDirection).replace(/\./g, '') || null,
    city_name: upper(a.City),
    state_code: upper(a.State),
    postal_code: postal_code || null,
    plus_four_postal_code: plus || null,
    unit_identifier: upper(a.UnitOrSuite).replace(/^(?:(?:SUITE|STE|UNIT|APT)\b[ .:#-]*|#\s*)(?=\S)/, '') || null,
    route_number: null,
    county_name: 'Clayton',
    country_code: 'US',
  }
}
function classification(r) {
  const type = upper(r.PermitType),
    desc = upper(r.Description),
    work = upper(r.WorkClassName)
  const improvement_type = /\b(PV PANELS|SOLAR PANELS|PHOTOVOLTAIC)\b/.test(desc)
    ? 'Solar'
    : /^ELECTRICAL/.test(type)
      ? 'Electrical'
      : /^MECHANICAL/.test(type)
        ? 'MechanicalHVAC'
        : /^PLUMBING/.test(type)
          ? 'Plumbing'
          : /COMMERCIAL BUILDING/.test(type)
            ? 'CommercialConstruction'
            : /RESIDENTIAL BUILDING|APARTMENT BUILDING/.test(type)
              ? 'ResidentialConstruction'
              : null
  const improvement_action = /\bREPLACEMENT\b/.test(desc)
    ? 'Replacement'
    : /RENOVATION|ALTERATION/.test(work) || /\bUPGRADE\b/.test(desc)
      ? 'Alteration'
      : /\bADDITIONAL\b/.test(desc) || /\bADDITION\b/.test(work)
        ? 'Addition'
        : /^NEW /.test(work)
          ? 'New'
          : null
  return { improvement_type, improvement_action }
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
// Detail keys that supplied each address field, for map(). Old permits hold the street line in AddressLine1.
function addressKeys(printed, site) {
  const split = separate(printed) !== printed
  const has = (k) => Boolean(clean(printed[k]))
  const keys = split
    ? {
        street_number: ['AddressLine1'],
        street_name: ['AddressLine1'],
        street_suffix_type: ['AddressLine1'],
        street_pre_directional_text: ['AddressLine1', ...(has('PreDirection') ? ['PreDirection'] : [])],
        street_post_directional_text: ['AddressLine1', ...(has('PostDirection') ? ['PostDirection'] : [])],
        unit_identifier: ['AddressLine1', 'StreetType', 'UnitOrSuite', 'AddressLine3'].filter(
          (k) => k === 'AddressLine1' || has(k),
        ),
      }
    : {
        street_number: ['AddressLine1'],
        street_name: ['AddressLine2', ...(has('StreetType') && !site.street_suffix_type ? ['StreetType'] : [])],
        street_suffix_type: ['StreetType'],
        street_pre_directional_text: [has('PreDirection') ? 'PreDirection' : 'AddressLine2'],
        street_post_directional_text: ['PostDirection'],
        unit_identifier: ['UnitOrSuite'],
      }
  Object.assign(keys, {
    city_name: ['City'],
    state_code: ['State'],
    postal_code: ['PostalCode'],
    plus_four_postal_code: ['PostalCode'],
  })
  return Object.entries(keys).filter(([field]) => site[field] != null)
}
async function mapPreparedRecord({ input, map, readCapture, writeJson, writeRelationship }) {
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  async function emit(type, name, value, source = 'permit') {
    await writeJson(name, value)
    await link(type + '_has_source_http_request', name, 'source_http_request_' + source)
  }
  const data = {}
  let id
  for (const [name, route] of [
    ['permit', 'permits/permitdetail'],
    ['fees', 'entity/fees/search/summary'],
    ['contacts', 'entity/contacts/search/search'],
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
      ['contacts', 'inspections'].includes(name) &&
      (!Array.isArray(data[name]) ||
        // EnerGov includes empty workflow options alongside inspection records.
        (name === 'contacts' ? data[name].length : data[name].filter(hasInspection).length) !==
          (payload.TotalFound ?? 0) ||
        data[name].some((row) => row.ModuleId !== 1 || row.EntityId?.toLowerCase() !== id.toLowerCase()))
    )
      throw Error('Incomplete or conflicting ' + name)
    // CLI 2.7 omits public tenant routing headers from the manifest. Replay requires them.
    const source = 'source_http_request_' + name
    await writeJson(source, { ...request, headers: { ...request.headers, ...tenant } })
    const doc = input.capture_documents?.[name]
    if (doc) await link('source_http_request_has_source_document', source, doc)
  }
  const { permit: r, contacts, inspections } = data
  // Record which capture key fed each written field. Call it only for written fields: a mapped field missing
  // from its output fails the transform.
  const from = (capture, path, entity, ...fields) => {
    for (const field of fields) map(capture, ['Result', ...[path].flat()], { entity, field })
  }
  if (
    r.PermitId?.toLowerCase() !== id.toLowerCase() ||
    r.Issued !== true ||
    !/^[-A-Z0-9.]+$/i.test(r.PermitNumber || '') ||
    !r.IssueDate
  )
    throw invalidSourceRecord;
  if (input.captures.captures.length !== 4) throw invalidSourceRecord;
  const { TotalFee, TotalPaidFee, TotalUnpaidFee } = data.fees
  // EnerGov can return a binary rounding tail such as 4351.049999999999.
  // Reconcile in cents and reject genuine fractions of a cent.
  const cents = [TotalFee, TotalPaidFee, TotalUnpaidFee].map(value => {
    if (!Number.isFinite(value)) return null
    const scaled = value * 100
    const rounded = Math.round(scaled)
    return Number.isSafeInteger(rounded) && Math.abs(scaled - rounded) < 1e-6 ? rounded : null
  })
  if (cents.includes(null) || cents[0] < 0 || cents[0] !== cents[1] + cents[2])
    throw invalidSourceRecord
  const site = address(r)
  const pin = clean(r.MainParcelNumber)
  if (
    pin &&
    (!/^\d{5}[A-Z]? [A-Z0-9]{4,7}$/.test(pin) ||
      (r.MainAddressInfo.ParcelNumber && clean(r.MainAddressInfo.ParcelNumber) !== pin))
  )
    throw invalidSourceRecord;
  const issued = localDay(r.IssueDate)
  const applied = localDay(r.ApplyDate)
  const closed = localDay(r.FinalizeDate)
  const contractors = new Map()
  let trade = false
  for (const row of contacts) {
    if (!/\bcontractor$/i.test(clean(row.ContactTypeName)) || !clean(row.GlobalEntityName)) continue
    if (/^(HVAC|Electrical|Plumbing|Mechanical) Contractor$/i.test(clean(row.ContactTypeName)))
      trade = true
    const key = row.GlobalEntityId
    const old = contractors.get(key)
    if (
      !key ||
      (old && ['FirstName', 'LastName', 'GlobalEntityName'].some((k) => upper(old[k]) !== upper(row[k])))
    )
      throw invalidSourceRecord;
    contractors.set(key, row)
  }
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
  const facts = {
    permit_number: r.PermitNumber,
    fee: cents[0] / 100,
    permit_issue_date: issued,
    ...(applied && applied <= issued ? { application_received_date: applied } : {}),
    ...(closed && closed >= issued ? { permit_close_date: closed } : {}),
    ...classification(r),
    improvement_status: status,
    contractor_type: trade ? 'Specialist' : null,
    completion_date: null,
  }
  await emit(improvement, improvement, facts)
  from('permit', 'PermitNumber', improvement, 'permit_number')
  from('fees', 'TotalFee', improvement, 'fee')
  from('permit', 'IssueDate', improvement, 'permit_issue_date')
  if (facts.application_received_date) from('permit', 'ApplyDate', improvement, 'application_received_date')
  if (facts.permit_close_date) from('permit', 'FinalizeDate', improvement, 'permit_close_date')
  if (facts.improvement_type === 'Solar') from('permit', 'Description', improvement, 'improvement_type')
  else if (facts.improvement_type) from('permit', 'PermitType', improvement, 'improvement_type')
  // The action comes from the first test that matched, as in classification().
  if (facts.improvement_action) {
    const desc = upper(r.Description), work = upper(r.WorkClassName)
    const key = /\bREPLACEMENT\b/.test(desc) ? 'Description'
      : /RENOVATION|ALTERATION/.test(work) ? 'WorkClassName'
        : /\bUPGRADE\b/.test(desc) || /\bADDITIONAL\b/.test(desc) ? 'Description'
          : 'WorkClassName'
    from('permit', key, improvement, 'improvement_action')
  }
  if (status) from('permit', 'PermitStatus', improvement, 'improvement_status')
  if (trade)
    contacts.forEach((row, i) => {
      if (/^(HVAC|Electrical|Plumbing|Mechanical) Contractor$/i.test(clean(row.ContactTypeName)) &&
          clean(row.GlobalEntityName))
        from('contacts', [i, 'ContactTypeName'], improvement, 'contractor_type')
    })
  await link('property_improvement_has_source_http_request', improvement, 'source_http_request_fees')
  if (trade)
    await link(
      'property_improvement_has_source_http_request',
      improvement,
      'source_http_request_contacts',
    )
  await emit('normalized_address', 'normalized_address', site)
  for (const [field, keys] of addressKeys(r.MainAddressInfo, site))
    for (const key of keys) from('permit', ['MainAddressInfo', key], 'normalized_address', field)
  await link('property_improvement_has_address', improvement, 'normalized_address')
  if (pin) {
    await emit('parcel', 'parcel', { parcel_identifier: pin })
    from('permit', 'MainParcelNumber', 'parcel', 'parcel_identifier')
    await link('parcel_has_property_improvement', 'parcel', improvement)
    await emit('property', 'property', {
      parcel_identifier: pin,
      property_type: 'LandParcel',
      property_legal_description_text: null,
    })
    from('permit', 'MainParcelNumber', 'property', 'parcel_identifier')
    await link('property_has_property_improvement', 'property', improvement)
  }
  await emit('file', 'file', {
    name: r.PermitNumber + ' ' + r.PermitType,
    original_url:
      'https://claytoncountyga-energovweb.tylerhost.net/apps/selfservice#/permit/' + r.PermitId,
  })
  await link('property_improvement_has_file', improvement, 'file')
  for (const [i, row] of [...contractors.values()].entries()) {
    const company = 'company_' + i
    await emit(
      'company',
      company,
      { name: clean(row.GlobalEntityName), sunbiz_document_number: null },
      'contacts',
    )
    const at = contacts.indexOf(row)
    from('contacts', [at, 'GlobalEntityName'], company, 'name')
    await link('property_improvement_has_contractor', improvement, company)
    if ([row.FirstName, row.LastName].every((s) => /^[A-Za-z]+(?:[-'][A-Za-z]+)*$/.test(clean(s)))) {
      const person = 'person_' + i
      await emit(
        'person',
        person,
        {
          first_name: title(clean(row.FirstName)),
          last_name: title(clean(row.LastName)),
          middle_name: null,
          prefix_name: null,
          suffix_name: null,
          birth_date: null,
          us_citizenship_status: null,
          veteran_status: null,
        },
        'contacts',
      )
      from('contacts', [at, 'FirstName'], person, 'first_name')
      from('contacts', [at, 'LastName'], person, 'last_name')
      await link('contractor_has_person', company, person)
    }
  }
  for (const [i, row] of inspections.entries()) {
    if (row.EntityNumber !== r.PermitNumber || upper(row.Address) !== upper(r.MainAddress))
      throw invalidSourceRecord;
    // Empty workflow steps are inspection options, not inspection records.
    if (!hasInspection(row)) continue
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
    from('inspections', [i, 'EntityNumber'], name, 'permit_number')
    if (item.inspection_number) from('inspections', [i, 'InspectionNumber'], name, 'inspection_number')
    if (item.requested_date) from('inspections', [i, 'RequestedDate'], name, 'requested_date')
    if (item.scheduled_date) from('inspections', [i, 'ScheduledStartDate'], name, 'scheduled_date')
    if (item.completed_date) from('inspections', [i, 'ActualDate'], name, 'completed_date')
    if (item.inspection_status) from('inspections', [i, 'InspectionStatus'], name, 'inspection_status')
    await link('property_improvement_has_inspection', improvement, name)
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
  const mapped = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
      map: (...args) => { mapped.push(args) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
  for (const args of mapped) await context.map(...args)
}
