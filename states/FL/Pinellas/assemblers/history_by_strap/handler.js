// Fixed ordered schemas. The exporter labels both year columns YEAR_BUILT.
const schemas = {
  RP_PROPERTY_INFO: 'STRAP PARCEL_NUMBER PARCEL_TYPE PROPERTY_USE SUBDIVISION_ID SUBDIVISION SITE_ADDRESS SITE_CITYZIP OWNER1 OWNER2 MAILING_ADDRESS_1 MAILING_ADDRESS_2 MAILING_ADDRESS_3 MAILING_ADDRESS_4 MAILING_CITY MAILING_STATE MAILING_ZIP LEGAL TOTAL_LIVING_SQFT TOTAL_LIVING_UNITS TOTAL_GROSS_SQFT TOTAL_EFF_SQFT YEAR_BUILT YEAR_BUILT OR_BOOK_PAGE SALES_COMP CENSUS EVAC_ZONE ELEVATION_CERT PLAT_BOOK_PAGE ROLL_YEAR CNTY_JST_VALUE CNTY_ASD_VALUE CNTY_TAXABLE_VALUE SCHL_TAXABLE_VALUE MUNI_TAXABLE_VALUE MILLAGE_RATE TAX_DISTRICT TAX_DIST_DSCR SPECIAL_ASSESSMENT TAX_AMOUNT_NO_EX SEAWALL FRONTAGE VIEWS ACREAGE YR_ANNEXED NBORHOOD_CD STATUS LAND_USE_CD CONTAMINATION_YN SUBSIDENCE_YN DLHL_YN VISIBLE_YN TIF_CD TIF_DSCR FUTURE_L1_USE FUTURE_L2_USE FUTURE_L3_USE FUTURE_L4_USE HX_CAP NON_HX_CAP HX_SAVINGS JUST_BUILDING JUST_EXTRA_FEATURES JUST_LAND USE_CD RANGE_TOWNSHIP CURRENT_TAX_DISTRICT CURRENT_TAX_DIST_DSCR WATERFRONT_YN LATITUDE STR_ZIP STR_UNIT STR_SFX_DIR STR_SFX STR_PFX STR_NUM_SFX STR_NUM STR_NAME LONGITUDE STR_CITY'.split(' '),
  RP_SALES_HISTORY: 'STRAP PARCEL_NUMBER OR_BKPG GRANTOR GRANTOR_2 GRANTOR_ADDR_1 GRANTOR_ADDR_2 GRANTOR_CITY GRANTOR_STATE GRANTOR_ZIP GRANTEE GRANTEE_2 GRANTEE_ADDR_1 GRANTEE_ADDR_2 GRANTEE_CITY GRANTEE_STATE GRANTEE_ZIP SALES_DATE PRICE QU_FLG DOC_STAMPS REA_CD TRNS_CD MULTI_SALES_YN VACANT_IMPROVED MONTH_REAL DAY_REAL NOTE IMPORTANCE'.split(' '),
}
// Never include owner names, buyers, sellers, mailing details, notes or unrelated columns in the per-parcel captures.
const kept = {
  RP_PROPERTY_INFO: 'STRAP PARCEL_NUMBER PARCEL_TYPE PROPERTY_USE SUBDIVISION SITE_ADDRESS SITE_CITYZIP LEGAL TOTAL_LIVING_UNITS TOTAL_GROSS_SQFT YEAR_BUILT ROLL_YEAR CNTY_JST_VALUE CNTY_ASD_VALUE CNTY_TAXABLE_VALUE SCHL_TAXABLE_VALUE MUNI_TAXABLE_VALUE MILLAGE_RATE STATUS VISIBLE_YN JUST_BUILDING JUST_LAND LATITUDE LONGITUDE STR_ZIP STR_UNIT STR_SFX_DIR STR_SFX STR_PFX STR_NUM_SFX STR_NUM STR_NAME STR_CITY'.split(' '),
  RP_SALES_HISTORY: 'STRAP PARCEL_NUMBER OR_BKPG SALES_DATE PRICE QU_FLG DOC_STAMPS REA_CD TRNS_CD MULTI_SALES_YN VACANT_IMPROVED MONTH_REAL DAY_REAL IMPORTANCE'.split(' '),
}
const url = 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile'
const isKey = key => typeof key === 'string' && /^(?!0+$)\d{6}[A-Z0-9]{12}$/.test(key)
const localId = key => key.replace(/^(..)(..)(..)(.....)(...)(....)$/, '$3-$2-$1-$4-$5-$6')

