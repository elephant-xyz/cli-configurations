// Fixed ordered schemas. The exporter labels both year columns YEAR_BUILT.
const schemas = {
  RP_PROPERTY_INFO: 'STRAP PARCEL_NUMBER PARCEL_TYPE PROPERTY_USE SUBDIVISION_ID SUBDIVISION SITE_ADDRESS SITE_CITYZIP OWNER1 OWNER2 MAILING_ADDRESS_1 MAILING_ADDRESS_2 MAILING_ADDRESS_3 MAILING_ADDRESS_4 MAILING_CITY MAILING_STATE MAILING_ZIP LEGAL TOTAL_LIVING_SQFT TOTAL_LIVING_UNITS TOTAL_GROSS_SQFT TOTAL_EFF_SQFT YEAR_BUILT YEAR_BUILT OR_BOOK_PAGE SALES_COMP CENSUS EVAC_ZONE ELEVATION_CERT PLAT_BOOK_PAGE ROLL_YEAR CNTY_JST_VALUE CNTY_ASD_VALUE CNTY_TAXABLE_VALUE SCHL_TAXABLE_VALUE MUNI_TAXABLE_VALUE MILLAGE_RATE TAX_DISTRICT TAX_DIST_DSCR SPECIAL_ASSESSMENT TAX_AMOUNT_NO_EX SEAWALL FRONTAGE VIEWS ACREAGE YR_ANNEXED NBORHOOD_CD STATUS LAND_USE_CD CONTAMINATION_YN SUBSIDENCE_YN DLHL_YN VISIBLE_YN TIF_CD TIF_DSCR FUTURE_L1_USE FUTURE_L2_USE FUTURE_L3_USE FUTURE_L4_USE HX_CAP NON_HX_CAP HX_SAVINGS JUST_BUILDING JUST_EXTRA_FEATURES JUST_LAND USE_CD RANGE_TOWNSHIP CURRENT_TAX_DISTRICT CURRENT_TAX_DIST_DSCR WATERFRONT_YN LATITUDE STR_ZIP STR_UNIT STR_SFX_DIR STR_SFX STR_PFX STR_NUM_SFX STR_NUM STR_NAME LONGITUDE STR_CITY'.split(' '),
  RP_PERMITS: 'STRAP PARCEL_NUMBER PERMIT_NUMBER PERMIT_TYPE PERMIT_DSCR AGENCY_ID AGENCY_NAME ISSUE_DT SIGN_OFF_DT EST_VAL PERMIT_YEAR'.split(' '),
}
const url = 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile'
const isKey = key => typeof key === 'string' && /^(?!0+$)\d{6}[A-Z0-9]{12}$/.test(key)
const localId = key => key.replace(/^(..)(..)(..)(.....)(...)(....)$/, '$3-$2-$1-$4-$5-$6')

// All fields are quoted. Reject new dialects and multiline rows, rather than joining shifted cells.
function parse(text, width) {
  if (!text.startsWith('"') || !text.endsWith('"')) throw Error('Expected a quoted catalog row')
  const fields = text.slice(1, -1).split('","')
  if (fields.length !== width) throw Error('Unexpected Pinellas column count')
  return fields.map(s => {
    if (!s.includes('"')) return s.trim()
    if (s.replace(/""/g, '').includes('"')) throw Error('Unescaped quote in catalog row')
    return s.replace(/""/g, '"').trim()
  })
}

const directory = 'https://www.pcpao.gov/tools-data/data-downloads/raw-database-files'
const validNumber = s => typeof s === 'string' && /^(?!PI\d{6})[A-Z0-9][A-Z0-9./-]{2,59}$/.test(s) && /[1-9]/.test(s)

function releaseInfo(sources, tools) {
  const release = sources.permit_release?.[0]
  const capture = release?.captures[0]
  const day = release?.request_identifier
  if (sources.permit_release?.length !== 1 || release.captures.length !== 1 ||
      capture?.request?.method !== 'GET' || capture.request.url !== directory ||
      capture.name !== 'release' || !/^20\d\d-\d\d-\d\d$/.test(day) ||
      new Date(day).toISOString().slice(0,10) !== day) throw Error('Expected one dated Pinellas directory')
  const html = tools.readText(capture)
  const label = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[Number(day.slice(5,7))-1]
  for (const table of Object.keys(schemas)) {
    const parts = html.split('fname="' + table + '" ftype="csv"')
    const stamp = parts[1]?.split('</li>')[0].match(/class="sp-updated-date">([A-Z][a-z]{2}) (\d\d?),/)
    if (parts.length !== 2 || !stamp || stamp[1] !== label || Number(stamp[2]) !== Number(day.slice(8)))
      throw Error('Directory date mismatch for ' + table)
  }
  return { day, capture }
}

