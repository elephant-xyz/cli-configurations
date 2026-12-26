function isCertified(request) {
  const q = request?.multiValueQueryString
  const exact = (k, value) => Array.isArray(q[k]) && q[k].length === 1 && q[k][0] === value
  return request?.method === 'GET' && Object.keys(request).length === 3 && request.url === 'https://drive.usercontent.google.com/download' &&
    q && Object.keys(q).length === 3 && exact('id', '1lEns8GOonlUyrixsq4Wx2DfaslETwD8P') &&
    exact('export', 'download') && exact('confirm', 't')
}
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

const directions = /^(?:N|S|E|W|NE|NW|SE|SW)$/
const suffixes = 'Ave Blvd Bnd Br Cir Ct Cv Dr Fwy Grn Hwy Ln Loop Park Pass Path Pkwy Pl Pt Rd Rdg Run Sq St Ter Trce Trl Way Xing'.split(' ')
const typeOf = (word) => suffixes.find((x) => x.toUpperCase() === word)
const highway = /^(?:[NSEW] )?(?:(?:FM|HIGHWAY|HWY|US HIGHWAY|LOOP|INTERSTATE) ?\d+|AVENUE [A-Z])$/
const unknown =
  /\b(?:UNKNOWN|UNK|UNASSIGNED|NOT ASSIGNED|NONE|TBD|UNADDRESSED|NO SITUS|N\/?A|NULL|NO ADDRESS|NOT AVAILABLE|UNAVAILABLE|UNNAMED|UNDETERMINED|OWNER ID)\b/

