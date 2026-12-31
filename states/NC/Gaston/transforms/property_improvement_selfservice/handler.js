const site = 'https://selfservice.gastongov.com/energov_prod/selfservice'
const endpoint = site + '/api/energov/permits/permitdetail'
const tenant = {
  tenantId: '1',
  tenantName: 'Gaston County, NC',
  'Tyler-TenantUrl': 'home',
  'Tyler-Tenant-Culture': 'en-US',
}
const guid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const clean = (value) =>
  String(value ?? '')
    .toUpperCase()
    .trim()
    .replace(/\s+/g, ' ')
const suffixes = {
  ROAD: 'Rd', STREET: 'St', LANE: 'Ln', COURT: 'Ct', BOULEVARD: 'Blvd', AVENUE: 'Ave', TERRACE: 'Ter', CIRCLE: 'Cir',
  HIGHWAY: 'Hwy', DRIVE: 'Dr', PARKWAY: 'Pkwy', PLACE: 'Pl', TRAIL: 'Trl', LOOP: 'Loop', WAY: 'Way', RUN: 'Run',
  PATH: 'Path', WALK: 'Walk', CROSSING: 'Xing', RIDGE: 'Rdg', TRACE: 'Trce', ALLEY: 'Aly', SQUARE: 'Sq', POINT: 'Pt',
  EXTENSION: 'Ext', COVE: 'Cv', LANDING: 'Lndg', VALLEY: 'Vly', VIEW: 'Vw', VISTA: 'Vis', TURNPIKE: 'Tpke', PIKE: 'Pike',
  HOLLOW: 'Holw', PARK: 'Park', ROW: 'Row',
}
const suffixOf = (word) => suffixes[word] ?? Object.values(suffixes).find((x) => x.toUpperCase() === word) ?? null
const directions = {
  N: 'N', S: 'S', E: 'E', W: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W',
  NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW',
}
const placeholder =
  /\b(?:UNK|UNKNOWN|NONE|NULL|UNASSIGNED|UNNAMED|TBD|N\/A|NO ADDRESS|NOT AVAILABLE|NOT ASSIGNED|VACANT)\b/

// Gaston observes US Eastern time. Detail times are UTC.
function localDay(value) {
  if (!value) return null
  const t = Date.parse(value)
  const y = new Date(t).getUTCFullYear()
  if (!Number.isFinite(t) || !/Z$/.test(value) || y < 2007) throw invalidSourceRecord
  const sunday = (m, d, h) => Date.UTC(y, m, d + ((7 - new Date(Date.UTC(y, m, d)).getUTCDay()) % 7), h)
  const hours = t >= sunday(2, 8, 7) && t < sunday(10, 1, 6) ? 4 : 5
  return new Date(t - hours * 3600000).toISOString().slice(0, 10)
}

