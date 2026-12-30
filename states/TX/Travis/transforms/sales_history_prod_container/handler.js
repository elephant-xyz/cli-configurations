const api = 'https://prod-container.trueprodigyapi.com/public/property/'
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

// "0000-00-00" is no day.
const isDay = (text) => {
  const day = new Date(String(text ?? '').slice(0, 10) + 'T00:00:00Z')
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === text.slice(0, 10)
}

// `trace` receives the word count of the street line and whether a direction and a suffix were taken from it.
function address(number, line, city, zip, county, unit = null, trace = {}) {
  if (unit && /^(?:0+|UNKNOWN|NONE|NULL|NA|TBD|-+)$/i.test(unit)) throw invalidSourceRecord;
  const words = street(line).split(' ')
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
  if (
    !/^[1-9]\d*(?: ?[A-Z])?(?: 1\/2)?$/.test(number ?? '1') ||
    !words.length ||
    (!numbered && !/[A-Z]/.test(words.join(' '))) ||
    /\b(?:UNKNOWN|UNK|UNASSIGNED|NOT ASSIGNED|NONE|TBD|UNADDRESSED|NO SITUS|N\/?A|NULL|NO ADDRESS|NOT AVAILABLE|UNAVAILABLE|UNNAMED|UNDETERMINED)\b/.test(
      clean(line + ' ' + (city ?? ''))
    ) ||
    (city != null && !/^[A-Z][A-Z '-]*$/.test(clean(city))) ||
    (zip != null && !/^(?!00000|99999)\d{5}(-\d{4})?$/.test(zip)) ||
    /#|\b(?:APT|UNIT|STE|SUITE|BLDG|BUILDING|LOT|SPACE|PO BOX)\b/i.test(line)
  )
    throw invalidSourceRecord;
  trace.pre = Boolean(pre)
  trace.suffix = Boolean(suffix)
  return {
    street_number: number,
    street_pre_directional_text: pre,
    street_name: words.join(' '),
    street_suffix_type: suffix ?? null,
    street_post_directional_text: null,
    route_number: null,
    unit_identifier: unit,
    city_name: clean(city) || null,
    state_code: 'TX',
    country_code: 'US',
    postal_code: zip?.slice(0, 5) ?? null,
    plus_four_postal_code: zip?.slice(6) || null,
    ...(county ? { county_name: county } : {}),
  }
}

// The source key of each word of a street line, from [key, text] columns in line order.
const wordKeys = (columns) => columns.flatMap(([key, text]) => (clean(text) ? clean(text).split(' ').map(() => key) : []))

// Record which roll keys fed the situs address, the property, and the location.
function mapSite(from, at, site, situs, trace, property, location) {
  from(at(site, 'streetNum'), 'normalized_address', situs, 'street_number')
  const keys = wordKeys([['streetPrefix', site.streetPrefix], ['streetName', site.streetName], ['streetSuffix', site.streetSuffix]]).slice(0, trace.words)
  if (trace.suffix) from(at(site, keys.pop()), 'normalized_address', situs, 'street_suffix_type')
  if (trace.pre) from(at(site, keys.shift()), 'normalized_address', situs, 'street_pre_directional_text')
  for (const key of new Set(keys)) from(at(site, key), 'normalized_address', situs, 'street_name')
  for (const key of ['streetSecondary', 'condoUnit']) if (site[key]) from(at(site, key), 'normalized_address', situs, 'unit_identifier')
  from(at(site, 'city'), 'normalized_address', situs, 'city_name')
  from(at(site, 'zip'), 'normalized_address', situs, 'postal_code', 'plus_four_postal_code')
  from(at(site, 'pid'), 'property', property, 'parcel_identifier')
  if (property.property_type === 'Unit') from(at(site, 'streetSecondary'), 'property', property, 'property_type')
  from(at(site, 'legalDescription'), 'property', property, 'property_legal_description_text', 'subdivision')
  from(at(site, 'zoning'), 'property', property, 'zoning')
  for (const key of ['lot', 'block', 'latitude', 'longitude']) from(at(site, key), 'location', location, key)
}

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
  if (
    captures
      .map((c) => c.name)
      .sort()
      .join() !== ['deeds', 'roll'].join()
  )
    throw invalidSourceRecord;
  const request = (key) => captures.find((x) => x.name === key)?.request
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const sources = new Set()
  async function evidence(key, type, entity = type) {
    const ref = 'source_http_request_' + key.replace(/-/g, '_')
    if (!sources.has(key)) {
      await writeJson(ref, request(key))
      await link('source_http_request_has_source_document', ref, input.capture_documents[key])
      sources.add(key)
    }
    await link(type + '_has_source_http_request', entity, ref)
  }
  const query = request('roll')
  const id = query?.json?.pid?.value
  const roll = JSON.parse(await readCapture('roll'))
  if (
    query?.url !== api + 'search' ||
    query.method !== 'POST' ||
    Object.keys(query.json ?? {}).join() !== 'pid' ||
    query.json?.pid?.operator !== '=' ||
    typeof id !== 'string' ||
    !/^[1-9]\d*$/.test(id) ||
    (input.parcel && input.parcel.parcel_identifier !== id) ||
    !Array.isArray(roll.results) ||
    roll.results.length !== Number(roll.totalProperty.propertyCount) ||
    roll.results.some((x) => String(x.pid) !== id || x.webSuppression || x.confidential)
  )
    throw invalidSourceRecord;
  // Record that `selector` of a capture fed the written, non-null `fields` of `entity`. A mapped field missing from
  // its output fails the transform.
  const fromCapture = (name) => (selector, entity, value, ...fields) => {
    for (const field of fields)
      if (value[field] != null)
        map(name, selector, { entity, field, ...(entity === 'normalized_address_mail' ? { class: 'normalized_address' } : {}) })
  }
  const from = fromCapture('roll')
  const at = (row, key) => ['results', roll.results.indexOf(row), key]
  const years = roll.results
    .filter((x) => x.valueReady === 1 && x.active === 'Yes')
    .sort((a, b) => b.pYear - a.pYear)
  const site = years[0]
  if (
    !site ||
    !site.streetPrimary ||
    site.primarySitus !== 1 ||
    site.state !== 'TX' ||
    !site.geoID ||
    new Set(years.map((x) => x.pYear)).size !== years.length ||
    roll.results.some(
      (x) =>
        x.geoID !== site.geoID ||
        x.streetPrimary !== site.streetPrimary ||
        x.propType !== 'R' ||
        x.fullSitus !== site.fullSitus ||
        x.primarySitus !== 1 ||
        x.state !== 'TX' ||
        x.mhSpaceNum ||
        x.streetNum !== site.streetNum ||
        x.streetName !== site.streetName ||
        x.streetPrefix !== site.streetPrefix ||
        x.streetSuffix !== site.streetSuffix ||
        x.streetSecondary !== site.streetSecondary ||
        x.condoUnit !== site.condoUnit ||
        x.zip !== site.zip ||
        x.city !== site.city
    )
  )
    throw invalidSourceRecord;
  const line = [site.streetNum, site.streetPrefix, site.streetName, site.streetSuffix]
    .filter(Boolean)
    .join(' ')
  const unit = clean(site.streetSecondary).match(/^(?:APT |UNIT |STE |SUITE |#\s*)([A-Z0-9-]+)$/)?.[1]
  if ((site.streetSecondary && !unit) || (site.condoUnit && clean(site.condoUnit) !== unit))
    throw invalidSourceRecord;
  const full = [
    [site.streetPrimary, site.streetSecondary].filter(Boolean).join(' '),
    site.city,
    site.state,
    site.zip,
  ]
    .filter(Boolean)
    .join(', ')
  if (
    !site.streetName ||
    street(line) !== street(site.streetPrimary) ||
    (site.fullSitus && clean(site.fullSitus) !== clean(full))
  )
    throw invalidSourceRecord;
  // Some TCAD situs records have no city. Keep it null even when the mailing city is populated.
  const trace = {}
  const situs = address(clean(site.streetNum), [site.streetPrefix, site.streetName, site.streetSuffix].filter(Boolean).join(' '), site.city, site.zip, 'Travis', unit, trace)
  await writeJson('normalized_address', situs)
  await evidence('roll', 'normalized_address')
  const { subdivision, ...position } = legalLot(site.legalDescription, site.lot, site.block)
  const property = {
    parcel_identifier: id,
    property_type: unit ? 'Unit' : 'LandParcel',
    property_legal_description_text: site.legalDescription || null,
    zoning: site.zoning || null,
    subdivision,
  }
  await writeJson('property', property)
  await evidence('roll', 'property')
  await link('property_has_address', 'property', 'normalized_address')
  const location = {
    ...position,
    township: null,
    range: null,
    section: null,
  }
  if (site.latitude && site.longitude) {
    location.latitude = Number(site.latitude)
    location.longitude = Number(site.longitude)
  }
  mapSite(from, at, site, situs, trace, property, location)
  await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  // The group requires a location. Cite the roll only when the location holds a value read from it.
  if (Object.values(location).some((value) => value != null)) await evidence('roll', 'location')

  if (request('deeds')?.url !== api + id + '/deeds' || request('deeds').method !== 'GET')
    throw invalidSourceRecord;
  const deeds = JSON.parse(await readCapture('deeds')).results
  if (
    !Array.isArray(deeds) ||
    !deeds.length ||
    deeds.some((d) => !d.deedID || (d.pid != null && String(d.pid) !== id)) ||
    new Set(deeds.map((d) => String(d.deedID))).size !== deeds.length ||
    (site.deedDt && !deeds.some((d) => d.deedDt === site.deedDt))
  )
    throw invalidSourceRecord;
  const types = {
    'WARRANTY DEED': 'Warranty Deed',
    'SPECIAL WARRANTY DEED': 'Special Warranty Deed',
    'SUBSTITUTE TRUSTEE DEED': "Trustee's Deed",
    'TRUSTEE DEED': "Trustee's Deed",
    'QUITCLAIM DEED': 'Quitclaim Deed',
    'QUIT CLAIM DEED': 'Quitclaim Deed',
    // Texas law counts an executor among the personal representatives of an estate.
    'EXECUTOR DEED': 'Personal Representative Deed',
    'GIFT DEED': 'Gift Deed',
  }
  // Listing, divorce and miscellaneous entries alone do not establish a conveyance. A correction repeats an
  // earlier deed; a partition or an assumption of a loan has no exact type here. A deleted or voided deed transferred nothing.
  const transfers = deeds
    .filter((d) => types[clean(d.deedDescription)] && isDay(d.deedDt) && !/DELET|VOID/i.test(d.deedType))
    .sort((a, b) => b.deedDt.localeCompare(a.deedDt))
  if (!transfers.length) throw noPublishedTransfer;
  for (const [index, d] of transfers.entries()) {
    const key = 'sales_history_' + index
    const date = d.deedDt.slice(0, 10)
    fromCapture('deeds')(['results', deeds.indexOf(d), 'deedDt'], key, { ownership_transfer_date: date }, 'ownership_transfer_date')
    await writeJson(key, { ownership_transfer_date: date })
    await evidence('deeds', 'sales_history', key)
    // This group allows a single direct edge. Keep every dated conveyance
    // connected to the complete deed history, with individual file references on the property.
    if (!index) await link('property_has_sales_history', 'property', key)
    const ref = d.instrumentNum || [d.volume, d.book, d.page].filter(Boolean).join('/') || d.deedID
    const file = 'file_' + index
    await writeJson(file, {
      original_url: request('deeds').url,
      name: 'TCAD ' + types[clean(d.deedDescription)] + ' ' + ref + ' ' + date,
    })
    await link('property_has_file', 'property', file)
    await evidence('deeds', 'file', file)
    if (!index) await link('sales_history_has_file', key, file)
  }
}

const invalidSourceRecord = Symbol("invalidSourceRecord")
const noPublishedTransfer = Symbol("noPublishedTransfer")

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
    if (error === noPublishedTransfer) return context.skip('NO_QUALIFYING_SALE')
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
