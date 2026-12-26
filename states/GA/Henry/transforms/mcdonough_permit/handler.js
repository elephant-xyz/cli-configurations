// City of McDonough 2024 building permits (public ArcGIS layer). Reads only this
// source's prepared capture.
const url =
  'https://services2.arcgis.com/dgx32BVRbJalzueU/arcgis/rest/services/2024_ALL_BUILDING_PERMITS_WFL1_view/FeatureServer/0/query'
const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (s) => clean(s).toUpperCase()
// DESCRIPTION ("Permit Type" in the layer) → lexicon improvement type and action.
const kinds = {
  'BUILDING RESIDENTIAL': ['ResidentialConstruction'],
  'BUILDING COMMERCIAL': ['CommercialConstruction'],
  'BUILDING INTERIOR FINISH': ['GeneralBuilding', 'Alteration'],
  'COMMERCIAL AMENITIES': ['GeneralBuilding'],
  'EXTERIOR REMODEL': ['GeneralBuilding', 'Alteration'],
  'RESIDENTIAL ADDITION': ['BuildingAddition', 'Addition'],
  'RESIDENTIAL DECK/FENCE': ['GeneralBuilding'],
  'RESIDENTIAL REMODEL': ['GeneralBuilding', 'Alteration'],
  'STORAGE SHED': ['GeneralBuilding', 'New'],
  'SWIMMING POOL': ['PoolSpaInstallation', 'New'],
  DEMO: ['Demolition', 'Remove'],
  'LAND DEVELOPMENT PERMIT': ['SiteDevelopment'],
  'FIRE ALARM': ['FireProtectionSystem'],
  'FIRE- SPRINKLER': ['FireProtectionSystem'],
  MECHANICAL: ['MechanicalHVAC'],
  'SOLAR ROOF': ['Solar'],
  PLUMBING: ['Plumbing'],
  '2ND METER': ['UtilitiesConnection'],
  'SEWER CONNECTION': ['UtilitiesConnection'],
  'WATER AND SEWER TAP': ['UtilitiesConnection'],
}
function kind(r) {
  const d = upper(r.DESCRIPTION)
  if (
    upper(r.PermitType) === 'ELECTRICAL' &&
    /^(?:ELECTRICA\w*|LOW VOLT\w*)(?: ?\/ ?\.?LOW VOLT\w*)?$/.test(d)
  )
    return ['Electrical']
  return kinds[d] ?? null
}
const suffix = {
  RD: 'Rd',
  ROAD: 'Rd',
  DR: 'Dr',
  DRIVE: 'Dr',
  LN: 'Ln',
  LANE: 'Ln',
  CT: 'Ct',
  COURT: 'Ct',
  CIR: 'Cir',
  CIRCLE: 'Cir',
  ST: 'St',
  STREET: 'St',
  AVE: 'Ave',
  AV: 'Ave',
  AVENUE: 'Ave',
  BLVD: 'Blvd',
  BOULEVARD: 'Blvd',
  PL: 'Pl',
  PLACE: 'Pl',
  WAY: 'Way',
  CV: 'Cv',
  TRL: 'Trl',
  TRAIL: 'Trl',
  TER: 'Ter',
  PKWY: 'Pkwy',
  PARKWAY: 'Pkwy',
  PIKE: 'Pike',
  HWY: 'Hwy',
  LOOP: 'Loop',
  PT: 'Pt',
  XING: 'Xing',
  WALK: 'Walk',
  SQ: 'Sq',
  PASS: 'Pass',
  PATH: 'Path',
  RUN: 'Run',
  BND: 'Bnd',
  HL: 'Hl',
  TRCE: 'Trce',
  RDG: 'Rdg',
  VW: 'Vw',
  ALY: 'Aly',
  EXPY: 'Expy',
  CRES: 'Cres',
  CRK: 'Crk',
  GLN: 'Gln',
  HOLW: 'Holw',
  LNDG: 'Lndg',
  MDWS: 'Mdws',
  PLZ: 'Plz',
  SPGS: 'Spgs',
  CRST: 'Crst',
  CTR: 'Ctr',
  OVAL: 'Oval',
  GRV: 'Grv',
}
const dirs = {
  N: 'N',
  E: 'E',
  W: 'W',
  S: 'S',
  NE: 'NE',
  NW: 'NW',
  SE: 'SE',
  SW: 'SW',
  NORTH: 'N',
  SOUTH: 'S',
  EAST: 'E',
  WEST: 'W',
}
const placeholder =
  /\b(?:UNKNOWN|UNK|UNASSIGNED|UNDETERMINED|UNINCORPORATED|NOT AVAILABLE|PENDING|UNNAMED|TBD|TBA|NO ADDRESS|NONE|NULL|INVALID|VACANT|TEST|N\/A|MULTIPLE|VARIOUS)\b/
