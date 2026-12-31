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

// Words that no person's name has here. They are looked for in the whole party, before it is split.
// A missing owner is better than a false one.
const notPerson =
  /\b(?:AND|OR|AS|OF|FOR|AT|BY|THE|TRUST|TRUSTEES?|TURSTEE|TTEE|TR|LIVING|REVOC(?:ABLE)?|FAMILY|ESTATES?|EST|EXEC(?:UTOR|UTRIX)?|ADMIN(?:ISTRATOR)?|HEIRS|WIFE|HUSBAND|SPOUSE|LIFE|LE|ET|ETAL|ETUX|UX|VIR|CUSTODIAN|GUARDIAN|[AFN]\/?KA|DBA|MRS?|COUNTY|CITY|TOWN|VILLAGE|TOWNSHIP|MUNICIPAL|STATES?|TEXAS|USA|AUTHORITY|DEPARTMENT|DEPT|DIVISION|DIV|DISTRICT|DIST|COMMISSION|COMMISSIONERS?|SECRETARY|ADMINISTRATION|BUREAU|AGENCY|OFFICE|VETERANS|AFFAIRS|FEMA|HUD|FDIC|BOARD|SCHOOLS?|ISD|MUD|WCID|LID|HOUSING|URBAN|RURAL|WATER|UTILIT(?:Y|IES)|POWER|ELECTRIC|ENERGY|OIL|GAS|PIPELINE|FEDERAL|FED|NATIONAL|NATL|AMERICA|AMERICAN|INTERNATIONAL|FANNIE|FREDDIE|RCVR|RECVR|RECEIVER|ASSOC|ASSN|ASSOCIAT(?:ION|ES?)|ASSOCIATI|MORTGAGE|MTG|SAVINGS|SVGS|LOANS?|LENDING|CREDIT|FINANC(?:E|IAL)|FUND(?:ING)?|INSURANCE|ASSURANCE|ANNUITY|CORPORATION|CORPORAT|CORP|COMPAN(?:Y|IES)|COMP|CO|INC|INCORPORATED|LLC|LTD|LIMITED?|LLP|LP|PLLC|GP|JV|[A-Z]*BANK|BK|FSB|SSB|NA|REAL|LAND|RANCH|LEAS(?:E|ING)|HOMES?|HOMEBUILDERS|HOMEOWNERS|COMMUNITY|CIVIC|UNION|LOCAL|CAMP|PROPERT(?:Y|IES)|REALTY|INVEST(?:MENTS?|ORS?)|HOLDINGS?|ASSETS?|ACQUISITIONS?|CAPITAL|INTERESTS|PARTNERS(?:HIP)?|PARTNERSH|GROUP|VENTURES?|VENT|ENTERPRISES?|DEVELOP(?:MENTS?|ERS?)|BUILD(?:ERS?|INGS?)|CONSTRUCTION|CONTRACT(?:ORS?|ING)|DRILLING|EQUIPMENT|SUPPLY|INDUSTR(?:Y|IES|IAL)|MARINE|MOTORS|SYSTEMS?|TECHNOLOG(?:Y|IES)|MANAGEMENT|MGMT|SERVICES?|SVCS?|SOLUTIONS|RELOCATION|MOBILITY|CHURCH|IGLESIA|TEMPLE|TEMPLO|ASSEMBLY|BAPTIST|METHODIST|LUTHERAN|PRESBYTERIAN|CATHOLIC|DIOCESE|FELLOWSHIP|MISSIONARY|REV|MINISTR(?:Y|IES)|MOSQUE|ISLAMIC|SOCIETY|ARMY|CLUB|LODGE|CEMETERY|FOUNDATION|UNIVERSITY|COLLEGE|ACADEMY|HOSPITAL|HEALTH|MEDICAL|CLINIC|CENTER|CENTRE|PLAZA|APARTMENTS?|TOWNHOMES|TOWNHOUSES|CONDOMINIUMS?|HOA|POA|RAILROAD|RAILWAY|RR|RESOURCES|TRADING|DESIGNS?|STORES?|GROCERY|OUTLET|FACTORY|PROJECT|MARKET|RESTAURANTS?|FITNESS|COVERS|ONE|TWO|THREE|FOUR|FIVE|SIX|UNKNOWN|CONFIDENTIAL|REDACTED)\b/