// All fields are quoted. Reject new dialects and multiline rows, rather than joining shifted cells.
function parse(text, width) {
  if (!text.startsWith('"') || !text.endsWith('"')) throw Error('Expected a quoted catalog row')
  const fields = text.slice(1, -1).split('","')
  if (fields.length !== width) throw Error('Unexpected Pinellas column count')
  const row = fields.map(s => {
    if (!s.includes('"')) return s.trim()
    if (s.replace(/""/g, '').includes('"')) throw Error('Unescaped quote in catalog row')
    return s.replace(/""/g, '"').trim()
  })
  if (!isKey(row[0]) || localId(row[0]) !== row[1]) throw Error('Conflicting Pinellas parcel identifiers')
  return row
}

export async function assemble({ sources, params, tools, emit }) {
  if (sources.catalog?.length !== 1 || sources.sales_catalog?.length !== 1) throw Error('Expected one Pinellas catalog and one sales history')
  const ids = params?.verification_ids
  if (Object.keys(params || {}).some(k => k !== 'verification_ids') ||
      (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
        !ids.every(isKey) || ids.length !== new Set(ids).size))) throw Error('Invalid verification_ids')
  const wanted = ids && new Set(ids)
  const captures = { RP_PROPERTY_INFO: sources.catalog[0].captures, RP_SALES_HISTORY: sources.sales_catalog[0].captures }
  const files = {}
  const stats = { emitted: 0, excluded: 0, brokenLines: 0, brokenHistories: 0, withoutSales: 0, missingParcel: 0 }
  const store = tools.createSpillStore({ buckets: wanted ? 4 : 256 })
  try {
    for (const [name, columns] of Object.entries(schemas)) {
      const capture = captures[name].find(c => c.name === name.toLowerCase().replace(/_/g, '-'))
      const member = name + '.csv'
      if (capture?.request?.url !== url || capture.request.method !== 'POST' ||
          capture.request.body !== 'hdn_tbl_name=' + name + '&hdn_ftype=csv' ||
          capture.request.multiValueQueryString) throw Error('Unexpected Pinellas request for ' + name)
      const members = tools.listZipMembers(capture)
      if (members.length !== 1 || members[0].name !== member || !members[0].size)
        throw Error('Unexpected Pinellas ZIP for ' + name)
      files[name] = { from: capture, member }
      const cells = kept[name].map(column => [column, columns.indexOf(column)])
      let count = 0
      for (const { text, line } of tools.openLines({ capture, member }, { encoding: 'latin1' })) {
        if (line === 1) {
          if (text !== '"' + columns.join('","') + '"') throw Error('Changed Pinellas schema for ' + name)
          continue
        }
        count++
        const key = text.slice(1, 19)
        if (wanted && !wanted.has(key)) continue
        let row
        try { row = parse(text, columns.length) } catch (error) {
          // A few sales rows contain line breaks. Their parcels get no sales at all, not a shortened history.
          if (name === 'RP_PROPERTY_INFO') throw error
          if (++stats.brokenLines > 100) throw Error('Changed layout of ' + name)
          if (isKey(key)) store.put(key, { broken: true })
          continue
        }
        if (name === 'RP_PROPERTY_INFO' && row[22] !== row[23]) throw Error('Ambiguous YEAR_BUILT columns')
        store.put(key, { name, line, row: Object.fromEntries(cells.map(([column, i]) => [column, row[i]])) })
      }
      if (!count) throw Error('Empty Pinellas table ' + name)
      stats[name] = count
    }
    for (let b = 0; b < store.bucketCount; b++) {
      const groups = new Map()
      for (const { key, value } of store.readBucket(b)) {
        if (!groups.has(key)) groups.set(key, { sales: [] })
        const group = groups.get(key)
        if (value.broken) group.broken = true
        else if (value.name === 'RP_SALES_HISTORY') group.sales.push(value)
        else if (group.parcel) throw Error('Duplicate Pinellas property row')
        else group.parcel = value
      }
      for (const [key, { parcel, sales, broken }] of groups) {
        if (!parcel) { stats.missingParcel++; continue }
        const p = parcel.row
        if (p.VISIBLE_YN !== 'Y' || p.STATUS || p.PARCEL_TYPE === 'ERROR' || !p.SITE_ADDRESS || !p.SITE_CITYZIP ||
            !/^[1-9]\d*$/.test(p.STR_NUM)) { stats.excluded++; continue }
        const record = [{ name: 'property', type: 'json', json: p, provenance: { ...files.RP_PROPERTY_INFO, line: parcel.line } }]
        if (broken) stats.brokenHistories++
        else if (!sales.length) stats.withoutSales++
        else record.push({ name: 'sales', type: 'json', json: sales.map(s => s.row),
          provenance: { ...files.RP_SALES_HISTORY, lines: sales.map(s => s.line) } })
        await emit({ record_key: key, parcel: { parcel_identifier: key }, captures: record })
        stats.emitted++
      }
    }
    if (!stats.emitted || (wanted && stats.emitted !== wanted.size)) throw Error('Missing eligible Pinellas parcels')
    console.log(JSON.stringify(stats))
  } finally { store.close() }
}
