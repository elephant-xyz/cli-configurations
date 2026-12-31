import * as cheerio from 'cheerio'

const tidy = s => s.replace(/\s+/g, ' ').trim()
const numeric = s => {
  const value = (s || '').replace(/[$,]/g, '')
  return /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : null
}
const blanks = names => Object.fromEntries(names.split(' ').map(k => [k, null]))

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

// Words that no person's name has here. They are looked for in the whole party, before it is split.
// A missing owner is better than a false one.
const notPerson =
  /\b(?:AND|OR|AS|OF|FOR|AT|BY|THE|TRUST|TRUSTEES?|TURSTEE|TTEE|TR|LIVING|REVOC(?:ABLE)?|FAMILY|ESTATES?|EST|EXEC(?:UTOR|UTRIX)?|ADMIN(?:ISTRATOR)?|HEIRS|WIFE|HUSBAND|SPOUSE|LIFE|LE|ET|ETAL|ETUX|UX|VIR|CUSTODIAN|GUARDIAN|[AFN]\/?KA|DBA|MRS?|COUNTY|CITY|TOWN|VILLAGE|TOWNSHIP|MUNICIPAL|STATES?|TEXAS|USA|AUTHORITY|DEPARTMENT|DEPT|DIVISION|DIV|DISTRICT|DIST|COMMISSION|COMMISSIONERS?|SECRETARY|ADMINISTRATION|BUREAU|AGENCY|OFFICE|VETERANS|AFFAIRS|FEMA|HUD|FDIC|BOARD|SCHOOLS?|ISD|MUD|WCID|LID|HOUSING|URBAN|RURAL|WATER|UTILIT(?:Y|IES)|POWER|ELECTRIC|ENERGY|OIL|GAS|PIPELINE|FEDERAL|FED|NATIONAL|NATL|AMERICA|AMERICAN|INTERNATIONAL|FANNIE|FREDDIE|RCVR|RECVR|RECEIVER|ASSOC|ASSN|ASSOCIAT(?:ION|ES?)|ASSOCIATI|MORTGAGE|MTG|SAVINGS|SVGS|LOANS?|LENDING|CREDIT|FINANC(?:E|IAL)|FUND(?:ING)?|INSURANCE|ASSURANCE|ANNUITY|CORPORATION|CORPORAT|CORP|COMPAN(?:Y|IES)|COMP|CO|INC|INCORPORATED|LLC|LTD|LIMITED?|LLP|LP|PLLC|GP|JV|[A-Z]*BANK|BK|FSB|SSB|NA|REAL|LAND|RANCH|LEAS(?:E|ING)|HOMES?|HOMEBUILDERS|HOMEOWNERS|COMMUNITY|CIVIC|UNION|LOCAL|CAMP|PROPERT(?:Y|IES)|REALTY|INVEST(?:MENTS?|ORS?)|HOLDINGS?|ASSETS?|ACQUISITIONS?|CAPITAL|INTERESTS|PARTNERS(?:HIP)?|PARTNERSH|GROUP|VENTURES?|VENT|ENTERPRISES?|DEVELOP(?:MENTS?|ERS?)|BUILD(?:ERS?|INGS?)|CONSTRUCTION|CONTRACT(?:ORS?|ING)|DRILLING|EQUIPMENT|SUPPLY|INDUSTR(?:Y|IES|IAL)|MARINE|MOTORS|SYSTEMS?|TECHNOLOG(?:Y|IES)|MANAGEMENT|MGMT|SERVICES?|SVCS?|SOLUTIONS|RELOCATION|MOBILITY|CHURCH|IGLESIA|TEMPLE|TEMPLO|ASSEMBLY|BAPTIST|METHODIST|LUTHERAN|PRESBYTERIAN|CATHOLIC|DIOCESE|FELLOWSHIP|MISSIONARY|REV|MINISTR(?:Y|IES)|MOSQUE|ISLAMIC|SOCIETY|ARMY|CLUB|LODGE|CEMETERY|FOUNDATION|UNIVERSITY|COLLEGE|ACADEMY|HOSPITAL|HEALTH|MEDICAL|CLINIC|CENTER|CENTRE|PLAZA|APARTMENTS?|TOWNHOMES|TOWNHOUSES|CONDOMINIUMS?|HOA|POA|RAILROAD|RAILWAY|RR|RESOURCES|TRADING|DESIGNS?|STORES?|GROCERY|OUTLET|FACTORY|PROJECT|MARKET|RESTAURANTS?|FITNESS|COVERS|ONE|TWO|THREE|FOUR|FIVE|SIX|UNKNOWN|CONFIDENTIAL|REDACTED)\b/