// A part that is missing or unclear stays null. Whether the rest is an address is for `validate` to decide.
function address(number, line, city, zip, unit, direction, legal) {
  // Nothing says that a name alone is a street. It can hold the house number ("8845 SIX PINES") or the subdivision.
  const last = street(line).split(' ').at(-1)
  if (number == null && !direction && !typeOf(last) && !directions.test(last) && !highway.test(clean(line))) {
    const [, first, rest] = /^(\d{3,}) ((?!(?:FM|HIGHWAY|HWY|LOOP)$)[A-Z].+)$/.exec(clean(line)) ?? []
    if (first) [number, line] = [first, rest]
    else if ((!city && !zip) || clean(legal).includes(clean(line))) line = null
  }
  const words = street(line).split(' ')
  // "BENTHAVEN W" ends in a direction, "AVENUE E" does not.
  const post = direction ?? (words.length > 1 && !/^(?:AVE|AVENUE) [NSEW]$/.test(words.join(' ')) && directions.test(words.at(-1)) ? words.pop() : null)
  const suffix = typeOf(words.at(-1))
  if (suffix) words.pop()
  const pre = words.length > 1 && directions.test(words[0]) ? words.shift() : null
  const name = words.join(' ')
  // No street: a text without a name ("12345 RD", but not "336 LOOP"), a crossing, a unit, or a whole address that situs() could not read.
  const named = /[A-Z]/.test(name) || (/^\d+$/.test(name) && /^(?:Hwy|Loop)$/.test(suffix))
  const known = named && !unknown.test(clean(line)) && !(number == null ? /[@&#]/ : /[@#]/).test(line) && !/\b(?:APT|UNIT|STE|SUITE|BLDG|BUILDING|LOT|SPACE|PO BOX)\b| TX(?: \d{5}(?:-\d{4})?)?$/.test(clean(line))
  const town = clean(city).replace(/[,`]$/, '')
  const postal = /^(?!00000|99999)(\d{5})(?:-(\d{4}))?$/.exec(zip)
  return {
    // The export cuts the number to 15 characters.
    street_number: /^(?!0+$)\d[\dA-Z &/-]{0,13}$/.test(number) ? number : null,
    street_pre_directional_text: known ? pre : null,
    street_name: known ? name : null,
    street_suffix_type: (known && suffix) || null,
    street_post_directional_text: known ? post : null,
    route_number: null,
    unit_identifier: unit,
    city_name: /^[A-Z][A-Z '-]*$/.test(town) && !unknown.test(town) ? town : null,
    state_code: 'TX',
    country_code: 'US',
    postal_code: postal?.[1] ?? null,
    plus_four_postal_code: postal?.[2] ?? null,
    county_name: 'Montgomery',
  }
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
  return { lot: clean(lotField) || null, block: clean(blockField) || null, subdivision: /^(?!A\d{4}\b)(?:S\d+ - )?([^,#]+),\s*(?:BLOCK|LOT)\b/i.exec(legalText)?.[1] ?? null }
}

function situs(row) {
  let [number, line, city, zip, unit, direction] = [
    row.situs_num, [row.situs_street_prefx, row.situs_street, row.situs_street_suffix].filter(Boolean).join(' '),
    row.situs_city, row.situs_zip, clean(row.situs_unit), null,
  ]
  // The street is one or two fields too far to the right or left, and the unit field can hold its suffix.
  if (!row.situs_street) unit = ''
  // Some rows hold the whole address in the street field: "100 OAK DR CONROE TX 77301".
  const whole = !number && !city && !zip &&
    /^(\d+) (.+? (?:DR|LN|ST|RD|CT|AVE|BLVD|TRL|CIR|PL|WAY|LOOP)) ([A-Z ]+) TX (\d{5}(?:-\d{4})?)$/.exec(clean(line).replace(/,/g, ''))
  if (whole) [, number, line, city, zip] = whole
  // The unit field holds the direction after the street ("MAPLE DR N"), or a unit cut to five characters
  // ("APT 5" for unit 503). The legal description has the complete unit and its building,
  // if it names only one. Otherwise leave the unit out.
  if (/^[NSEW]$/.test(unit)) [unit, direction] = [null, unit]
  else if (/^(?:APT|STE|BLDG)\b/.test(unit)) {
    const part = unit.slice(4)
    const legal = clean([row.legal_desc, row.legal_desc2].filter(Boolean).join(' '))
    const named = legal.match(/\b(?:UNITS?|BLDG|BUILDING)\b/g) ?? []
    const [, building, full] = /(?:\b(?:BLDG|BUILDING) ([A-Z0-9-]+),? )?\bUNIT ([A-Z0-9-]+)$/.exec(legal) ?? []
    unit = part && full?.startsWith(part) && named.length === (building ? 2 : 1) ? (building ? 'BLDG ' + building + ' UNIT ' : '') + full : null
  }
  // "ROSIE LN #100"
  const numbered = !unit && /^(.+?) ?# ?([A-Z0-9-]+)$/.exec(clean(line))
  if (numbered) [, line, unit] = numbered
  // Five characters with a space can be a cut unit too ("SPC 1").
  unit = unit?.replace(/,$/, '')
  if (!/^(?:BLDG [A-Z0-9-]+ UNIT )?#?[A-Z0-9-]+$/.test(unit) && !/^[A-Z0-9]+ [A-Z0-9]$/.test(unit?.length < 5 && unit)) unit = null
  if (/^(?:0+|UNKNOWN|NONE|NULL|NA|TBD|-+)$/.test(unit)) unit = null
  // Land without a number still has its street. The lexicon accepts that for a LandParcel.
  return address(/^0*$/.test(number) ? null : clean(number), line, clean(city).replace(' & ', ' AND '), zip, unit, direction,
    [row.legal_desc, row.legal_desc2].filter(Boolean).join(' '))
}

// Only the allowlisted projection emitted by by_pid may be embedded.
const fields = [
  'prop_id', 'prop_type_cd', 'prop_val_yr', 'sup_num',
  'situs_num', 'situs_street_prefx', 'situs_street', 'situs_street_suffix', 'situs_unit', 'situs_city', 'situs_zip',
  'legal_desc', 'legal_desc2', 'legal_acreage', 'block', 'tract_or_lot',
  'land_hstd_val', 'land_non_hstd_val', 'imprv_hstd_val', 'imprv_non_hstd_val', 'appraised_val', 'market_value',
]

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  const query = captures[0]?.request
  if (captures.length !== 1 || captures[0].name !== 'certified' ||
      !isCertified(query))
    throw invalidSourceRecord
  let row
  const raw = await readCapture('certified')
  try { row = JSON.parse(raw) } catch { throw invalidSourceRecord }
  if (!row || Object.keys(row).length !== fields.length ||
      fields.some(k => typeof row[k] !== 'string' || /[\x00-\x1f]/.test(row[k])) ||
      !/^\d{12}$/.test(row.prop_id) || row.prop_type_cd !== 'R' || row.prop_val_yr !== '02026' ||
      !/^0{11}[0-5]$/.test(row.sup_num))
    throw invalidSourceRecord
  const id = row.prop_id.replace(/^0+/, '')
  const provenance = captures[0].provenance
  if (!id || id !== input.parcel?.parcel_identifier || input.captures.request_identifier !== id ||
      provenance?.kind !== 'extract' || !isCertified(provenance.original_request) ||
      provenance.source_id !== 'certified_2026' || provenance?.member !== '2026-11-24_2026_APPRAISAL_INFO.TXT' ||
      provenance.selector !== 'prop_id=' + id ||
      provenance.lines?.length !== 1 || !Number.isSafeInteger(provenance.lines[0]) ||
      provenance.lines[0] < 1 || provenance.lines[0] > 406133)
    throw invalidSourceRecord
  const place = situs(row)
  // A blank amount is unknown, and so is a sum or a difference with it.
  const amount = (value) => (/^\d{14,16}$/.test(value) ? Number(value) : NaN)
  const known = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null)
  const building = amount(row.imprv_hstd_val) + amount(row.imprv_non_hstd_val)
  const market = amount(row.market_value)
  // Land under a farm or timber valuation is in the market value only, not in the two land columns.
  const land = market - building
  const landRows = amount(row.land_hstd_val) + amount(row.land_non_hstd_val)
  const legal = [row.legal_desc, row.legal_desc2].filter(Boolean).join(' ')
  const { subdivision, ...position } = legalLot(legal, row.tract_or_lot, row.block)
  const property = {
    parcel_identifier: id,
    property_type: place.unit_identifier ? 'Unit' : 'LandParcel',
    property_legal_description_text: legal || null,
    zoning: null,
    subdivision,
  }
  const ref = 'source_http_request_certified'
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  async function emit(type, value, key = type) {
    await writeJson(key, value)
    await link(type + '_has_source_http_request', key, ref)
  }
  await writeJson(ref, query)
  await link('source_http_request_has_source_document', ref, input.capture_documents.certified)
  await emit('normalized_address', place)
  await emit('property', property)
  await link('property_has_address', 'property', 'normalized_address')
  await emit('location', { ...position, township: null, range: null, section: null })
  await link('property_has_location', 'property', 'location')
  await emit('parcel', { parcel_identifier: id })
  await link('property_has_parcel', 'property', 'parcel')
  // The layout specifies four implied decimals.
  const acres = amount(row.legal_acreage) / 10000
  if (acres > 0) {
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
  // Map appraised value to the same field as the direct MCAD transform.
  await emit('tax', {
    tax_year: 2026,
    property_land_amount: land < landRows ? null : known(land),
    property_building_amount: known(building),
    // The lexicon has no null for these two. Unknown, they are left out.
    property_market_value_amount: known(market) ?? undefined,
    property_assessed_value_amount: known(amount(row.appraised_val)) ?? undefined,
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  }, 'tax_2026')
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
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
