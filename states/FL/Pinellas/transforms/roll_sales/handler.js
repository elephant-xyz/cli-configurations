const catalog = 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile'
const tables = { property: ['catalog', 'RP_PROPERTY_INFO'], sales: ['sales_catalog', 'RP_SALES_HISTORY'] }
const directions = /^(?:N|S|E|W|NE|NW|SE|SW)?$/
const suffixes = 'Ave Dr St Blvd Rd Way Ln Ct Cir Ter Pl Trl Pkwy Loop Is Pt Plz Psge Trce Run Cswy Path Grn Hwy Xing Sq Rdg Row Cv Shl Bnd Pass Lndg Vis Gln Crk Vw Cor Cres Vlg Isle Blf'.split(' ')

// Words and ordinals only: a lone letter, a number or a dash may belong to the house number, a unit or a range.
const clearName = /^(?:[A-Z']{2,}|\d+(?:ST|ND|RD|TH))(?: (?:[A-Z']{2,}|\d+(?:ST|ND|RD|TH)))*$/

// Without a street type, a street type inside the name or a written unit may mean "SAMPLE AVE REAR".
const writtenUnit = /\b(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|BUILDING|FLOOR|PH|PENTHOUSE|REAR|FRONT|UPPER|LOWER|GARAGE|CARPORT|SLIP)\b| (?:AVE|BLVD|CIR|CT|DR|HWY|LN|PKWY|PL|RD|ST|TER|TRL|WAY) /
const ownHouse = a => clearName.test(a.street_name) && Boolean(a.street_suffix_type || !writtenUnit.test(a.street_name))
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

function amount(value) {
  return /^\d+(?:\.\d+)?$/.test(value) && Number(value) < Number.MAX_SAFE_INTEGER ? Number(value) : null
}

