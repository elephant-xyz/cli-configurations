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

function calendarDate(year, month, day) {
  const iso = [year, String(month).padStart(2,'0'), String(day).padStart(2,'0')].join('-')
  if (!/^(?:18|19|20)\d\d-/.test(iso) || !Number.isFinite(Date.parse(iso)) ||
      new Date(iso).toISOString().slice(0,10) !== iso) return null
  return iso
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

  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  const transfers = tableRows($, 'tblSalesHistory', 'Sale Date|Price|Qualified / Unqualified|Vacant / Improved|Grantor|Grantee|Book / Page')
  if (!transfers) return reject('INVALID_SALES_TABLE')
  const sales = []
  const seen = new Set()
  for (const row of transfers) {
    const [date, amount] = row
    const key = JSON.stringify(row)
    if (seen.has(key)) continue
    seen.add(key)
    const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(date)
    const month = match && months.indexOf(match[2]) + 1
    const transferDate = month && calendarDate(match[3], month, match[1])
    if (!transferDate) return reject('INVALID_SALE_DATE')
    const price = amountOf(amount)
    if (amount && price == null) return reject('INVALID_SALE_PRICE')
    const sale = {
      ownership_transfer_date: transferDate,
      ...(price != null ? { purchase_price_amount: price } : {})
    }
    sales.push({ sale, row })
  }
  const land = tableRows($, 'tblLandInformation', 'Property Use|Land Dimensions|Unit Value|Units|Method|Total Adjustments|Adjusted Value')
  if (!land) return reject('INVALID_LAND_TABLE')

  await writeJson('source_http_request', request)
  const classes = {}
  async function link(type, from, to) {
    await writeRelationship({ type, name: from + '_to_' + to, from, to })
  }
  async function writeEntity(type, name, entity, linkProperty = true) {
    classes[name] = type
    await writeJson(name, entity)
    await writeRelationship({
      type: type + '_has_source_http_request', name: name + '_source',
      from: name, to: 'source_http_request'
    })
    if (type !== 'property' && linkProperty) {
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
  await writeEntity('parcel', 'parcel', { parcel_identifier })
  cite(byId('pacel_no'), 'parcel', 'parcel_identifier')

  function rows(table) {
    return $(table).find('tbody tr').toArray().map(row => {
      const nodes = $(row).children('td').toArray()
      const cells = nodes.map(cell => $(cell).text().trim())
      cells[cellsOf] = nodes
      return cells
    })
  }
  function integer(text) {
    const digits = text?.replace(/,/g, '')
    return /^\d+$/.test(digits) ? Number(digits) : null
  }

  const area = $('#sw').text().match(/([\d,]+)\s*sf\s*\|[^\d]*([\d.]+)\s*acres?\b/i)
  if (area && integer(area[1]) && Number(area[2]) > 0) {
    const dimensions = land.length === 1 && land[0][1]?.match(/^(\d+)\s*x\s*(\d+)$/i)
    const lotData = {
      lot_type: Number(area[2]) > 0.25 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
      lot_area_sqft: integer(area[1]), lot_size_acre: Number(area[2]),
      lot_length_feet: Number(dimensions?.[1]) || null, lot_width_feet: Number(dimensions?.[2]) || null,
      landscaping_features: null, view: null, fencing_type: null, fence_height: null,
      fence_length: null, driveway_material: null, driveway_condition: null, lot_condition_issues: null
    }
    const paving = rows('#tblExtraFeatures').filter(([description]) => description === 'ASPHALT')
    if (paving.length === 1) lotData.paving_type = 'Asphalt'
    await writeEntity('lot', 'lot', lotData)
    cite(byId('sw'), 'lot', 'lot_type', 'lot_area_sqft', 'lot_size_acre')
    if (dimensions) cite(land[0][cellsOf][1], 'lot', ...['lot_length_feet', 'lot_width_feet'].filter(field => lotData[field] != null))
    if (lotData.paving_type) cite(paving[0][cellsOf][0], 'lot', 'paving_type')
  }

  // County supports multiple property transfers and their deeds. The standalone
  // sales group only has a single direct property link and no deed relationship.
  const companies = new Map()
  async function company(label, node) {
    const name = label?.replace(/\s+TRE$/i, '').trim()
    if (!/\b(?:LLC|INC|LTD|CORP|AUTHORITY|BANK|APARTMENTS|INVESTORS)\.?$/i.test(name)) return null
    if (!companies.has(name)) {
      const key = 'company_' + (companies.size + 1)
      companies.set(name, key)
      await writeEntity('company', key, { name, sunbiz_document_number: null }, false)
    }
    cite(node, companies.get(name), 'name')
    return companies.get(name)
  }
  const owner = await company($('#first_second_owner').contents().first().text().trim(), byId('first_second_owner'))
  if (owner) {
    await link('company_has_property', owner, 'property')
    // Keep the corporate mailing address separate from the canonical property situs.
    const mailing = $('#mailling_add').html()?.toUpperCase().split(/<BR\s*\/?>/) ?? []
    const line = mailing[0]?.trim().match(/^(\d+[A-Z]?)\s+([A-Z0-9 .'-]+?)\s+([A-Z]+)(?:\s+((?:STE|FL|UNIT|APT) [A-Z0-9-]+))?$/)
    const place = mailing[1]?.trim().match(/^([A-Z .'-]+),\s*([A-Z]{2})\s+(\d{5})(?:-(\d{4}))?$/)
    const kind = suffixes.find(value => value.toUpperCase() === line?.[3])
    if (mailing.length === 2 && line && place && kind) {
      const parts = line[2].split(/\s+/)
      const pre = parts.length > 1 && /^(N|S|E|W|NE|NW|SE|SW)$/.test(parts[0]) ? parts.shift() : null
      const mailingAddress = {
        street_number: line[1], street_name: parts.join(' '), street_suffix_type: kind,
        street_pre_directional_text: pre, street_post_directional_text: null,
        unit_identifier: line[4] || null, route_number: null, country_code: 'US',
        city_name: place[1], state_code: place[2], postal_code: place[3], plus_four_postal_code: place[4] || null
      }
      await writeEntity('normalized_address', 'normalized_address_mailing', mailingAddress, false)
      cite(byId('mailling_add'), 'normalized_address_mailing',
        ...[...situsFields, 'state_code'].filter(field => mailingAddress[field] != null))
      await link('company_has_mailing_address', owner, 'normalized_address_mailing')
    }
  }

  for (const [index, { sale: transfer, row }] of sales.entries()) {
    const [, , , , grantor, grantee, reference] = row
    const sale = 'sales_history_' + (index + 1)
    await writeEntity('sales_history', sale, transfer)
    const cells = row[cellsOf]
    cite(cells[0], sale, 'ownership_transfer_date')
    if (transfer.purchase_price_amount != null) cite(cells[1], sale, 'purchase_price_amount')
    for (const party of new Set([await company(grantor, cells[4]), await company(grantee, cells[5])])) {
      if (party) await link('sales_history_has_company', sale, party)
    }
    const record = reference?.match(/^(\d+)\s*\/\s*(\d+)$/)
    if (!record || !Number(record[1]) || !Number(record[2])) continue
    const deed = 'deed_' + (index + 1)
    const file = 'file_' + (index + 1)
    await writeEntity('deed', deed, { book: record[1], page: record[2] }, false)
    cite(cells[6], deed, 'book', 'page')
    await link('sales_history_has_deed', sale, deed)
    const href = $('#tblSalesHistory a').toArray().find(a => $(a).text().trim() === reference)
    const url = href && $(href).attr('href')
    if (/^https:\/\/(?:www\.)?pcpao\.gov\/dal\/dalapi\/getCocDeedBkPg\?bk=\d+&pg=\d+$/.test(url) &&
        url.endsWith('?bk=' + record[1] + '&pg=' + record[2])) {
      await writeEntity('file', file, { name: 'Pinellas recorded deed ' + reference, original_url: url }, false)
      await link('deed_has_file', deed, file)
    }
  }

  function empty(keys) {
    return Object.fromEntries(keys.map(key => [key, null]))
  }
  const structureFields = [
    'architectural_style_type', 'attachment_type', 'exterior_wall_material_primary',
    'exterior_wall_material_secondary', 'exterior_wall_condition', 'exterior_wall_insulation_type',
    'flooring_material_primary', 'flooring_material_secondary', 'subfloor_material',
    'flooring_condition', 'interior_wall_structure_material', 'interior_wall_surface_material_primary',
    'interior_wall_surface_material_secondary', 'interior_wall_finish_primary', 'interior_wall_finish_secondary',
    'interior_wall_condition', 'roof_covering_material', 'roof_underlayment_type',
    'roof_structure_material', 'roof_design_type', 'roof_condition',
    'roof_age_years', 'gutters_material', 'gutters_condition',
    'roof_material_type', 'foundation_type', 'foundation_material',
    'foundation_waterproofing', 'foundation_condition', 'ceiling_structure_material',
    'ceiling_surface_material', 'ceiling_insulation_type', 'ceiling_height_average',
    'ceiling_condition', 'exterior_door_material', 'interior_door_material',
    'window_frame_material', 'window_glazing_type', 'window_operation_type',
    'window_screen_material', 'primary_framing_material', 'secondary_framing_material',
    'structural_damage_indicators'
  ]
  const utilityFields = [
    'cooling_system_type', 'heating_system_type', 'public_utility_type',
    'sewer_type', 'water_source_type', 'plumbing_system_type',
    'plumbing_system_type_other_description', 'electrical_panel_capacity', 'electrical_wiring_type',
    'hvac_condensing_unit_present', 'electrical_wiring_type_other_description', 'solar_panel_type',
    'solar_panel_type_other_description', 'smart_home_features', 'smart_home_features_other_description',
    'hvac_unit_condition', 'hvac_unit_issues'
  ]
  const layoutFields = [
    'space_type', 'space_type_index', 'flooring_material_type',
    'size_square_feet', 'has_windows', 'window_design_type',
    'window_material_type', 'window_treatment_type', 'is_finished',
    'furnished', 'paint_condition', 'flooring_wear',
    'clutter_level', 'visible_damage', 'countertop_material',
    'cabinet_style', 'fixture_finish_quality', 'design_style',
    'natural_light_quality', 'decor_elements', 'pool_type',
    'pool_equipment', 'spa_type', 'safety_features',
    'view_type', 'lighting_features', 'condition_issues',
    'is_exterior', 'pool_condition', 'pool_surface_type',
    'pool_water_quality'
  ]
  const buildingCount = integer($('#tbs').text().trim())
  for (const element of $('[id^="structural_"]').toArray()) {
    const index = $(element).attr('id').match(/^structural_(\d+)$/)?.[1]
    if (!index) continue
    const drawing = '/dal/blob/getBuilding/' + strap + '/' + index
    if ($(element).find('img').toArray().some(img => $(img).attr('src') === drawing)) {
      await writeEntity('file', 'file_building_' + index, {
        name: 'Building ' + index + ' diagram', document_type: 'PropertyImage',
        original_url: 'https://www.pcpao.gov' + drawing
      })
    }
    const tables = $(element).find('table')
    const featureRows = rows(tables.eq(0))
    const features = Object.fromEntries(featureRows.map(([key, value]) => [key?.replace(/:$/, ''), value]))
    // The value cell of each structural element, and the panel heading that names the building.
    const featureCells = Object.fromEntries(featureRows.map(row => [row[0]?.replace(/:$/, ''), row[cellsOf][1]]))
    const heading = $(element).prev().find('label.detail-title').toArray()
      .find(el => new RegExp('\\bBuilding ' + index + '\\b').test($(el).text()))
    const areas = rows(tables.eq(1))
    const totals = areas.find(([label]) => /^Total Area SF/.test(label))
    if (!totals) continue
    // A layout requires an explicit finish flag. Heated area alone is insufficient.
    const finished = /^(?:Dry Wall|Plaster|Paneling|Wood Paneling|Drywall)$/i.test(features['Interior Finish'])
    const [, heated, gross] = totals
    const building = 'layout_' + index
    const layout = {
      ...empty(layoutFields), space_type: 'Building', space_type_index: index,
      building_number: Number(index), built_year: integer(features['Year Built']),
      size_square_feet: integer(gross), total_area_sq_ft: integer(gross), heated_area_sq_ft: integer(heated),
      is_finished: finished, is_exterior: false
    }
    if (finished) {
      await writeEntity('layout', building, layout)
      cite(heading, building, 'space_type_index', 'building_number')
      if (layout.built_year != null) cite(featureCells['Year Built'], building, 'built_year')
      if (layout.size_square_feet != null) cite(totals[cellsOf][2], building, 'size_square_feet', 'total_area_sq_ft')
      if (layout.heated_area_sq_ft != null) cite(totals[cellsOf][1], building, 'heated_area_sq_ft')
      cite(featureCells['Interior Finish'], building, 'is_finished')
    }
    // Structure fields and the cells that fed them, mapped once the structure is written.
    const structureCells = [['number_of_stories', featureCells['Unit Stories']],
      ['interior_wall_surface_material_primary', featureCells['Interior Finish']],
      ['flooring_material_primary', featureCells['Floor Finish']], ['exterior_wall_material_primary', featureCells['Exterior Walls']],
      ['subfloor_material', featureCells['Floor System']], ['foundation_type', featureCells['Floor System']],
      ['roof_design_type', featureCells['Roof Frame']], ['roof_covering_material', featureCells['Roof Cover']],
      ['number_of_buildings', byId('tbs')]]
    const utilityCells = [['plumbing_fixture_count', featureCells.Fixtures], ['hvac_system_configuration', featureCells.Cooling]]
    const structure = {
      ...empty(structureFields), number_of_buildings: buildingCount,
      number_of_stories: integer(features['Unit Stories'])
    }
    if (features['Interior Finish'] === 'Dry Wall') structure.interior_wall_surface_material_primary = 'Drywall'
    if (/^Carpet\b/.test(features['Floor Finish'])) structure.flooring_material_primary = 'Carpet'
    if (/^Stucco\b/.test(features['Exterior Walls'])) structure.exterior_wall_material_primary = 'Stucco'
    if (/^(?:Concrete Slab|Slab On Grade)$/i.test(features['Floor System'])) structure.subfloor_material = 'Concrete Slab'
    if (features['Floor System'] === 'Slab On Grade') structure.foundation_type = 'Slab on Grade'
    if (features['Roof Frame'] === 'Flat') structure.roof_design_type = 'Flat'
    if (features['Roof Cover'] === 'Cement Tile') structure.roof_covering_material = 'Concrete Tile'
    if (features['Roof Cover'] === 'Built Up/Composition') structure.roof_covering_material = 'Built-Up Roof'
    const utility = { ...empty(utilityFields), plumbing_fixture_count: integer(features.Fixtures) }
    if (features.Cooling === 'Heat & Cooling Pkg') utility.hvac_system_configuration = 'PackagedUnit'
    for (const area of areas) {
      const [label, heatedSF, grossSF] = area
      const cells = area[cellsOf]
      const code = label?.match(/\(([A-Z]+)\)/)?.[1]
      const size = integer(grossSF)
      if (!finished || !size || !code) continue
      if (code === 'BAS' && integer(heatedSF) === size) {
        structure.finished_base_area = size
        structureCells.push(['finished_base_area', cells[1]], ['finished_base_area', cells[2]])
      }
      if (/^US[FB]$/.test(code) && integer(heatedSF) === size) {
        structure.finished_upper_story_area = size
        structureCells.push(['finished_upper_story_area', cells[1]], ['finished_upper_story_area', cells[2]])
      }
      const space = { OPF: 'Open Porch', GRF: 'Attached Garage' }[code]
      if (!space || !/\bFinished\b/i.test(label)) continue
      const child = building + '_' + code.toLowerCase()
      await writeEntity('layout', child, {
        ...empty(layoutFields), space_type: space, space_type_index: index + (code === 'OPF' ? '.1' : '.2'),
        building_number: Number(index), size_square_feet: size, total_area_sq_ft: size,
        heated_area_sq_ft: integer(heatedSF), is_finished: true, is_exterior: code === 'OPF'
      }, false)
      cite(cells[0], child, 'space_type', 'space_type_index', 'is_finished', 'is_exterior')
      cite(heading, child, 'space_type_index', 'building_number')
      cite(cells[2], child, 'size_square_feet', 'total_area_sq_ft')
      if (integer(heatedSF) != null) cite(cells[1], child, 'heated_area_sq_ft')
      await link('layout_has_layout', building, child)
    }
    // Property-level structure and utility links are singular. Use each building
    // layout to keep differing characteristics on multi-building parcels separate.
    for (const [type, data] of [['structure', structure], ['utility', utility]]) {
      const name = type + '_' + index
      if ((!finished && buildingCount !== 1) || !Object.values(data).some(v => v != null)) continue
      await writeEntity(type, name, data, buildingCount === 1)
      for (const [field, node] of type === 'structure' ? structureCells : utilityCells)
        if (data[field] != null) cite(node, name, field)
      if (finished) await link('layout_has_' + type, building, name)
    }
  }
}
