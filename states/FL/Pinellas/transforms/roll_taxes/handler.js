const catalog = 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile'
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

function amount(value) {
  return /^\d+(?:\.\d+)?$/.test(value) && Number(value) < Number.MAX_SAFE_INTEGER ? Number(value) : null
}


export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
  const c = input.captures.captures.find(c => c.name === 'property')
  if (c?.request?.url !== catalog || c.request.method !== 'POST' ||
      c.request.body !== 'hdn_tbl_name=RP_PROPERTY_INFO&hdn_ftype=csv' || c.request.multiValueQueryString ||
      c.provenance?.member !== 'RP_PROPERTY_INFO.csv' || c.provenance.source_id !== 'catalog')
    return reject('INVALID_CATALOG_CAPTURE')
  const p = JSON.parse(await readCapture('property'))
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

  if (!/^(?:19|20)\d{2}$/.test(p.ROLL_YEAR) || amount(p.CNTY_ASD_VALUE) === null || amount(p.CNTY_TAXABLE_VALUE) === null)
    return reject('INVALID_ASSESSMENT')
  const tax = {
    tax_year: Number(p.ROLL_YEAR), property_assessed_value_amount: amount(p.CNTY_ASD_VALUE),
    property_market_value_amount: amount(p.CNTY_JST_VALUE), property_land_amount: amount(p.JUST_LAND),
    property_building_amount: amount(p.JUST_BUILDING), property_taxable_value_amount: amount(p.CNTY_TAXABLE_VALUE),
    county_taxable_value_amount: amount(p.CNTY_TAXABLE_VALUE), school_taxable_value_amount: amount(p.SCHL_TAXABLE_VALUE),
    city_taxable_value_amount: amount(p.MUNI_TAXABLE_VALUE), millage_rate: amount(p.MILLAGE_RATE),
    monthly_tax_amount: null, period_start_date: null, period_end_date: null
  }

  async function link(type, from, to) {
    await writeRelationship({ type, name: from + '_to_' + to, from, to })
  }
  await writeJson('source_http_request', c.request)
  const doc = input.capture_documents?.property
  if (doc) await link('source_http_request_has_source_document', 'source_http_request', doc)
  async function entity(type, name, value) {
    await writeJson(name, value)
    await link(type + '_has_source_http_request', name, 'source_http_request')
  }
  await entity('property', 'property', property)
  await entity('normalized_address', 'normalized_address', address)
  await link('property_has_address', 'property', 'normalized_address')
  const [range,township,section] = parcel_identifier.split(' ')
  const location = { range: range + 'E', township: township + 'S', section, block: null }
  const lat = Number(p.LATITUDE), lon = Number(p.LONGITUDE)
  if (lat > 27 && lat < 29 && lon > -84 && lon < -82) {
    location.latitude = lat
    location.longitude = lon
  }
  await entity('location', 'location', location)
  await link('property_has_location', 'property', 'location')
  await entity('file', 'file', { name: 'Pinellas County Property Appraiser RP_PROPERTY_INFO', original_url: catalog })
  await link('property_has_file', 'property', 'file')
  const name = 'tax_' + p.ROLL_YEAR
  await entity('tax', name, tax)
  await link('property_has_tax', 'property', name)
  await link('tax_has_file', name, 'file')
}