const undated = sale => sale.SALES_DATE.startsWith('1899-01-01')
// The appraiser gives the last day of the month or year when it does not know the day or the month,
// and January 1, 1899 when it knows no date.
function saleDate(sale) {
  const iso = sale.SALES_DATE.match(/^((?:18|19|20)\d{2}-\d{2}-\d{2}) \d{2}:\d{2}:\d{2}$/)?.[1]
  if (!iso || !Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) return undefined
  return sale.MONTH_REAL === 'Y' && sale.DAY_REAL === 'Y' && !undated(sale) ? iso : null
}
// Only the known part, so that a filled-in December 31 does not rank before a dated sale of that year.
const known = sale => sale.SALES_DATE.slice(0, undated(sale) ? 0 : sale.MONTH_REAL !== 'Y' ? 4 : sale.DAY_REAL !== 'Y' ? 7 : 10)

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, skip, map }) {
  const data = {}, requests = {}
  for (const [name, [source, table]] of Object.entries(tables)) {
    const c = input.captures.captures.find(c => c.name === name)
    if (!c && name === 'sales') return skip('NO_SALES')
    if (c?.request?.url !== catalog || c.request.method !== 'POST' ||
        c.request.body !== 'hdn_tbl_name=' + table + '&hdn_ftype=csv' || c.request.multiValueQueryString ||
        c.provenance?.member !== table + '.csv' || c.provenance.source_id !== source)
      return reject('INVALID_CATALOG_CAPTURE')
    data[name] = JSON.parse(await readCapture(name))
    requests[name] = c.request
  }
  const { property: p, sales: rows } = data
  const key = p?.STRAP
  if (typeof key !== 'string' || !/^(?!0+$)\d{6}[A-Z0-9]{12}$/.test(key) ||
      key !== input.captures.request_identifier || key !== input.parcel?.parcel_identifier ||
      p.PARCEL_NUMBER !== key.replace(/^(..)(..)(..)(.....)(...)(....)$/, '$3-$2-$1-$4-$5-$6') ||
      p.VISIBLE_YN !== 'Y' || p.STATUS !== '' || !['Residential','Condo','Commercial','Both'].includes(p.PARCEL_TYPE))
    return reject('INVALID_PARCEL_IDENTITY')
  const address = situs(p)
  if (!address) return reject('INVALID_PROPERTY_SITUS')
  const parcel_identifier = key.replace(/^(..)(..)(..)(.....)(...)(....)$/, '$1 $2 $3 $4 $5 $6')
  const built = amount(p.TOTAL_GROSS_SQFT) > 0
  // Many condominium villas have their own house number and no unit: publish the building and leave out the estate type.
  // A common area belongs to the association and is not a unit.
  const unit = p.PARCEL_TYPE === 'Condo' && /\bCONDO(?:MINIUM)?\b/i.test(p.PROPERTY_USE) && !/\bcommon area\b/i.test(p.PROPERTY_USE) &&
    !(built && !address.unit_identifier && ownHouse(address))
  // The lexicon needs a unit in the address of a condominium.
  if (unit && !address.unit_identifier) return reject('MISSING_CONDO_UNIT')
  const property = {
    parcel_identifier, property_type: unit ? 'Unit' : built ? 'Building' : 'LandParcel',
    property_legal_description_text: p.LEGAL || null
  }
  if (unit) property.ownership_estate_type = 'Condominium'
  if (['Commercial','Residential'].includes(p.PARCEL_TYPE)) property.property_usage_type = p.PARCEL_TYPE
  if (built) property.build_status = 'Improved'
  if (/^[1-9]\d*$/.test(p.TOTAL_LIVING_UNITS)) property.number_of_units = Number(p.TOTAL_LIVING_UNITS)
  if (/^(18|19|20)\d{2}$/.test(p.YEAR_BUILT)) property.property_structure_built_year = Number(p.YEAR_BUILT)
  if (p.SUBDIVISION && !/^NONE$/i.test(p.SUBDIVISION)) property.subdivision = p.SUBDIVISION

  if (!Array.isArray(rows) || rows.some(r => r.STRAP !== key || r.PARCEL_NUMBER !== p.PARCEL_NUMBER))
    return reject('CONFLICTING_SALE')
  const sales = new Map()
  // The capture row behind each sale, for map().
  const origin = new Map(rows.map((row, at) => [row, at]))
  const sourceOf = new Map()
  for (const row of rows.sort((a, b) => known(a) < known(b) ? 1 : known(a) > known(b) ? -1 : a.IMPORTANCE - b.IMPORTANCE)) {
    const sale = { ownership_transfer_date: saleDate(row) }
    if (sale.ownership_transfer_date === undefined) return reject('INVALID_SALE_DATE')
    const price = amount(row.PRICE)
    if (row.PRICE && price === null) return reject('INVALID_SALE_PRICE')
    // The price of a sale of several parcels is not the price of this one.
    if (price !== null && row.MULTI_SALES_YN === 'N') sale.purchase_price_amount = price
    if (sale.ownership_transfer_date || sale.purchase_price_amount) {
      sales.set(JSON.stringify(sale), sale)
      sourceOf.set(sales.get(JSON.stringify(sale)), origin.get(row))
    }
  }
  if (!sales.size) return skip('NO_SALES')
  const primary = [...sales.values()].find(sale => sale.purchase_price_amount !== undefined) || [...sales.values()][0]

  async function link(type, from, to) {
    await writeRelationship({ type, name: from + '_to_' + to, from, to })
  }
  for (const [name, request] of Object.entries(requests)) {
    await writeJson('source_http_request_' + name, request)
    const doc = input.capture_documents?.[name]
    if (doc) await link('source_http_request_has_source_document', 'source_http_request_' + name, doc)
  }
  async function entity(type, name, value, source = 'property') {
    await writeJson(name, value)
    await link(type + '_has_source_http_request', name, 'source_http_request_' + source)
  }
  // Record which catalog cell fed each written field. Call it only for written fields.
  const from = (capture, selector, entity, ...fields) => {
    for (const field of fields) map(capture, selector, { entity, field })
  }
  const col = (key, entity, ...fields) => from('property', [key], entity, ...fields)
  await entity('property', 'property', property)
  col('STRAP', 'property', 'parcel_identifier')
  if (p.TOTAL_GROSS_SQFT) col('TOTAL_GROSS_SQFT', 'property', 'property_type', ...(built ? ['build_status'] : []))
  col('PARCEL_TYPE', 'property', 'property_type', ...(unit ? ['ownership_estate_type'] : []),
    ...(property.property_usage_type ? ['property_usage_type'] : []))
  if (p.PARCEL_TYPE === 'Condo') {
    col('PROPERTY_USE', 'property', 'property_type', ...(unit ? ['ownership_estate_type'] : []))
    if (p.STR_UNIT) col('STR_UNIT', 'property', 'property_type', ...(unit ? ['ownership_estate_type'] : []))
  }
  if (property.property_legal_description_text) col('LEGAL', 'property', 'property_legal_description_text')
  if (property.number_of_units) col('TOTAL_LIVING_UNITS', 'property', 'number_of_units')
  if (property.property_structure_built_year) col('YEAR_BUILT', 'property', 'property_structure_built_year')
  if (property.subdivision) col('SUBDIVISION', 'property', 'subdivision')
  await entity('normalized_address', 'normalized_address', address)
  for (const [field, column] of situsColumns(p, address)) col(column, 'normalized_address', field)
  await link('property_has_address', 'property', 'normalized_address')
  const [range,township,section] = parcel_identifier.split(' ')
  const location = { range: range + 'E', township: township + 'S', section, block: null }
  const lat = Number(p.LATITUDE), lon = Number(p.LONGITUDE)
  if (lat > 27 && lat < 29 && lon > -84 && lon < -82) {
    location.latitude = lat
    location.longitude = lon
  }
  await entity('location', 'location', location)
  col('STRAP', 'location', 'range', 'township', 'section')
  if ('latitude' in location) {
    col('LATITUDE', 'location', 'latitude')
    col('LONGITUDE', 'location', 'longitude')
  }
  await link('property_has_location', 'property', 'location')
  await entity('file', 'file', { name: 'Pinellas County Property Appraiser RP_SALES_HISTORY', original_url: catalog }, 'sales')
  await link('property_has_file', 'property', 'file')
  const saleCells = (name, sale) => {
    const at = sourceOf.get(sale)
    if (sale.ownership_transfer_date) from('sales', [at, 'SALES_DATE'], name, 'ownership_transfer_date')
    if (sale.purchase_price_amount !== undefined) from('sales', [at, 'PRICE'], name, 'purchase_price_amount')
  }
  await entity('sales_history', 'sales_history', primary, 'sales')
  saleCells('sales_history', primary)
  await link('property_has_sales_history', 'property', 'sales_history')
  await link('sales_history_has_file', 'sales_history', 'file')
  let count = 1
  for (const sale of sales.values())
    if (sale !== primary) {
      const name = 'sales_history_' + ++count
      await entity('sales_history', name, sale, 'sales')
      saleCells(name, sale)
      await link('property_has_sales_history', 'property', name)
      await link('sales_history_has_file', name, 'file')
    }
}