const companyEnd = /\b(?:LLC|LTD|LP|INC|CORP|CORPORATION|MORTGAGE)\.?$/
// Governments, trustees, estates, receivers and savings associations are no ordinary companies.
const notCompany =
  /\b(?:(?:CITY|COUNTY|STATE|TOWN|VILLAGE|ESTATE|EST) OF|LIFE ESTATE|UNITED STATES|DEPARTMENT|DEPT|AUTHORITY|SECRETARY|DISTRICT|DIST|ISD|TRUST|TRUSTEES?|TTEE|FDIC|RCVR|RECVR|RECEIVER|SAVINGS|SVGS|S&L|DBA|AS|ET|ETAL|ATTN|UNKNOWN|CONFIDENTIAL|REDACTED)\b|[/(%]|\b(?:LLC|LTD)[A-Z0-9]/

// The companies of a party, or none when it is unclear where one ends. Each side of an "&" needs its own suffix.
function companies(name) {
  // "K & K CONSTRUCTION INC" is one name.
  const parts = /^[A-Z](?: [A-Z])* & [^&]+$/.test(name) ? [name] : name.split(' & ')
  const clear = !notCompany.test(name) && parts.every((part) => {
    const [body, ...more] = part.split(/\b(?=(?:LLC|LTD|LP|INC|CORP|CORPORATION)\b)/)
    return companyEnd.test(part) && more.length < 2 && !/,/.test(body.replace(/, ?$/, ''))
  })
  return clear ? parts : []
}

function person(raw, surnameFirst) {
  const parts = raw.split(' ')
  if (parts.length < 2 || parts.length > 4 || parts.some((x) => !/^[A-Z]+$/.test(x)) ||
      /\b(?:JR|SR|II|III|IV|L ?P|L ?C|P ?C|N ?A)\b/.test(raw) ||
      // "DE LA CRUZ MARIA": it is not clear where the surname ends.
      (surnameFirst && /^(?:DEL?|DELA|LAS?|LOS|EL|AL|VAN|VON|DER|DEN|DA|DI|DOS|DU|SAN|SANTA|SAINT|ST|MC|MAC|O)$/.test(parts[0]))) return null
  const title = (x) => x[0] + x.slice(1).toLowerCase()
  const last = surnameFirst ? parts.shift() : parts.pop()
  return {
    first_name: title(parts.shift()),
    last_name: title(last),
    middle_name: parts.map(title).join(' ') || null,
    birth_date: null,
    prefix_name: null,
    suffix_name: null,
    us_citizenship_status: null,
    veteran_status: null,
  }
}

// The people and companies of one party, as [type, value]. `more` is the second name line of the roll: it names the
// next owner when the first line ends in "&". A care-of line or a unit says nothing about the owner.
// `sure` tells whether the first and the second person's name order is certain. The third item of each party names the
// line it was read from: 'label', 'more', or both.
function parties(label, more, cut = false, sure = () => true) {
  const second = /^(?:%|C\/O|ATTN|APT|UNIT|STE)/.test(clean(more)) ? '' : clean(more)
  const joined = [clean(label), second].filter(Boolean).join(' ').replace(/\s*&$/, '')
  const end = clean(label).length
  const origin = (part, start) => [start < end && 'label', second && start + part.length > end && 'more'].filter(Boolean)
  if (/\b(?:LLC|INC|CORP|LTD|LP|CORPORATION)\b|\bMORTGAGE$/.test(joined)) {
    let start = 0
    return companies(joined).map((name) => {
      start = joined.indexOf(name, start)
      const from = origin(name, start)
      start += name.length
      return ['company', { name, sunbiz_document_number: null }, from]
    })
  }
  if (!joined || notPerson.test(joined)) return []
  const [primary, ...others] = joined.split(' & ')
  if (others.length > 1) return []
  // Deed parties are cut to 30 characters: the last name can be incomplete.
  const found = (cut && !others.length) || !sure(primary, 0) ? [] : [[person(primary, true), origin(primary, 0)]]
  // The second person can lack a surname, or have it first. Only "MARY T SAMPLE" is clear.
  if (!cut && /^[A-Z]+ [A-Z] [A-Z]{2,}$/.test(others[0] ?? '') && sure(others[0], 1))
    found.push([person(others[0], false), origin(others[0], primary.length + 3)])
  return found.filter(([value]) => value).map(([value, from]) => ['person', value, from])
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
  from(at(site, 'pid'), 'parcel', { parcel_identifier: id }, 'parcel_identifier')
  await writeJson('parcel', { parcel_identifier: id })
  await evidence('roll', 'parcel')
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
  await link('property_has_parcel', 'property', 'parcel')
  if (Number(site.legalAcreage) > 0) {
    for (const field of ['lot_size_acre', 'lot_area_sqft']) map('roll', at(site, 'legalAcreage'), { entity: 'lot', field })
    await writeJson('lot', {
      lot_size_acre: Number(site.legalAcreage),
      lot_area_sqft: Math.round(Number(site.legalAcreage) * 43560),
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
    await evidence('roll', 'lot')
  }

  // Appraised and market values are distinct from tax levies or payments.
  for (const row of years) {
    // The district corrected some old years with a negative value. The lexicon refuses it, so leave that year out.
    if ([row.landValue, row.improvementValue, row.marketValue, row.appraisedValue].some((value) => value < 0)) continue
    const key = 'tax_' + row.pYear
    // A missing value stays empty. A year without any value says nothing.
    const [land, improvement, market, appraised] =
      [row.landValue, row.improvementValue, row.marketValue, row.appraisedValue].map((value) => (Number.isFinite(value) ? value : null))
    if (!/^\d{4}$/.test(row.pYear) || [land, improvement, market, appraised].every((value) => value === null)) continue
    const value = {
      tax_year: Number(row.pYear),
      property_land_amount: land,
      property_building_amount: improvement,
      property_market_value_amount: market,
      property_assessed_value_amount: appraised,
      monthly_tax_amount: null,
      period_start_date: null,
      period_end_date: null,
    }
    from(at(row, 'pYear'), key, value, 'tax_year')
    from(at(row, 'landValue'), key, value, 'property_land_amount')
    from(at(row, 'improvementValue'), key, value, 'property_building_amount')
    from(at(row, 'marketValue'), key, value, 'property_market_value_amount')
    from(at(row, 'appraisedValue'), key, value, 'property_assessed_value_amount')
    await writeJson(key, value)
    await link('property_has_tax', 'property', key)
    await evidence('roll', 'tax', key)
  }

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
  // The roll writes its first owner surname first, but the second owner given name first, and an owner can move from one
  // place to the other. A deed prints either order, and leaves out that an owner is a trustee.
  const lines = roll.results.map((x) => [clean(x.name), clean(x.nameSecondary)])
  const first = (line) => line.split(' & ')[0].replace(/ &$/, '')
  const seconds = new Set(lines.flatMap(([name, more]) => [more, ...name.split(' & ').slice(1)]))
  const qualified = new Set(
    lines.filter(([name, more]) => !parties(name, more).length && !parties(more).some(([type]) => type === 'company')).flatMap(([name]) => [name, first(name)]),
  )
  const owned = new Set(lines.filter(([name, more]) => parties(name, more)[0]?.[0] === 'person').map(([name]) => first(name)))
  const initialLast = /^[A-Z]{2,}(?: [A-Z]{2,})?(?: [A-Z]){1,2}$/
  const surname = (name) => name.split(' ')[0]
  const ordered = (name) =>
    !seconds.has(name) &&
    !/^[A-Z]+ [A-Z] [A-Z]{2,}$/.test(name) &&
    (initialLast.test(name) || ![...owned].some((other) => other !== name && surname(other) === name.split(' ').at(-1)))
  const onRoll = (name, place) => place === 1 || ordered(name)
  const onDeed = (name, place) =>
    place === 1 ? seconds.has(name) : ordered(name) && !qualified.has(name) && (owned.has(name) || initialLast.test(name))
  const known = new Map()
  // `lines` gives the [capture, selector] of each name line a party can come from.
  async function write(found, lines) {
    const actors = []
    for (const [type, value, origin] of found) {
      const signature = JSON.stringify(value)
      if (!known.has(signature)) {
        const key = type + '_' + known.size
        await writeJson(key, value)
        known.set(signature, { key, type })
      }
      const { key } = known.get(signature)
      for (const line of origin) fromCapture(lines[line][0])(lines[line][1], key, value, ...Object.keys(value))
      actors.push(known.get(signature))
    }
    return actors
  }
  const owners = [...new Set(await write(parties(site.name, site.nameSecondary, false, onRoll),
    { label: ['roll', at(site, 'name')], more: ['roll', at(site, 'nameSecondary')] }))]
  const delivery = /^(\d\S*) (.+)$/.exec(clean(site.addrDeliveryLine))
  let mail =
    site.addrState === 'TX' &&
    !site.addrUnitDesignator &&
    delivery &&
    site.addrCity &&
    site.addrZip &&
    owners.length
  if (mail) {
    try { mail = address(delivery[1], delivery[2], site.addrCity, site.addrZip) }
    catch (error) {
      if (error !== invalidSourceRecord) throw error
      mail = null // An unclear mailing address is left out.
    }
  }
  if (mail) {
    from(at(site, 'addrDeliveryLine'), 'normalized_address_mail', mail,
      'street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type')
    from(at(site, 'addrCity'), 'normalized_address_mail', mail, 'city_name')
    from(at(site, 'addrZip'), 'normalized_address_mail', mail, 'postal_code', 'plus_four_postal_code')
    await writeJson('normalized_address_mail', mail)
    await evidence('roll', 'normalized_address', 'normalized_address_mail')
  }
  for (const owner of owners) {
    await link(owner.type + '_has_property', owner.key, 'property')
    await evidence('roll', owner.type, owner.key)
    if (mail) await link(owner.type + '_has_mailing_address', owner.key, 'normalized_address_mail')
  }
  const cited = new Set()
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
  const fromDeed = fromCapture('deeds')
  const field = (d, key) => ['results', deeds.indexOf(d), key]
  for (const [index, d] of transfers.entries()) {
    const key = 'sales_history_' + index
    const date = d.deedDt.slice(0, 10)
    fromDeed(field(d, 'deedDt'), key, { ownership_transfer_date: date }, 'ownership_transfer_date')
    await writeJson(key, { ownership_transfer_date: date })
    await evidence('deeds', 'sales_history', key)
    await link('property_has_sales_history', 'property', key)
    const ref = d.instrumentNum || [d.volume, d.book, d.page].filter(Boolean).join('/') || d.deedID
    const file = 'file_' + index
    await writeJson(file, {
      original_url: request('deeds').url,
      name: 'TCAD ' + types[clean(d.deedDescription)] + ' ' + ref + ' ' + date,
    })
    await link('property_has_file', 'property', file)
    await evidence('deeds', 'file', file)
    const deed = 'deed_' + index
    const record = { deed_type: types[clean(d.deedDescription)] }
    if (d.instrumentNum) record.instrument_number = d.instrumentNum
    for (const field of ['volume', 'book', 'page'])
      if (d[field] && !/^0+$/.test(d[field])) record[field] = d[field]
    fromDeed(field(d, 'deedDescription'), deed, record, 'deed_type')
    fromDeed(field(d, 'instrumentNum'), deed, record, 'instrument_number')
    for (const part of ['volume', 'book', 'page']) fromDeed(field(d, part), deed, record, part)
    await writeJson(deed, record)
    await link('sales_history_has_deed', key, deed)
    await link('deed_has_file', deed, file)
    await evidence('deeds', 'deed', deed)
    const participants = new Set()
    const actors = []
    for (const side of ['buyer', 'seller']) {
      const raw = d[side]
      if (!qualified.has(clean(raw)))
        actors.push(...await write(parties(raw, '', clean(raw).length >= 30, onDeed), { label: ['deeds', field(d, side)] }))
    }
    for (const actor of actors) {
      if (participants.has(actor.key)) continue
      participants.add(actor.key)
      await link('sales_history_has_' + actor.type, key, actor.key)
      if (!cited.has(actor.key)) await evidence('deeds', actor.type, actor.key)
      cited.add(actor.key)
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
