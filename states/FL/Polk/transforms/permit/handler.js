// City of Lakeland IMS archive. Project records and undated applications are separate.
const url = 'https://services1.arcgis.com/mcbQY5xNGGGM1vBX/arcgis/rest/services/IMS_Projects_Permits/FeatureServer/6/query'
const fields = 'GLOBALID,TYPE,PERMIT_NO,ISSUED,PERMITORPROJECTTYPE,APPLIED,APPROVED,JOBVALUE,SITE_ADDR,SITE_CITY,SITE_STATE,SITE_ZIP'
const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// ArcGIS stores UTC instants. Eastern midnight follows the US rules in effect since 2007.
function midnight(ms) {
  const year = new Date(ms).getUTCFullYear()
  const sunday = month => {
    const first = Date.UTC(year, month, 1)
    return first + (7 - new Date(first).getUTCDay()) % 7 * 86400000
  }
  return ms + (ms > sunday(2) + 7 * 86400000 && ms <= sunday(10) ? 4 : 5) * 3600000
}
function localDate(ms) {
  if (!Number.isSafeInteger(ms) || ms < Date.UTC(2007, 0, 1) || ms >= Date.UTC(2100, 0, 1)) return null
  const day = Math.floor(ms / 86400000) * 86400000
  return new Date(ms < midnight(day) ? day - 86400000 : day).toISOString().slice(0, 10)
}

// Some categories (notably signs and tents) have no exact lexicon type.
function category(label) {
  if (/^ROOF(?: |$)/.test(label)) return 'Roofing'
  if (/^BUILDING (?:RESIDENTIAL|SINGLE FAMILY|DUPLEX)\b/.test(label)) return 'ResidentialConstruction'
  if (/^BUILDING COMMERCIAL\b/.test(label)) return 'CommercialConstruction'
  if (/^MOBILE HOME\b/.test(label)) return 'MobileHomeRV'
  if (/^MECHANICAL\b/.test(label)) return 'MechanicalHVAC'
  return ({
    ELECTRICAL: 'Electrical', PLUMBING: 'Plumbing', GAS: 'GasInstallation',
    SOLAR: 'Solar', POOL: 'PoolSpaInstallation', 'FENCE SINGLE FAMILY': 'Fencing',
    DEMOLITION: 'Demolition', 'BUILDING DEMOLITION': 'Demolition',
    'SITE WORK': 'SiteDevelopment', 'SITE PERMIT': 'SiteDevelopment',
    'MOVING STRUCTURE': 'StructureMove', WATERFRONT: 'DockAndShore', 'WATER FRONT': 'DockAndShore',
  })[label] ?? null
}