function file(caps, table, day, tools) {
  const from = caps.find(c => c.name === table.toLowerCase().replace(/_/g,'-'))
  const member = table + '.csv'
  if (from?.request?.url !== url || from.request.method !== 'POST' ||
      from.request.body !== 'hdn_tbl_name=' + table + '&hdn_ftype=csv' ||
      from.request.multiValueQueryString) throw Error('Unexpected Pinellas download request')
  const members = tools.listZipMembers(from)
  if (members.length !== 1 || members[0].name !== member || !members[0].size)
    throw Error('Unexpected catalog member')
  // Single-member ZIP. Its DOS date is the local publication day, not the permit issue date.
  const reader = tools.openChunks(from, { chunkBytes: 1024 })
  try {
    const h = reader.next().bytes
    const bits = h[12] + 256*h[13]
    const localDay = [1980+(bits>>9), (bits>>5)&15, bits&31].map(x => String(x).padStart(2,'0')).join('-')
    if (h[0] !== 80 || h[1] !== 75 || h[2] !== 3 || h[3] !== 4 || localDay !== day)
      throw Error('Catalog and listed release differ for ' + table)
  } finally { reader.close() }
  return { from, member }
}

function* rows(tools, file, columns) {
  let count = 0
  for (const { line, text } of tools.openLines({capture:file.from, member:file.member}, {encoding:'latin1'})) {
    if (line === 1) {
      if (text !== '"' + columns.join('","') + '"') throw Error('Unexpected header for ' + file.member)
      continue
    }
    const row = parse(text,columns.length)
    if (!isKey(row[0]) || localId(row[0]) !== row[1]) throw Error('Inconsistent STRAP and parcel number')
    count++
    yield { row, line }
  }
  if (!count) throw Error('Empty ' + file.member)
}

export async function assemble({ sources, tools, params, emit }) {
  const release = releaseInfo(sources,tools)
  const caps = sources.catalog?.[0]?.captures
  if (sources.catalog?.length !== 1 || caps?.length !== 3) throw Error('Expected one shared Pinellas catalog')
  const permits = file(caps,'RP_PERMITS',release.day,tools)
  const sites = file(caps,'RP_PROPERTY_INFO',release.day,tools)
  const ids = params?.verification_ids
  if (Object.keys(params || {}).some(k => k !== 'verification_ids') ||
      (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      !ids.every(validNumber) || new Set(ids).size !== ids.length))) throw Error('Invalid verification_ids')
  const wanted = ids && new Set(ids)
  const selected = wanted && new Set()
  const numbers = tools.createSpillStore({buckets:wanted ? 4 : 256})
  const parcels = tools.createSpillStore({buckets:wanted ? 4 : 256})
  const stats = { unsupported: 0, repeatedNumbers: 0, missingSite: 0, emitted: 0 }
  try {
    // Resolve uniqueness before filtering out invalid sites or dates. Repeated
    // numbers can describe different agencies, multiple lots or multiple jobs.
    for (const value of rows(tools,permits,schemas.RP_PERMITS)) {
      const number = value.row[2].toUpperCase()
      if (!validNumber(number)) { stats.unsupported++; continue }
      if (!wanted || wanted.has(number)) numbers.put(number,value)
    }
    for (let i=0; i<numbers.bucketCount; i++) {
      const group = new Map()
      for (const {key,value} of numbers.readBucket(i)) group.set(key,group.has(key) ? null : value)
      for (const [number,permit] of group) {
        if (!permit) { stats.repeatedNumbers++; continue }
        const row = permit.row
        if (row[2] !== number || !row[5] || !row[6] || !/^(?:19[7-9]|20\d)\d-\d\d-\d\d 00:00:00$/.test(row[7]) ||
            row[7].slice(0,10) > release.day) { stats.unsupported++; continue }
        selected?.add(row[0])
        parcels.put(row[0],{permit})
      }
    }
    for (const {row,line} of rows(tools,sites,schemas.RP_PROPERTY_INFO)) {
      if (selected && !selected.has(row[0])) continue
      const site = {}
      for (const index of [0,1,2,6,7,47,52,71,72,73,74,75,76,77,78,80])
        site[schemas.RP_PROPERTY_INFO[index]] = row[index]
      parcels.put(row[0],{site,line})
    }
    for (let i=0; i<parcels.bucketCount; i++) {
      const joined = new Map()
      for (const {key,value} of parcels.readBucket(i)) {
        if (!joined.has(key)) joined.set(key,{ permits:[] })
        const group = joined.get(key)
        if (value.permit) group.permits.push(value.permit)
        else if (group.property) throw Error('Duplicate property row')
        else group.property = value
      }
      for (const {property,permits:items} of joined.values()) {
        const p = property?.site
        if (!p || p.VISIBLE_YN !== 'Y' || p.STATUS || !p.SITE_ADDRESS || !/^[1-9]\d*$/.test(p.STR_NUM)) {
          stats.missingSite += items.length
          continue
        }
        for (const {row,line} of items) {
          await emit({record_key:row[2], parcel:{parcel_identifier:p.STRAP}, captures:[
            {name:'permit',type:'json',json:row,provenance:{...permits,line}},
            {name:'property',type:'json',json:p,provenance:{...sites,line:property.line}},
            {name:'release',type:'json',json:{date:release.day},provenance:{from:release.capture,selector:'.sp-updated-date'}}
          ]})
          stats.emitted++
        }
      }
    }
    console.log(JSON.stringify(stats))
    if (!stats.emitted) throw Error('No eligible dated Pinellas permits')
  } finally { numbers.close(); parcels.close() }
}
