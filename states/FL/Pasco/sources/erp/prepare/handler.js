// FDEP currently permitted projects. Dates are UTC calendar days. Only individual
// issued permits naming physical work at a numbered project site are in scope.
const url = 'https://ca.dep.state.fl.us/arcgis/rest/services/External_Services/FDEP_ERP/MapServer/2/query'
const fields = 'PERMIT_ID,PERMIT_STATUS,PERMIT_TYPE,PERMITTING_PROGRAM,PROJECT_NAME,AGENCY_ACTION,AGENCY_ACTION_DATE,STREET_ADDRESS,CITY,STATE,ZIP5'
const scope = "AGENCY_ACTION = 'Issued' AND PERMIT_STATUS = 'Issued' AND PERMIT_TYPE = 'Water - Individual With No Conceptual Approval Permit'"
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

function day(value) {
  const ms = Date.parse(value)
  if (typeof value !== 'string' || !dateOnly(ms) || new Date(ms).toISOString().slice(0, 10) !== value)
    throw Error('Expected a calendar date')
  return ms
}

async function query(tools, where, options) {
  const reply = await tools.http.request({
    method: 'GET', url,
    multiValueQueryString: { f: ['json'], returnGeometry: ['true'], outSR: ['4326'], where: [where], ...options },
  })
  if (reply.status !== 200) throw Error('DEP HTTP ' + reply.status)
  const data = reply.json()
  if (!data || data.error) throw Error('DEP permit query failed')
  return { reply, data }
}

export async function list({ from, to, tools, params }) {
  const start = day(from)
  const end = day(to) + 86400000
  if (start >= end || Object.keys(params ?? {}).length) throw Error('Use only inclusive issue dates')
  const next = new Date(end).toISOString().slice(0, 10)
  const where = scope + " AND CITY IN ('DADE CITY','NEW PORT RICHEY','PORT RICHEY','LAND O LAKES','ZEPHYRHILLS') AND AGENCY_ACTION_DATE >= DATE '" + from + "' AND AGENCY_ACTION_DATE < DATE '" + next + "'"
  const { data: { count } } = await query(tools, where, { returnCountOnly: ['true'] })
  if (!Number.isSafeInteger(count) || count < 0) throw Error('Missing permit count')
  const seen = new Set()
  const permits = new Set()
  const rows = []
  for (let offset = 0; offset < count; offset += 500) {
    const { data } = await query(tools, where, {
      outFields: ['OBJECTID,' + fields], orderByFields: ['AGENCY_ACTION_DATE ASC,OBJECTID ASC'],
      resultOffset: [String(offset)], resultRecordCount: ['500'],
    })
    if (!validMap(data) || data.features.length !== Math.min(500, count - offset) ||
        (offset + data.features.length === count && data.exceededTransferLimit))
      throw Error('Incomplete permit page')
    for (const feature of data.features) {
      const { OBJECTID: oid, ...row } = feature.attributes
      if (!Number.isSafeInteger(oid) || seen.has(oid) || !dateOnly(row.AGENCY_ACTION_DATE) ||
          row.AGENCY_ACTION_DATE < start || row.AGENCY_ACTION_DATE >= end)
        throw Error('Inconsistent permit listing')
      seen.add(oid)
      if (!project(feature)) continue
      if (permits.has(row.PERMIT_ID)) throw Error('Duplicate permit ID')
      permits.add(row.PERMIT_ID)
      rows.push({request_identifier: row.PERMIT_ID, issued: row.AGENCY_ACTION_DATE})
    }
  }
  tools.logger?.info?.('DEP issued features ' + count + ', supported projects ' + rows.length)
  return {rows, portal_total: rows.length, listed_count: rows.length, truncated:false}
}

export async function fetch({ input, tools, params }) {
  const id = input?.request_identifier
  if (Object.keys(params ?? {}).length || Object.keys(input ?? {}).sort().join() !== 'issued,request_identifier' ||
      typeof id !== 'string' || !number.test(id) || !dateOnly(input.issued))
    throw Error('Expected a Pasco ERP permit list row')
  const { reply, data } = await query(tools, lookup(id), { outFields: [fields] })
  const row = data.features?.[0]?.attributes
  if (!validMap(data) || data.exceededTransferLimit || data.features.length !== 1 ||
      row?.PERMIT_ID !== id || row.AGENCY_ACTION_DATE !== input.issued || !project(data.features[0]))
    throw Error('Missing or conflicting DEP permit')
  await tools.capture.save('permit', reply)
}
