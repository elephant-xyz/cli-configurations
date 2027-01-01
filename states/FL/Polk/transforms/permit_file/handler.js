// A permit as the issuing agency reported it to the Polk County Property Appraiser.
const url = 'https://www.polkflpa.gov/FTPPage/downloader.ashx'
const isFile = (request, name) => request?.method === 'GET' && request.url === url &&
  request.multiValueQueryString?.filename?.join() === 'ftp_' + name + '.zip'

// The file holds 1899-12-30 for no date, and some years that were mistyped.
function day(value) {
  const iso = /^((?:19[2-9]|20\d)\d-\d\d-\d\d) \d\d:\d\d:\d\d(?:\.\d+)?$/.exec(value)?.[1]
  return iso && iso <= new Date().toISOString().slice(0, 10) ? iso : null
}

// What the description says about the work. For a line typed NEW it must say so first: a new house may list its pool.
const work = [
  [/^DEMO(?!.*\b(?:NEW|BUILD|REPLACE|INSTALL)\b)/, 'Demolition', 'Remove'],
  [/\bRE[ -]?ROOF|\bROOF REPLACEMENT|\bREPLACE(?: EXISTING)? ROOF/, 'Roofing', 'Replacement'],
  [/\bSOLAR\b|\bPHOTO[- ]?VOLTAIC/, 'Solar'],
  [/\b(?:A\/?C|HVAC)\b.*\bCHANGE[- ]?OUT/, 'MechanicalHVAC', 'Replacement'],
  [/\b(?:SCREEN|SCRN|POOL) (?:ROOM|RM|ENCL|PORCH|CAGE)/, 'ScreenEnclosure'],
  [/\bPOOL\b/, 'PoolSpaInstallation'],
  [/(?<!LOADING )\bDOCK\b|\bSEA ?WALL\b|\bBOAT ?HOUSE\b/, 'DockAndShore'],
  [/\bFENCE\b/, 'Fencing'],
  [/\bADDITION/, 'BuildingAddition', 'Addition'],
  [/\bREMODEL|^RENOVATION/, null, 'Alteration'],
  [/^REPLACE (?!.*\b(?:NEW|SFR|MH|MOBILE|HOME|HOUSE)\b)/, null, 'Replacement'],
  [/^(?:FOUNDATION )?REPAIR/, null, 'Repair'],
]