// `keys` receives the MainAddressInfo field that supplied each street part.
function address(r, keys = {}) {
  const a = r.MainAddressInfo
  const words = (value) => clean(value).replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
  if (
    !a ||
    a.AddressProtected !== false ||
    a.IsDeleted ||
    a.GeneralDelivery ||
    clean(a.POBox) ||
    clean(a.RuralRoute) ||
    clean(a.AddressLine3) ||
    // Staff also file sites as "Home". Those match the other permits of the same parcel.
    !['PROJECT LOCATION', 'HOME'].includes(clean(a.AddressType)) ||
    placeholder.test(clean(r.MainAddress)) ||
    // The printed address has to say the same as its fields.
    words(r.MainAddress) !==
      words(
        [a.AddressLine1, a.PreDirection, a.AddressLine2, a.StreetType, a.PostDirection, a.UnitOrSuite, a.City, a.State, a.PostalCode].join(' '),
      )
  )
    throw invalidSourceRecord
  // A unit follows the house number: "3028 F" MISTY HARBOR is unit F and "115 201" N MAIN is suite 201.
  const number = /^([1-9]\d*[A-Z]?(?: 1\/2)?)(?: ([A-Z0-9-]+))?$/.exec(clean(a.AddressLine1))
  const field = clean(a.UnitOrSuite).replace(/^(?:SUITE|STE|UNIT|APT|#) ?/, '')
  if (!number || (number[2] && field)) throw invalidSourceRecord
  const unit = number[2] || field || null
  keys.unit_identifier = number[2] ? 'AddressLine1' : 'UnitOrSuite'
  let pre = clean(a.PreDirection).replace(/\./g, '')
  keys.street_pre_directional_text = pre ? 'PreDirection' : 'AddressLine2'
  const post = clean(a.PostDirection).replace(/\./g, '')
  // "U" marks utility work next to a site. A single direction letter is either a unit or a direction.
  if (unit === 'U' || (number[2] && !pre && /^[NSEW]$/.test(unit))) throw invalidSourceRecord
  const street = clean([a.AddressLine2, a.StreetType].join(' ')).replace(/\./g, '').split(' ')
  if (!pre && street.length > 2 && /^(?:N|S|E|W|NE|NW|SE|SW)$/.test(street[0])) pre = street.shift()
  const suffix = street.length > 1 ? suffixOf(street[street.length - 1]) : null
  if (suffix) street.pop()
  keys.street_suffix_type = clean(a.StreetType) ? 'StreetType' : 'AddressLine2'
  keys.street_name = suffix || !clean(a.StreetType) ? ['AddressLine2'] : ['AddressLine2', 'StreetType']
  const name = street.join(' ')
  // Older permits shorten two town names. The parcel records spell them out.
  const city = clean(a.City).replace(/\./g, '').replace(/^MT HOLLY$/, 'MOUNT HOLLY').replace(/^KINGS MTN$/, 'KINGS MOUNTAIN')
  const zip = /^(28\d{3})(?:-(\d{4}))?$/.exec(clean(a.PostalCode))
  if (
    !/^[A-Z0-9 '-]+$/.test(name) ||
    !/[A-Z0-9]/.test(name) ||
    // "HIGHWAY 27 SOUTH" has no settled form yet.
    /^(?:HIGHWAY|HWY) \d/.test(name) ||
    /\b(?:UNIT|APT|STE|SUITE)\b/.test(name) ||
    (unit && !/^[A-Z0-9-]+$/.test(unit)) ||
    (pre && !directions[pre]) ||
    (post && !directions[post]) ||
    !/^[A-Z][A-Z '-]*$/.test(city) ||
    clean(a.State) !== 'NC' ||
    !zip
  )
    throw invalidSourceRecord
  return {
    country_code: 'US',
    county_name: 'Gaston',
    street_number: number[1],
    street_name: name,
    street_suffix_type: suffix,
    street_pre_directional_text: directions[pre] ?? null,
    street_post_directional_text: directions[post] ?? null,
    route_number: null,
    unit_identifier: unit,
    city_name: city,
    state_code: 'NC',
    postal_code: zip[1],
    plus_four_postal_code: zip[2] ?? null,
  }
}

// First match wins. A type without a clear equivalent stays null.
const types = [
  [/SOLAR/, 'Solar'],
  [/DEMOLITION/, 'Demolition'],
  [/^POOL/, 'PoolSpaInstallation'],
  [/^DOCK/, 'DockAndShore'],
  [/^ROOF/, 'Roofing'],
  [/^MANUFACTURED HOME/, 'MobileHomeRV'],
  [/^MOVED HOUSE/, 'StructureMove'],
  [/^SPRINKLER|^FIRE ALARM/, 'FireProtectionSystem'],
  [/^WELL/, 'WellPermit'],
  [/^HVAC|MECHANICAL/, 'MechanicalHVAC'],
  [/^WATER HEATER|PLUMBING/, 'Plumbing'],
  [/ELECTRICAL/, 'Electrical'],
  [/ADDITION/, 'BuildingAddition'],
  [/COMMERCIAL/, 'CommercialConstruction'],
  [/RESIDENTIAL|^OWNER BUILDING/, 'ResidentialConstruction'],
]
const actions = [
  [/DEMOLITION/, 'Remove'],
  [/CHANGE ?-?OUT|DIRECT CHANGEOUT|TANK TO TANKLESS/, 'Replacement'],
  [/ALTERATION/, 'Alteration'],
  [/ADDITION/, 'Addition'],
  [/^NEW |^SHELL BUILDING/, 'New'],
]
const pick = (table, value) => table.find(([pattern]) => pattern.test(value))?.[1] ?? null
const statuses = {
  COMPLETE: 'Completed',
  ISSUED: 'Permitted',
  VOID: 'Cancelled',
  'ON HOLD': 'OnHold',
  'STOP WORK ORDER': 'OnHold',
}

// Record that field `path` of the permit detail fed `entity.field`. Call it only for written fields.
const attribution = (map) => (path, entity, ...fields) => {
  for (const field of fields) map('permit', ['Result', ...[].concat(path)], { entity, field })
}

async function mapPreparedRecord({ input, map, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  if (captures.length !== 1 || captures[0].name !== 'permit') throw invalidSourceRecord
  const request = captures[0].request
  const id = request.json?.EntityId
  if (request.method !== 'POST' || request.url !== endpoint || request.json.ModuleId !== 1 || !guid.test(id))
    throw Error('Unexpected permit request')
  const payload = JSON.parse(await readCapture('permit'))
  const r = payload.Result
  const issued = localDay(r?.IssueDate)
  if (
    !payload.Success ||
    r?.PermitId?.toLowerCase() !== id.toLowerCase() ||
    r.Issued !== true ||
    !issued ||
    !/^[A-Z]+-\d\d-\d\d-\d\d-\d+$/i.test(r.PermitNumber ?? '') ||
    !clean(r.PermitType)
  )
    throw invalidSourceRecord
  const type = clean(r.PermitType)
  const applied = localDay(r.ApplyDate)
  const closed = localDay(r.FinalizeDate)
  const keys = {}
  const place = address(r, keys)

  let sequence = 0
  const link = (kind, from, to) => writeRelationship({ type: kind, name: 'rel_' + ++sequence, from, to })
  async function put(kind, value) {
    await writeJson(kind, value)
    await link(kind + '_has_source_http_request', kind, 'source_http_request')
  }
  // The portal needs the tenant headers. The capture can leave them out.
  await writeJson('source_http_request', { ...request, headers: { ...request.headers, ...tenant } })
  await put('normalized_address', place)
  // MainParcelNumber is the county's account number. The other groups identify a parcel by its PIN, so no parcel is
  // linked. The site shows no fees, contractors or inspections to the public.
  await put('property_improvement', {
    permit_number: r.PermitNumber,
    permit_issue_date: issued,
    ...(applied && applied <= issued ? { application_received_date: applied } : {}),
    ...(closed && closed >= issued ? { permit_close_date: closed } : {}),
    improvement_type: pick(types, type),
    improvement_action: pick(actions, type),
    improvement_status: statuses[clean(r.PermitStatus)] ?? null,
    completion_date: null,
    contractor_type: null,
    ...(/^OWNER /.test(type) ? { is_owner_builder: true } : {}),
  })
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  const from = attribution(map)
  const at = (key) => ['MainAddressInfo', key]
  from(at('AddressLine1'), 'normalized_address', 'street_number')
  for (const key of keys.street_name) from(at(key), 'normalized_address', 'street_name')
  for (const field of ['unit_identifier', 'street_pre_directional_text', 'street_suffix_type'])
    if (place[field]) from(at(keys[field]), 'normalized_address', field)
  if (place.street_post_directional_text) from(at('PostDirection'), 'normalized_address', 'street_post_directional_text')
  from(at('City'), 'normalized_address', 'city_name')
  from(at('State'), 'normalized_address', 'state_code')
  from(at('PostalCode'), 'normalized_address', 'postal_code', ...(place.plus_four_postal_code ? ['plus_four_postal_code'] : []))
  from('PermitNumber', 'property_improvement', 'permit_number')
  from('IssueDate', 'property_improvement', 'permit_issue_date')
  if (applied && applied <= issued) from('ApplyDate', 'property_improvement', 'application_received_date')
  if (closed && closed >= issued) from('FinalizeDate', 'property_improvement', 'permit_close_date')
  if (pick(types, type)) from('PermitType', 'property_improvement', 'improvement_type')
  if (pick(actions, type)) from('PermitType', 'property_improvement', 'improvement_action')
  if (/^OWNER /.test(type)) from('PermitType', 'property_improvement', 'is_owner_builder')
  if (statuses[clean(r.PermitStatus)]) from('PermitStatus', 'property_improvement', 'improvement_status')
  await put('file', {
    name: 'Gaston County permit ' + r.PermitNumber,
    document_type: 'BuildingPermit',
    original_url: site + '#/permit/' + r.PermitId,
  })
  await link('property_improvement_has_file', 'property_improvement', 'file')
}

const invalidSourceRecord = Symbol('invalidSourceRecord')

export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (
    archive.captures.some((c) => !c?.name || !c.request) ||
    new Set(archive.captures.map((c) => c.name)).size !== archive.captures.length
  )
    return context.reject('INVALID_CAPTURE_METADATA')

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = []
  try {
    await mapPreparedRecord({
      ...context,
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
