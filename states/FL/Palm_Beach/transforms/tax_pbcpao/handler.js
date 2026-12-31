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
  const exemptionRows = $('table')
    .filter((_, t) => clean($(t).find('th').first().text()) === 'Applicant/Owner(s)')
    .first()
    .find('tr')
    .filter((_, tr) => $(tr).children().first().is('td'))
    .get()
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

    await link('tax_has_file', name, 'file')
    // The Tax schema permits one tax_has_exemptions relationship, so the first listed exemption is kept.
    for (const [i, e] of (model.exemptionInfo || []).entries()) {
      const kind = {
        HOMESTEAD: 'Homestead',
        'ADDITIONAL HOMESTEAD': 'Add. Homestead',
        SENIOR: 'Senior',
      }[clean(e.Description)]
      if (!kind || amount(e.TaxYear) !== y || clean(e.Status)) continue
      const ex = 'tax_exemption_' + i
      const exemption = { tax_year: y, exemption_type: kind }
      await emit(ex, exemption)
      // The exemption table prints the listed rows in order: applicant, year, detail.
      const cells = $(exemptionRows[i]).children('td').get()
      if (clean($(cells[1]).text()) === clean(e.TaxYear) && clean($(cells[2]).text()) === clean(e.Description)) {
        cite(ex, exemption, cells[1], 'tax_year')
        cite(ex, exemption, cells[2], 'exemption_type')
      }
      await link('tax_has_exemptions', name, ex)
      break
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