export async function handler({ input, readCapture, writeJson, writeRelationship, map, reject }) {
  const captures = input.captures.captures
  const request = captures[0]?.request
  const id = input.captures.request_identifier
  const args = request?.multiValueQueryString
  const where = "TYPE = 'Permit' AND GLOBALID = '" + id + "'"
  if (captures.length !== 1 || captures[0].name !== 'permit' || request?.method !== 'GET' ||
      request.url !== url || typeof id !== 'string' || !guid.test(id) ||
      Object.keys(args ?? {}).sort().join() !== 'f,outFields,returnGeometry,where' ||
      !Object.entries({ f: 'json', where, outFields: fields, returnGeometry: 'false' })
        .every(([key, value]) => Array.isArray(args[key]) && args[key].length === 1 && args[key][0] === value))
    return reject('INVALID_PERMIT_REQUEST')
  const data = JSON.parse(await readCapture('permit'))
  if (data?.error || data?.exceededTransferLimit || !Array.isArray(data?.features) || data.features.length !== 1)
    return reject('INVALID_PERMIT_RESULT')
  const row = data.features[0]?.attributes
  if (row?.TYPE !== 'Permit' || row.GLOBALID !== id || typeof row.PERMIT_NO !== 'string' ||
      !row.PERMIT_NO.trim() || Object.keys(row).some(key => !fields.split(',').includes(key)))
    return reject('INVALID_PERMIT_RECORD')
  const issued = localDate(row.ISSUED)
  const applied = localDate(row.APPLIED)
  if (!issued || (row.APPLIED != null && (!applied || applied > issued))) return reject('INVALID_PERMIT_DATES')
  // An address in another state is not the property's.
  const [line, city, zip] = ['SITE_ADDR', 'SITE_CITY', 'SITE_ZIP'].map(key => /^(?:FL)?$/i.test(String(row.SITE_STATE ?? '').trim()) ? String(row[key] ?? '') : '')
  const site = address(line, city.trim().toUpperCase(), zip.trim())
  if (!site.street_name && !site.city_name && !site.postal_code) return reject('NO_LOCAL_ADDRESS')
  if (typeof row.PERMITORPROJECTTYPE !== 'string') return reject('INVALID_PERMIT_TYPE')
  const label = row.PERMITORPROJECTTYPE.trim().toUpperCase()
  const permit = {
    permit_number: row.PERMIT_NO,
    permit_issue_date: issued,
    application_received_date: applied,
    improvement_status: 'Permitted',
    improvement_type: category(label),
    improvement_action: / NEW$/.test(label) ? 'New' : / REMODEL$/.test(label) ? 'Alteration' : null,
    completion_date: null, contractor_type: null,
  }
  // APPROVED is not a final inspection. JOBVALUE is not the permit fee.
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await writeJson('address', site)
  await writeJson('property_improvement', permit)
  await writeJson('source_http_request', request)
  await link('property_improvement_has_address', 'property_improvement', 'address')
  await link('property_improvement_has_source_http_request', 'property_improvement', 'source_http_request')
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.permit)
  attribute(map, permit, site)
}

// Record in the work ledger which permit attribute fed each written field. The output `address` is a normalized address.
function attribute(map, permit, site) {
  const from = (key, entity, record, fields) => {
    for (const field of fields) if (record[field] != null)
      map('permit', ['features', 0, 'attributes', key], { entity, field, ...(entity === 'address' && { class: 'normalized_address' }) })
  }
  from('PERMIT_NO', 'property_improvement', permit, ['permit_number'])
  // Only a permit with an issue date is written, so the issue date also makes it Permitted.
  from('ISSUED', 'property_improvement', permit, ['permit_issue_date', 'improvement_status'])
  from('APPLIED', 'property_improvement', permit, ['application_received_date'])
  from('PERMITORPROJECTTYPE', 'property_improvement', permit, ['improvement_type', 'improvement_action'])
  from('SITE_ADDR', 'address', site, ['street_number', 'street_pre_directional_text', 'street_post_directional_text',
    'street_name', 'street_suffix_type', 'unit_identifier', 'route_number'])
  from('SITE_CITY', 'address', site, ['city_name'])
  from('SITE_ZIP', 'address', site, ['postal_code', 'plus_four_postal_code'])
}

