const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (s) => clean(s).toUpperCase()
function parseStreet(line, city, zip, plus = null) {
  if (!/^[A-Z][A-Z '-]*$/.test(upper(city)) || !/^(?!00000|99999)\d{5}$/.test(zip) ||
      /\b(?:UNKNOWN|NONE|UNASSIGNED|NO ADDRESS|NO SITUS|NOT ASSIGNED|UNAVAILABLE|TBD|NULL|VACANT|UNNAMED|REDACTED|NOT AVAILABLE|UNDETERMINED|UNDEVELOPED|PLACEHOLDER|P\.?O\.? BOX|N\/A)\b/i.test(line + ' ' + city))
    throw Error('Missing or placeholder address')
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
  // New subdivisions and land have a street but no number yet.
  const number = /^\d+(?:-\d+|-[A-Z]|[A-Z])?$/.test(tokens[0]) ? tokens.shift() : null
  const direction = /^(N|S|E|W|NW|NE|SE|SW)$/
  const pre = direction.test(tokens[0]) ? tokens.shift() : null
  const post = direction.test(tokens[tokens.length - 1]) ? tokens.pop() : null
  const suffix =
    'Dr Ln Ct St Ave Blvd Cv Cir Pl Pkwy Ter Way Rd Loop Path Trl Pass Bnd Pt Run Xing Hwy Sq Grv Park Rdg Spur'
      .split(' ')
      .find((t) => t.toUpperCase() === tokens[tokens.length - 1])
  if (suffix) tokens.pop()
  const name = tokens.join(' ')
  const street = /^(?:(?:US|STATE|COUNTY) )?(?:HWY|HIGHWAY|FM|RM|CR|SH|IH|RR|US|ROAD) \d+[A-Z]?$| (?:BR|VW|TRCE|HOLW|CRK|VIS|GLN|WALK)$/.test(name)
  if (
    (number ? !/^[1-9]/.test(number) : !suffix && !street) ||
    (unit && !/^[A-Z0-9 -]+$/.test(unit)) || !tokens.length || !/[A-Z]/.test(name) ||
    // Initials are part of a name ("JOHN S SAMPLE"). Any other lone direction leaves the name unclear ("100 A S MAPLE ST").
    !/^[A-Z]{3,} [NSEW] [A-Z]{3,}$/.test(name) && /\b(?:E|N|NE|NW|S|SE|SW|W)\b/.test(name) ||
    name !== 'ABOVE AND BEYOND' && tokens.some((t) => /^(?:APT|UNIT|STE|SUITE|BLDG|LOT|AND)$|[#;,/&]/.test(t))
  )
    throw Error('Ambiguous street or unit')
  return {
    country_code: 'US',
    state_code: 'TX',
    county_name: 'Williamson',
    city_name: upper(city),
    postal_code: zip,
    plus_four_postal_code: plus,
    street_number: number,
    street_name: name,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix ?? null,
    unit_identifier: unit,
    route_number: null,
  }
}

function permitType(r) {
  const description = upper(r.permitdesc || r.comment)
  const code = r.permittypecode
  const actions = { NS: 'New', ADD: 'Addition', REP: 'Repair', DEMO: 'Remove',
    PD: 'Remove', REMOVAL: 'Remove', REM: 'Alteration', ES: 'Alteration', FINOUT: 'Alteration' }
  let improvement_action = actions[code] ?? null
  let improvement_type = { ADD: 'BuildingAddition', DEMO: 'Demolition', PD: 'Demolition',
    REMOVAL: 'Demolition', RELO: 'StructureMove', SEP: 'Plumbing', STR: 'MobileHomeRV',
    NS: 'GeneralBuilding', REM: 'GeneralBuilding', REP: 'GeneralBuilding',
    ES: 'GeneralBuilding', FINOUT: 'GeneralBuilding' }[code] ?? null
  if (/\b(?:POOL|SWIMMING POOL|SPA)\b/.test(description) && code === 'ADD')
    improvement_type = 'PoolSpaInstallation'
  else if (/\b(?:RE-?ROOF|ROOFING|ROOF REPLACEMENT)\b/.test(description))
    improvement_type = 'Roofing'
  else if (/\bREPLACE \d* ?(?:WINDOWS?|DOORS?)\b/.test(description))
    improvement_type = 'ExteriorOpeningsAndFinishes'
  else if (/\b(?:RESIDENTIAL|SINGLE FAMILY|SFR)\b/.test(description) && ['NS','REP','REM'].includes(code))
    improvement_type = 'ResidentialConstruction'
  else if (/\bCOMMERCIAL\b/.test(description) && ['NS','REP','REM'].includes(code))
    improvement_type = 'CommercialConstruction'
  if (/\b(?:REPLACE|REPLACEMENT|RE-?ROOF)\b/.test(description) && ['REM','REP'].includes(code))
    improvement_action = 'Replacement'
  return { improvement_type, improvement_action }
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

export async function handler({ input, readCapture, writeJson, writeRelationship }) {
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
  const r = newest[0]
  const facts = ['permitnumber','quickrefid','issuedate','permittypecode',
    'permittypedescription','permitdesc','comment','issuingagencycode','issuingagencydescription']
  if (rows.some(row => row.permitid !== id || facts.some(k => row[k] !== r[k])) ||
      newest.some(row => row.situsaddress !== r.situsaddress) ||
      !/^[RM]\d+$/.test(r.quickrefid) || typeof r.permitnumber !== 'string' ||
      !/[1-9]/.test(r.permitnumber) || !/^\d{4}-\d\d-\d\dT/.test(r.issuedate) ||
      new Date(r.issuedate + 'Z').toISOString().slice(0, 10) !== r.issuedate.slice(0, 10))
    throw Error('Incomplete or conflicting permit versions')
  if (rows.some(row => row.permitstatuscode !== r.permitstatuscode ||
      row.permitstatusdescription !== r.permitstatusdescription || row.amount !== r.amount ||
      row.percentcomplete !== r.percentcomplete)) throw Error('Conflicting permit details')
  const site = upper(r.situsaddress).replace(/, (UNIT|APT|STE) #?([A-Z0-9-]+),/, ' $1 $2,')
    .match(/^([^,]+)(?:, BLDG #?([A-Z0-9-]+)(?: UNIT ([A-Z0-9-]+))?)?, ([A-Z '-]+), TX (\d{5})(?:-(\d{4}))?$/)
  if (!site) throw Error('No single permit situs')
  const [, line, building, inner, city, zip, plus] = site
  const address = parseStreet(line, city, zip, plus)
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
  if (units.size && !own) address.unit_identifier = describedUnit(description, units, whole)
  else if (buildings.size > 1 || (own && units.size && (units.size > 1 || !(units.has(own) || units.has(own.replace(only + '-', ''))))))
    address.unit_identifier = null
  // "UNIT #808" with "BLDG 8, STE 808" is unit 808 of building 8. "2-203" and "STE 2" with "BLDG 2" have their building already.
  // "7-B" or "#E" with another building does not fit together, so neither is published.
  else if (own && !whole && only && only !== own && !own.startsWith(only + '-'))
    address.unit_identifier = own.includes('-') || (/^[A-Z]$/.test(own) && !units.size) ? null : 'BLDG ' + only + ' UNIT ' + own
  const link = (type, from, to) => writeRelationship({ type, name: from + '_has_' + to, from, to })
  const source = 'source_http_request_permit'
  await writeJson(source, request)
  if (input.capture_documents) await link('source_http_request_has_source_document', source, input.capture_documents.permit)
  async function emit(type, value) {
    await writeJson(type, value)
    await link(type + '_has_source_http_request', type, source)
  }
  await emit('normalized_address', address)
  await emit('parcel', { parcel_identifier: r.quickrefid })
  // WCAD active/inactive flags describe the appraisal entry. Neither the
  // project completion date nor a permit fee follows from status or amount.
  await emit('property_improvement', {
    ...permitType(r), permit_number: r.permitnumber, permit_issue_date: r.issuedate.slice(0, 10),
    improvement_status: null, completion_date: null, contractor_type: null,
  })
  await emit('file', {
    name: ['WCAD Building Permits', r.issuingagencydescription, r.permitnumber, r.permittypedescription].filter(Boolean).join(' - '),
    original_url: request.url + '?permitid=' + id,
  })
  await link('property_improvement_has_file', 'property_improvement', 'file')
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
}
