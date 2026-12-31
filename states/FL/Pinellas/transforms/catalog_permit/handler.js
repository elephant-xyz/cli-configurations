const catalog = 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile'
const directions = /^(?:N|S|E|W|NE|NW|SE|SW)?$/
const suffixes = 'Ave Dr St Blvd Rd Way Ln Ct Cir Ter Pl Trl Pkwy Loop Is Pt Plz Psge Trce Run Cswy Path Grn Hwy Xing Sq Rdg Row Cv Shl Bnd Pass Lndg Vis Gln Crk Vw Cor Cres Vlg Isle Blf'.split(' ')

// A possessive at the end reads as the direction S. The Postal Service leaves the apostrophe out.
const streetName = name => name.replace(/'S$/, 'S')

function situs(p) {
  const street = [p.STR_NUM,p.STR_NUM_SFX,p.STR_PFX,p.STR_NAME,p.STR_SFX,p.STR_SFX_DIR,p.STR_UNIT].filter(Boolean).join(' ')
  // The county files the direction of "US HIGHWAY 19 N" in the street type column.
  const shifted = p.STR_SFX && !p.STR_SFX_DIR && directions.test(p.STR_SFX)
  const suffix = suffixes.find(s => s.toUpperCase() === p.STR_SFX)
  // It also files it in the name.
  const highway = !p.STR_SFX && !p.STR_SFX_DIR && /^(US HIGHWAY \d+) ([NS])$/.exec(p.STR_NAME)
  const name = highway ? highway[1] : p.STR_NAME
  const zip = /^(?!00000)(\d{5})(?:-(\d{4}))?$/.exec(p.STR_ZIP)
  const unit = p.STR_UNIT?.replace(/^(?:STE\. ?)?#\s*/, '')
  if (p.SITE_ADDRESS !== street || p.SITE_CITYZIP !== p.STR_CITY + ', FL ' + p.STR_ZIP ||
      !/^[A-Z][A-Z '-]*$/.test(p.STR_CITY) || !zip ||
      !/^[1-9]\d*$/.test(p.STR_NUM) || !/^(?:[A-Z]|1\/2)?$/.test(p.STR_NUM_SFX) ||
      !directions.test(p.STR_PFX) || !directions.test(p.STR_SFX_DIR) || (p.STR_SFX && !suffix && !shifted) ||
      !/^[A-Z0-9 .'-]+$/.test(name) || /(?<!')\b(?:N|S|E|W|NW|NE|SW|SE|UNKNOWN|UNASSIGNED|TBD)\b/.test(name) ||
      (p.STR_UNIT && !/^[A-Z0-9][A-Z0-9 .-]*$/.test(unit))) return null
  return {
    city_name: p.STR_CITY, county_name: 'Pinellas', country_code: 'US', state_code: 'FL',
    postal_code: zip[1], plus_four_postal_code: zip[2] || null,
    street_number: [p.STR_NUM, p.STR_NUM_SFX].filter(Boolean).join(' '),
    street_name: streetName(name), street_suffix_type: suffix || null,
    street_pre_directional_text: p.STR_PFX || null, street_post_directional_text: highway?.[2] || (shifted ? p.STR_SFX : p.STR_SFX_DIR) || null,
    unit_identifier: unit || null, route_number: null
  }
}

// The catalog column each written address field came from.
function situsColumns(p, address) {
  const post = address.street_post_directional_text
  return [
    ['city_name', 'STR_CITY'], ['postal_code', 'STR_ZIP'], ['plus_four_postal_code', 'STR_ZIP'],
    ['street_number', 'STR_NUM'], ['street_number', p.STR_NUM_SFX && 'STR_NUM_SFX'], ['street_name', 'STR_NAME'],
    ['street_suffix_type', 'STR_SFX'], ['street_pre_directional_text', 'STR_PFX'], ['unit_identifier', 'STR_UNIT'],
    ['street_post_directional_text', p.STR_SFX_DIR ? 'STR_SFX_DIR' : p.STR_SFX === post ? 'STR_SFX' : 'STR_NAME']
  ].filter(([field, column]) => column && address[field] != null)
}

const permitTypes = {
  POOL: 'PoolSpaInstallation', 'SPA/JAC/HT': 'PoolSpaInstallation', DOCK: 'DockAndShore',
  'SEA WALL': 'DockAndShore', FENCE: 'Fencing', 'WINDOWS/DOORS': 'ExteriorOpeningsAndFinishes',
  DEMOLITION: 'Demolition', 'BUILDING MOVE': 'StructureMove', FIRESPRINK: 'FireProtectionSystem',
  PLUMBING: 'Plumbing', ELECTRICAL: 'Electrical', 'SOLAR PANELS': 'Solar',
  'HEAT/AIR': 'MechanicalHVAC', ROOF: 'Roofing'
}
function date(value) {
  const iso = value.match(/^((?:19|20)\d{2}-\d{2}-\d{2}) 00:00:00$/)?.[1]
  return iso && Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso ? iso : null
}

const directory = 'https://www.pcpao.gov/tools-data/data-downloads/raw-database-files'
export async function handler({input, readCapture, writeJson, writeRelationship, reject, map}) {
  const caps = input.captures.captures
  if (caps.length !== 3 || caps.map(c=>c.name).sort().join(',') !== 'permit,property,release')
    return reject('INVALID_CATALOG_CAPTURE')
  for (const c of caps) {
    const q = c.request
    if (c.name === 'release') {
      if (q?.method !== 'GET' || q.url !== directory || q.multiValueQueryString ||
          c.provenance?.source_id !== 'permit_release') return reject('INVALID_RELEASE_REQUEST')
    } else {
      const table = c.name === 'permit' ? 'RP_PERMITS' : 'RP_PROPERTY_INFO'
      if (q?.method !== 'POST' || q.url !== catalog || q.multiValueQueryString ||
          q.body !== 'hdn_tbl_name=' + table + '&hdn_ftype=csv' ||
          c.provenance?.source_id !== 'catalog' || c.provenance.member !== table+'.csv')
        return reject('INVALID_CATALOG_REQUEST')
    }
  }
  const p = JSON.parse(await readCapture('property'))
  const row = JSON.parse(await readCapture('permit'))
  const day = JSON.parse(await readCapture('release'))?.date
  const key = p?.STRAP
  if (typeof key !== 'string' || !/^(?!0+$)\d{6}[A-Z0-9]{12}$/.test(key) ||
      key !== input.parcel?.parcel_identifier ||
      p.PARCEL_NUMBER !== key.replace(/^(..)(..)(..)(.....)(...)(....)$/, '$3-$2-$1-$4-$5-$6') ||
      p.VISIBLE_YN !== 'Y' || p.STATUS !== '' || !['Residential','Condo','Commercial','Both'].includes(p.PARCEL_TYPE))
    return reject('INVALID_PARCEL_IDENTITY')
  if (!Array.isArray(row) || row.length !== 11 || row.some(s=>typeof s !== 'string') ||
      row[0] !== key || row[1] !== p.PARCEL_NUMBER || row[2] !== input.captures.request_identifier ||
      !/^(?!PI\d{6})[A-Z0-9][A-Z0-9./-]{2,59}$/.test(row[2]) || !/[1-9]/.test(row[2]) || !row[5] || !row[6])
    return reject('INVALID_PERMIT_IDENTITY')
  const issue = date(row[7])
  // An empty date cell of the county's software reads 1899-12-30.
  const close = row[8] === '1899-12-30 00:00:00' ? '' : row[8]
  const closed = date(close)
  if (typeof day !== 'string' || date(day + ' 00:00:00') !== day || !issue ||
      issue < '1970-01-01' || issue > day || (close && (!closed || closed < issue || closed > day)))
    return reject('INVALID_PERMIT_DATE')
  const site = situs(p)
  if (!site) return reject('INVALID_PROPERTY_SITUS')
  const improvement = {
    permit_number:row[2], permit_issue_date:issue,
    improvement_type: Object.hasOwn(permitTypes,row[4]) ? permitTypes[row[4]] : null,
    improvement_status: null, completion_date:null, contractor_type:null
  }
  if (closed) improvement.permit_close_date = closed
  const parcel_identifier = key.replace(/^(..)(..)(..)(.....)(...)(....)$/, '$1 $2 $3 $4 $5 $6')
  const link = (type,from,to) => writeRelationship({ type, name: from + '_to_' + to, from, to })
  await writeJson('property_improvement',improvement)
  await writeJson('normalized_address',site)
  await writeJson('parcel',{parcel_identifier})
  // Record which catalog cell fed each written field. Call it only for written fields.
  const from = (capture, selector, entity, ...fields) => {
    for (const field of fields) map(capture, selector, { entity, field })
  }
  from('permit', [2], 'property_improvement', 'permit_number')
  from('permit', [7], 'property_improvement', 'permit_issue_date')
  if (improvement.improvement_type) from('permit', [4], 'property_improvement', 'improvement_type')
  if (closed) from('permit', [8], 'property_improvement', 'permit_close_date')
  for (const [field, column] of situsColumns(p, site)) from('property', [column], 'normalized_address', field)
  from('property', ['STRAP'], 'parcel', 'parcel_identifier')
  await link('property_improvement_has_address','property_improvement','normalized_address')
  await link('parcel_has_property_improvement','parcel','property_improvement')
  for (const c of caps) {
    const name = 'source_http_request_'+c.name
    await writeJson(name,c.request)
    if (c.name === 'property') {
      await link('normalized_address_has_source_http_request','normalized_address',name)
      await link('parcel_has_source_http_request','parcel',name)
    } else await link('property_improvement_has_source_http_request','property_improvement',name)
    const doc = input.capture_documents?.[c.name]
    if (doc) await link('source_http_request_has_source_document',name,doc)
  }
}
