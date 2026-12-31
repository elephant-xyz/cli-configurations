const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (s) => clean(s).toUpperCase()
// Null when the line does not state one street.
function parseStreet(line, city, zip, plus = null) {
  if (!/^[A-Z][A-Z '-]*$/.test(upper(city)) || (zip && !/^(?!00000|99999)\d{5}$/.test(zip)) ||
      /\b(?:UNKNOWN|NONE|UNASSIGNED|NO ADDRESS|NO SITUS|NOT ASSIGNED|UNAVAILABLE|TBD|NULL|VACANT|UNNAMED|REDACTED|NOT AVAILABLE|UNDETERMINED|UNDEVELOPED|PLACEHOLDER|P\.?O\.? BOX|N\/A)\b/i.test(line + ' ' + city))
    return null
  // The lexicon reads the S of "Haley's" as a direction. The bulk transforms print no apostrophe either.
  // The district prints two streets in two ways: "RONALD W REAGAN" and "RONALD REAGAN", "A W GRIMES" and "AW GRIMES". The
  // records published first have the short form, so the short form is the street's one name.
  // A duplex has two numbers ("101/103") or two units ("#A&B"): the numbers are a range, neither unit is its unit.
  const tokens = upper(line).replace(/'S\b/g, 'S')
    .replace(/^(\d+)\/(\d+) /, (all, a, b) => (Math.abs(a - b) < 100 ? Math.min(a, b) + '-' + Math.max(a, b) + ' ' : all))
    .replace(/ #[A-Z] ?[/&] ?[A-Z]$/, '')
    .replace(/\bU S\b/g, 'US').replace(/\bRONALD W REAGAN\b/, 'RONALD REAGAN').replace(/\bA W GRIMES\b/, 'AW GRIMES')
    .replace(/ #\s*(\w+)$/, ' UNIT $1').split(' ')
  const unit = /^(?:APT|UNIT|STE|#)$/.test(tokens[tokens.length - 2]) ? tokens.splice(-2)[1] : null
  // New subdivisions and land have a street but no number yet. A mall or an airport is no street.
  const number = /^\d+(?:-\d+|-[A-Z]|[A-Z])?$/.test(tokens[0]) ? tokens.shift() : null
  const half = number && /^\d\/\d$/.test(tokens[0]) ? ' ' + tokens.shift() : ''
  const direction = /^(N|S|E|W|NW|NE|SE|SW)$/
  const pre = direction.test(tokens[0]) ? tokens.shift() : null
  const post = direction.test(tokens[tokens.length - 1]) ? tokens.pop() : null
  const suffix =
    'Dr Ln Ct St Ave Blvd Cv Cir Pl Pkwy Ter Way Rd Loop Path Trl Pass Bnd Pt Run Xing Hwy Sq Grv Park Rdg Spur'
      .split(' ')
      .find((t) => t.toUpperCase() === tokens[tokens.length - 1])
  // "101 PARK" is on the street PARK.
  const named = suffix && !(number && tokens.length === 1 && suffix === 'Park')
  if (named) tokens.pop()
  const name = tokens.join(' ')
  const street = /^(?:(?:US|STATE|COUNTY) )?(?:HWY|HIGHWAY|FM|RM|CR|SH|IH|RR|US|ROAD) \d+[A-Z]?$| (?:BR|VW|TRCE|HOLW|CRK|VIS|GLN|WALK)$|^(?:PR|LP) \d+$/.test(name) ||
    (/^[A-Z]{3,}(?: [A-Z]{3,})*$/.test(name) && !/\b(?:MALL|AIRPORT|CENTER|OF|BETWEEN)\b/.test(name))
  if (
    (number ? !/^[1-9]/.test(number) : !suffix && !street) ||
    (unit && !/^[A-Z0-9 -]+$/.test(unit)) || !tokens.length || !/[A-Z]/.test(name) ||
    // Initials are part of a name ("JOHN S SAMPLE"). Any other lone direction leaves the name unclear ("100 A S MAPLE ST").
    !/^[A-Z]{3,} [NSEW] [A-Z]{3,}$/.test(name) && /\b(?:E|N|NE|NW|S|SE|SW|W)\b/.test(name) ||
    name !== 'ABOVE AND BEYOND' && tokens.some((t) => /^(?:APT|UNIT|STE|SUITE|BLDG|LOT|AND)$|[#;,/&]/.test(t))
  )
    return null
  return {
    country_code: 'US',
    state_code: 'TX',
    county_name: 'Williamson',
    city_name: upper(city),
    postal_code: zip ?? null,
    plus_four_postal_code: plus,
    street_number: number && number + half,
    street_name: name,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: named ? suffix : null,
    unit_identifier: unit,
    route_number: null,
  }
}

// The towns in the district's address lines. In some lines the town stands behind the street without a comma.
const TOWN = /,? (AUSTIN|BARTLETT|BERTRAM|BURNET|CEDAR PARK|COUPLAND|ELGIN|FLORENCE|GEORGETOWN|GRANGER|HUTTO|JARRELL|LEANDER|LEXINGTON|LIBERTY HILL|MANOR|PFLUGERVILLE|ROUND ROCK|SCHWERTNER|TAYLOR|THORNDALE|THRALL|WALBURG|WEIR)$/

// "195 HWY", "243 FM N", "286 CR SPUR": only a road, its number first. It is no house number.
const ROAD_ONLY = /^(\d{1,4}) (HWY|CR|FM|IH|PR|RM|LP|SH|US)(?=,| [NSEW],| SPUR,)/

// "RM 620 RD RD": a suffix printed twice.
const TWICE = / (RD|AVE|TRL|ST|DR|LN|CT|CV|BLVD) \1\b/i

// Rewrites the district's other ways to print a line into the usual one, without a new fact.
function usualForm(text) {
  const [, line, zip] = /^(.*?)(?:,? TX(?: .*?)??)?(?: (7\d{4}(?:-?\d{4})?))?$/.exec(text.toUpperCase().replace(/\s+/g, ' ').trim().replace(/,+$/, ''))
  return line.replace(TOWN, ', $1')
    .replace(/^0+ /, '')
    // "206A/B MAPLE ST", "901 MAPLE ST A&B": a duplex.
    .replace(/^(\d+) ?[A-D][/&][A-D] /, '$1 ').replace(/ [A-D][/&][A-D](?=,|$)/, '')
    .replace(ROAD_ONLY, '$2 $1')
    // "100 243 FM N", "100 17TH W ST": the parts of the street in another order.
    .replace(/^([\d/]+) (\d{1,4}) (HWY|CR|FM|PR)\b(?! \d)/, '$1 $3 $2')
    .replace(/ (\d+(?:ST|ND|RD|TH)) ([NSEW]) (ST|AVE)(?=,|$)/, ' $1 $3 $2')
    // "UNIT #233, DRIVE B": the drive inside the complex.
    .replace(/(, UNIT #\d+), (?:DRIVE [A-Z]|[A-Z] DR)(?=,)/, '$1') + ', TX' + (zip ? ' ' + zip : '')
}

// The address with every part that the line states, and the building and unit in it.
function readSite(text) {
  text = text.replace(TWICE, ' $1')
  const parse = (line) => {
    const site = line.replace(/, (UNIT|APT|STE) #?([A-Z0-9-]+),/, ' $1 $2,')
      .match(/^([^,]+)(?:, BLDG #?([A-Z0-9-]+)(?: UNIT ([A-Z0-9-]+))?)?, ([A-Z '-]+), TX(?: (\d{5})(?:-(\d{4}))?)?$/)
    const address = site && parseStreet(site[1], site[4], site[5], site[6])
    return address && { address, building: site[2], inner: site[3] }
  }
  const line = usualForm(text).replace(/ #((?=[\dA-Z-]*[A-Z])[A-Z0-9]+-[A-Z0-9]+)(?=,)/, ' UNIT $1')
  // "458/459 CR" are roads, not house numbers.
  const roads = /^\d+(?:\/\d+)? (?:CR|FM|RM|HWY|IH|LP|SPUR|PR)\b(?! \d)/.test(line)
  const site = (ROAD_ONLY.test(text) ? parse(line) : null) ?? parse(upper(text)) ?? (roads ? null : parse(line))
  if (site) return site
  // The unit is unclear or of another kind, the street is not.
  const [, kind, value] = /, (HNGR|SPC) #?([A-Z0-9-]+),/.exec(line) ?? []
  const plain = roads ? null : parse(line.replace(/, (?:APT|UNIT|STE|SUITE|BLDG|HNGR|SPC)\b.*(?=, [^,]+, TX)/, ''))
  if (plain) return { address: { ...plain.address, unit_identifier: kind ? kind + ' ' + value : null }, settled: true }
  const [, city, zip, plus] = /(?:, ([A-Z][A-Z '-]*))?, TX(?: (7\d{4})(?:-?(\d{4}))?)?$/.exec(line)
  return { settled: true, address: {
    country_code: 'US', state_code: 'TX', county_name: 'Williamson', city_name: city ?? null, postal_code: zip ?? null, plus_four_postal_code: plus ?? null,
    street_number: /^(\d+[A-Z]?) (?!(?:CR|FM|RM|HWY|IH|LP|SPUR|PR)\b)[A-Z][^/]*$/.exec(line)?.[1] ?? null,
    street_name: null, street_pre_directional_text: null, street_post_directional_text: null, street_suffix_type: null,
    unit_identifier: null, route_number: null,
  } }
}

// The type and action, and the columns each was read from.
function permitType(r) {
  const description = upper(r.permitdesc || r.comment)
  const text = r.permitdesc ? 'permitdesc' : 'comment'
  const code = r.permittypecode
  const actions = { NS: 'New', ADD: 'Addition', REP: 'Repair', DEMO: 'Remove',
    PD: 'Remove', REMOVAL: 'Remove', REM: 'Alteration', ES: 'Alteration', FINOUT: 'Alteration' }
  let improvement_action = actions[code] ?? null
  let improvement_type = { ADD: 'BuildingAddition', DEMO: 'Demolition', PD: 'Demolition',
    REMOVAL: 'Demolition', RELO: 'StructureMove', SEP: 'Plumbing', STR: 'MobileHomeRV',
    NS: 'GeneralBuilding', REM: 'GeneralBuilding', REP: 'GeneralBuilding',
    ES: 'GeneralBuilding', FINOUT: 'GeneralBuilding' }[code] ?? null
  let typeFrom = ['permittypecode'], actionFrom = ['permittypecode']
  if (/\b(?:POOL|SWIMMING POOL|SPA)\b/.test(description) && code === 'ADD')
    improvement_type = 'PoolSpaInstallation', typeFrom = ['permittypecode', text]
  else if (/\b(?:RE-?ROOF|ROOFING|ROOF REPLACEMENT)\b/.test(description))
    improvement_type = 'Roofing', typeFrom = [text]
  else if (/\bREPLACE \d* ?(?:WINDOWS?|DOORS?)\b/.test(description))
    improvement_type = 'ExteriorOpeningsAndFinishes', typeFrom = [text]
  else if (/\b(?:RESIDENTIAL|SINGLE FAMILY|SFR)\b/.test(description) && ['NS','REP','REM'].includes(code))
    improvement_type = 'ResidentialConstruction', typeFrom = ['permittypecode', text]
  else if (/\bCOMMERCIAL\b/.test(description) && ['NS','REP','REM'].includes(code))
    improvement_type = 'CommercialConstruction', typeFrom = ['permittypecode', text]
  if (/\b(?:REPLACE|REPLACEMENT|RE-?ROOF)\b/.test(description) && ['REM','REP'].includes(code))
    improvement_action = 'Replacement', actionFrom = ['permittypecode', text]
  return { kind: { improvement_type, improvement_action }, columns: { improvement_type: typeFrom, improvement_action: actionFrom } }
}

// The buildings that a description names. "BUILDING A DECK" names none.
const buildingsOf = (description) => new Set([...description
  .matchAll(/\b(?:BLDG|BUILDING(?! A [A-Z\d]))(?![A-Z])[., ]*#? ?([A-Z]|[A-Z]?-?\d{1,3}[A-Z]?)\b(?!,?\d| ?(?:SQ|SF|STORY|UNITS|X)\b)/g)].map(m => m[1]))

// The unit that a description states like an address: "UNIT/STE# 220 //", "SAMPLE GRILL - STE 115 - SIGN", "BLDG 3, STE 500".
// A sentence ("SECONDARY OWNERS SUITE 2 BEDROOMS", "COMBINES SUITE 120 AND 130") and a part of a subdivision
// ("EXAMPLE OAKS UNIT 1") name no unit of the address. A building that is named goes with the unit, or neither is published.
function describedUnit(description, units, building) {
  const [unit] = units
  const alone = building ? 'BLDG ' + building : null
  const stated = new RegExp(String.raw`(?:^|[-/,.:()#\\]|\b(?:BLDG|BUILDING)[., ]*#?[A-Z0-9-]+,?) *(?:UNIT ?[-/] ?)?(?:UNIT|SUITE|STE|APT)\s*#?\s*${unit}(?! ?(?:&|AND\b|THRU\b|,? ?#?\d))`)
  if (units.size !== 1 || !/^[A-Z]{0,2}-?\d{1,5}(?:-?[A-Z])?$/.test(unit) || !stated.test(description) ||
      /\b(?:UNIT|SUITE|STE|APT)(?: ?# ?| )[A-Z]\b(?!-)/.test(description)) return alone
  const buildings = buildingsOf(description)
  if (building) buildings.add(building)
  // "UNIT 17 // ROWHOUSE BLDG 17" is a whole building.
  if (buildings.size > 1 || buildings.has(unit)) return null
  return [...[...buildings].map(b => 'BLDG ' + b), unit].join(' UNIT ')
}

// Fields of the address that the situs line states; county, state and country are constants.
const STATED = ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type',
  'street_post_directional_text', 'city_name', 'postal_code', 'plus_four_postal_code']

export async function handler({ input, map, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  const request = captures[0]?.request
  const id = input.captures.request_identifier
  if (captures.length !== 1 || captures[0].name !== 'permit' || !/^\d+$/.test(id) ||
      request?.method !== 'GET' || request.url !== 'https://data.wcad.org/resource/fqhf-gyjx.json' ||
      request.multiValueQueryString?.permitid?.join() !== id)
    throw Error('Mismatched permit request')
  const rows = JSON.parse(await readCapture('permit'))
  if (!Array.isArray(rows) || !rows.length) throw Error('Missing permit')
  // Each appraisal year repeats the permit. The district corrects the address later, so the newest year states it.
  const year = Math.max(...rows.map(row => Number(row.adhoctaxyear) || 0))
  const newest = rows.filter(row => (Number(row.adhoctaxyear) || 0) === year)
  if (rows.some(row => row.permitid !== id)) throw Error('Rows of different permits')
  // A fact on which the versions disagree is left out.
  const agreed = (versions, key) => versions.every(row => row[key] === versions[0][key]) ? versions[0][key] : undefined
  const r = Object.fromEntries(['permitnumber', 'quickrefid', 'issuedate', 'permittypecode', 'permittypedescription', 'permitdesc', 'comment',
    'issuingagencydescription'].map(key => [key, agreed(rows, key)]))
  // Old entries have "." or "SEP" where the number belongs.
  const permitNumber = /[1-9]/.test(r.permitnumber ?? '') ? r.permitnumber : null
  const day = /^\d{4}-\d\d-\d\d(?=T)/.exec(r.issuedate ?? '')?.[0]
  const issued = day && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day ? day : null
  const { address, building, inner, settled } = readSite(agreed(newest, 'situsaddress') ?? '')
  // Record that a column of a permit row fed the written fields of an entity; null fields are left out. Returns how many.
  // A fact all versions agree on is read from the first; the address from the first of the newest year.
  const from = (at, column, entity, record, ...fields) => {
    const written = fields.filter((field) => record[field] != null)
    for (const field of written) map('permit', [at, column], { entity, field })
    return written.length
  }
  // "BLDG #1-8" is a whole centre, not one building.
  if (building && !building.includes('-')) address.unit_identifier = ['BLDG', building, inner && 'UNIT ' + inner].filter(Boolean).join(' ')
  // The address of a shopping centre or a rental community seldom has the unit. The description names it. When it
  // names several, or another one than the address, the unit is left out and the permit is kept.
  const description = upper(r.permitdesc)
  const units = new Set([...description.matchAll(/\b(?:UNIT|SUITE|STE|APT)\s*#?\s*((?=[A-Z0-9-]*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*)\b(?! ?(?:TON|BTU|SEER|KW|SQ|X|BED|BATH|ROOM|METER|STOR)(?:S|ROOMS?|IES|Y)?\b)/g)].map(m => m[1]))
  const own = inner || (building ? null : address.unit_identifier)
  const whole = building?.includes('-') ? null : building
  const buildings = buildingsOf(description)
  if (whole) buildings.add(whole)
  const [only] = buildings
  let unitFrom = ['situsaddress']
  if (settled) { /* The line names no unit, or one that is read already. */ }
  else if (units.size && !own) {
    address.unit_identifier = describedUnit(description, units, whole)
    unitFrom = whole ? ['situsaddress', 'permitdesc'] : ['permitdesc']
  } else if (buildings.size > 1 || (own && units.size && (units.size > 1 || !(units.has(own) || units.has(own.replace(only + '-', ''))))))
    address.unit_identifier = null
  // "UNIT #808" with "BLDG 8, STE 808" is unit 808 of building 8. "2-203" and "STE 2" with "BLDG 2" have their building already.
  // "7-B" or "#E" with another building does not fit together, so neither is published.
  else if (own && !whole && only && only !== own && !own.startsWith(only + '-')) {
    address.unit_identifier = own.includes('-') || (/^[A-Z]$/.test(own) && !units.size) ? null : 'BLDG ' + only + ' UNIT ' + own
    unitFrom = ['situsaddress', 'permitdesc']
  }
  const line = rows.indexOf(newest[0])
  const stated = from(line, 'situsaddress', 'normalized_address', address, ...STATED) +
    unitFrom.reduce((sum, column) => sum + from(column === 'situsaddress' ? line : 0, column, 'normalized_address', address, 'unit_identifier'), 0)
  const link = (type, from, to) => writeRelationship({ type, name: from + '_has_' + to, from, to })
  const source = 'source_http_request_permit'
  await writeJson(source, request)
  if (input.capture_documents) await link('source_http_request_has_source_document', source, input.capture_documents.permit)
  async function emit(type, value, cited = true) {
    await writeJson(type, value)
    if (cited) await link(type + '_has_source_http_request', type, source)
  }
  // An address that states nothing but constants cites no source.
  await emit('normalized_address', address, stated > 0)
  // P accounts are businesses, not parcels.
  const parcel = /^[RM]\d+$/.test(r.quickrefid ?? '')
  if (parcel) {
    const parcelRecord = { parcel_identifier: r.quickrefid }
    from(0, 'quickrefid', 'parcel', parcelRecord, 'parcel_identifier')
    await emit('parcel', parcelRecord)
  }
  // WCAD active/inactive flags describe the appraisal entry. Neither the
  // project completion date nor a permit fee follows from status or amount.
  const { kind, columns } = permitType(r)
  const improvement = {
    ...kind, permit_number: permitNumber, permit_issue_date: issued,
    improvement_status: null, completion_date: null, contractor_type: null,
  }
  for (const field of ['improvement_type', 'improvement_action'])
    for (const column of columns[field]) from(0, column, 'property_improvement', improvement, field)
  from(0, 'permitnumber', 'property_improvement', improvement, 'permit_number')
  from(0, 'issuedate', 'property_improvement', improvement, 'permit_issue_date')
  await emit('property_improvement', improvement)
  await emit('file', {
    name: ['WCAD Building Permits', r.issuingagencydescription, permitNumber, r.permittypedescription].filter(Boolean).join(' - '),
    original_url: request.url + '?permitid=' + id,
  })
  await link('property_improvement_has_file', 'property_improvement', 'file')
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  if (parcel) await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
}
