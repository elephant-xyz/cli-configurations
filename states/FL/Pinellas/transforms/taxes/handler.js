import { load } from 'cheerio'

// Words and ordinals only: a lone letter, a number or a dash may belong to the house number, a unit or a range.
const clearName = /^(?:[A-Z']{2,}|\d+(?:ST|ND|RD|TH))(?: (?:[A-Z']{2,}|\d+(?:ST|ND|RD|TH)))*$/

// Without a street type, a street type inside the name or a written unit may mean "SAMPLE AVE REAR".
const writtenUnit = /\b(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|BUILDING|FLOOR|PH|PENTHOUSE|REAR|FRONT|UPPER|LOWER|GARAGE|CARPORT|SLIP)\b| (?:AVE|BLVD|CIR|CT|DR|HWY|LN|PKWY|PL|RD|ST|TER|TRL|WAY) /
const ownHouse = a => clearName.test(a.street_name) && Boolean(a.street_suffix_type || !writtenUnit.test(a.street_name))
// A possessive at the end reads as the direction S. The Postal Service leaves the apostrophe out.
const streetName = name => name.replace(/'S$/, 'S')

function parcelIdentity(html, $, request) {
  const matches = [...html.matchAll(/\bvar\s+g_strap\s*=\s*["'](\d{6}[A-Z0-9]{12})["']/g)]
  const strap = matches[0]?.[1]
  const query = request?.multiValueQueryString?.s
  if (matches.length !== 1 || request?.url !== 'https://www.pcpao.gov/property-details' ||
      request.method !== 'GET' || query?.length !== 1 || strap !== query[0]) {
    return null
  }
  const local = strap.replace(/^(..)(..)(..)(.....)(...)(....)$/, '$3-$2-$1-$4-$5-$6')
  if ($('[id="pacel_no"]').length !== 1 || $('#pacel_no').text().trim() !== local) {
    return null
  }
  return strap
}

const suffixes = ['Ave','Blvd','Cir','Ct','Dr','Hwy','Ln','Pkwy','Pl','Rd','St','Ter','Trl','Way']
// Further types that show a clear street where there is no house number. With a house number they stay in the name.
const landSuffixes = ['Cswy','Cv','Lndg','Loop','Path','Psge','Pt','Rdg','Sq','Trce']
// The names of these two roads only look like a range.
const landStreets = ['CLEARWATER-LARGO', 'GULF TO BAY']
function situs($) {
  const lines = ($('#site_address').html() || '').split(/<br\s*\/?>/i).map(s => s.trim().replace(/\s+/g,' ').toUpperCase())
  const city = lines[1]?.match(/^([A-Z][A-Z .'-]*),\s*FL\s+(\d{5})(?:-(\d{4}))?(?: \(UNINCORPORATED\))?$/)
  const fields = lines[0].split(/\s*#\s*/)
  const [line, unit] = fields
  // "100 1/2 SAMPLE AVE": the half belongs to the house number.
  const half = /^[1-9]\d* 1\/2 /.test(line)
  const street = half ? line.replace(' 1/2 ', ' ') : line
  if ($('[id="site_address"]').length !== 1 || lines.length !== 2 || !city || city[2] === '00000' ||
      !/^[A-Z0-9 .'-]+$/.test(street) || fields.length > 2 ||
      (fields.length === 2 && !/^[A-Z0-9][A-Z0-9 .-]*$/.test(unit))) return null
  const parts = street.split(' ')
  const number = /^[1-9]\d*[A-Z]?$/.test(parts[0]) ? parts.shift() : null
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const post = parts.length > 1 && direction.test(parts[parts.length - 1]) ? parts.pop() : null
  const pre = parts.length > 1 && direction.test(parts[0]) ? parts.shift() : null
  const suffix = parts.length > 1 && (number ? suffixes : [...suffixes, ...landSuffixes]).find(s => s.toUpperCase() === parts[parts.length - 1])
  if (suffix) parts.pop()
  const name = parts.join(' ')
  // Land without a building may have a clear street and no house number. A boat slip is not land.
  const clear = landStreets.includes(name) || clearName.test(name) &&
    !/^(?:(?:US|STATE|COUNTY)$|(?:UNNAMED|UNASSIGNED|UNKNOWN|PRIVATE|PUBLIC|[NS][EW]C|NOT)\b|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|(?:.* )?(?:SIDE|COR|CORNER|AND|OR|AKA|AT|TO|THRU|THROUGH|OFF?|NEAR|SLIPS?)(?: |$))/.test(name)
  const numberless = clear && !number && !unit && suffix && $('#tbs').text().trim() === '0' &&
    !/w\/\s*improvement|\bslips?\b/i.test($('#property_use').text())
  if ((!number && !numberless) || !parts.length || !/[A-Z]/.test(name) ||
      /^(?:UNKNOWN|UNASSIGNED|NONE|VACANT|NO ADDRESS|NO SITE ADDRESS|N A|TBD)$/.test(name) ||
      (parts.length === 1 && suffixes.some(s => s.toUpperCase() === parts[0]))) return null
  return {
    city_name: city[1], county_name: 'Pinellas', country_code: 'US', state_code: 'FL',
    postal_code: city[2], plus_four_postal_code: city[3] || null,
    street_number: half ? number + ' 1/2' : number, street_name: streetName(name), street_suffix_type: suffix || null,
    street_pre_directional_text: pre, street_post_directional_text: post,
    unit_identifier: unit || null, route_number: null
  }
}

// The page cells behind each table row, so map() can attribute values to them.
const cellsOf = Symbol('cells')
// CSS path from the nearest uniquely-identified ancestor to node, in the form map() resolves directly.
function selectorOf($, node) {
  const steps = []
  for (let el = node; el && el.type === 'tag'; el = el.parent) {
    const id = el.attribs?.id
    if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && $('[id="' + id + '"]').length === 1)
      return ['#' + id, ...steps].join(' > ')
    if (el.name === 'html') return ['html', ...steps].join(' > ')
    steps.unshift(el.name + ':nth-child(' + ($(el).prevAll().length + 1) + ')')
  }
  return ['html', ...steps].join(' > ')
}
// Situs fields read from the page, without the constants.
const situsFields = ['city_name', 'postal_code', 'plus_four_postal_code', 'street_number', 'street_name',
  'street_suffix_type', 'street_pre_directional_text', 'street_post_directional_text', 'unit_identifier']

function tableRows($, id, headers) {
  const table = $('[id="' + id + '"]')
  if (!table.length) return []
  const actual = table.find('thead th').toArray().map(cell => $(cell).text().trim().replace(/\s+/g,' '))
  if (table.length !== 1 || actual.join('|') !== headers) return null
  const rows = table.find('tbody tr').toArray().map(row => {
    const nodes = $(row).children('td').toArray()
    const cells = nodes.map(cell => $(cell).text().trim())
    cells[cellsOf] = nodes
    return cells
  })
  return rows.every(row => row.length === actual.length) ? rows : null
}
function amountOf(text) {
  return /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text) ? Number(text.replace(/[$,]/g,'')) : null
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const html = await readCapture('property-detail')
  const request = input.captures.captures.find(c => c.name === 'property-detail')?.request
  const $ = load(html)
  const strap = parcelIdentity(html, $, request)
  if (!strap) return reject('INVALID_PARCEL_IDENTITY')
  const address = situs($)
  if (!address) return reject('INVALID_PROPERTY_SITUS')
  const parcel_identifier = strap.replace(/^(.{2})(.{2})(.{2})(.{5})(.{3})(.{4})$/, '$1 $2 $3 $4 $5 $6')
  const use = $('#property_use').text().trim()
  const units = $('#tlu').text().trim().replace(/,/g, '')
  const years = [...new Set($('#Yrb').text().split('|').map(value => value.trim()))]
  const buildings = $('#tbs').text().trim().replace(/,/g, '')
  if (!use || !/^\d+$/.test(buildings)) return reject('INVALID_PROPERTY_DETAILS')
  const built = Number(buildings) > 0
  // Many condominium villas have their own house number and no unit: publish the building and leave out the estate type.
  const condo = /^04\d{2}\b/.test(use) && /condominium/i.test(use) &&
    !(built && !address.unit_identifier && ownHouse(address))
  const property = {
    parcel_identifier,
    property_type: condo ? 'Unit' : built ? 'Building' : 'LandParcel',
    property_legal_description_text: $('#legal_full_desc').attr('value')?.trim() || $('#legal_desc').attr('value')?.trim() || null
  }
  if (condo) property.ownership_estate_type = 'Condominium'
  if (/^0[1-8]\d{2}\b/.test(use)) property.property_usage_type = 'Residential'
  if (built) property.build_status = 'Improved'
  if (/^[1-9]\d*$/.test(units)) property.number_of_units = Number(units)
  if (years.length === 1 && /^(18|19|20)\d{2}$/.test(years[0])) property.property_structure_built_year = Number(years[0])
  if (/^0310\b/.test(use) && Number(units) > 10) property.structure_form = 'MultiFamilyMoreThan10'
  if (/^1000\s+Vacant Commercial Land/i.test(use)) {
    property.property_usage_type = 'Commercial'
    if ($('#tbs').text().trim() === '0') property.build_status = 'VacantLand'
  }
  const subdivision = property.property_legal_description_text?.match(/^(.+) BLK \w+, LOT \w+\b/i)
  if (subdivision) property.subdivision = subdivision[1]

  // Current year omits the historical Homestead Exemption column.
  const assessments = new Map()
  const columns = 'Just/Market Value|Assessed Value/SOH Cap|County Taxable Value|School Taxable Value|Municipal Taxable Value'
  const history = tableRows($, 'tblValueHistory', 'Year|Homestead Exemption|' + columns)
  const current = tableRows($, 'tblLastYearValue', 'Year|' + columns)
  if (!history || !current) return reject('INVALID_ASSESSMENT_TABLE')
  // The year and amount cells behind each assessment, for map().
  const cellsOfYear = new Map()
  const withCells = (row, values) => Object.assign(values, { [cellsOf]: row[cellsOf].filter((_, i) => row.length === values.length || i !== 1) })
  for (const row of [...history.map(row => withCells(row, [row[0], ...row.slice(2)])), ...current]) {
    const [year, ...amounts] = row
    const values = amounts.map(amountOf)
    if (!/^(?:18|19|20)\d{2}$/.test(year) || values[2] == null) return reject('INVALID_ASSESSMENT')
    if (assessments.has(year) && JSON.stringify(assessments.get(year)) !== JSON.stringify(values)) {
      return reject('CONFLICTING_ASSESSMENTS')
    }
    if (!assessments.has(year)) cellsOfYear.set(year, row[cellsOf])
    assessments.set(year, values)
  }
  if (!assessments.size) return reject('MISSING_ASSESSMENTS')
  const fields = [
    'property_market_value_amount', 'property_assessed_value_amount',
    'county_taxable_value_amount', 'school_taxable_value_amount', 'city_taxable_value_amount'
  ]
  const rateYear = $('#tblTaxInformation th .tax_info_year').text().trim()
  const millage = $('#mr').text().trim()
  const landYear = $('#land_info_year').text().trim()
  const landRows = tableRows($, 'tblLandInformation', 'Property Use|Land Dimensions|Unit Value|Units|Method|Total Adjustments|Adjusted Value')
  const land = landRows?.map(row => amountOf(row[6]))
  if (!land) return reject('INVALID_LAND_TABLE')

  await writeJson('source_http_request', request)
  const classes = {}
  async function writeEntity(type, name, entity) {
    await writeJson(name, entity)
    await writeRelationship({
      type: type + '_has_source_http_request', name: name + '_source',
      from: name, to: 'source_http_request'
    })
    if (type !== 'property') {
      await writeRelationship({
        type: 'property_has_' + type, name: 'property_has_' + name,
        from: 'property', to: name
      })
    }
  }
  await writeEntity('property', 'property', property)

  await writeJson('normalized_address', address)
  await writeRelationship({
    type: 'normalized_address_has_source_http_request', name: 'address_source',
    from: 'normalized_address', to: 'source_http_request'
  })
  await writeRelationship({
    type: 'property_has_address', name: 'property_address', from: 'property', to: 'normalized_address'
  })
  const [range, township, section] = parcel_identifier.split(' ')
  const plat = property.property_legal_description_text?.match(/\bBLK (\w+), LOT (\w+)\b/i)
  await writeEntity('location', 'location', {
    township: township + 'S', range: range + 'E', section,
    block: plat?.[1] || null, lot: plat?.[2] || null
  })
  // Record which page element fed each written field. Call it only for written fields.
  const cite = (node, entity, ...fields) => {
    if (!node) return
    const selector = selectorOf($, node)
    for (const field of fields) map('property-detail', selector, { entity, field, class: classes[entity] })
  }
  const byId = id => $('[id="' + id + '"]')[0]
  // The visible legal description, when it reads exactly as the hidden field the value came from.
  const legal = $('[id="lLegal"]')
  const legalNode = legal.length === 1 && legal.text().trim() === property.property_legal_description_text ? legal[0] : null
  cite(byId('pacel_no'), 'property', 'parcel_identifier')
  cite(byId('tbs'), 'property', 'property_type', ...(property.build_status ? ['build_status'] : []))
  cite(byId('property_use'), 'property', 'property_type',
    ...['ownership_estate_type', 'property_usage_type', 'structure_form'].filter(field => property[field] != null),
    ...(property.build_status === 'VacantLand' ? ['build_status'] : []))
  if (/^04\d{2}\b/.test(use) && /condominium/i.test(use))
    cite(byId('site_address'), 'property', 'property_type', ...(condo ? ['ownership_estate_type'] : []))
  if (property.number_of_units != null)
    cite(byId('tlu'), 'property', 'number_of_units', ...(property.structure_form ? ['structure_form'] : []))
  if (property.property_structure_built_year != null) cite(byId('Yrb'), 'property', 'property_structure_built_year')
  if (property.property_legal_description_text)
    cite(legalNode, 'property', 'property_legal_description_text', ...(property.subdivision ? ['subdivision'] : []))
  cite(byId('site_address'), 'normalized_address', ...situsFields.filter(field => address[field] != null))
  cite(byId('pacel_no'), 'location', 'township', 'range', 'section')
  if (plat) cite(legalNode, 'location', 'block', 'lot')
  await writeEntity('file', 'file', {
    name: 'Pinellas County Property Appraiser property details',
    original_url: request.url + '?s=' + strap
  })

  for (const [year, amounts] of assessments) {
    const tax = {
      tax_year: Number(year), property_building_amount: null, monthly_tax_amount: null,
      period_start_date: null, period_end_date: null
    }
    fields.forEach((field, i) => {
      if (amounts[i] != null) tax[field] = amounts[i]
    })
    tax.property_taxable_value_amount = tax.county_taxable_value_amount
    if (year === rateYear && /^\d+(?:\.\d+)?$/.test(millage)) tax.millage_rate = Number(millage)
    if (year === landYear && land.length && land.every(value => value != null)) {
      tax.property_land_amount = land.reduce((sum, value) => sum + value, 0)
    }
    await writeEntity('tax', 'tax_' + year, tax)
    const [yearCell, ...amountCells] = cellsOfYear.get(year)
    cite(yearCell, 'tax_' + year, 'tax_year')
    fields.forEach((field, i) => {
      if (tax[field] != null) cite(amountCells[i], 'tax_' + year, field)
    })
    cite(amountCells[2], 'tax_' + year, 'property_taxable_value_amount')
    if (tax.millage_rate != null) cite(byId('mr'), 'tax_' + year, 'millage_rate')
    if (tax.property_land_amount != null)
      for (const row of landRows) cite(row[cellsOf][6], 'tax_' + year, 'property_land_amount')
    await writeRelationship({
      type: 'tax_has_file', name: 'tax_file_' + year, from: 'tax_' + year, to: 'file'
    })
  }
}
