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
const units = 'APT|STE|SUITE|UNITS?|BLDG|BUILDING|LOT|SHELTER|UTIL'
const isUnitLabel = (word) => new RegExp(`^(?:${units})$`).test(word)
const shortDirection = (word) => (/^(?:[NS][EW]?|[EW])$/.test(word) ? word : directions[word])
// A street line without its unit. SHELTER RD is a street: a street type is no unit.
function cutUnit(street) {
  for (const cut of street.matchAll(new RegExp(` (?:(${units})\\.?(?= |$)|#) ?`, 'g'))) {
    const text = street.slice(cut.index + cut[0].length).replace(/^# ?/, '')
    if (!(cut[1] && streetTypeOf(text.split(' ')[0]))) return [street.slice(0, cut.index), cut[1] ?? '', text]
  }
  return [street, '', '']
}
// The other fields can repeat the street or finish it. A street that contradicts them is not known.
function joinStreet(street, name, type) {
  const plain = (s) => s.split(' ').map((word) => streetTypeOf(word) ?? word).join(' ')
  const other = clean(name + ' ' + type)
  if (!other || plain(' ' + street).endsWith(plain(' ' + other))) return street
  if (!street || plain(other).startsWith(plain(street) + ' ')) return other
  return !name && !street.split(' ').some(streetTypeOf) ? other && street + ' ' + type : ''
}
// Takes the direction at one end of the street. A field and a street that contradict each other give none.
function direction(words, at, printed, isDirection) {
  const inLine = words.length > 1 && isDirection ? shortDirection(words.at(at)) : undefined
  const field = shortDirection(printed) ?? printed
  if (!inLine) return field
  words.splice(at, 1)
  return field && field !== inLine ? '' : inLine
}
// Permits from before 2021 have the whole street line in the first field.
// Their other fields are empty or repeat a part of that line.
function separate(a) {
  const [, number = '', line] = /^(\d+(?:-?[A-Z]|-\d+)?(?: \d+\/\d+)?(?= |$))? ?(.*)$/.exec(upper(a.AddressLine1))
  const third = upper(a.AddressLine3)
  const field = upper(a.UnitOrSuite).replace(/^# ?/, '')
  if (!line) return { ...a, AddressLine1: number, UnitOrSuite: withBuilding(upper(a.UnitOrSuite), third) }
  let type = upper(a.StreetType).replace(/\./g, '')
  const typeLabel = isUnitLabel(type) ? type : ''
  if (typeLabel) type = ''
  // OFF after the street type is a remark: CITIZENS PKWY OFF.
  const remark = /^(.* ([A-Z]+)) OFF$/.exec(line)
  let [street, label, text] = cutUnit((remark && streetTypeOf(remark[2]) ? remark[1] : line).replace(/\b([A-Z]+) OR \1S\b/, '$1'))
  if (typeLabel && field && street.endsWith(' ' + field)) street = street.slice(0, -field.length - 1)
  let unit = clean((label || typeLabel) + ' ' + (text || field))
  if (!text && (!field || isUnitLabel(field.split(' ')[0]))) unit = field
  // Two different units: do not guess.
  if (text && field && ![text, clean(label + ' ' + text)].includes(field)) unit = ''
  const second = upper(a.AddressLine2)
  const name = [line, clean(number + ' ' + line)].includes(second) ? '' : second
  const words = street.split(' ')
  const pre = upper(a.PreDirection), post = upper(a.PostDirection)
  // Without the field, only a direction after a street type or a highway number is one.
  const pairs = post.includes(' ') && street.endsWith(' ' + post)
  if (pairs) words.splice(-2, 2, directions[post])
  const last = direction(words, -1, post, post || (words.length > 2 && (streetTypeOf(words.at(-2)) || /^\d+$/.test(words.at(-2))) && !directions[words.at(-1)]))
  const first = direction(words, 0, pre, pre)
  const known = joinStreet(words.join(' '), name, type)
  // A bare number after the street type, unlike one of a highway, does not say what it numbers.
  const parts = known.includes(',') ? [] : known.replace(/^(?!COUNTY |STATE )(.+ (?!HWY|HIGHWAY|RTE)([A-Z]+)) \d+$/, (all, rest, word) => (streetTypeOf(word) ? rest : all)).split(' ')
  return {
    ...a,
    AddressLine1: number,
    PreDirection: first,
    StreetType: parts.length > 1 && streetTypeOf(parts.at(-1)) ? parts.pop() : '',
    AddressLine2: parts.join(' '),
    PostDirection: last,
    UnitOrSuite: withBuilding(unit, third),
  }
}
// The third line can name the building or the unit. Other texts, such as SIGN, are no part of the address.
function withBuilding(unit, third) {
  if (!isUnitLabel(third.split(' ')[0]) || !/^\S+ \S+$/.test(third)) return unit
  if (!unit) return third
  const building = /^(?:BLDG|BUILDING) (\S+)/
  if (building.test(unit) && building.test(third)) return building.exec(unit)[1] === building.exec(third)[1] ? unit : ''
  return third.startsWith('BLDG ') && !/^(?:BLDG|BUILDING)\b/.test(unit) ? third + (/[ #]/.test(unit) ? ' ' : ' UNIT ') + unit : unit
}
const unknown = /\b(?:UNK|UNKNOWN|VACANT|UNASSIGNED|NONE|NULL|N\/A|UNNAMED|TBD|NO ADDRESS|NOT ASSIGNED|UNAVAILABLE|UNINCORPORATED|CONVERSION)\b/
// Of the site of the work, only the county is known when the permit gives a post office box, a place in
// another state or a protected address. A permit for a place "OUT OF COUNTY" has no address here: null.
const noSite = {
  street_number: null, street_name: null, street_suffix_type: null, street_pre_directional_text: null, street_post_directional_text: null,
  city_name: null, state_code: 'GA', postal_code: null, plus_four_postal_code: null, unit_identifier: null, route_number: null,
  county_name: 'Clayton', country_code: 'US',
}
function address(r) {
  const printed = r.MainAddressInfo
  const norm = (s) => upper(s).replace(/,/g, '').replace(/\s+/g, ' ')
  const state = upper(printed?.State)
  if (/^OUT OF COUNTY/.test(upper(printed?.City))) return null
  if (
    !printed ||
    printed.AddressProtected !== false ||
    printed.IsDeleted ||
    printed.GeneralDelivery ||
    upper(printed.AddressType) !== 'PROPERTY LOCATION' ||
    printed.POBox ||
    printed.RuralRoute ||
    /^P\W*O\b\W*(?:BOX\b|\d)/.test(upper(printed.AddressLine1)) ||
    (/^[A-Z]{2}$/.test(state) && state !== 'GA')
  )
    return noSite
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
  if (norm(upper(r.MainAddress).replace(/ UNIT\/SUITE: /, ' ')) !== norm(line)) return noSite
  const a = separate(printed)
  const [, postal_code, plus] = /^(?!00000)(\d{5})(?:-(\d{4}))?\W*$/.exec(clean(a.PostalCode)) ?? []
  const city = upper(a.City)
  const streetType = upper(a.StreetType).replace(/\./g, '')
  const type = longForms[streetType] ?? title(streetType)
  const words = upper(a.AddressLine2).split(' ')
  const pre = upper(a.PreDirection).replace(/\./g, '') || (words.length > 1 && /^(?:N|S|E|W|NE|NW|SE|SW)\.?$/.test(words[0]) ? words.shift().replace('.', '') : null)
  if (type && !suffixes.has(type)) words.push(upper(type))
  const name = clean(words.join(' '))
  // Digits are a street only with a street type, such as 85 CIRCLE.
  const known = name && !unknown.test(name) && (/[A-Z]/.test(name) || suffixes.has(type))
  return {
    street_number: upper(a.AddressLine1).replace(/^0+$/, '') || null,
    street_name: known ? name : null,
    street_suffix_type: known && suffixes.has(type) ? type : null,
    street_pre_directional_text: (known && pre) || null,
    street_post_directional_text: (known && upper(a.PostDirection).replace(/\./g, '')) || null,
    city_name: city && !unknown.test(city) ? city : null,
    state_code: 'GA',
    postal_code: postal_code ?? null,
    plus_four_postal_code: plus ?? null,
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
async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship }) {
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
  // Reconcile in cents. A fee with genuine fractions of a cent or that does not add up is not known.
  const cents = [TotalFee, TotalPaidFee, TotalUnpaidFee].map(value => {
    if (!Number.isFinite(value)) return null
    const scaled = value * 100
    const rounded = Math.round(scaled)
    return Number.isSafeInteger(rounded) && Math.abs(scaled - rounded) < 1e-6 ? rounded : null
  })
  const fee = cents.includes(null) || cents[0] < 0 || cents[0] !== cents[1] + cents[2] ? null : cents[0] / 100
  const site = address(r)
  // A number in another form, or one that the address contradicts, does not name a parcel.
  const printedPin = clean(r.MainParcelNumber), sitePin = clean(r.MainAddressInfo?.ParcelNumber)
  const pin = /^\d{5}[A-Z]? [A-Z0-9]{4,7}$/.test(printedPin) && (!sitePin || sitePin === printedPin) ? printedPin : null
  const issued = localDay(r.IssueDate)
  const applied = localDay(r.ApplyDate)
  const closed = localDay(r.FinalizeDate)
  const contractors = new Map(), unclear = new Set()
  let trade = false
  for (const row of contacts) {
    if (!/\bcontractor$/i.test(clean(row.ContactTypeName)) || !clean(row.GlobalEntityName)) continue
    if (/^(HVAC|Electrical|Plumbing|Mechanical) Contractor$/i.test(clean(row.ContactTypeName)))
      trade = true
    const key = row.GlobalEntityId
    const old = contractors.get(key)
    // Two names for one contractor: neither is known.
    if (old && ['FirstName', 'LastName', 'GlobalEntityName'].some((k) => upper(old[k]) !== upper(row[k]))) unclear.add(key)
    if (key) contractors.set(key, row)
  }
  for (const key of unclear) contractors.delete(key)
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
  await emit(improvement, improvement, {
    permit_number: r.PermitNumber,
    fee,
    permit_issue_date: issued,
    ...(applied && applied <= issued ? { application_received_date: applied } : {}),
    ...(closed && closed >= issued ? { permit_close_date: closed } : {}),
    ...classification(r),
    improvement_status: status,
    contractor_type: trade ? 'Specialist' : null,
    completion_date: null,
  })
  await link('property_improvement_has_source_http_request', improvement, 'source_http_request_fees')
  if (trade)
    await link(
      'property_improvement_has_source_http_request',
      improvement,
      'source_http_request_contacts',
    )
  if (site) {
    await emit('normalized_address', 'normalized_address', site)
    await link('property_improvement_has_address', improvement, 'normalized_address')
  }
  if (pin) {
    await emit('parcel', 'parcel', { parcel_identifier: pin })
    await link('parcel_has_property_improvement', 'parcel', improvement)
    await emit('property', 'property', {
      parcel_identifier: pin,
      property_type: 'LandParcel',
      property_legal_description_text: null,
    })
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
      await link('contractor_has_person', company, person)
    }
  }
  for (const [i, row] of inspections.entries()) {
    if (row.EntityNumber !== r.PermitNumber) throw invalidSourceRecord;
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
    if (Object.keys(item).length === 1) continue
    await emit('inspection', name, item, 'inspections')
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
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