// Returns the permit's own site address. What cannot be read without guessing is null.
function siteAddress(r) {
  const line = upper(r.FULL_ADDRESS).replace(/\./g, '')
  const part = placeholder.test(line) ? null : line.match(
    /^(\d{1,7}[A-Z]?|[1-9]\d*-[1-9]\d*) (.+?)(?:,? (?:#|UNIT |APT |SUITE |STE |BLDG )([A-Z0-9-]+))?$/,
  )
  const words = part?.[2].split(' ') ?? []
  // A unit can follow the street type without a label. After HWY or COUNTY ROAD it is the road's number.
  const bare = words.length > 2 && /^(?:\d+|[A-Z])$/.test(words.at(-1)) && !Object.hasOwn(dirs, words.at(-1)) &&
    suffix[words.at(-2)] && !/\b(?:HWY|(?:COUNTY|STATE|FARM|FOREST|US|GA) \S+)$/.test(words.slice(0, -1).join(' ')) ? words.pop() : null
  // Two units: neither is certain.
  const unit = part?.[3] && bare ? null : part?.[3] ?? bare
  const post = words.length > 2 && Object.hasOwn(dirs, words.at(-1)) ? dirs[words.pop()] : null
  const type = suffix[words.at(-1)] ?? null
  if (type) words.pop()
  const pre = words.length > 1 && Object.hasOwn(dirs, words[0]) ? dirs[words.shift()] : null
  const name = words.join(' ')
  // Numbered highways have no suffix: HIGHWAY 20 is street_name HIGHWAY 20, route 20.
  const highway = /^(?:(?:US|GA|STATE) )?(?:HIGHWAY|HWY|ROUTE) (\d+[A-Z]?)$/.exec(name)
  const unclear = !/^(?:HIGHWAY|HWY) \d+\/\d+$/.test(name) && (
    (type && /\b(?:HIGHWAY|HWY|ROUTE)\b/.test(name)) ||
    !/^[A-Z0-9][A-Z0-9 '-]*$/.test(name) ||
    !/[A-Z]/.test(name) ||
    (!highway && /\d/.test(name.replace(/\b\d+(?:ST|ND|RD|TH)\b/g, ''))) ||
    /\b(?:APT|LOT|UNIT|STE|SUITE|BLDG|AND|OR|BOX)\b/.test(name) ||
    words.some((s, i) => i > 0 && i < words.length - 1 && suffix[s]))
  const zip = r.Zip == null ? '' : String(r.Zip)
  const postal = /^(?!00000|99999)\d{5}$/.test(zip) ? zip : null
  const city = upper(r.PostalCity)
  return {
    street_number: /^[1-9]/.test(part?.[1]) ? part[1] : null,
    street_name: unclear ? null : name,
    street_suffix_type: unclear ? null : type,
    street_pre_directional_text: unclear ? null : pre,
    street_post_directional_text: unclear ? null : post,
    unit_identifier: unit && !unclear && !/^0+$/.test(unit) ? unit : null,
    city_name: city === 'MCDONOUGH' ? city : null,
    state_code: upper(r.State) === 'GA' ? 'GA' : null,
    country_code: 'US',
    postal_code: postal,
    plus_four_postal_code: null,
    route_number: highway?.[1] ?? null,
  }
}
export async function handler({ input, readCapture, reject, writeJson, writeRelationship }) {
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  const captures = input.captures.captures
  if (captures.length !== 1 || captures[0].name !== 'permit')
    throw Error('Unexpected permit captures')
  const request = captures[0].request
  const data = JSON.parse(await readCapture('permit'))
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1)
    return reject('INVALID_SOURCE_EVIDENCE')
  const r = data.features[0]?.attributes
  if (typeof r?.PROJECT !== 'string' || typeof r.ISSUE_DATE !== 'string') return reject('INVALID_SOURCE_EVIDENCE')
  const [month, day] = r.ISSUE_DATE.split('/').map(Number)
  const date = new Date(Date.UTC(2024, month - 1, day))
  if (
    date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day ||
    request?.url !== url ||
    request.method !== 'GET' ||
    request.multiValueQueryString?.outFields?.join() !== 'PROJECT,ISSUE_DATE,PermitType,DESCRIPTION,FULL_ADDRESS,PostalCity,Zip,State,PARCEL_NO' ||
    !/^(?:[1-9]|1[0-2])\/(?:[1-9]|[12]\d|3[01])\/2024$/.test(r.ISSUE_DATE) ||
    request.multiValueQueryString?.where?.join() !== "PROJECT='" + r.PROJECT + "'" ||
    !/^\d{1,6}$/.test(r.PROJECT ?? '')
  )
    return reject('INVALID_SOURCE_EVIDENCE')
  const k = kind(r)
  if (!k) return reject('UNSUPPORTED_IMPROVEMENT_TYPE')
  const site = siteAddress(r)
  await writeJson('source_http_request_permit', request)
  const doc = input.capture_documents?.permit
  if (!doc) throw Error('Missing embedded document')
  await link('source_http_request_has_source_document', 'source_http_request_permit', doc)
  async function emit(type, name, value) {
    await writeJson(name, value)
    await link(type + '_has_source_http_request', name, 'source_http_request_permit')
  }
  const pin = clean(r.PARCEL_NO)
  await emit('property_improvement', 'property_improvement', {
    permit_number: r.PROJECT,
    // ISSUE_DATE is labelled "Application Date" in the layer and the layer mixes applied
    // and issued permits, so neither date nor status is stated. Both stay unset.
    improvement_type: k[0],
    improvement_action: k[1] ?? null,
    improvement_status: null,
    contractor_type: null,
    completion_date: null,
  })
  await emit('normalized_address', 'normalized_address', site)
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  // Henry County parcel IDs as the county parcel layer prints them (for example 075-01008003).
  if (/^[A-Z0-9]{3}[A-Z0-9-][0-9]{8}$/.test(pin)) {
    await emit('parcel', 'parcel', { parcel_identifier: pin })
    await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  }
}
