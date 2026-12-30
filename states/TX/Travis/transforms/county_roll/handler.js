const url = 'https://traviscad.org/wp-content/largefiles/2026%20Certified%20Appraisal%20Export%20Supp%200_07182026.zip'
const clean = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
const street = (value) =>
  clean(value).replace(
    /\b(DRIVE|LANE|STREET|ROAD|COURT|AVENUE|BOULEVARD|TRAIL)$/,
    (word) =>
      ({
        DRIVE: 'DR',
        LANE: 'LN',
        STREET: 'ST',
        ROAD: 'RD',
        COURT: 'CT',
        AVENUE: 'AVE',
        BOULEVARD: 'BLVD',
        TRAIL: 'TRL',
      })[word]
  )

// Words that stand where a place is not known. Such a part of the address stays empty.
const unplaced = /\b(?:UNKNOWN|UNK|UNASSIGNED|NOT ASSIGNED|NONE|TBD|UNADDRESSED|NO SITUS|N\/?A|NULL|NO ADDRESS|NOT AVAILABLE|UNAVAILABLE|UNNAMED|UNDETERMINED|PO BOX)\b/

// `trace` receives the word count of the street line and whether a direction and a suffix were taken from it.
function address(number, line, city, zip, county, unit = null, trace = {}) {
  // "INTERSTATE HY 35 BLDG B" is on Interstate Hy 35. "SPACE LN" is a street.
  const words = street(clean(line).replace(/(?<=\S) ?(?:#|\b(?:APT|UNIT|STE|SUITE|BLDG|BUILDING|LOT|SPACE)\b(?! [A-Z]{2,}$)).*$/, '')).split(' ')
  trace.words = words.length
  const suffix = 'Dr St Ln Blvd Pl Way Trl Ave Ct Ter Loop Cir Rd Pkwy Cv Path Hwy Pass Run Sq Bnd Xing'
    .split(' ')
    .find((x) => x.toUpperCase() === words.at(-1))
  if (suffix) words.pop()
  // In "S H 45" (State Highway 45) the S is no direction.
  const pre = words.length > 1 && !/^S H \d/.test(words.join(' ')) && /^(?:N|S|E|W|NE|NW|SE|SW)$/.test(words[0]) ? words.shift() : null
  // TCAD prints "E 38 ST" for East 38th Street.
  const numbered = suffix && /^\d+(?: 1\/2)?$/.test(words.join(' '))
  if (numbered && words.length === 1) words[0] += /1\d$/.test(words[0]) ? 'TH' : ({ 1: 'ST', 2: 'ND', 3: 'RD' }[words[0].at(-1)] ?? 'TH')
  const named = (numbered || /[A-Z]/.test(words.join(' '))) && !unplaced.test(clean(line))
  const town = clean(city)
  const post = /^(?!00000|99999)(\d{5})(?:-(\d{4}))?$/.exec(zip ?? '')
  trace.pre = Boolean(pre)
  trace.suffix = Boolean(suffix)
  return {
    street_number: /^[1-9]/.test(number ?? '') ? number : null,
    street_pre_directional_text: named ? pre : null,
    street_name: named ? words.join(' ') : null,
    street_suffix_type: (named && suffix) || null,
    street_post_directional_text: null,
    route_number: null,
    unit_identifier: /[A-Z0-9]/i.test(unit ?? '') && !/^(?:0+|UNKNOWN|NONE|NULL|NA|TBD)$/i.test(unit) ? unit : null,
    city_name: /^[A-Z][A-Z '-]*$/.test(town) && !unplaced.test(town) ? town : null,
    state_code: 'TX',
    country_code: 'US',
    postal_code: post?.[1] ?? null,
    plus_four_postal_code: post?.[2] ?? null,
    ...(county ? { county_name: county } : {}),
  }
}

// Only the allowlisted projection emitted by by_pid may be embedded.
const fields = [
  'prop_id', 'prop_type_cd', 'prop_val_yr', 'sup_num',
  'situs_num', 'situs_street_prefx', 'situs_street', 'situs_street_suffix', 'situs_unit', 'situs_city', 'situs_zip',
  'legal_desc', 'legal_desc2', 'legal_acreage', 'block', 'tract_or_lot',
  'land_hstd_val', 'land_non_hstd_val', 'imprv_hstd_val', 'imprv_non_hstd_val', 'appraised_val', 'market_value',
]

// The source key of each word of a street line, from [key, text] columns in line order.
const wordKeys = (columns) => columns.flatMap(([key, text]) => (clean(text) ? clean(text).split(' ').map(() => key) : []))

// The name after the lot, without a closing note such as "(1-D-1)". What still describes land is no name.
const noName = /^[^A-Z0-9]|[#*+%]|\/\/|\([^)]{3,}|\)\)|\d ?(?:FT|AC|ACR|SQ)\b|\bMH \S*\d|\b(?:LO?TS?|BL|BLKS?|BLOCK|OLT|DIV|DIVISION|ABS|PLUS|ADJ|TITLE|RSB|COMMON AREA|OPEN SPACE|RESUB OF \d+)\b/
function subdivisionOf(legal) {
  const name = /^LOT \S+ (?:(?:BLK|BLOCK) \S+ )?(?:OLT \S+ DIV \S+ )?(.+?)(?: \([^()]*\)| \[[^\]]*\])*$/.exec(legal)?.[1]
  return name && !noName.test(name) ? name : null
}
// The county's lot field can name several lots, a part of one, or an old number. The legal description decides: lot,
// block and subdivision are published only when it names exactly one whole lot, tract or reserve and the fields agree.
// Otherwise they stay empty, and the legal description keeps the facts.
const designation = "((?!(?:OF|AT|IN|NO|ON|TO|PH)\\b)[A-Z]{1,2}|([A-Z])\\2\\2|(?=[A-Z-]*\\d)[A-Z0-9-]+)(?![\\w/'%-]|\\.\\d)"
const lotNames = new RegExp('\\b(?:LO?TS?|TRACTS?|TRT?S?|RES) (?:# ?)?' + designation + '|\\bRESERVE ([A-Z](?:-?\\d+)?)(?![\\w-])', 'g')
const blockNames = new RegExp('\\b(?:BLOCKS?|BLKS?|BKS?|BL) (?:# ?)?' + designation, 'g')
// "LOT 4, 5-A" goes on with another lot, "TR 17, 3.3200 ACRES" does not.
const another = /^ ?(?:,|&|;|\/|AND\b|THRU\b|TO\b) ?(?:[A-Z]|(?=[A-Z-]*\d)[A-Z0-9-]+)(?![\w'%-]|\.\d| ?(?:X|AC|ACR|ACRES?|FT|SQ|SQFT|FEET)\b)/
const partial = new RegExp("\\*|\\b(?:PTS?(?! \\d)|PARTS?|PORTIONS?|LESS|EXC|EXCEPT|SAVE|UND|SPLIT|FOR (?:AG|TIM(?:BER)?)|OF (?:LO?TS?|TR(?:AC)?TS?)|[NSEW] ?1?\\/2)\\b" +
  // "W 50FT LOT 12"
  "|\\d ?(?:FT|AC|ACR|ACRES?|'|%)(?![A-Z]).*\\b(?:LO?TS?|TR(?:AC)?TS?)\\b")
function legalLot(legalText, lotField, blockField) {
  const legal = clean(legalText)
  const only = (names) => {
    const [found, ...others] = legal.matchAll(names)
    const name = found?.[1] ?? found?.[3]
    const range = /^(\d+)-(\d+)$/.exec(name)
    return !name || others.length || another.test(legal.slice(found.index + found[0].length)) || (range && +range[1] < +range[2]) ? null : name
  }
  const plain = (text) => clean(text).replace(/^RES(?:ERVE)? /, '').replace(/(\d)-(?=[A-Z])|([A-Z])-(?=\d)/g, '$1$2')
  const agrees = (names, field) => !clean(field) || plain(only(names)) === plain(field)
  if (partial.test(legal) || !only(lotNames) || !agrees(lotNames, lotField) || !agrees(blockNames, blockField))
    return { lot: null, block: null, subdivision: null }
  return { lot: clean(lotField) || null, block: clean(blockField) || null, subdivision: subdivisionOf(legal) }
}

async function mapPreparedRecord({ input, map, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  const query = captures[0]?.request
  if (captures.length !== 1 || captures[0].name !== 'certified' ||
      query?.method !== 'GET' || query.url !== url || query.multiValueQueryString)
    throw invalidSourceRecord
  let row
  const raw = await readCapture('certified')
  try { row = JSON.parse(raw) } catch { throw invalidSourceRecord }
  if (!row || Object.keys(row).length !== fields.length ||
      fields.some(k => typeof row[k] !== 'string' || /[\x00-\x1f]|[^\s@]@[^\s@]+\.[a-z]/i.test(row[k])) ||
      !/^\d{12}$/.test(row.prop_id) || row.prop_type_cd !== 'R' || row.prop_val_yr !== '02026' ||
      row.sup_num !== '000000000000')
    throw invalidSourceRecord
  const id = row.prop_id.replace(/^0+/, '')
  const provenance = captures[0].provenance
  if (!id || id !== input.parcel?.parcel_identifier || input.captures.request_identifier !== id ||
      provenance?.source_id !== 'certified_2026' || provenance?.member !== 'PROP.TXT' ||
      provenance.selector !== 'prop_id=' + id ||
      provenance.lines?.length !== 1 || !Number.isSafeInteger(provenance.lines[0]) ||
      provenance.lines[0] < 1 || provenance.lines[0] > 493324)
    throw invalidSourceRecord
  const legal = [row.legal_desc, row.legal_desc2].filter(Boolean).join(' ')
  // Without a street the other columns are shifted or say nothing. The column of the street type can hold a direction.
  const turn = /^(?:N|S|E|W|NE|NW|SE|SW)$/.exec(row.situs_street_suffix)?.[0] ?? null
  const line = !row.situs_street ? '' : [row.situs_street_prefx, row.situs_street, turn ? '' : row.situs_street_suffix].filter(Boolean).join(' ')
  const number = /^0*$/.test(row.situs_num) ? null : clean(row.situs_num)
  // The export cuts the unit to five characters. Only the legal description says what such a unit is: "3-330" is
  // "UNT 3-3304" and "Q-293" is "UNT 293 BLD Q", but "BLDGD" is a building.
  let unit = clean(row.situs_unit).replace(/^# ?/, '').replace(' ', '-') || null
  const typed = unit
  // Complete it only from one unit, and with the same building when the legal description names one.
  const named = (word) => [...clean(legal).matchAll(word)].map((m) => m[1])
  const plain = (text) => text.replace(/-/g, '')
  const units = named(/\bUNI?TS? ([A-Z0-9-]+)(?= |$)/g)
  const buildings = named(/\bBLDG?S? ([A-Z0-9-]+)(?= |$)/g)
  const whole = units.length !== 1 || buildings.length > 1 ? null
    : !buildings.length || units[0].startsWith(buildings[0] + '-') ? units[0] : buildings[0] + '-' + units[0]
  if (!line || /^(?:BL?DG?|BUIL|APT|UNI?T|STE|SUIT)/.test(unit)) unit = null
  // "115-V" is complete when it is "UNT 115 BLD V". Without a street number the unit cannot be published.
  else if (row.situs_unit.length === 5 && (number == null || ![units.join(), units + '-' + buildings].map(plain).includes(plain(unit)))) unit = whole?.startsWith(unit) ? whole : null
  const trace = {}
  const situs = address(number, line, row.situs_city || null, row.situs_zip || null, 'Travis', unit, trace)
  if (situs.street_name) situs.street_post_directional_text = turn
  // Every column has a fixed width. Another width is a value that cannot be read.
  const amount = (value, width = 15) => (value.length === width && /^\d+$/.test(value) ? Number(value) : null)
  const sum = (one, other) => (one == null || other == null ? null : one + other)
  const building = sum(amount(row.imprv_hstd_val), amount(row.imprv_non_hstd_val))
  const market = amount(row.market_value, 14)
  // Land under a farm or timber valuation is in the market value only, not in the two land columns.
  const listed = sum(amount(row.land_hstd_val), amount(row.land_non_hstd_val))
  const land = market != null && building != null && listed != null && market - building >= listed ? market - building : null
  const { subdivision, ...position } = legalLot(legal, row.tract_or_lot, row.block)
  const property = {
    parcel_identifier: id,
    property_type: situs.unit_identifier ? 'Unit' : 'LandParcel',
    property_legal_description_text: legal || null,
    zoning: null,
    subdivision,
  }
  // Record that column `key` of the roll row fed the written, non-null `fields` of `entity`. A mapped field missing
  // from its output fails the transform.
  const from = (key, entity, value, ...fields) => {
    for (const field of fields) if (value[field] != null) map('certified', [key], { entity, field })
  }
  const legalKeys = ['legal_desc', 'legal_desc2'].filter((key) => row[key])
  from('situs_num', 'normalized_address', situs, 'street_number')
  const words = wordKeys([['situs_street_prefx', row.situs_street_prefx], ['situs_street', row.situs_street],
    ['situs_street_suffix', turn ? '' : row.situs_street_suffix]].slice(0, line ? 3 : 0)).slice(0, trace.words)
  if (trace.suffix) from(words.pop(), 'normalized_address', situs, 'street_suffix_type')
  if (trace.pre) from(words.shift(), 'normalized_address', situs, 'street_pre_directional_text')
  for (const key of new Set(words)) from(key, 'normalized_address', situs, 'street_name')
  from('situs_street_suffix', 'normalized_address', situs, 'street_post_directional_text')
  from('situs_unit', 'normalized_address', situs, 'unit_identifier')
  // A cut unit completed from the legal description.
  if (situs.unit_identifier && situs.unit_identifier !== typed)
    for (const key of legalKeys) from(key, 'normalized_address', situs, 'unit_identifier')
  from('situs_city', 'normalized_address', situs, 'city_name')
  from('situs_zip', 'normalized_address', situs, 'postal_code', 'plus_four_postal_code')
  from('prop_id', 'property', property, 'parcel_identifier')
  if (property.property_type === 'Unit') from('situs_unit', 'property', property, 'property_type')
  for (const key of legalKeys) from(key, 'property', property, 'property_legal_description_text', 'subdivision')
  const location = { ...position, township: null, range: null, section: null }
  from('tract_or_lot', 'location', location, 'lot')
  from('block', 'location', location, 'block')
  const ref = 'source_http_request_certified'
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  async function emit(type, value, key = type) {
    await writeJson(key, value)
    await link(type + '_has_source_http_request', key, ref)
  }
  await writeJson(ref, query)
  await link('source_http_request_has_source_document', ref, input.capture_documents.certified)
  await emit('normalized_address', situs)
  await emit('property', property)
  await link('property_has_address', 'property', 'normalized_address')
  // The group requires a location. Cite the roll only when the location holds a value read from it.
  if (Object.values(location).some((value) => value != null)) await emit('location', location)
  else await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  from('prop_id', 'parcel', { parcel_identifier: id }, 'parcel_identifier')
  await emit('parcel', { parcel_identifier: id })
  await link('property_has_parcel', 'property', 'parcel')
  // The layout specifies four implied decimals.
  const acres = (amount(row.legal_acreage, 16) ?? 0) / 10000
  if (acres > 0) {
    for (const field of ['lot_size_acre', 'lot_area_sqft']) map('certified', ['legal_acreage'], { entity: 'lot', field })
    await emit('lot', {
      lot_size_acre: acres,
      lot_area_sqft: Math.round(acres * 43560),
      driveway_condition: null,
      driveway_material: null,
      fence_height: null,
      fence_length: null,
      fencing_type: null,
      landscaping_features: null,
      lot_condition_issues: null,
      lot_length_feet: null,
      lot_type: null,
      lot_width_feet: null,
      view: null,
    })
    await link('property_has_lot', 'property', 'lot')
  }
  // Use the same pre-cap appraisal measure as the direct TCAD transform.
  const tax = {
    tax_year: 2026,
    property_land_amount: land,
    property_building_amount: building,
    property_market_value_amount: market,
    property_assessed_value_amount: amount(row.appraised_val),
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  }
  // The roll was checked to be of 2026. Land is the market value less the two building columns.
  from('prop_val_yr', 'tax_2026', tax, 'tax_year')
  for (const key of ['market_value', 'imprv_hstd_val', 'imprv_non_hstd_val']) from(key, 'tax_2026', tax, 'property_land_amount')
  for (const key of ['imprv_hstd_val', 'imprv_non_hstd_val']) from(key, 'tax_2026', tax, 'property_building_amount')
  from('market_value', 'tax_2026', tax, 'property_market_value_amount')
  from('appraised_val', 'tax_2026', tax, 'property_assessed_value_amount')
  await emit('tax', tax, 'tax_2026')
  await link('property_has_tax', 'property', 'tax_2026')
}

const invalidSourceRecord = Symbol('invalidSourceRecord')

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
