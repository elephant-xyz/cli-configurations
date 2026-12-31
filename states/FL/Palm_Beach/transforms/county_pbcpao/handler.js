import * as cheerio from 'cheerio'
const cardUrl = 'https://pbcpao.gov/Property/Details'
const clean = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
function pcn(v) {
  if (
    typeof v !== 'string' ||
    !/^(?:\d{8}[A-Z0-9]{9}|\d{2}-\d{2}-\d{2}-\d{2}-[A-Z0-9]{2}-[A-Z0-9]{3}-[A-Z0-9]{4})$/.test(v)
  )
    throw Error('Expected a Palm Beach PCN as text')
  return v.replace(/-/g, '')
}
function parseCard(html, id) {
  const records = [...html.matchAll(/\bvar model\s*=\s*(\{[^\r\n]+\})\s*;/g)]
  if (records.length !== 1) throw Error('Expected one public PAO assessment')
  const model = JSON.parse(records[0][1])
  const d = model.propertyDetail
  if (d?.PCN !== id || pcn(d.FormattedPCN) !== id || d.ConfidentialFlag !== 'N')
    throw invalidSourceRecord;
  // The page prints the card header separately from the serialized detail tables.
  function label(key) {
    const pattern = new RegExp('<span id="MainContent_lbl' + key + '">([^<]*)</span>', 'g')
    const header = html.slice(html.indexOf('<span id="MainContent_lblLocation"')).split('</table>')[0]
    const values = [...header.matchAll(pattern)]
    if (values.length !== 1) throw Error('Missing or duplicate card label ' + key)
    return clean(
      values[0][1]
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&nbsp;/g, ' '),
    )
  }
  if (pcn(label('PCN')) !== id) throw invalidSourceRecord;
  for (const key of ['Location', 'LegalDesc', 'SaleDate', 'Book', 'Page'])
    if (clean(d[key]) !== label(key)) throw Error('Conflicting ' + key)
  if (
    !clean(d.LegalDesc) ||
    !/^0*[1-9]\d*[A-Z]? .+/.test(clean(d.Location)) ||
    /\b(?:UNKNOWN|NOT ASSIGNED|NO ADDRESS|UNASSIGNED|UNAVAILABLE|CONFIDENTIAL|VACANT|TBD|REDACTED|NONE|NULL|UNDETERMINED)\b/i.test(
      d.Location,
    )
  )
    throw invalidSourceRecord;
  return model
}
function dateOf(raw) {
  const pieces = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean(raw))
  if (!pieces) throw Error('Missing date')
  const iso = pieces[3] + '-' + pieces[1].padStart(2, '0') + '-' + pieces[2].padStart(2, '0')
  const date = new Date(iso)
  if (date.toISOString().slice(0, 10) !== iso || date.getTime() > Date.now()) throw invalidSourceRecord;
  return iso
}
function address(line, attached = false) {
  const words = clean(line).toUpperCase().split(' ')
  const number = words.shift()
  const at = words.findIndex((w) => /^(?:UNIT|STE|APT|#.*)$/.test(w))
  let unit =
    at < 0
      ? null
      : words
          .splice(at)
          .join(' ')
          .replace(/^(?:(?:UNIT|STE|APT) |#\s*)/, '')
  const dir = /^(N|NE|E|SE|S|SW|W|NW)$/
  const pre = dir.test(words[0]) ? words.shift() : null
  const types =
    'Ave Blvd Cir Ct Dr Hwy Ln Loop Pl Pkwy Rd Run Sq St Ter Trl Way Pt Cv Aly Plz Row Path Drs Xing Bnd Trce Isle Vw Walk Mews Gln Lndg Grv'.split(
      ' ',
    )
  const typeOf = (w) => types.find((x) => x.toUpperCase() === w)
  // The county prints most condominium units without a label ("1 SAMPLE DR 203", "1 SAMPLE CIR W 205").
  if (
    unit === null &&
    /^(?=.{1,6}$)(?:[A-Z]{0,3}-?\d+-?[A-Z]?|[A-Z])$/.test(words.at(-1)) &&
    words.length > 2 &&
    ((typeOf(words.at(-2)) && !dir.test(words.at(-1))) || (dir.test(words.at(-2)) && typeOf(words.at(-3))))
  )
    unit = words.pop()
  // "1 SAMPLE CT E" can be unit E or the east part of the street in attached homes.
  if (unit === null && attached && /^[NESW]$/.test(words.at(-1)) && typeOf(words.at(-2))) throw invalidSourceRecord;
  // "1 SAMPLE K": in these condominiums the letter names the building and is part of the street name.
  // The Lexicon reads a final N, E, S or W as a direction, so those buildings are refused.
  const building = unit === null && attached && /^[A-Z'-]{3,}(?: [A-Z'-]{3,})? [A-DF-MO-RT-VX-Z]$/.test(words.join(' ')) && !typeOf(words.at(-2))
  const post = !building && dir.test(words.at(-1)) ? words.pop() : null
  // "1 VIA SAMPLE" has no street type.
  const untyped = building || /^(?:VIA|CAMINO|CALLE|PASEO|PIAZZA|RUE|AVENIDA) [A-Z' ]*[A-Z']{3,}$/.test(words.join(' '))
  const type = typeOf(words.at(-1)) ?? null
  if (type) words.pop()
  if (
    !/^0*[1-9]\d*[A-Z]?$/.test(number) ||
    !words.length ||
    !/[A-Z]/.test(words.join(' ')) ||
    /\b(?:UNK|UNNAMED|UNDETERMINED|NO SITUS|NO STREET|NOT AVAILABLE|PENDING|TBA|UNASSIGNED|UNKNOWN|PLACEHOLDER|ADDRESS NOT FOUND|AND|OR|TO)\b/.test(
      words.join(' '),
    ) ||
    (!type && !untyped) ||
    words.some((w) => dir.test(w) || !/^[A-Z0-9'-]+$/.test(w)) ||
    (unit !== null &&
      (!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(unit) || /^(UNIT|APT|STE|NONE|UNKNOWN|TBD|0+)$/.test(unit)))
  )
    throw invalidSourceRecord;
  // Municipality and owner mailing lines are not part of Location Address.
  return {
    street_number: number,
    street_name: words.join(' '),
    street_suffix_type: type,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    unit_identifier: unit,
    route_number: null,
    city_name: null,
    state_code: 'FL',
    postal_code: null,
    plus_four_postal_code: null,
    county_name: 'Palm Beach',
    country_code: 'US',
  }
}
// CSS path from the nearest uniquely-identified ancestor to node, in the form map() resolves directly.
// Each page is searched for its ids once, and each node's path is made once.
const pages = new WeakMap()
function selectorOf($, node) {
  let page = pages.get($)
  if (!page) {
    pages.set($, (page = { ids: new Map(), paths: new Map() }))
    for (const { attribs } of $('[id]').get()) page.ids.set(attribs.id, (page.ids.get(attribs.id) ?? 0) + 1)
  }
  const pathOf = (el) => {
    if (el?.type !== 'tag') return 'html'
    let path = page.paths.get(el)
    if (path === undefined) {
      const id = el.attribs?.id
      if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && page.ids.get(id) === 1) path = '#' + id
      else if (el.name === 'html') path = 'html'
      else path = pathOf(el.parent) + ' > ' + el.name + ':nth-child(' + ($(el).prevAll().length + 1) + ')'
      page.paths.set(el, path)
    }
    return path
  }
  return pathOf(node)
}
async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures
  const req = captures[0]?.request
  const query = req?.multiValueQueryString
  if (
    captures.length !== 1 ||
    captures[0].name !== 'card' ||
    req?.url !== cardUrl ||
    req.method !== 'GET' ||
    Object.keys(query || {}).length !== 1 ||
    query.parcelId?.length !== 1
  )
    throw invalidSourceRecord;
  const id = pcn(query.parcelId[0])
  const html = await readCapture('card')
  const model = parseCard(html, id)
  const d = model.propertyDetail
  // The serialized model is script text, so fields are attributed to the cells the card prints them in.
  const $ = cheerio.load(html)
  // Attribute an entity's non-null fields to the page nodes that printed them.
  const cite = (entity, value, nodes, ...fields) => {
    for (const node of [nodes].flat())
      if (node)
        for (const field of fields)
          if (value[field] != null) map('card', selectorOf($, node), { entity, field })
  }
  // The value cells printed beside a label inside scope.
  const beside = (scope, label) =>
    $(scope)
      .find('td')
      .filter((_, td) => clean($(td).text()) === label)
      .map((_, td) => $(td).next('td').get())
      .get()
  // A card header value, such as MainContent_lblLocation.
  const header = (key) => $('[id="MainContent_lbl' + key + '"]').first().get()
  // The first property-level value printed in the building section.
  const detail = (label) => beside($('#building_content').first(), label).slice(0, 1)
  const site = address(d.Location, /CONDO|TOWNHOUSE|CO-?OP|MULTI|APART|DUPLEX/i.test(clean(d.UseCodeDesc)))
  // The legal description uses the declaration's own unit numbers ("UNIT 5-301" for apartment 301),
  // so it is not compared with the unit in the situs address.
  if (!/^\d{2}-\d{2}-\d{2}-\d{2}-/.test(d.FormattedPCN)) throw Error('Missing PCN segments')

  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to + '_' + type })
  await writeJson('source_http_request_card', req)
  await link(
    'source_http_request_has_source_document',
    'source_http_request_card',
    input.capture_documents.card,
  )
  async function emit(name, obj) {
    await writeJson(name, obj)
    await link(name.replace(/_\d+$/, '') + '_has_source_http_request', name, 'source_http_request_card')
  }
  await emit('normalized_address', site)
  cite('normalized_address', site, header('Location'), 'street_number', 'street_name', 'street_suffix_type',
    'street_pre_directional_text', 'street_post_directional_text', 'unit_identifier')

  function amount(v) {
    if (v == null || clean(v) === '') return null
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(clean(v)) || !Number.isFinite(Number(v)))
      throw Error('Invalid numeric assessment field')
    return Number(v)
  }
  const legal = clean(d.LegalDesc)
  const numbers = model.structuralDetails?.BuildingNumbers || []
  const elements = model.structuralDetails?.StructuralElements || []
  const year = elements.filter((x) => clean(x.ElementName) === 'Year Built' && clean(x.ElementValue))
  if (year.some((x) => !numbers.includes(x.BuildingNumber)) || year.length > numbers.length)
    throw invalidSourceRecord;
  const built = numbers.length === 1 && year.length === 1 ? amount(year[0].ElementValue) : null
  // Condominium and cooperative units are Unit (a Unit needs its unit number), mobile homes ManufacturedHome.
  const kind = { CONDOMINIUM: 'Unit', COOPERATIVE: 'Unit', 'MOBILE HOME/MANUFACTURED HOME': 'ManufacturedHome' }[
    clean(d.UseCodeDesc)
  ]
  const type = kind === 'Unit' && !site.unit_identifier ? 'LandParcel' : kind || 'LandParcel'
  const usage = {
    'SINGLE FAMILY': 'Residential',
    TOWNHOUSE: 'Residential',
    CONDOMINIUM: 'Residential',
    RETIREMENT: 'Retirement',
  }[clean(d.UseCodeDesc)]
  const form = d.UseCodeDesc === 'TOWNHOUSE' ? 'TownhouseRowhouse' : undefined
  const property = {
    parcel_identifier: id,
    property_type: type,
    property_legal_description_text: legal,
    subdivision: clean(d.Subdivision) || undefined,
    zoning: clean(d.Zoning) || undefined,
    property_structure_built_year: built || undefined,
    build_status: built ? 'Improved' : undefined,
    number_of_units: amount(d.Units) || undefined,
    property_usage_type: usage,
    structure_form: form,
  }
  await emit('property', property)
  cite('property', property, header('PCN'), 'parcel_identifier')
  cite('property', property, header('LegalDesc'), 'property_legal_description_text')
  cite('property', property, header('Subdiv'), 'subdivision')
  cite('property', property, detail('Zoning'), 'zoning')
  cite('property', property, detail('Total Number of Units Per Parcel'), 'number_of_units')
  cite('property', property, detail('Property Use Code'), 'property_type', 'property_usage_type',
    'structure_form')
  if (built)
    cite('property', property, beside($('[id="building_' + numbers[0] + '"]'), 'Year Built'),
      'property_structure_built_year', 'build_status')

  await link('property_has_address', 'property', 'normalized_address')
  await emit('file', {
    name: 'Palm Beach County Property Appraiser assessment',
    original_url: cardUrl + '?parcelId=' + id,
  })
  await link('property_has_file', 'property', 'file')
  // https://pbcpao.gov/pcn-info.htm documents positions 3–8 and the implicit PLSS directions.
  // Later segments can encode buildings or floors, so take block and lot only from the legal.
  const [, range, township, section] = d.FormattedPCN.split('-')
  const lot = /\b(?:LOT|LT) ([A-Z0-9-]+)\b/.exec(legal)?.[1] || null
  const block = /\b(?:BLOCK|BLK) ([A-Z0-9-]+)\b/.exec(legal)?.[1] || null
  const location = {
    section: +section > 0 && +section <= 36 ? section : null,
    township: +township ? township + 'S' : null,
    range: +range ? range + 'E' : null,
    block,
    lot,
  }
  // The group requires a location. Cite the card only when the location holds a value read from it.
  if (Object.values(location).some((v) => v != null)) await emit('location', location)
  else await writeJson('location', location)
  cite('location', location, header('PCN'), 'section', 'township', 'range')
  cite('location', location, header('LegalDesc'), 'block', 'lot')
  await link('property_has_location', 'property', 'location')
  // The year's header and the labelled cell in the last assessment history table that prints both.
  // The page's tables are read once, not once for each year and label.
  const historyTables = $('table').get().flatMap((t) => {
    const heads = $(t).find('tr').first().children()
    if (clean(heads.first().text()) !== 'Tax Year') return []
    const rows = $(t).find('tr').get().map((tr) => ({ tr, label: clean($(tr).children().first().text()) }))
    return [{ heads: heads.get(), years: heads.get().map((th) => clean($(th).text())), rows }]
  })
  const history = (label, y) => {
    let found = []
    for (const { heads, years, rows } of historyTables) {
      const at = years.indexOf(String(y))
      if (at < 1) continue
      const row = rows.find((r) => r.label === label)
      const cell = row && $(row.tr).children().get(at)
      if (cell) found = [heads[at], cell]
    }
    return found
  }
  // Do not positionally zip the three tables. The assessment year controls each row.
  const years = new Map()
  for (const key of ['taxInfo', 'assessmentInfo', 'appraisalInfo'])
    for (const row of model[key]) {
      const y = amount(row.TaxYear)
      if (!Number.isInteger(y) || y < 1800 || y > new Date().getUTCFullYear() + 1)
        throw invalidSourceRecord;
      if (!years.has(y)) years.set(y, { tax_year: y })
      const item = years.get(y)
      if (item[key]) throw Error('Duplicate year in ' + key)
      item[key] = row
    }
  if (!years.size) throw invalidSourceRecord;
  for (const [y, rows] of years) {
    const { taxInfo: t = {}, assessmentInfo: a = {}, appraisalInfo: v = {} } = rows
    const name = 'tax_' + y
    const tax = {
      tax_year: y,
      property_building_amount: amount(v.ImprovementValue),
      monthly_tax_amount: null,
      period_end_date: null,
      period_start_date: null,
    }
    // Cards can show a market total with no component allocation.
    const b = amount(v.ImprovementValue),
      land = amount(v.LandValue),
      total = amount(v.TotalMarketValue)
    // In others, a year's components do not add up to its total: only the total is kept.
    const unallocated =
      (b === 0 && land === 0 && total > 0) ||
      (b !== null && land !== null && total !== null && Math.abs(b + land - total) > 1)
    if (unallocated) tax.property_building_amount = null
    const assessed = amount(a.AssessedValue),
      exemption = amount(a.ExemptionAmount),
      taxable = amount(a.TaxableValue)
    if (
      [assessed, exemption, taxable].every((v) => v !== null) &&
      !amount(a.PenaltyAmount) &&
      Math.abs(assessed - exemption - taxable) > 1
    )
      throw invalidSourceRecord;
    if ([b, land, total, assessed, exemption, taxable, amount(t.TotalTaxValue)].every((v) => v === null))
      throw invalidSourceRecord;
    const ad = amount(t.AdValoremTax),
      other = amount(t.NonAdValoremTax),
      bill = amount(t.TotalTaxValue)
    if (ad !== null && other !== null && bill !== null && Math.abs(ad + other - bill) > 1)
      throw invalidSourceRecord;
    for (const [k, raw] of Object.entries({
      property_market_value_amount: v.TotalMarketValue,
      property_land_amount: unallocated ? null : v.LandValue,
      property_assessed_value_amount: a.AssessedValue,
      property_exemption_amount: a.ExemptionAmount,
      property_taxable_value_amount: a.TaxableValue,
      yearly_tax_amount: t.TotalTaxValue,
    }))
      if (amount(raw) != null) tax[k] = amount(raw)
    await emit(name, tax)
    for (const [label, field] of [
      ['Improvement Value', 'property_building_amount'],
      ['Land Value', 'property_land_amount'],
      ['Total Market Value', 'property_market_value_amount'],
      ['Assessed Value', 'property_assessed_value_amount'],
      ['Exemption Amount', 'property_exemption_amount'],
      ['Taxable Value', 'property_taxable_value_amount'],
      ['TOTAL TAX', 'yearly_tax_amount'],
    ]) {
      if (tax[field] == null) continue
      const [head, cell] = history(label, y)
      cite(name, tax, cell, field)
      if (cell) cite(name, tax, head, 'tax_year')
    }
    await link('property_has_tax', 'property', name)
  }
  const parties = new Map(),
    linked = new Set()
  const title = (part) => part.toLowerCase().replace(/(^|[-'])[a-z]/g, (c) => c.toUpperCase())
  const tail = clean(d.AddressLine3).match(/^([A-Z '-]+) ([A-Z]{2}) (\d{5})(?: (\d{4}))?$/)
  let mail
  if (tail && !clean(d.AddressLine2) && clean(d.AddressLine1)) {
    try {
      mail = address(d.AddressLine1)
      mail.city_name = tail[1]
      mail.postal_code = tail[3]
      delete mail.county_name
      mail.state_code = tail[2]
      mail.plus_four_postal_code = tail[4] || null
    } catch {
      /* Unstructured mail does not affect situs. */
    }
  }
  let mailed = false
  // The owner block prints one span per owner and the mailing address in the next cell.
  const ownerCells = $('table')
    .filter((_, t) => clean($(t).find('th').first().text()) === 'Owner(s)')
    .first()
    .find('tr')
    .eq(1)
    .children('td')
    .get()
  const ownerSpan = (raw) =>
    $(ownerCells[0])
      .find('span')
      .filter((_, el) => clean($(el).text()) === clean(raw))
      .first()
      .get()
  async function party(raw, sale, node) {
    const value = clean(raw).replace(/\s*&$/, '')
    if (
      !value ||
      /\b(?:ASSOCIATES|GROUP|HOLDINGS|INVESTMENTS|SCHOOL|CITY|COUNTY|CHURCH)$/.test(value) ||
      /\b(?:TRUST|TR|ESTATE|ET AL|HEIRS|UNKNOWN|CONFIDENTIAL)\b/.test(value)
    )
      return
    const company = /\b(?:L\.?L\.?C|INC|CORP|LTD|LLP|LP|CORPORATION|BANK|ASSOCIATION)\.?$/.test(value)
    const person = /^([A-Z'-]+) ([A-Z'-]+)(?: ([A-Z]))?$/.exec(value)
    if (!company && !person) return
    const kind = company ? 'company' : 'person'
    if (!parties.has(value)) {
      const key = kind + '_' + parties.size
      parties.set(value, key)
      const entity = company
        ? { name: value, sunbiz_document_number: null }
        : {
            first_name: title(person[2]),
            last_name: title(person[1]),
            middle_name: person[3] || null,
            prefix_name: null,
            suffix_name: null,
            birth_date: null,
            us_citizenship_status: null,
            veteran_status: null,
          }
      await emit(key, entity)
      cite(key, entity, node, 'name', 'first_name', 'last_name', 'middle_name')
    }
    const name = parties.get(value)
    // "SAMPLE ANN" and "SAMPLE ANN &" are one owner.
    const seen = (sale || 'property') + ' ' + name
    if (linked.has(seen)) return
    linked.add(seen)
    if (sale) await link('sales_history_has_' + kind, sale, name)
    else {
      await link(kind + '_has_property', name, 'property')
      if (mail) {
        if (!mailed) {
          await emit('normalized_address_1', mail)
          cite('normalized_address_1', mail, ownerCells[1], 'street_number', 'street_name', 'street_suffix_type',
            'street_pre_directional_text', 'street_post_directional_text', 'unit_identifier', 'city_name',
            'state_code', 'postal_code', 'plus_four_postal_code')
        }
        mailed = true
        await link(kind + '_has_mailing_address', name, 'normalized_address_1')
      }
    }
  }
  // The county lists owners alphabetically, so the primary owner can be on any line.
  if (clean(d.OwnerName) && !(model.ownerInfo || []).some((v) => clean(v) === clean(d.OwnerName)))
    throw invalidSourceRecord;
  for (const raw of new Set(model.ownerInfo)) await party(raw, undefined, ownerSpan(raw))
  const land = model.landDetails?.length === 1 ? model.landDetails[0] : null
  // The data rows of the table whose headings start with these labels.
  const rowsOf = (...labels) =>
    $('table')
      .filter((_, t) => labels.every((l, i) => clean($(t).find('th').eq(i).text()) === l))
      .first()
      .find('tr')
      .filter((_, tr) => $(tr).children().first().is('td'))
      .get()
  const landRows = rowsOf('Land Line #', 'Description', 'Zoning', 'Acres')
  const extraRows = rowsOf('Description', 'Year Built', 'Units')
  // The description and year cells of an extra feature, when its row prints it.
  const extraCells = (x) => {
    const cells = $(extraRows[(model.extraDetails || []).indexOf(x)]).children('td').get()
    return clean($(cells[0]).text()) === clean(x.Description) ? cells : []
  }
  // The fields hold whole feet. "27.2" is left out, not rounded.
  const feet = (v) => (Number.isInteger(amount(v)) && amount(v)) || null
  if (land && amount(land.SqFt) > 0) {
    const lot = {
      ...{
        lot_type: null,
        lot_length_feet: null,
        lot_width_feet: null,
        lot_area_sqft: null,
        landscaping_features: null,
        view: null,
        fencing_type: null,
        fence_height: null,
        fence_length: null,
        driveway_material: null,
        driveway_condition: null,
        lot_condition_issues: null,
      },
      lot_area_sqft: amount(land.SqFt),
      lot_size_acre: amount(land.Acres) || undefined,
      lot_type: +land.SqFt > 10890 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
      lot_length_feet: feet(land.Front),
      lot_width_feet: feet(land.Depth),
    }
    for (const x of model.extraDetails || []) {
      if (x.Description === 'Paving- Asphalt') lot.paving_type = 'Asphalt'
      if (/Fence- Chain Link/.test(x.Description)) {
        lot.fencing_type = 'ChainLink'
        lot.fence_height = /\b([34568]ft|10ft|12ft)\b/.exec(x.Description)?.[1] || null
      }
    }
    const acres = landRows.length === 1 ? $(landRows[0]).children('td').get(3) : null
    const sources = [[acres, 'lot_size_acre']]
    for (const x of model.extraDetails || []) {
      if (x.Description === 'Paving- Asphalt') sources.push([extraCells(x)[0], 'paving_type'])
      if (/Fence- Chain Link/.test(x.Description)) sources.push([extraCells(x)[0], 'fencing_type', 'fence_height'])
    }
    // Size, depth and frontage are printed only in the script model. Cite the card when the lot holds a printed value.
    if (sources.some(([node, ...fields]) => node && fields.some((f) => lot[f] != null))) await emit('lot', lot)
    else await writeJson('lot', lot)
    for (const [node, ...fields] of sources) cite('lot', lot, node, ...fields)
    await link('property_has_lot', 'property', 'lot')
  }
  const sales = (model.salesInfo || []).filter((x) => !x.NoSalesInfo)
  const digits = (v) => clean(v).replace(/^0+(?=\d)/, '')
  if (!sales.length && clean(d.SaleDate)) throw invalidSourceRecord;
  if (
    sales.length &&
    (clean(sales[0].SaleDate) !== clean(d.SaleDate) ||
      ['Page', 'Book'].some((k) => digits(sales[0][k]) !== digits(d[k])))
  )
    throw invalidSourceRecord;
  const table = html.split('id="salesTable"')[1]?.split('</table>')[0] || ''
  const printed = [...table.matchAll(/<tr>\s*<td>([\s\S]*?)<\/tr>/g)]
  if (sales.length && printed.length !== sales.length) throw invalidSourceRecord;
  // The same rows as printed, as nodes, so each transfer is attributed to its own cells.
  const saleRows = $('#salesTable > tbody > tr').filter((_, tr) => $(tr).children().first().is('td')).get()
  const saleCells = (i) => (saleRows.length === printed.length ? $(saleRows[i]).children('td').get() : [])
  const instruments = new Map()
  for (const [i, row] of sales.entries()) {
    // The county sometimes lists the same transfer twice, line by line identical.
    if (i && JSON.stringify(row) === JSON.stringify(sales[i - 1])) continue
    const name = 'sales_history_' + i
    const price = amount(row.Price)
    const date = dateOf(row.SaleDate)
    if (i && date > dateOf(sales[i - 1].SaleDate)) throw invalidSourceRecord;
    const fields = printed[i][1]
      .split('</td>')
      .map((v) => clean(v.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')))
    if (
      dateOf(fields[0]) !== date ||
      amount(fields[1].replace(/[$,]/g, '')) !== price ||
      fields[3] !== clean(row.SaleType) ||
      (row.ConfidentialFlag === 'N' && fields[4]?.replace(/&#39;/g, "'") !== clean(row.OwnerName))
    )
      throw invalidSourceRecord;
    if (clean(row.Book) && clean(row.Page)) {
      const key = clean(row.Book) + ' / ' + clean(row.Page)
      if (fields[2] !== key) throw invalidSourceRecord;
      const first = instruments.get(key)
      if (first) {
        // One deed can have a line per buyer, or a second line without its type or dated the first of its month.
        if (
          price !== first.price ||
          (date !== first.date && date !== first.date.slice(0, 8) + '01') ||
          (clean(row.SaleType) && clean(row.SaleType) !== first.type)
        )
          throw invalidSourceRecord;
        if (row.ConfidentialFlag === 'N') await party(row.OwnerName, first.name, saleCells(i)[4])
        continue
      }
      instruments.set(key, { name, date, price, type: clean(row.SaleType) })
    }
    const sale = { ownership_transfer_date: date, purchase_price_amount: price ?? undefined }
    await emit(name, sale)
    const cells = saleCells(i)
    cite(name, sale, cells[0], 'ownership_transfer_date')
    cite(name, sale, cells[1], 'purchase_price_amount')
    await link('property_has_sales_history', 'property', name)

    const kind = {
      'WARRANTY DEED': 'Warranty Deed',
      'SPECIAL WARRANTY DEED': 'Special Warranty Deed',
      'QUIT CLAIM': 'Quitclaim Deed',
      'LIFE ESTATE': 'Life Estate Deed',
      'DEED OF TRUST': 'Deed of Trust',
      'TAX DEED': 'Tax Deed',
      'CORRECTIVE DEED': 'Correction Deed',
      'TRUSTEE DEED': "Trustee's Deed",
    }[clean(row.SaleType)]
    if (clean(row.Book) && clean(row.Page)) {
      const deed = 'deed_' + i
      const instrument = { book: clean(row.Book), page: clean(row.Page), deed_type: kind }
      await emit(deed, instrument)
      const spans = $(cells[2]).find('span').get()
      const [book, page] = spans.length === 2 ? spans : [cells[2], cells[2]]
      cite(deed, instrument, book, 'book')
      cite(deed, instrument, page, 'page')
      cite(deed, instrument, cells[3], 'deed_type')
      await link('sales_history_has_deed', name, deed)
      const ref =
        /href="(https:\/\/erec\.mypalmbeachclerk\.com\/Search\/DocumentAndInfoByBookPage\?Key=Assessor&booktype=O&booknumber=(\d+)&pagenumber=(\d+))"/i.exec(
          printed[i][1].replace(/&amp;/g, '&'),
        )
      if (ref) {
        if (digits(ref[2]) !== digits(row.Book) || digits(ref[3]) !== digits(row.Page))
          throw invalidSourceRecord;
        const file = 'file_' + i
        await emit(file, {
          name: 'Official Records ' + clean(row.Book) + ' / ' + clean(row.Page),
          original_url: ref[1],
        })
        await link('deed_has_file', deed, file)
      }
    }
    if (row.ConfidentialFlag === 'N') await party(row.OwnerName, name, cells[4])
  }
  await emit('parcel', { parcel_identifier: id })
  cite('parcel', { parcel_identifier: id }, header('PCN'), 'parcel_identifier')
  await link('property_has_parcel', 'property', 'parcel')
  if (
    new Set(numbers).size !== numbers.length ||
    elements.some((x) => !numbers.includes(x.BuildingNumber))
  )
    throw Error('Conflicting building numbers')
  let index = 0
  const counts = new Map()
  const blankLayout = {
    space_type: null,
    space_type_index: null,
    flooring_material_type: null,
    size_square_feet: null,
    has_windows: null,
    window_design_type: null,
    window_material_type: null,
    window_treatment_type: null,
    is_finished: null,
    furnished: null,
    paint_condition: null,
    flooring_wear: null,
    clutter_level: null,
    visible_damage: null,
    countertop_material: null,
    cabinet_style: null,
    fixture_finish_quality: null,
    design_style: null,
    natural_light_quality: null,
    decor_elements: null,
    pool_type: null,
    pool_equipment: null,
    spa_type: null,
    safety_features: null,
    view_type: null,
    lighting_features: null,
    condition_issues: null,
    is_exterior: null,
    pool_condition: null,
    pool_surface_type: null,
    pool_water_quality: null,
  }
  for (const [n, key] of numbers.entries()) {
    const number = amount(key)
    if (!number) throw Error('Missing building number')
    const parts = elements.filter((x) => x.BuildingNumber === key)
    const values = Object.create(null)
    for (const row of parts) {
      const k = clean(row.ElementName),
        v = clean(row.ElementValue)
      if (!v) continue
      if (values[k] !== undefined) {
        if (/^(BAS |FUS |UBM |UBS |UUS )/.test(k)) {
          values[k] = amount(values[k]) + amount(v)
          continue
        }
        if (row.DetailsSection === 'Top' || ['Area Under Air', 'Total Square Footage'].includes(k))
          throw invalidSourceRecord;
      }
      values[k] = v
    }
    const size = amount(values['Total Square Footage']) ?? amount(values.Area),
      air = amount(values['Area Under Air'])
    // The card's square feet are the total, or the unit's Area on condominium cards.
    const stated = amount(values.Area) ?? size
    if (!size || air > size || (numbers.length === 1 && amount(d.SqFt) > 0 && amount(d.SqFt) !== stated))
      throw invalidSourceRecord;
    // The building's tab, its button and the cells printed beside each element name in it.
    const tab = $('[id="building_' + key + '"]')
    const button = $('[id="tab_building_' + key + '"]').get()
    const all = (label) => beside(tab, label)
    // A repeated element keeps its last value, so the last printed row supplied it.
    const one = (label) => all(label).slice(-1)
    const layout = 'layout_' + ++index
    const building = {
      ...blankLayout,
      space_type: 'Building',
      space_type_index: String(n + 1),
      building_number: number,
      built_year: amount(values['Year Built']) || undefined,
      size_square_feet: size,
      area_under_air_sq_ft: air,
      is_exterior: false,
      is_finished: true,
    }
    await emit(layout, building)
    // The building's tab is what makes this a finished, interior Building layout.
    cite(layout, building, button, 'building_number', 'space_type', 'is_exterior', 'is_finished')
    cite(layout, building, one('Year Built'), 'built_year')
    const total = amount(values['Total Square Footage']) != null ? 'Total Square Footage' : 'Area'
    cite(layout, building, one(total), 'size_square_feet')
    cite(layout, building, one('Area Under Air'), 'area_under_air_sq_ft')
    await link('property_has_layout', 'property', layout)
    const structure = {
      ...{
        architectural_style_type: null,
        attachment_type: null,
        exterior_wall_material_primary: null,
        exterior_wall_material_secondary: null,
        exterior_wall_condition: null,
        exterior_wall_insulation_type: null,
        flooring_material_primary: null,
        flooring_material_secondary: null,
        subfloor_material: null,
        flooring_condition: null,
        interior_wall_structure_material: null,
        interior_wall_surface_material_primary: null,
        interior_wall_surface_material_secondary: null,
        interior_wall_finish_primary: null,
        interior_wall_finish_secondary: null,
        interior_wall_condition: null,
        roof_covering_material: null,
        roof_underlayment_type: null,
        roof_structure_material: null,
        roof_design_type: null,
        roof_condition: null,
        roof_age_years: null,
        gutters_material: null,
        gutters_condition: null,
        roof_material_type: null,
        foundation_type: null,
        foundation_material: null,
        foundation_waterproofing: null,
        foundation_condition: null,
        ceiling_structure_material: null,
        ceiling_surface_material: null,
        ceiling_insulation_type: null,
        ceiling_height_average: null,
        ceiling_condition: null,
        exterior_door_material: null,
        interior_door_material: null,
        window_frame_material: null,
        window_glazing_type: null,
        window_operation_type: null,
        window_screen_material: null,
        primary_framing_material: null,
        secondary_framing_material: null,
        structural_damage_indicators: null,
      },
      number_of_buildings: numbers.length,
      number_of_stories: amount(values.Stories),
      finished_base_area: amount(values['BAS Base Area']),
      finished_upper_story_area: amount(values['FUS Finished Upper Story']),
    }
    for (const [i, side] of [
      [1, 'primary'],
      [2, 'secondary'],
    ]) {
      const wall = values['Exterior Wall ' + i] || ''
      if (i === 1)
        structure.exterior_wall_material_primary = /STUCCO/.test(wall)
          ? 'Stucco'
          : /WOOD SIDING/.test(wall)
            ? 'Wood Siding'
            : null

      if (i === 1)
        structure.primary_framing_material = /MSY: CB/.test(wall)
          ? 'Concrete Block'
          : /^WSF:/.test(wall)
            ? 'Wood Frame'
            : null
      structure['flooring_material_' + side] =
        { CARPETING: 'Carpet', 'SOLID HARDWOOD': 'Solid Hardwood', 'CERAMIC TILE': 'Ceramic Tile' }[
          values['Floor Type ' + i]
        ] || null
      structure['interior_wall_surface_material_' + side] =
        // The Lexicon has no plain wall material as a secondary surface.
        (side === 'primary' && { DRYWALL: 'Drywall', PLASTER: 'Plaster' }[values['Interior Wall ' + i]]) || null
    }
    // The PAO combines ceramic and quarry tiles and does not distinguish engineered from solid hardwood.
    if (values['Roof Structure'] === 'WOOD TRUSS') structure.roof_structure_material = 'Wood Truss'
    if (values['Roof Structure'] === 'FLAT') structure.roof_design_type = 'Flat'
    if (values['Roof Cover'] === 'CONCRETE TILE') structure.roof_covering_material = 'Concrete Tile'
    structure.roof_material_type =
      {
        'CONCRETE TILE': 'Tile',
        'ASPHALT/COMPOSITION': 'Composition',
        'ROLLED COMPOSITION': 'Composition',
      }[values['Roof Cover']] || null
    const structureKey = 'structure_' + n
    await emit(structureKey, structure)
    cite(structureKey, structure, $('#building_tabs button').get(), 'number_of_buildings')
    cite(structureKey, structure, one('Stories'), 'number_of_stories')
    cite(structureKey, structure, all('BAS Base Area'), 'finished_base_area')
    cite(structureKey, structure, all('FUS Finished Upper Story'), 'finished_upper_story_area')
    cite(structureKey, structure, one('Exterior Wall 1'), 'exterior_wall_material_primary', 'primary_framing_material')
    cite(structureKey, structure, one('Floor Type 1'), 'flooring_material_primary')
    cite(structureKey, structure, one('Floor Type 2'), 'flooring_material_secondary')
    cite(structureKey, structure, one('Interior Wall 1'), 'interior_wall_surface_material_primary')
    cite(structureKey, structure, one('Roof Structure'), 'roof_structure_material', 'roof_design_type')
    cite(structureKey, structure, one('Roof Cover'), 'roof_covering_material', 'roof_material_type')
    if (numbers.length === 1) await link('property_has_structure', 'property', structureKey)
    await link('layout_has_structure', layout, structureKey)
    if (values['Heat Fuel'] === 'ELECTRIC' || values['Heat Type'] === 'FORCED AIR DUCT') {
      const utility = {
        ...{
          cooling_system_type: null,
          heating_system_type: null,
          public_utility_type: null,
          sewer_type: null,
          water_source_type: null,
          plumbing_system_type: null,
          plumbing_system_type_other_description: null,
          electrical_panel_capacity: null,
          electrical_wiring_type: null,
          hvac_condensing_unit_present: null,
          electrical_wiring_type_other_description: null,
          solar_panel_type: null,
          solar_panel_type_other_description: null,
          smart_home_features: null,
          smart_home_features_other_description: null,
          hvac_unit_condition: null,
          hvac_unit_issues: null,
        },
        heating_fuel_type: values['Heat Fuel'] === 'ELECTRIC' ? 'Electric' : null,
        heating_system_type: values['Heat Type'] === 'FORCED AIR DUCT' ? 'Central' : null,
      }

      const utilityKey = 'utility_' + n
      await emit(utilityKey, utility)
      cite(utilityKey, utility, one('Heat Fuel'), 'heating_fuel_type')
      cite(utilityKey, utility, one('Heat Type'), 'heating_system_type')
      if (numbers.length === 1) await link('property_has_utility', 'property', utilityKey)
      await link('layout_has_utility', layout, utilityKey)
    }
    const extras = numbers.length === 1 ? model.extraDetails || [] : []
    // src holds the cells that printed the space (kind), its size and its year.
    async function space(type, exterior, size = null, year = null, finished = true, src = {}) {
      counts.set(type, (counts.get(type) || 0) + 1)
      const name = 'layout_' + ++index
      const room = {
        ...blankLayout,
        space_type: type,
        space_type_index: String(counts.get(type)),
        building_number: number,
        is_finished: finished,
        is_exterior: exterior,
        size_square_feet: size,
        built_year: year || undefined,
      }
      await emit(name, room)
      cite(name, room, button, 'building_number')
      cite(name, room, src.kind, 'space_type', 'space_type_index', 'is_finished', 'is_exterior')
      cite(name, room, src.size, 'size_square_feet')
      cite(name, room, src.year, 'built_year')
      await link('layout_has_layout', layout, name)
      await link('property_has_layout', 'property', name)
    }
    for (const [key, type] of [
      ['Bed Rooms', 'Bedroom'],
      ['Full Baths', 'Full Bathroom'],
      ['Half Baths', 'Half Bathroom / Powder Room'],
    ]) {
      const count = amount(values[key]) || 0
      if (!Number.isInteger(count) || count > 100) throw Error('Invalid room count')
      for (let n = 0; n < count; n++) await space(type, false, null, null, true, { kind: one(key) })
    }

    const seen = new Map()
    for (const el of parts) {
      const key = clean(el.ElementName)
      // The row printed for this element: rows with one name are printed in the order listed.
      seen.set(key, (seen.get(key) ?? -1) + 1)
      const row = all(key).slice(seen.get(key), seen.get(key) + 1)
      const sub = { kind: row, size: row }
      if (key === 'FOP Finished Open Porch') {
        const features = extras.filter((x) => x.Description === 'Finished Open Porch')
        const sum = parts
          .filter((x) => clean(x.ElementName) === key)
          .reduce((s, x) => s + amount(x.ElementValue), 0)
        const year =
          features.length === 1 && amount(features[0].FeatureUnits) === sum
            ? amount(features[0].YrBuilt)
            : null
        const porch = year === null ? sub : { ...sub, year: extraCells(features[0])[1] }
        await space('Open Porch', true, amount(el.ElementValue), year, true, porch)
      }
      if (key === 'FGR Finished Garage') await space('Attached Garage', false, amount(el.ElementValue), null, true, sub)
      if (key === 'UDG Unfinished Det. Garage')
        await space('Detached Garage', false, amount(el.ElementValue), null, false, sub)
    }
    for (const x of extras) {
      const type = { Patio: 'Patio', Deck: 'Deck' }[clean(x.Description)]
      const [kind, year] = extraCells(x)
      if (type) await space(type, true, null, amount(x.YrBuilt), true, { kind, year })
    }
  }
}

const invalidSourceRecord = Symbol("invalidSourceRecord")


export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  const input = context.input

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
      map: (...args) => { pending.push(['map', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