// What cannot be read stays null. Only `validate` decides whether the rest is enough.
function address(line, city, postal) {
  const zip = /^(3[2-4]\d{3})(?:-(\d{4}))?$/.exec(postal)
  const local = {
    county_name: 'Polk', state_code: 'FL', country_code: 'US',
    city_name: /^[A-Z][A-Z .'-]*$/.test(city) && !/^(?:NULL|NONE|UNKNOWN|TBD|UNAVAILABLE)$/.test(city) ? city : null,
    postal_code: zip?.[1] ?? null, plus_four_postal_code: zip?.[2] ?? null,
    street_number: null, street_pre_directional_text: null, street_post_directional_text: null,
    street_name: null, street_suffix_type: null, unit_identifier: null, route_number: null,
  }
  let street = line.toUpperCase().trim().replace(/\s+/g, ' ').replace(/\.(?= |$)/g, '').replace(/(?<=#.*)- (?=\w+$)/, '-')
  const unit = /[ ,]+(?:(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)(?:\s+#?\s*|#|(?=\d))|#\s*)([A-Z0-9]+(?:-[A-Z0-9]+)*)$/.exec(street) ??
    /[ ,]+#\s*([A-Z0-9][A-Z0-9 -]*)$/.exec(street) // as printed: # B      992
  if (unit) street = street.slice(0, unit.index)
  const numberless = !/^\d(?!\d*(?:ST|ND|RD|TH) )/.test(street)
  if (!(numberless ? /^(?!(?:.* )?(?:AND|AT|(?<!CUT )OFF?|NEAR) )[A-Z\d '-]+$/ : /^\d+[A-Z]?(?:-\d+| 1\/2)? [A-Z\d '&-]+$/).test(street) ||
      /\b(?:REDACTED|CONFIDENTIAL|EXEMPT|TEST|UNKNOWN|NONE|UNASSIGNED|UNAVAILABLE|TBD|VACANT|UNNAMED|ADDRESS|APT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)\b/.test(street)) return local
  const parts = street.split(' ')
  const number = numberless ? null : parts.splice(0, parts[1] === '1/2' ? 2 : 1).join(' ')
  const directions = {N:'N',S:'S',E:'E',W:'W',NE:'NE',NW:'NW',SE:'SE',SW:'SW',NORTH:'N',SOUTH:'S',EAST:'E',WEST:'W'}
  const suffixes = {
    STREET:'St', AVENUE:'Ave', BOULEVARD:'Blvd', CIRCLE:'Cir', COURT:'Ct', DRIVE:'Dr', HIGHWAY:'Hwy',
    LANE:'Ln', PARKWAY:'Pkwy', PLACE:'Pl', ROAD:'Rd', TERRACE:'Ter', TRAIL:'Trl', WAY:'Way', LOOP:'Loop',
    CROSSING:'Xing', POINT:'Pt', RIDGE:'Rdg', SQUARE:'Sq', COVE:'Cv', PASS:'Pass', RUN:'Run', PATH:'Path',
    WALK:'Walk', BEND:'Bnd', TRACE:'Trce', EXPRESSWAY:'Expy', PLAZA:'Plz', GARDENS:'Gdns', GROVE:'Grv'
  }
  for (const code of Object.values(suffixes)) suffixes[code.toUpperCase()] = code
  const post = (parts.length > 2 || parts.length > 1 && !directions[parts[0]] && !suffixes[parts[0]] && parts[1].length < 3) && directions[parts.at(-1)] ? directions[parts.pop()] : null
  const suffix = parts.length > 1 && suffixes[parts.at(-1)] ? suffixes[parts.pop()] : null
  const pre = parts.length > 1 && directions[parts[0]] ? directions[parts.shift()] : null
  const name = parts.join(' ')
  // Without a number only a clear road is a street.
  const road = suffix && !/^(?:(?:US|STATE|COUNTY)$|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b))/.test(name) || /^(?:(?:STATE|COUNTY|U ?S|OLD) (?:RD|ROAD|HWY|HIGHWAY)|HWY|HIGHWAY|SR|CR|US|INTERSTATE|I)[ -]?(?:17 92|\d+(?:[ -]?A|[B-Z])?)$|^AVE(?:NUE)? [A-Z]$/.test(name)
  if (!(numberless ? road : parseInt(number,10)) || !/[A-Z]/.test(name) || !(suffix ? /^[NSEW]$/ : /^AVE(?:NUE)? [NSEW]$/).test(name) && /\b(?:N|S|E|W|NE|NW|SE|SW)\b/.test(name) ||
      /\b(?:RD|ST|LN|DR|AVE|CT|BLVD|ROAD|DRIVE|STREET) \d+[A-Z]?$/.test(name) && !/^(?:STATE|COUNTY|US) /.test(name))
    return local
  return {
    ...local, street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix, unit_identifier: unit?.[1] || null, route_number: /^(?:(?:US|STATE|COUNTY) )?(?:HWY|HIGHWAY|ROAD|RD) (\d+[A-Z]?)$/.exec(name)?.[1] || null,
  }
}
