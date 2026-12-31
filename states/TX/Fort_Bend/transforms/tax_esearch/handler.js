import * as cheerio from 'cheerio'

const tidy = s => s.replace(/\s+/g, ' ').trim()
const numeric = s => {
  const value = (s || '').replace(/[$,]/g, '')
  return /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : null
}

const suffixes = 'DR BLVD LN ST RD CT WAY CIR TRL PKWY PL AVE TER PASS LOOP PARK CV XING RUN SQ BND PT PATH GROVE VW GLN TRCE HWY WALK COVE BAY FALLS RIDGE CRK ' +
  'ALY BRK CRES CRST CTR ESTS EXPY FLD FWY GDNS GRN GRV HL HLS HOLW HTS KNL LNDG MDW MDWS MNR OVAL PLZ RDG ROW SPG SPGS SPUR VIS VLG VLY'

// In "100 A S 9TH ST" and "100 B MAPLE ST" the letter belongs to the number. In "100 J MAPLE ST" it is an initial of the name.
const numberLetter = new RegExp('^(\\d+) (?:([A-Z]) (?=[NSEW] \\d)|([A-D]) (?=[A-Z]{2})(?!(?:' + suffixes.replaceAll(' ', '|') + ')\\b))')

function addressOf(raw) {
  const [, place, town, zip, plus] = /^(.*?)(?:, (?!TX\b)([A-Z][A-Z '-]*?))?(?:, TX)?(?: (\d{5})(?:-(\d{4}))?)?$/.exec(tidy(raw).toUpperCase())
  // CAD prints the unit after a comma: "MAPLE ST, REAR" and "100 MAPLE ST, UNIT #5".
  const [line, after] = place.split(/, (?=(?:REAR|APT|UNIT|STE|SUITE|SPC|BLDG)\b[ #A-Z0-9-]*$)/)
  // "100-104", "100 & 102", "100-B" and "100 1/2" are numbers as printed.
  const match = new RegExp("^(?:(\\d+[A-Z]?(?:(?: ?[-&] ?|[./])(?:\\d+[A-Z]?|[A-Z])\\b)*(?: \\d+/\\d+)?) )?(?:([NS][EW]?|[EW]) )?([A-Z0-9][A-Z0-9 .'-]*?)(?: (" + suffixes.replaceAll(' ', '|') +
    "))?(?: ([NS][EW]?|[EW]))?(?: (?:# ?|APT |UNIT |STE |SUITE )([A-Z0-9-]+))?$").exec(line.replace(numberLetter, '$1$2$3 ')) || []
  const digits = match[1]
  const unit = after ? after.replace(/^(?:APT|UNIT|STE|SUITE|SPC) /, '').replace('#', '') : match[6]
  const placeholder = /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|UNNAMED|UNDISCLOSED|UNDETERMINED|INVALID|NONE|NULL|TBD|PENDING|VACANT|CONFIDENTIAL|REDACTED|PRIVATE ADDRESS|TIMBER LOT|NO (?:SITUS|ADDRESS)|NOT (?:AVAILABLE|ASSIGNED|APPLICABLE))\b|^X+$/
  // In "Avenue E" the letter is the name, not a direction. A suffix alone is no name.
  const lettered = !match[4] && /^(?:AVENUE|AVE|ROAD)$/.test(match[3]) && match[5]
  const name = lettered ? match[3] + ' ' + lettered : match[3] || ''
  const named = /[A-Z]/.test(name) && !/\b(?:APT|UNIT|STE|SUITE)\b/.test(name) && !placeholder.test(name) &&
    (match[4] || !suffixes.split(' ').includes(name))
  const [, , pre, , suffix, post] = named ? match : []
  const abbr = ({ GROVE: 'GRV', COVE: 'CV', FALLS: 'FLS', RIDGE: 'RDG' })[suffix] || suffix
  return {
    country_code: 'US', state_code: 'TX', county_name: 'Fort Bend', city_name: town && !placeholder.test(town) ? town : null,
    // The schema takes the S of "Haley's" at the end for a direction. Postal spelling has no apostrophe.
    street_number: parseInt(digits, 10) ? digits : null, street_name: named ? name.replace(/'S$/, 'S') : null, street_pre_directional_text: pre || null,
    street_post_directional_text: (!lettered && post) || null, street_suffix_type: abbr ? abbr[0] + abbr.slice(1).toLowerCase() : null,
    postal_code: /^(00000|99999)$/.test(zip) ? null : zip || null, plus_four_postal_code: plus || null,
    unit_identifier: unit && !placeholder.test(unit) ? unit : null, route_number: null,
  }
}

// The one lot or block that a legal description names. "LOT 1,2,3", "LOT 13-15" and "LOT 5 (S 22') & LOT 6" name several:
// the field stays empty, and the legal description keeps them.
function onlyOne(legal, word) {
  const named = [...legal.matchAll(new RegExp('\\b' + word + '(S?)\\b\\s*([\\w-]*)(.*)', 'gi'))]
  if (!named.length) return null
  const [[, plural, name, rest]] = named
  const range = /^(\d+)-(\d+)$/.exec(name)
  if (plural || new RegExp('\\b' + word + 'S?\\b', 'i').test(rest) || (range && Number(range[1]) < Number(range[2])) ||
      !/^(?:[A-Z]{1,2}|(?=[A-Z-]*\d)[A-Z0-9-]+)$/i.test(name) || /^(?:PT|NO)$/i.test(name) ||
      // "BLOCK S 1/2 9" is the south half of a block.
      (/^[NSEW]{1,2}$/i.test(name) && /^\s*\d+\/\d/.test(rest)) ||
      /^\s*(?:\([^)]*\)\s*)?(?:,|&|-|\b(?:AND|THRU|TO)\b)\s*(?:\([^)]*\)\s*)?\d{1,3}[A-Z]?(?![\w.'-]| X\b)/i.test(rest)) return null
  return name
}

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
// The cells a district row came from, kept out of its JSON key.
const nodesOf = Symbol('nodes')
const streetFields = ['street_number', 'street_name', 'street_pre_directional_text', 'street_post_directional_text',
  'street_suffix_type', 'city_name', 'postal_code', 'plus_four_postal_code', 'unit_identifier']

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const html = await readCapture('appraisal')
  const $ = cheerio.load(html)
  const field = key => {
    // A page can repeat a cell. Different values leave the field unknown.
    const values = new Set($('[id$="_View_td' + key + '"]').toArray().map(td => tidy($(td).text())))
    return values.size === 1 ? [...values][0] : ''
  }
  const cells = row => $(row).children('td').toArray().map(td => tidy($(td).text()))
  const rows = key => $('[id$="_View_' + key + '"] tr').toArray().map(cells).filter(r => r.length)
  // The cell nodes of a field and of each row, in the same order as field() and rows().
  const cellOf = key => $('[id$="_View_td' + key + '"]').get(0)
  const rowNodes = key => $('[id$="_View_' + key + '"] tr').toArray().map(row => $(row).children('td').toArray()).filter(r => r.length)
  const classes = {}
  // Attribute entity fields to the page cells that supplied them.
  const cite = (nodes, name, ...fields) => {
    for (const node of [nodes].flat()) {
      if (!node) throw Error('Missing source cell for ' + name)
      for (const field of fields) map('appraisal', selectorOf($, node), { entity: name, field, class: classes[name] })
    }
  }
  // The fields of value that were written.
  const present = (value, ...names) => names.filter(n => value[n] != null)
  const id = field('PropertyID')
  // The payment controls repeat the same parcel and situs in inline
  // JavaScript. Check for conflicts without executing the page.
  for (const [, value] of html.matchAll(/(?:PropertyQuickRefID:|"data-quickRefID",)\s*"([^"]*)"/g)) {
    if (value !== id) throw invalidSourceRecord;
  }
  for (const [, value] of html.matchAll(/(?:SitusAddress:|"data-situsAddress",)\s*"([^"]*)"/g)) {
    if (tidy(value).toUpperCase() !== field('PropertyAddress').toUpperCase())
      throw Error('Conflicting situs on appraisal page')
  }
  const url = 'https://esearch.fbcad.org/Property-Detail/PropertyQuickRefID/' + id
  const captures = input.captures.captures
  if (captures.length !== 1 || captures[0].name !== 'appraisal') throw invalidSourceRecord;
  const request = captures[0].request
  if (!/^R\d+$/.test(id) || request.method !== 'GET' || request.url !== url) throw invalidSourceRecord;
  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'relationship_' + from + '_' + to })
  async function source(capture, name, req) {
    await writeJson(name, req)
    const doc = input.capture_documents?.[capture]
    if (doc) await link('source_http_request_has_source_document', name, doc)
  }
  await source('appraisal', 'source_http_request', request)
  async function entity(type, value, name = type, ref = 'source_http_request') {
    classes[name] = type
    await writeJson(name, value)
    if (ref) await link(type + '_has_source_http_request', name, ref)
    return name
  }
  const situs = addressOf(field('PropertyAddress'))
  await entity('normalized_address', situs)
  cite(cellOf('PropertyAddress'), 'normalized_address', ...present(situs, ...streetFields))
  const legal = field('GILegalDescription')
  const lot = onlyOne(legal, 'LOT')
  const block = onlyOne(legal, 'BLOCK')
  const segments = []
  $('[id^=tblSegments] td.segmentTableColumn1').each((_, td) => {
    const row = $(td).parent()
    const [record, type, year, area] = cells(row)
    const [, typeNode, yearNode] = row.children('td').toArray()
    const info = {}
    const infoNodes = {}
    row.next('.detailsRow').find('.segmentDetailFieldLabel').each((_, label) => {
      info[tidy($(label).text()).split(' (')[0]] = tidy($(label).next().text())
      infoNodes[tidy($(label).text()).split(' (')[0]] = $(label).next().get(0)
    })
    segments.push({ record, type, year: numeric(year), area: numeric(area), info, typeNode, yearNode, infoNodes,
      building: 1 + Number($(td).closest('[id^=tblSegments]').attr('id').slice(11)) })
  })
  const mains = segments.filter(s => s.type === 'Main Area')
  // Two buildings have two years. Facts of one building stay out of such a parcel.
  const main = mains.length === 1 ? mains[0] : null
  const codes = $('.improvementTable').toArray().map(table => /Market Value - ([A-Z]\d?[A-Z]?) - /.exec(tidy($(table).text()))?.[1])
  // The State Code cells that printed the improvement codes, or only code's.
  const codeNodes = code => $('.improvementTable').toArray().flatMap((table, i) => codes[i] && (!code || codes[i] === code)
    ? $(table).find('td.improvementsFieldData').toArray().filter(td => tidy($(td).text()).startsWith(codes[i] + ' - ')).slice(0, 1) : [])
  const town = /Townhome/i.test(main?.info.Class || '')
  const single = mains.length < 2 && codes.includes('A1')
  // CAD calls it land, or lists no improvement and no value for one.
  const land = !mains.length && !single && (/vacant|land/i.test(field('GIPropertyType')) ||
    (!codes.length && !numeric(field('VITotalImprovementMV'))))
  const prop = {
    parcel_identifier: id, property_legal_description_text: legal || null,
    property_type: town ? 'Townhouse' : single ? 'SingleFamily' : land ? 'LandParcel'
      : codes.length === 1 && codes[0] === 'A2' ? 'ManufacturedHome'
      : codes.includes('A3') && situs.unit_identifier ? 'Unit' : 'Building',
    property_structure_built_year: main?.year || null,
    subdivision: /,\s*BLOCK\b/i.test(legal) ? legal.split(/,\s*BLOCK\b/i)[0] : null,
  }
  if (mains.length) prop.build_status = 'Improved'
  if (single || town || /Residential/.test(field('GIPropertyType'))) prop.property_usage_type = 'Residential'
  if (town) prop.structure_form = 'TownhouseRowhouse'
  await entity('property', prop)
  cite(cellOf('PropertyID'), 'property', 'parcel_identifier')
  if (legal) cite(cellOf('GILegalDescription'), 'property', ...present(prop, 'property_legal_description_text', 'subdivision'))
  if (prop.property_structure_built_year) cite(main.yearNode, 'property', 'property_structure_built_year')
  if (mains.length) cite(mains.map(s => s.typeNode), 'property', 'build_status')
  // The property type follows the same branches that chose it.
  const propertyType = cellOf('GIPropertyType')
  const built = [...codeNodes(), ...mains.map(s => s.typeNode)]
  cite(town ? main.infoNodes.Class : single ? codeNodes('A1') : land
    ? (/vacant|land/i.test(field('GIPropertyType')) ? propertyType : cellOf('VITotalImprovementMV'))
    : codes.length === 1 && codes[0] === 'A2' ? codeNodes('A2')
    : codes.includes('A3') && situs.unit_identifier ? [...codeNodes('A3'), cellOf('PropertyAddress')]
    : built.length ? built : [propertyType, cellOf('VITotalImprovementMV')].filter(Boolean), 'property', 'property_type')
  if (prop.property_usage_type) cite(town ? main.infoNodes.Class : single ? codeNodes('A1') : propertyType, 'property', 'property_usage_type')
  if (town) cite(main.infoNodes.Class, 'property', 'structure_form')
  await link('property_has_address', 'property', 'normalized_address')
  // A subdivision section is not a Public Land Survey System section.
  // A legal description without one lot or block leaves nothing to cite.
  await entity('location', { lot, block, range: null, section: null, township: null }, 'location', lot || block ? undefined : null)
  cite(cellOf('GILegalDescription'), 'location', ...present({ lot, block }, 'lot', 'block'))
  await link('property_has_location', 'property', 'location')
  await entity('file', { original_url: url, name: 'Fort Bend CAD property detail ' + id })
  await link('property_has_file', 'property', 'file')
  // Roll values are assessments. There are no levy or payment amounts here.
  const year = Number(field('VITitle').slice(0, 4))
  if (!year || ['GITitle', 'EETitle'].some(key => field(key) && field(key).slice(0, 4) !== String(year)))
    throw invalidSourceRecord;
  // CAD opens the next roll year before it has values: the header and every value cell read "N/A".
  // Such a year is not an assessment. Publish the earlier years from the history table only.
  const unpublished = ['PropertyValueHeader', 'VITotalImprovementMV', 'VITotalLandMV', 'VITotalMV', 'VIAgUse',
    'VITotalAppraisedValue', 'VIHomesteadCapLoss', 'VITotalAssessedValueRP'].every(key => field(key) === 'N/A') ||
    // The header names another assessment than the table: the year is not clear.
    numeric(field('PropertyValueHeader')) !== numeric(field('VITotalAssessedValueRP'))
  const values = [
    ...unpublished ? [] : [[String(year), field('VITotalImprovementMV'), field('VITotalLandMV'), field('VITotalMV'),
      field('VILandAgMV'), field('VIAgUse'), field('VILandTimMV'), field('VITimUse'), field('VITotalAppraisedValue'), field('VIHomesteadCapLoss'), '', field('VITotalAssessedValueRP')]],
    ...rows('tblValueHistoryDataRP'),
  ]
  const valueNodes = [
    ...unpublished ? [] : [['VITitle', 'VITotalImprovementMV', 'VITotalLandMV', 'VITotalMV', 'VILandAgMV', 'VIAgUse', 'VILandTimMV',
      'VITimUse', 'VITotalAppraisedValue', 'VIHomesteadCapLoss', '', 'VITotalAssessedValueRP'].map(key => key && cellOf(key))],
    ...rowNodes('tblValueHistoryDataRP'),
  ]
  const entityNodes = rowNodes('divEntitiesAndExemptionsData')
  const listed = rows('divEntitiesAndExemptionsData').map(([label, code, exemption, taxable], index) => {
    const [key, ...parts] = label.split(/-\s+/)
    const name = parts.join('- ')
    const category = key === 'G01' ? 'County' : /\bC?ISD\b/.test(name) ? 'Independent School District'
      : /\bMUD\b/.test(name) ? 'Utility District' : /^City of /.test(name) ? 'Municipal'
      : /College/.test(name) ? 'Community College District' : /Hospital/.test(name) ? 'Hospital District' : 'Special District'
    return { key, name, category, code, exemption: numeric(exemption), taxable: numeric(taxable), [nodesOf]: entityNodes[index] }
  }).filter(d => d.name && d.key !== 'CAD')
  // CAD repeats a district for each owner of a shared parcel. A district with two different values is not clear.
  const districts = [...new Map(listed.map(d => [JSON.stringify(d), d])).values()]
    .filter((d, _, all) => all.filter(other => other.key === d.key).length === 1)
  let current = false
  for (const [index, row] of values.entries()) {
    const nodes = valueNodes[index]
    // A row without values, or a second row of the same year, is not an assessment.
    if (!/^\d{4}$/.test(row[0]) || row.length !== 12 || [3, 11].every(i => numeric(row[i]) == null) ||
        (unpublished && Number(row[0]) >= year) || values.filter(other => other[0] === row[0]).length > 1) continue
    // Land and building make up the market value. With another sum it is not clear which of the three is wrong.
    const amounts = [1, 2, 3].map(i => numeric(row[i]))
    const sum = amounts.includes(null) || amounts[0] + amounts[1] === amounts[2]
    // CAD keeps the market value of farm and timber land out of the land and market columns, which then read $0 or $10.
    // The appraised value proves it: it is the market column plus the values in use.
    const uses = [4, 5, 6, 7].map(i => numeric(row[i]))
    const special = uses[0] + uses[2]
    const proven = sum && ![uses[0], uses[2]].includes(null) &&
      (!special || (![...uses, amounts[2]].includes(null) && amounts[2] + uses[1] + uses[3] === numeric(row[8])))
    const item = { tax_year: Number(row[0]), property_building_amount: sum && amounts[0] >= 0 ? amounts[0] : null,
      monthly_tax_amount: null, period_start_date: null, period_end_date: null }
    for (const [k, index] of Object.entries({
      property_land_amount: 2, property_market_value_amount: 3, agricultural_valuation_amount: 5,
      homestead_cap_loss_amount: 9, property_assessed_value_amount: 11,
    })) {
      const n = numeric(row[index])
      // Losses can be printed as negative amounts. Values cannot.
      if (n == null || (index !== 9 && n < 0) || ([2, 3].includes(index) && !proven)) continue
      item[k] = Math.abs(n) + ([2, 3].includes(index) ? special : 0)
    }
    const taxables = {}
    if (item.tax_year === year) {
      current = true
      for (const [name, category] of Object.entries({
        county: 'County', school: 'Independent School District', city: 'Municipal', college: 'Community College District',
        hospital: 'Hospital District', special_district: 'Special District',
      })) {
        const subset = districts.filter(d => d.category === category)
        if (subset.length === 1 && subset[0].taxable != null) {
          item[name + '_taxable_value_amount'] = subset[0].taxable
          taxables[name + '_taxable_value_amount'] = subset[0][nodesOf][3]
        }
      }
    }
    const key = await entity('tax', item, 'tax_' + row[0])
    cite(nodes[0], key, 'tax_year')
    for (const [k, index] of Object.entries({
      property_building_amount: 1, property_land_amount: 2, property_market_value_amount: 3, agricultural_valuation_amount: 5,
      homestead_cap_loss_amount: 9, property_assessed_value_amount: 11,
    })) if (item[k] != null) cite([nodes[index], ...[2, 3].includes(index) && special ? [nodes[4], nodes[6]] : []], key, k)
    for (const [k, node] of Object.entries(taxables)) cite(node, key, k)
    await link('property_has_tax', 'property', key)
    await link('tax_has_file', key, 'file')
  }
  for (const [i, d] of districts.entries()) {
    const exemption = { tax_year: year }
    if (d.taxable != null) exemption.taxable_value_amount = d.taxable
    if (d.exemption != null) exemption.exemption_value = d.exemption
    if (d.code === 'HS') exemption.exemption_type = 'Homestead'
    const authority = await entity('tax_authority', {
      authority_account_identifier: d.key, authority_name: d.name, authority_category: d.category,
    }, 'tax_authority_' + (i + 1))
    cite(d[nodesOf][0], authority, 'authority_account_identifier', 'authority_name', 'authority_category')
    // Tax has one authority and one exemption edge. Use county general for
    // those edges. County has the full jurisdiction-to-value relationships.
    if (d.category === 'County') {
      await link('property_has_tax_authority', 'property', authority)
      if (current) await link('tax_has_authority', 'tax_' + year, authority)
    }
    if (current && d.exemption != null) {
      const relief = await entity('tax_exemption', exemption, 'tax_exemption_' + (i + 1))
      cite(cellOf('VITitle'), relief, 'tax_year')
      if (d.taxable != null) cite(d[nodesOf][3], relief, 'taxable_value_amount')
      cite(d[nodesOf][2], relief, 'exemption_value')
      if (exemption.exemption_type) cite(d[nodesOf][1], relief, 'exemption_type')
      if (d.category === 'County') await link('tax_has_exemptions', 'tax_' + year, relief)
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