export async function handler({ input, readCapture, writeJson, writeRelationship, map, reject }) {
  const { captures, request_identifier: key } = input.captures
  const [capture] = captures
  if (captures.length !== 1 || !isFile(capture.request, 'permit')) return reject('INVALID_PERMIT_REQUEST')
  const { permit: row, unit, site, site_request: siteRequest } = JSON.parse(await readCapture(capture.name))
  if (row?.PARCEL_ID + '-' + row?.ID !== key || !['permit', 'permit-' + key].includes(capture.name) ||
      !/^(?!0+$)\d{18}$/.test(row.PARCEL_ID) || !row.PERMIT_NUM || !isFile(siteRequest, 'site'))
    return reject('INVALID_PERMIT_RECORD')
  const own = site?.STR ? null : ownAddress(row, unit)
  const fromSite = site && !own?.street_name
  const place = fromSite ? siteAddress(site, unit) : own
  if (!place?.street_name && !place?.city_name && !place?.postal_code) return reject('NO_LOCAL_ADDRESS')
  const type = row.PERMIT_TYPE.toUpperCase()
  const text = row.DSCR.toUpperCase().replace(/^(?:(?:NEW|RES|INSTALL|TOTAL|FULL|INT(?:ERIOR)?|IN-?GROUND) )+/, '')
  const said = work.find(([words]) => / NEW$/.test(type) ? text.search(words) === 0 : words.test(text))
  const issued = day(row.ISSUE_DT)
  // Only the certificate of occupancy and the final inspection say that the work is done. STATUS is the appraiser's.
  const after = value => { const date = day(value); return date && !(date < issued) ? date : null }
  const completed = after(row.CO_DT)
  const inspected = after(row.FINAL_DT)
  const improvement = {
    permit_number: row.PERMIT_NUM,
    permit_issue_date: issued,
    final_inspection_date: inspected,
    completion_date: completed,
    improvement_type: said ? said[1] : { 'RES NEW': 'ResidentialConstruction', 'COM NEW': 'CommercialConstruction',
      'RES ADDN': 'BuildingAddition', 'COM ADDN': 'BuildingAddition', 'DE MH': 'MobileHomeRV' }[type] ?? null,
    improvement_action: said?.[2] ?? (/ NEW$/.test(type) ? 'New' : / ADDN$/.test(type) ? 'Addition' : null),
    improvement_status: completed || inspected ? 'Completed' : issued && row.STATUS_DSCR !== 'Void' ? 'Permitted' : null,
    contractor_type: null,
  }
  await writeJson('property_improvement', improvement)
  await writeJson('normalized_address', place)
  await writeJson('parcel', { parcel_identifier: row.PARCEL_ID })
  const record = { permit: row, unit, site }
  const from = (entity, field, ...selectors) => {
    for (const selector of selectors)
      if (selector.reduce((value, key) => value?.[key], record)) map(capture.name, selector, { entity, field })
  }
  const cell = key => ['permit', key]
  for (const [field, key] of [['permit_number', 'PERMIT_NUM'], ['permit_issue_date', 'ISSUE_DT'],
    ['final_inspection_date', 'FINAL_DT'], ['completion_date', 'CO_DT']])
    if (improvement[field] != null) from('property_improvement', field, cell(key))
  if (improvement.improvement_type) from('property_improvement', 'improvement_type', cell(said?.[1] ? 'DSCR' : 'PERMIT_TYPE'))
  if (improvement.improvement_action) from('property_improvement', 'improvement_action', cell(said?.[2] ? 'DSCR' : 'PERMIT_TYPE'))
  if (improvement.improvement_status === 'Completed') from('property_improvement', 'improvement_status', cell(completed ? 'CO_DT' : 'FINAL_DT'))
  if (improvement.improvement_status === 'Permitted') from('property_improvement', 'improvement_status', cell('ISSUE_DT'), cell('STATUS_DSCR'))
  for (const [field, selectors] of Object.entries(addressSources(place, row, unit, site?.STR ? site : null)))
    from('normalized_address', field, ...selectors)
  from('parcel', 'parcel_identifier', cell('PARCEL_ID'))
  await writeJson('permit_request', capture.request)
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  await link('property_improvement_has_source_http_request', 'property_improvement', 'permit_request')
  await link('parcel_has_source_http_request', 'parcel', 'permit_request')
  const document = input.capture_documents[capture.name]
  await link('source_http_request_has_source_document', 'permit_request', document)
  if (fromSite) {
    await writeJson('site_request', siteRequest)
    await link('source_http_request_has_source_document', 'site_request', document)
  }
  await link('normalized_address_has_source_http_request', 'normalized_address', fromSite ? 'site_request' : 'permit_request')
}

const suffixes = {
  STREET:'St', AVENUE:'Ave', BOULEVARD:'Blvd', CIRCLE:'Cir', COURT:'Ct', DRIVE:'Dr', HIGHWAY:'Hwy',
  LANE:'Ln', PARKWAY:'Pkwy', PLACE:'Pl', ROAD:'Rd', TERRACE:'Ter', TRAIL:'Trl', WAY:'Way', LOOP:'Loop',
  CROSSING:'Xing', POINT:'Pt', RIDGE:'Rdg', SQUARE:'Sq', COVE:'Cv', PASS:'Pass', RUN:'Run', PATH:'Path',
  WALK:'Walk', BEND:'Bnd', TRACE:'Trce', EXPRESSWAY:'Expy', PLAZA:'Plz', GARDENS:'Gdns', GROVE:'Grv'
}
for (const code of Object.values(suffixes)) suffixes[code.toUpperCase()] = code
const shorter = { AV: 'AVE', BL: 'BLVD', BLV: 'BLVD', LP: 'LOOP', TR: 'TRL', TERR: 'TER', WY: 'WAY' }
const isDirection = word => /^(?:N|S|E|W|NE|NW|SE|SW)$/.test(word)

