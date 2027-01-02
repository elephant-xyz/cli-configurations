const endpoint =
  'https://services3.arcgis.com/hPs600I3X0RTaaaq/arcgis/rest/services/Accela_Building_Permits/FeatureServer/0/query'
// The public view exposes Accela calendar dates as UTC midnight milliseconds.
function date(value) {
  if (!Number.isSafeInteger(value) || value % 86400000 !== 0 || value <= 0)
    throw Error('Missing or invalid permit date')
  return new Date(value).toISOString().slice(0, 10)
}
function identity(a) {
  if (
    !Number.isSafeInteger(a?.OBJECTID) ||
    a.OBJECTID < 1 ||
    typeof a.casenumber !== 'string' ||
    !/^[A-Z0-9-]+$/.test(a.casenumber)
  )
    throw Error('Invalid permit identifier')
  return {
    request_identifier: String(a.OBJECTID),
    permit_number: a.casenumber,
    issued: date(a.permitissued),
  }
}
// An expired or closed permit does not say what became of the work.
const statuses = {
  Finaled: 'Completed', Issued: 'Permitted', Void: 'Cancelled', Withdrawn: 'Cancelled',
  'On Hold': 'OnHold', Expired: null, 'Case Closed': null,
}
// Six digits or more are a range of numbers that lost its dash: 10001010 is 1000-1010.
function joined(line) {
  const number = /^\d{6,}/.exec(line)?.[0]
  if (!number) return null
  const half = number.length / 2
  const [first, last] = [number.slice(0, half), number.slice(half)]
  if (number.length % 2 || +first >= +last || (last - first) % 2)
    throw Error('Missing or ambiguous permit site')
  return [first, last]
}
function detail(data) {
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1)
    throw Error('Expected a single permit')
  const a = data.features[0].attributes
  const key = identity(a)
  const m = /^(.+) (ANAHEIM), CA(?: (92\d{3})(?:-(\d{4}))?)?$/.exec(
    a.address?.trim().toUpperCase().replace(/\s+/g, ' '),
  )
  if (!m) throw Error('Missing or ambiguous permit site')
  const range = joined(m[1])
  const address = street(m[1], m[2], m[3])
  if (range) {
    // 1/2 can belong to either end, and in 100110 SAMPLE AVE 104 the last number is no unit.
    const unit = +address.unit_identifier
    if (address.street_number !== range.join('') || (unit >= +range[0] && unit <= +range[1]))
      throw Error('Missing or ambiguous permit site')
    address.street_number = range.join('-')
  }
  address.plus_four_postal_code = m[4] ?? null
  if (typeof a.parcel !== 'string' || !/^\d{8}$/.test(a.parcel) || /^0+$/.test(a.parcel))
    throw Error('Missing or ambiguous permit parcel')
  if (!Object.hasOwn(statuses, a.casestatus)) throw Error('Unconfirmed issuance')
  let applied = a.applicationreceived == null ? null : date(a.applicationreceived)
  let final = a.permitfinalized == null ? null : date(a.permitfinalized)
  // The city leaves out most final dates. A date in the wrong order is no fact.
  if (applied > key.issued) applied = null
  if (final && final < key.issued) final = null
  return { a, key, address, applied, final }
}
function predicate(key) {
  return (
    'OBJECTID=' +
    key.request_identifier +
    " AND casenumber='" +
    key.permit_number +
    "' AND permitissued=DATE '" +
    key.issued +
    "'"
  )
}

