// City of Fort Worth development permits. Reads only this source's prepared capture.
const url =
  'https://services5.arcgis.com/3ddLCBXe1bRt7mzj/arcgis/rest/services/CFW_Open_Data_Development_Permits_View/FeatureServer/0/query'
const fields =
  'Permit_No,Permit_Type,Permit_SubType,File_Date,Current_Status,Status_Date,Addr_No,Direction,Street_Name,Street_Suffix,Street_Suffix_Dir,Zip_Code'
// ZIP codes whose whole area is in Tarrant County. The layer names no county.
const zips = new Set(
  '76012,76040,76053,76102,76103,76104,76105,76106,76107,76109,76110,76111,76112,76114,76115,76116,76117,76118,76119,76120,76131,76132,76133,76134,76135,76137,76140,76155,76164,76179'.split(','),
)
const clean = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
const types = {
  PLUMBING: 'Plumbing',
  'PLUMBING BACKFLOW': 'Plumbing',
  ELECTRICAL: 'Electrical',
  MECHANICAL: 'MechanicalHVAC',
  'RESIDENTIAL BUILDING PERMIT': 'ResidentialConstruction',
  'COMMERCIAL BUILDING PERMIT': 'CommercialConstruction',
  'RESIDENTIAL ACCESSORY STRUCT': 'GeneralBuilding',
  'COMMERCIAL ACCESSORY STRUCTURE': 'GeneralBuilding',
  'URBAN FORESTRY': 'VegetationRemoval',
  'COMMERCIAL GRADING PERMIT': 'SiteDevelopment',
}
const actions = { NEW: 'New', REMODEL: 'Alteration', ADDITION: 'Addition' }
// Expired, Closed, Continued, Opt-Out and Appeal have no equivalent and stay null.
const statuses = {
  FINALED: 'Completed',
  COMPLETE: 'Completed',
  ISSUED: 'Permitted',
  'ISSUED WITHOUT CONTRACTOR': 'Permitted',
  APPROVED: 'Permitted',
  'APPROVED W/CONDITIONS': 'Permitted',
  'PARTIAL APPROVAL': 'Permitted',
  'ADMINISTRATIVE APPROVAL': 'Permitted',
  PENDING: 'Planned',
  'PENDING FEES': 'Planned',
  'PENDING HCLC REVIEW': 'Planned',
  'PLAN REVIEW': 'Planned',
  'IN REVIEW': 'Planned',
  ACCEPTED: 'Planned',
  'AWAITING CLIENT REPLY': 'Planned',
  'INCOMPLETE SUBMITTAL': 'Planned',
  VOID: 'Cancelled',
  WITHDRAWN: 'Cancelled',
  DENIED: 'Cancelled',
  HOLD: 'OnHold',
}
const suffixes = {
  DR: 'Dr', ST: 'St', AVE: 'Ave', RD: 'Rd', TRL: 'Trl', LN: 'Ln', LANE: 'Ln', CT: 'Ct', BLVD: 'Blvd', WAY: 'Way',
  CIR: 'Cir', PL: 'Pl', PKWY: 'Pkwy', FWY: 'Fwy', TER: 'Ter', PASS: 'Pass', HWY: 'Hwy', BND: 'Bnd', CV: 'Cv',
  PLZ: 'Plz', RUN: 'Run', LOOP: 'Loop', PT: 'Pt', MNR: 'Mnr', SQ: 'Sq', XING: 'Xing', PARK: 'Park', PATH: 'Path',
  WALK: 'Walk', ROW: 'Row', ALY: 'Aly', HILL: 'Hl',
}
const directions = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW'])
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : null)

// Dates are UTC midnights, some with stray milliseconds. 1900-01-01 stands for no date.
function calendarDay(ms) {
  if (!Number.isFinite(ms)) return null
  const value = new Date(ms).toISOString().slice(0, 10)
  return value >= '1950-01-01' && value <= new Date().toISOString().slice(0, 10) ? value : null
}
// The value all rows of the permit agree on, or null.
function agreed(rows, read) {
  const values = new Set(rows.map(read))
  return values.size === 1 ? [...values][0] : null
}