const companyEnd = /\b(?:LLC|LTD|LP|INC|CORP|CORPORATION|LLP|COMPANY|ASSOCIATION|BANK(?:,? N\.? ?A)?)\.?$/
// Governments, trustees, estates, receivers and savings associations are no ordinary companies.
const notCompany =
  /\b(?:(?:CITY|COUNTY|STATE|TOWN|VILLAGE|ESTATE|EST) OF|LIFE ESTATE|UNITED STATES|DEPARTMENT|DEPT|AUTHORITY|SECRETARY|DISTRICT|DIST|ISD|TRUST|TRUSTEES?|TTEE|FDIC|RCVR|RECVR|RECEIVER|SAVINGS|SVGS|S&L|DBA|AS|ET|ETAL|ATTN|UNKNOWN|CONFIDENTIAL|REDACTED)\b|[/(%]|\b(?:LLC|LTD)[A-Z0-9]/

// The companies of a party, or none when it is unclear where one ends. Each side of an "&" needs its own suffix.
function companies(name) {
  // "K & K CONSTRUCTION INC" is one name.
  const parts = /^[A-Z](?: [A-Z])* & [^&]+$/.test(name) ? [name] : name.split(' & ')
  const clear = !notCompany.test(name) && parts.every((part) => {
    const [body, ...more] = part.split(/\b(?=(?:LLC|LTD|LP|LLP|INC|CORP|CORPORATION)\b)/)
    return companyEnd.test(part) && more.length < 2 && !/,/.test(body.replace(/, ?$/, ''))
  })
  return clear ? parts : []
}

const title = word => word.toLowerCase().replace(/(^|[ '-])[a-z]/g, s => s.toUpperCase())
// The people and companies of a party, as [type, value]. CAD writes one person as "SURNAME, GIVEN MIDDLE" and a couple as
// "SURNAME GIVEN M & GIVEN M". A single name without a comma is mostly an organisation, and in "SURNAME GIVEN & GIVEN
// SURNAME" the order of the names is not certain. A page can also glue a second name on: "SAMPLE2 MORTGAGE".
function partiesOf(raw) {
  const printed = tidy(raw)
  const text = printed.toUpperCase()
  const name = text.replace(/,?\s+ET\s*AL\.?$/, '').replace(/\s*&$/, '')
  if (/[A-Z]{3,}\d|\d[A-Z]{3,}/.test(name.replace(/\b\d*(?:1ST|2ND|3RD|\dTH)\b/g, ''))) return []
  if (/\b(?:LLC|LTD|INC|CORP|CORPORATION|LP|LLP|COMPANY|BANK|ASSOCIATION)\b/.test(name))
    return companies(name).map(company => ['company', { name: printed.substr(text.indexOf(company), company.length), sunbiz_document_number: null }])
  if (notPerson.test(name)) return []
  const part = "([A-Z'-]{2,})(?: ([A-Z'-]+))?(?: (JR|SR|II|III|IV))?"
  const one = new RegExp("^([A-Z'-]{2,}), " + part + '$').exec(name)
  const two = new RegExp("^([A-Z'-]{2,}) " + part + " & ([A-Z'-]{2,})(?: ([A-Z]))?$").exec(name)
  const [, last, first, middle, suffix, first2, middle2] = one || two || []
  if (!last || [last, first, middle, first2].some(word => /^(?:JR|SR|II|III|IV)$/.test(word) || /^-|-$/.test(word))) return []
  const person = (first, middle, suffix) => ['person', {
    first_name: title(first), last_name: title(last), middle_name: middle ? title(middle) : null, birth_date: null, prefix_name: null,
    suffix_name: suffix ? ({ JR: 'Jr.', SR: 'Sr.' })[suffix] || suffix : null, veteran_status: null, us_citizenship_status: null,
  }]
  return first2 ? [person(first, middle, suffix), person(first2, middle2)] : [person(first, middle, suffix)]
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
  // The instrument column also contains plat slides. Do not create sales from
  // those or from rows lacking a transfer date and any reported sale price.
  const found = []
  const dates = new Map()
  const saleNodes = rowNodes('tblSalesHistoryData')
  for (const [index, [date, seller, buyer, instrument, volumePage]] of rows('tblSalesHistoryData').entries()) {
    const [dateNode, sellerNode, buyerNode, instrumentNode, volumeNode] = saleNodes[index]
    if (!date || date === '-' || /^slide\b/i.test(instrument)) continue
    const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date)
    const iso = parts && parts[3] + '-' + parts[1].padStart(2, '0') + '-' + parts[2].padStart(2, '0')
    // A transfer without a possible date is left out. The parcel keeps its others.
    if (!iso || Number.isNaN(Date.parse(iso)) || !new Date(iso).toISOString().startsWith(iso)) continue
    // CAD repeats a deed for each further party. "Unknown" and "Death Index" are not deed numbers.
    const number = /\d/.test(instrument) ? instrument : null
    if (number) dates.set(number, (dates.get(number) || new Set()).add(iso))
    const same = number && found.find(t => t.number === number && t.iso === iso)
    if (same) same.parties.push([buyer, buyerNode], [seller, sellerNode])
    else found.push({ iso, number, volumePage, parties: [[buyer, buyerNode], [seller, sellerNode]], dateNode, instrumentNode, volumeNode })
  }
  // One deed cannot have two dates. CAD does not say which one is right.
  const transfers = found.filter(t => !(dates.get(t.number)?.size > 1))
  transfers.sort((a, b) => b.iso.localeCompare(a.iso))
  const parties = new Map()
  // node is the cell that printed the party; its first appearance supplies the names.
  async function identify(raw, node) {
    const name = tidy(raw)
    if (!parties.has(name)) {
      const ids = []
      for (const [type, value] of partiesOf(name)) {
        const ref = await entity(type, value, type + '_' + (parties.size + 1) + (type === 'person' || ids.length ? '_' + (ids.length + 1) : ''))
        cite(node, ref, ...(type === 'company' ? ['name'] : present(value, 'first_name', 'last_name', 'middle_name', 'suffix_name')))
        ids.push(ref)
      }
      parties.set(name, ids)
    }
    return parties.get(name)
  }
  const owners = await identify(field('OIOwnerName'), cellOf('OIOwnerName'))
  const mailing = field('OIMailingAddress')
  const street = field('PropertyAddress').split(',')[0]
  if (owners.length && mailing.startsWith(street + ' ') && mailing.replace(/-\d{4}$/, '') === field('PropertyAddress').replace(', ', ' ')) {
    const mail = addressOf(street + ', ' + mailing.slice(street.length + 1))
    await entity('normalized_address', mail, 'normalized_address_mailing')
    cite(cellOf('OIMailingAddress'), 'normalized_address_mailing', ...present(mail, ...streetFields))
    for (const owner of owners) await link(owner.split('_')[0] + '_has_mailing_address', owner, 'normalized_address_mailing')
  }
  for (const [i, row] of transfers.entries()) {
    const sale = await entity('sales_history', { ownership_transfer_date: row.iso }, 'sales_history_' + (i + 1))
    cite(row.dateNode, sale, 'ownership_transfer_date')
    await link('property_has_sales_history', 'property', sale)
    const deed = {}
    if (row.number) deed.instrument_number = row.number
    if (/^\d+\/\d+$/.test(row.volumePage)) [deed.volume, deed.page] = row.volumePage.split('/')
    if (Object.keys(deed).length) {
      const key = await entity('deed', deed, 'deed_' + (i + 1))
      if (deed.instrument_number) cite(row.instrumentNode, key, 'instrument_number')
      cite(row.volumeNode, key, ...present(deed, 'volume', 'page'))
      await link('sales_history_has_deed', sale, key)
      await link('deed_has_file', key, 'file')
    }
    // Lexicon relationships do not encode grantor vs grantee.
    const ids = []
    for (const party of row.parties) ids.push(...await identify(...party))
    for (const party of new Set(ids))
      await link('sales_history_has_' + party.split('_')[0], sale, party)
  }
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
  }
  // Districts are listed for the page's roll year. Without that year's assessment they have nothing to attach to.
  for (const [i, d] of (current ? districts : []).entries()) {
    const exemption = { tax_year: year }
    if (d.taxable != null) exemption.taxable_value_amount = d.taxable
    if (d.exemption != null) exemption.exemption_value = d.exemption
    if (d.code === 'HS') exemption.exemption_type = 'Homestead'
    const jurisdiction = await entity('tax_jurisdiction', {
      jurisdiction_name: d.name, jurisdiction_type: d.category,
    }, 'tax_jurisdiction_' + (i + 1))
    cite(d[nodesOf][0], jurisdiction, 'jurisdiction_name', 'jurisdiction_type')
    await link('tax_has_tax_jurisdiction', 'tax_' + year, jurisdiction)
    if (d.exemption != null || d.taxable != null) {
      const relief = await entity('tax_exemption', exemption, 'tax_exemption_' + (i + 1))
      cite(cellOf('VITitle'), relief, 'tax_year')
      if (d.taxable != null) cite(d[nodesOf][3], relief, 'taxable_value_amount')
      if (d.exemption != null) cite(d[nodesOf][2], relief, 'exemption_value')
      if (exemption.exemption_type) cite(d[nodesOf][1], relief, 'exemption_type')
      await link('tax_jurisdiction_has_tax_exemption', jurisdiction, relief)
    }
  }
  await entity('parcel', { parcel_identifier: id })
  cite(cellOf('PropertyID'), 'parcel', 'parcel_identifier')
  await link('property_has_parcel', 'property', 'parcel')

  // Facts of one house only. The page has fields for the interior finish and the completion, and leaves both empty. So
  // finished areas are not known, and rooms and floors stay out: the lexicon requires a finish status for them.
  if (main && codes.length === 1 && ['A1', 'A2'].includes(codes[0])) {
    const stories = main.info.Class?.match(/\b(\d+(?:\.\d+)?)( 1\/2)? Story/i)
    const stated = {}
    if (stories) stated.number_of_stories = Number(stories[1]) + (stories[2] ? 0.5 : 0)
    if (main.info.Foundation === 'CS (Concrete Slab)') stated.foundation_type = 'Slab on Grade'
    if (main.info['Ext. Finish'] === 'BV') stated.exterior_wall_material_primary = 'Brick'
    if (Object.keys(stated).length) {
      await entity('structure', { ...blanks('architectural_style_type attachment_type exterior_wall_material_primary exterior_wall_material_secondary exterior_wall_condition exterior_wall_insulation_type flooring_material_primary flooring_material_secondary subfloor_material flooring_condition interior_wall_structure_material interior_wall_surface_material_primary interior_wall_surface_material_secondary interior_wall_finish_primary interior_wall_finish_secondary interior_wall_condition roof_covering_material roof_underlayment_type roof_structure_material roof_design_type roof_condition roof_age_years gutters_material gutters_condition roof_material_type foundation_type foundation_material foundation_waterproofing foundation_condition ceiling_structure_material ceiling_surface_material ceiling_insulation_type ceiling_height_average ceiling_condition exterior_door_material interior_door_material window_frame_material window_glazing_type window_operation_type window_screen_material primary_framing_material secondary_framing_material structural_damage_indicators'), ...stated })
      if (stated.number_of_stories != null) cite(main.infoNodes.Class, 'structure', 'number_of_stories')
      if (stated.foundation_type) cite(main.infoNodes.Foundation, 'structure', 'foundation_type')
      if (stated.exterior_wall_material_primary) cite(main.infoNodes['Ext. Finish'], 'structure', 'exterior_wall_material_primary')
      await link('property_has_structure', 'property', 'structure')
    }
    if (main.info['Heat and AC'] === 'CHA') {
      await entity('utility', {
        ...blanks('cooling_system_type heating_system_type public_utility_type sewer_type water_source_type plumbing_system_type plumbing_system_type_other_description electrical_panel_capacity electrical_wiring_type hvac_condensing_unit_present electrical_wiring_type_other_description solar_panel_type solar_panel_type_other_description smart_home_features smart_home_features_other_description hvac_unit_condition hvac_unit_issues'), heating_system_type: 'Central', cooling_system_type: 'CentralAir',
      })
      cite(main.infoNodes['Heat and AC'], 'utility', 'heating_system_type', 'cooling_system_type')
      await link('property_has_utility', 'property', 'utility')
    }
  }
  const landRows = rows('tblLandSegmentsData')
  const landTotal = landRows.find(r => r[0] === 'TOTALS')?.[6]
  const size = landTotal?.match(/^([\d,]+) Sq\. ft \/ ([\d.]+) acres$/i)
  if (size) {
    const acres = numeric(size[2])
    await entity('lot', {
      ...blanks('lot_type lot_length_feet lot_width_feet lot_area_sqft landscaping_features view fencing_type fence_height fence_length driveway_material driveway_condition lot_condition_issues'), lot_area_sqft: numeric(size[1]), lot_size_acre: acres,
      lot_type: acres <= 0.25 ? 'LessThanOrEqualToOneQuarterAcre' : 'GreaterThanOneQuarterAcre',
    })
    cite(rowNodes('tblLandSegmentsData')[landRows.findIndex(r => r[0] === 'TOTALS')][6], 'lot', 'lot_area_sqft', 'lot_size_acre', 'lot_type')
    await link('property_has_lot', 'property', 'lot')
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