// Many streets have no type (VIA SAMPLE) and many units no mark (SAMPLE ST 5).
function ending(parts, post, unit) {
  // Streets of Anaheim without a type, before a unit without a mark.
  const known = /^(BROADWAY|CAMINO VISTA|CENTER STREET PROM(?:ENADE)?)(?: ([A-DF-MO-RT-VX-Z]|[A-Z]?[1-9]\d{0,3}[A-Z]?))?$/.exec(parts.join(' '))
  if (known && !post && !(unit && known[2])) {
    parts.splice(0, parts.length, ...known[1].replace(/PROM$/, 'PROMENADE').split(' '))
    return { suffix: null, post, unit: unit ?? known[2] ?? null }
  }
  const types = {
    STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', DRIVE: 'Dr', COURT: 'Ct', PLACE: 'Pl', LANE: 'Ln',
    CIRCLE: 'Cir', BOULEVARD: 'Blvd', BND: 'Bnd', RDG: 'Rdg', IS: 'Is', MNR: 'Mnr', MANOR: 'Mnr',
  }
  const at = parts.findLastIndex((p, i) => i > 0 && (types[p] || suffixOf(p)))
  if (at > 0) {
    const suffix = types[parts[at]] ?? suffixOf(parts[at])
    const rest = parts.splice(at).slice(1).join(' ')
    if (!rest) return { suffix, post, unit }
    if (!post && !unit && /^(?:NORTH|SOUTH|EAST|WEST)$/.test(rest))
      return { suffix, post: rest[0], unit }
    // Two joined unit numbers (7-12).
    if (!post && !unit && /^[A-Z]?[1-9]\d{0,3}-\d{1,4}$/.test(rest))
      return { suffix, post, unit: rest }
    if (!post && !unit && /^(?!9\d{4}$)(?:[A-Z]|(?:[A-Z]-?|[A-DF-MO-RT-VX-Z] )?\d{1,5}[A-Z]?)$/.test(rest))
      return { suffix, post, unit: rest }
  } else if (
    parts.every((p) => /^[A-Z][A-Z'-]*[A-Z]$/.test(p) && /[AEIOUY]/.test(p)) &&
    !(parts.length === 1 && (suffixOf(parts[0]) || /^(?:VIA|CALLE|AVENIDA|CAMINO|PASEO)$/.test(parts[0])))
  )
    return { suffix: null, post, unit }
  throw Error('Unrecognized street suffix or unmarked unit')
}
const suffixOf = (word) =>
  'St Ave Way Rd Dr Ct Pl Ln Cir Blvd Pkwy Trl Hwy Ter Loop Sq Aly Vis Plz Path Cv Pt Grv Holw Cor Row Walk Park'
    .split(' ')
    .find((v) => v.toUpperCase() === word)
function street(raw, city, zip = null) {
  const line = raw.trim().toUpperCase().replace(/\s+/g, ' ')
  const match = /^([1-9]\d*(?: 1\/2)?) ([A-Z0-9' -]+?)(?: (?:(?:APT |UNIT |STE |# ?)([A-Z0-9-]+)|(BLDG (?:[A-Z]|[A-Z]?[1-9]\d{0,3}[A-Z]?))))?$/.exec(line)
  if (
    !match ||
    /\b(?:UNKNOWN|UNK|UNASSIGNED|UNAVAILABLE|VACANT|NONE|NULL|TBD|SITUS|ADDRESS|PENDING|UNNAMED|UNDETERMINED|NOT ASSIGNED|NO STREET|NO NAME|NA|PO BOX|MULTIPLE|VARIOUS|TEST)\b/.test(
      match[2],
    ) ||
    /\b(?:APT|UNIT|STE|SUITE|LOT|BLDG)\b/.test(match[2]) ||
    /^(?:NONE|NA|UNKNOWN|0+)$/.test(match[3])
  )
    throw Error('Missing or ambiguous situs')
  const parts = match[2].split(' ')
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const pre = parts.length > 1 && direction.test(parts[0]) ? parts.shift() : null
  let post = parts.length > 2 && direction.test(parts[parts.length - 1]) ? parts.pop() : null
  let suffix = suffixOf(parts[parts.length - 1])
  let unit = match[3] ?? match[4] ?? null
  if (suffix && parts.length > 1) parts.pop()
  else ({ suffix, post, unit } = ending(parts, post, unit))
  if (parts.some((p) => direction.test(p) || !/[A-Z]/.test(p)))
    throw Error('Ambiguous street or unit')
  return {
    country_code: 'US',
    state_code: 'CA',
    county_name: 'Orange',
    city_name: city,
    street_number: match[1],
    street_name: parts.join(' '),
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix,
    postal_code: zip,
    plus_four_postal_code: null,
    unit_identifier: unit,
    route_number: null,
  }
}

function work(a) {
  const text = [a.typeofwork, a.description].join(' ')
  const categories = [
    [/photovoltaic|\bsolar\b/i, 'Solar'],
    [/pool and \/ or spa|new pool|swimming pool/i, 'PoolSpaInstallation'],
    [/\bre-?roof|\broofing/i, 'Roofing'],
    [/\bmechanical:|\bhvac\b|\bfurnace\b/i, 'MechanicalHVAC'],
    [/\bplumbing:/i, 'Plumbing'],
    [/\belectrical:/i, 'Electrical'],
    [/\bfire sprinkler/i, 'FireProtectionSystem'],
    [/^demolition\b/i, 'Demolition'],
    [/^residential remodel/i, 'ResidentialConstruction'],
    [/^commercial (?:remodel|construction)/i, 'CommercialConstruction'],
  ]
  const type = categories.find(([re]) => re.test(text))?.[1] ?? 'GeneralBuilding'
  let action = null
  if (/^new\b/i.test(a.typeofwork)) action = 'New'
  else if (/remodel|tenant improvement/i.test(a.typeofwork)) action = 'Alteration'
  else if (/tear off and install|\bchangeout\b|remove and (?:re)?install|\breplace\b/i.test(text))
    action = 'Replacement'
  else if (/^demolition/i.test(a.typeofwork)) action = 'Remove'
  else if (/^repair\b/i.test(a.typeofwork)) action = 'Repair'
  else if (/^addition\b/i.test(a.typeofwork)) action = 'Addition'
  return { improvement_type: type, improvement_action: action }
}
// Record that permit attribute `key` fed `entity.field` in the work ledger. Call it only for written fields.
const attribution = (map) => (key, entity, ...fields) => {
  for (const field of fields) map('permit', ['features', 0, 'attributes', key], { entity, field })
}
export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const from = attribution(map)
  const link = (type, from, to) =>
    writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  async function source(name, url) {
    const c = input.captures.captures.filter((c) => c.name === name)
    if (c.length !== 1 || c[0].request?.method !== 'GET' || c[0].request.url !== url)
      throw Error('Incorrect source request')
    const key = 'source_http_request_' + name
    await writeJson(key, c[0].request)
    await link('source_http_request_has_source_document', key, input.capture_documents[name])
    return c[0].request.multiValueQueryString
  }

  const query = await source('permit', endpoint)
  const { a, key, address, applied, final } = detail(JSON.parse(await readCapture('permit')))
  if (query.where?.length !== 1 || query.where[0] !== predicate(key))
    throw Error('Mismatched permit query')
  const evidence = 'source_http_request_permit'
  async function entity(name, fields) {
    await writeJson(name, fields)
    await link(name + '_has_source_http_request', name, evidence)
  }
  await entity('normalized_address', address)
  from('address', 'normalized_address', ...Object.keys(address).filter(
    (k) => address[k] != null && !['country_code', 'state_code', 'county_name'].includes(k)))
  await entity('parcel', { parcel_identifier: a.parcel })
  from('parcel', 'parcel', 'parcel_identifier')
  const usage = /^Residential\b/i.test(a.comres)
    ? 'Residential'
    : /^Commercial\b/i.test(a.comres)
      ? 'Commercial'
      : null
  await entity('property', {
    parcel_identifier: a.parcel,
    ...(usage && { property_usage_type: usage }),
    property_type: 'LandParcel',
    property_legal_description_text: null,
  })
  from('parcel', 'property', 'parcel_identifier')
  if (usage) from('comres', 'property', 'property_usage_type')
  await entity('property_improvement', {
    permit_number: key.permit_number,
    permit_issue_date: key.issued,
    application_received_date: applied,
    permit_close_date: final,
    completion_date: null,
    improvement_status: statuses[a.casestatus],
    contractor_type: null,
    is_owner_builder: a.ownerbuilder === 'Yes' ? true : a.ownerbuilder === 'No' ? false : null,
    ...work(a),
  })
  const improvement = (key, ...fields) => from(key, 'property_improvement', ...fields)
  improvement('casenumber', 'permit_number')
  improvement('permitissued', 'permit_issue_date')
  if (applied) improvement('applicationreceived', 'application_received_date')
  if (final) improvement('permitfinalized', 'permit_close_date')
  if (statuses[a.casestatus]) improvement('casestatus', 'improvement_status')
  if (a.ownerbuilder === 'Yes' || a.ownerbuilder === 'No') improvement('ownerbuilder', 'is_owner_builder')
  // The work type and description together decide the category and action.
  for (const key of ['typeofwork', 'description'].filter((k) => a[k]?.trim())) {
    improvement(key, 'improvement_type')
    if (work(a).improvement_action) improvement(key, 'improvement_action')
  }
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  await link('property_has_property_improvement', 'property', 'property_improvement')
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  await entity('file', {
    name: 'Anaheim building permit ' + a.casenumber,
    document_type: 'BuildingPermit',
    original_url:
      endpoint +
      '?where=' +
      encodeURIComponent(query.where[0]).replace(/'/g, '%27') +
      '&outFields=%2A&returnGeometry=false&f=json',
  })
  await link('property_improvement_has_file', 'property_improvement', 'file')
  const contractor = a.contractorsname?.trim().replace(/&amp;/gi, '&')
  // The public field also contains personal names. Only link clear businesses.
  if (
    contractor &&
    /\b(?:INC|CORP|LLC|LTD|CO|COMPANY|ELECTRIC|ELECTRICAL|ROOFING|PLUMBING|CONSTRUCTION|POOL|HEATING|BUILDERS|SOLAR|MECHANICAL|HVAC|CONTRACTORS)\b/i.test(
      contractor,
    ) &&
    !/\b(?:OWNER|UNKNOWN|TBD)\b/i.test(contractor)
  ) {
    await entity('company', { name: contractor, sunbiz_document_number: null })
    from('contractorsname', 'company', 'name')
    await link('property_improvement_has_contractor', 'property_improvement', 'company')
    const phone = a.contractorsphone?.replace(/[-() .]/g, '')
    if (/^[2-9]\d{2}[2-9]\d{6}$/.test(phone)) {
      await entity('communication', { phone_number: '+1' + phone, email_address: null })
      from('contractorsphone', 'communication', 'phone_number')
      await link('company_has_communication', 'company', 'communication')
    }
  }
}