function address(r) {
  const zip = String(r.Zip_Code ?? '')
  if (!Number.isInteger(r.Addr_No) || r.Addr_No < 1 || !zips.has(zip)) return null
  const words = clean(r.Street_Name).split(' ')
  let suffix = clean(r.Street_Suffix)
  let post = clean(r.Street_Suffix_Dir)
  // Without a suffix field the whole street is in the name: "BELLAIRE DR S", "DAISY LN".
  if (!suffix) {
    if (!post && words.length > 2 && directions.has(words.at(-1)) && own(suffixes, words.at(-2))) post = words.pop()
    if (words.length > 1 && own(suffixes, words.at(-1))) suffix = words.pop()
  }
  const pre = clean(r.Direction)
  const name = words.join(' ')
  if (
    !/^[A-Z0-9][A-Z0-9 '-]*$/.test(name) ||
    !/[A-Z]/.test(name) ||
    // Numbered highways ("LOOP 820", "HIGHWAY 287 SB SR") have no settled form yet.
    /\d/.test(name.replace(/^\d+(?:ST|ND|RD|TH)\b/, '')) ||
    /\b(?:UNKNOWN|UNASSIGNED|UNNAMED|TBD|NONE|NULL|VACANT|NO ADDRESS|UNIT|APT|SUITE|STE|BLDG)\b/.test(name) ||
    (suffix && !own(suffixes, suffix)) ||
    (pre && !directions.has(pre)) ||
    (post && !directions.has(post))
  )
    return null
  return {
    street_number: String(r.Addr_No),
    street_pre_directional_text: pre || null,
    street_name: name,
    street_suffix_type: suffix ? suffixes[suffix] : null,
    street_post_directional_text: post || null,
    unit_identifier: null,
    route_number: null,
    // The layer states no city. Being in the city's permit file does not prove the postal city.
    city_name: null,
    county_name: 'Tarrant',
    state_code: 'TX',
    postal_code: zip,
    plus_four_postal_code: null,
    country_code: 'US',
  }
}

export async function handler({ input, readCapture, reject, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures
  if (captures.length !== 1 || captures[0].name !== 'permit') throw Error('Unexpected permit captures')
  const document = input.capture_documents?.permit
  if (!document) throw Error('Missing embedded document')
  const request = captures[0].request
  const query = request?.multiValueQueryString
  const data = JSON.parse(await readCapture('permit'))
  const rows = data.features?.map((f) => f.attributes)
  const id = rows?.[0]?.Permit_No
  if (
    data.error ||
    data.exceededTransferLimit ||
    !/^[A-Z]{2,4}\d\d-\d{3,6}$/.test(id ?? '') ||
    rows.some((r) => r.Permit_No !== id) ||
    request?.url !== url ||
    request.method !== 'GET' ||
    query?.where?.join() !== "Permit_No='" + id + "'" ||
    query.outFields?.join() !== fields
  )
    return reject('INVALID_SOURCE_EVIDENCE')
  const kind = agreed(rows, (r) => clean(r.Permit_Type))
  if (!kind) return reject('CONFLICTING_PERMIT_TYPE')
  if (!own(types, kind)) return reject('UNSUPPORTED_PERMIT_TYPE')
  const sites = new Map(rows.map((r) => address(r)).map((a) => [JSON.stringify(a), a]))
  if (sites.size !== 1) return reject('SEVERAL_SITE_ADDRESSES')
  const [site] = sites.values()
  if (!site) return reject('INVALID_SITUS_ADDRESS')
  const status = own(statuses, agreed(rows, (r) => clean(r.Current_Status)) ?? '')

  let sequence = 0
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + ++sequence, from, to })
  await writeJson('source_http_request', request)
  await link('source_http_request_has_source_document', 'source_http_request', document)
  async function emit(type, value, trace) {
    for (const [field, column] of Object.entries(trace))
      if (value[field] != null) map('permit', ['features', 0, 'attributes', column], { entity: type, field })
    await writeJson(type, value)
    await link(type + '_has_source_http_request', type, 'source_http_request')
  }
  await emit(
    'property_improvement',
    {
      permit_number: id,
      improvement_type: types[kind],
      improvement_action: own(actions, agreed(rows, (r) => clean(r.Permit_SubType)) ?? ''),
      improvement_status: status,
      application_received_date: agreed(rows, (r) => calendarDay(r.File_Date)),
      // The layer has one status date and no issue date.
      permit_issue_date: null,
      final_inspection_date: status === 'Completed' ? agreed(rows, (r) => calendarDay(r.Status_Date)) : null,
      completion_date: null,
      contractor_type: null,
    },
    {
      permit_number: 'Permit_No',
      improvement_type: 'Permit_Type',
      improvement_action: 'Permit_SubType',
      improvement_status: 'Current_Status',
      application_received_date: 'File_Date',
      final_inspection_date: 'Status_Date',
    },
  )
  await emit('normalized_address', site, {
    street_number: 'Addr_No',
    street_pre_directional_text: 'Direction',
    street_name: 'Street_Name',
    postal_code: 'Zip_Code',
  })
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
}