const inlineUnit = / (?:(?:APT|UNIT|SUITE|STE|LOT|BLDG) #?|# ?)([A-Z0-9-]+)$/i
const unitOf = text => text.toUpperCase().replace(/^(?:#|APT|UNIT|STE\.?|LOT)\s*#?/, '').trim()

function siteAddress({ STR_NUM, STR_NUM_SFX, STR_PFX, STR, STR_SFX, STR_SFX_DIR, STR_UNIT, CITY, ZIP }, unit) {
  return address(Number(STR_NUM) ? [STR_NUM, STR_NUM_SFX].filter(Boolean).join(' ') : null,
    STR ? [STR_PFX, STR, STR_SFX, STR_SFX_DIR] : [], unitOf(STR_UNIT) || unit, CITY, ZIP)
}

function ownAddress({ SITE_NUM, SITE_PFX, SITE_STR, SITE_TP, SITE_APT }, unit) {
  const own = /^[1-9]\d{0,5}(?:[ -]?[A-Z])?(?:[- ]\d+(?:\/\d+)?)?$/i.exec(SITE_NUM)?.[0]
  const line = /^([1-9]\d*) (.+)$/.exec(SITE_STR)
  const number = own ?? line?.[1]
  const street = (own ? SITE_STR : line?.[2] ?? SITE_STR).replace(inlineUnit, '')
  const end = [SITE_TP, SITE_APT.toUpperCase()].map(word => shorter[word] ?? word)
  if (!suffixes[end[1]] && !isDirection(end[1])) end.pop()
  return number || /[A-Z]/i.test(street) && !/^(?:LOT|UNIT|APT|SUITE|STE|BLDG)\b|\b(?:ADDRESS|NO STREET|NOT ASSIGNED|VACANT|REDACTED|EXEMPT|UNAVAILABLE|NULL)\b/i.test(street) ? address(number ?? null, [SITE_PFX, street, ...end], unit) : null
}

// Name the keys of the record (permit line, its unit and parcel site) that fed each written address part. A street part
// comes from the street cells that hold one of its words, or from all of them when none does.
function addressSources(place, row, unit, site) {
  const own = site ? null : ['SITE_PFX', 'SITE_STR', 'SITE_TP', 'SITE_APT']
  const street = (own ?? ['STR_PFX', 'STR', 'STR_SFX', 'STR_SFX_DIR'])
    .map(key => [site ? 'site' : 'permit', key]).filter(([, key]) => (site ?? row)[key])
  const words = text => text.toUpperCase().replace(/[.,']/g, ' ').trim().split(/\s+/).map(word => shorter[word] ?? word)
  const holding = value => {
    const parts = String(value).toUpperCase().split(' ')
    const found = street.filter(([, key]) => words((site ?? row)[key]).some(word => parts.includes(word) || parts.includes(suffixes[word]?.toUpperCase())))
    return found.length ? found : street
  }
  const sources = {}
  for (const field of ['street_pre_directional_text', 'street_name', 'street_suffix_type', 'street_post_directional_text'])
    if (place[field] != null) sources[field] = holding(place[field])
  if (place.street_number != null)
    sources.street_number = site ? [['site', 'STR_NUM'], ['site', 'STR_NUM_SFX']] : [['permit', place.street_number === row.SITE_NUM ? 'SITE_NUM' : 'SITE_STR']]
  if (place.unit_identifier != null)
    sources.unit_identifier = site && unitOf(site.STR_UNIT) ? [['site', 'STR_UNIT']] : unit ? [['unit']] : holding(place.unit_identifier)
  if (place.city_name != null) sources.city_name = [['site', 'CITY']]
  for (const field of ['postal_code', 'plus_four_postal_code']) if (place[field] != null) sources[field] = [['site', 'ZIP']]
  return sources
}

// Same parts as the County group, so that a shared address gets one CID.
// What cannot be read stays null. Only `validate` decides whether the rest is enough.
function address(number, street, unit, city, zip) {
  const line = street.join(' ').toUpperCase().replace(/[.,']/g, '').replace(/\s+/g, ' ').trim()
  const inline = inlineUnit.exec(line)
  const parts = line.slice(0, inline?.index).split(' ')
  const post = parts.length > 1 && isDirection(parts.at(-1)) && !/^AVE(?:NUE)? [A-Z]$/.test(line) ? parts.pop() : null
  const suffix = parts.length > 1 && suffixes[parts.at(-1)] ? suffixes[parts.pop()] : null
  const pre = parts.length > 1 && isDirection(parts[0]) ? parts.shift() : null
  const name = parts.join(' ')
  const local = {
    county_name: 'Polk', state_code: 'FL', country_code: 'US',
    city_name: city?.toUpperCase() || null, postal_code: /^\d{5}/.exec(zip)?.[0] ?? null, plus_four_postal_code: /^\d{5}-(\d{4})$/.exec(zip)?.[1] ?? null,
    street_number: null, street_pre_directional_text: null, street_post_directional_text: null,
    street_name: null, street_suffix_type: null, unit_identifier: null, route_number: null,
  }
  if (!/[A-Z\d]/.test(name) || !(suffix ? /^[NSEW]$/ : /^AVE(?:NUE)? [NSEW]$/).test(name) && /\b(?:NE|NW|SE|SW)\b|^[NESW]\b(?! [A-Z]\b)|^[NS] [EW]\b|\b[NESW]$/.test(name) || /\b(?:UNKNOWN|NONE|UNASSIGNED|TBD|UNNAMED|CONFIDENTIAL)\b/.test(name)) return local
  return {
    ...local, street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix,
    unit_identifier: unit ?? inline?.[1] ?? null,
  }
}
