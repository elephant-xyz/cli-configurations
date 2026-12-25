// FDEP currently permitted projects. Dates are UTC calendar days. Only individual
// issued permits naming physical work at a numbered project site are in scope.
const url = 'https://ca.dep.state.fl.us/arcgis/rest/services/External_Services/FDEP_ERP/MapServer/2/query'
const fields = 'PERMIT_ID,PERMIT_STATUS,PERMIT_TYPE,PERMITTING_PROGRAM,PROJECT_NAME,AGENCY_ACTION,AGENCY_ACTION_DATE,STREET_ADDRESS,CITY,STATE,ZIP5'
const number = /^\d{7}-\d{3}-EI$/
const dateOnly = ms => Number.isSafeInteger(ms) && ms >= Date.UTC(1970, 0) && ms < Date.UTC(2100, 0) && ms % 86400000 === 0
const lookup = id => "PERMIT_ID = '" + id + "'"
const cities = { 'DADE CITY':['33525','33523'], 'NEW PORT RICHEY':['34652','34653','34654','34655'],
  'PORT RICHEY':['34668'], 'LAND O LAKES':['34638','34639'], 'ZEPHYRHILLS':['33540','33541','33542','33543'] }

function project({attributes:r, geometry:g}) {
  // Interior window checked against Census TIGERweb county 12101. Exclude edges
  // and neighboring counties even when they share a postal city.
  if (!Number.isFinite(g?.x) || !Number.isFinite(g.y) ||
      g.x <= -82.77 || g.x >= -82.11 || g.y <= 28.20 || g.y >= 28.36 ||
      !Object.hasOwn(cities,r.CITY) || !cities[r.CITY].includes(r.ZIP5) || r.STATE !== 'FL' ||
      r.AGENCY_ACTION !== 'Issued' || r.PERMIT_STATUS !== 'Issued' ||
      r.PERMIT_TYPE !== 'Water - Individual With No Conceptual Approval Permit' ||
      r.PERMITTING_PROGRAM !== 'ENVIRONMENTAL RESOURCE PERMITTING' ||
      typeof r.PERMIT_ID !== 'string' || !number.test(r.PERMIT_ID) || !dateOnly(r.AGENCY_ACTION_DATE)) return null
  const work = r.PROJECT_NAME
  if (typeof work !== 'string' || /\b(REMOVAL|TRANSFER|CONCEPTUAL|EXEMPTION|DETERMINATION|DEMOLITION)\b/i.test(work)) return null
  const shore = /\b(DOCKS?|SEAWALLS?|PIERS?|BOAT LIFT|BOAT RAMP)\b/i.test(work)
  const siteWork = /\b(DRIVEWAY|BERM)\b/i.test(work)
  if (shore === siteWork) return null
  const site = address(r.STREET_ADDRESS, r.CITY, r.ZIP5)
  return site && {site, type: shore ? 'DockAndShore' : 'SiteDevelopment'}
}

function address(raw, city, zip) {
  if (typeof raw !== 'string') return null
  const line = raw.toUpperCase().trim().replace(/\./g, '').replace(/\s+/g, ' ')
  const match = /^([1-9]\d*[A-Z]?) ([A-Z0-9 '-]+)$/.exec(line)
  if (!match) return null
  const parts = match[2].trim().split(' ')
  const dir = { NORTH:'N', SOUTH:'S', EAST:'E', WEST:'W', N:'N', S:'S', E:'E', W:'W', NE:'NE', NW:'NW', SE:'SE', SW:'SW' }
  const suffixes = { AVENUE:'Ave', AVE:'Ave', BOULEVARD:'Blvd', BLVD:'Blvd', DRIVE:'Dr', DR:'Dr',
    LANE:'Ln', LN:'Ln', PLAZA:'Plz', POINT:'Pt', PT:'Pt', ROAD:'Rd', RD:'Rd', STREET:'St', ST:'St',
    TERRACE:'Ter', TER:'Ter', TRAIL:'Trl', TRL:'Trl', WAY:'Way' }
  const post = dir[parts.at(-1)] ? dir[parts.pop()] : null
  const suffix = suffixes[parts.pop()]
  const pre = parts.length > 1 && dir[parts[0]] ? dir[parts.shift()] : null
  const street = parts.join(' ')
  if (!suffix || !/^(?:[A-Z][A-Z '-]*|\d+(?:ST|ND|RD|TH))$/.test(street) ||
      /\b(?:AND|OR|UNKNOWN|UNASSIGNED|VACANT|NONE|TEST|EXEMPT|REDACTED|UNIT|APT)\b/.test(street)) return null
  return {
    country_code: 'US', state_code: 'FL', county_name: 'Pasco', city_name: city,
    postal_code: zip, plus_four_postal_code: null, street_number: match[1],
    street_pre_directional_text: pre, street_name: street, street_suffix_type: suffix,
    street_post_directional_text: post, unit_identifier: null, route_number: null,
  }
}

function validMap(data) {
  return !data?.error && Array.isArray(data?.features) && data.spatialReference?.wkid === 4326
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
  const captures = input.captures.captures
  const request = captures[0]?.request
  const id = input.captures.request_identifier
  const args = request?.multiValueQueryString
  if (captures.length !== 1 || captures[0].name !== 'permit' || request?.method !== 'GET' ||
      request.url !== url || typeof id !== 'string' || !number.test(id) ||
      Object.keys(args ?? {}).sort().join() !== 'f,outFields,outSR,returnGeometry,where' ||
      !Object.entries({ f: 'json', where: lookup(id), outFields: fields, returnGeometry: 'true', outSR:'4326' })
        .every(([key, value]) => Array.isArray(args[key]) && args[key].length === 1 && args[key][0] === value))
    return reject('INVALID_PERMIT_REQUEST')
  const data = JSON.parse(await readCapture('permit'))
  if (!validMap(data) || data.exceededTransferLimit || data.features.length !== 1)
    return reject('INVALID_PERMIT_RESULT')
  const row = data.features[0]?.attributes
  if (row?.PERMIT_ID !== id || Object.keys(row).sort().join() !== fields.split(',').sort().join())
    return reject('INVALID_PERMIT_RECORD')
  const result = project(data.features[0])
  if (!result) return reject('UNSUPPORTED_PROJECT')
  const {site, type} = result
  const permit = {
    permit_number: id,
    permit_issue_date: new Date(row.AGENCY_ACTION_DATE).toISOString().slice(0, 10),
    improvement_type: type, improvement_status: 'Permitted',
    improvement_action: null,
    completion_date: null, contractor_type: null,
  }
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await writeJson('address', site)
  await writeJson('property_improvement', permit)
  await writeJson('source_http_request', request)
  await link('property_improvement_has_address', 'property_improvement', 'address')
  await link('property_improvement_has_source_http_request', 'property_improvement', 'source_http_request')
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.permit)
}
