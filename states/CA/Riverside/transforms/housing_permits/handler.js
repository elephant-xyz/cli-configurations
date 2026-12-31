const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
const suffixes = { ST: 'St', STREET: 'St', AVE: 'Ave', AV: 'Ave', AVENUE: 'Ave', RD: 'Rd', ROAD: 'Rd', BLVD: 'Blvd', BLV: 'Blvd', BL: 'Blvd', BOULEVARD: 'Blvd',
  DR: 'Dr', DRIVE: 'Dr', PL: 'Pl', PLACE: 'Pl', CT: 'Ct', COURT: 'Ct', LN: 'Ln', LANE: 'Ln', CIR: 'Cir', CI: 'Cir', CIRCLE: 'Cir', WAY: 'Way', WY: 'Way', WA: 'Way',
  TER: 'Ter', TERRACE: 'Ter', TRL: 'Trl', TRAIL: 'Trl', PKWY: 'Pkwy', PARKWAY: 'Pkwy', HWY: 'Hwy', HIGHWAY: 'Hwy', LOOP: 'Loop', LP: 'Loop', CV: 'Cv', COVE: 'Cv' }
const compass = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' }
// Rows of the unincorporated county print the town behind the street type without a comma.
const towns = 'AGUANGA|ANZA|BANNING|BEAUMONT|BLYTHE|CABAZON|COACHELLA|CORONA|DESERT HOT SPRINGS|HEMET|HOMELAND|IDYLLWILD|INDIO|LA QUINTA|LAKE ELSINORE|MECCA|MENIFEE|MORENO VALLEY|MOUNTAIN CENTER|MURRIETA|NORCO|NUEVO|PALM DESERT|PALM SPRINGS|PERRIS|RIVERSIDE|ROMOLAND|SAN JACINTO|TEMECULA|THERMAL|THOUSAND PALMS|WHITEWATER|WILDOMAR|WINCHESTER'
const typed = '(?<=^\\d+[A-Z]? .*[A-Z0-9](?<! [NSEW]| 1/2) (?:' + Object.keys(suffixes).join('|') + ')) +'
const behindType = { town: new RegExp(typed + '(' + towns + ')$'), zip: new RegExp(typed + '(?=(?:CA ?)?(?:9[0-6]\\d{3})?$)') }

// "30286 CHAMONIX CIR\nMENIFEE, CA 92585", "17174 VITA WAY   RIVERSIDE 92503" or "45666 CORTE LINDO TR 37341-4:17".
function parseAddress(row) {
  const lots = /,? #?(?:UNIT:? )?LOT:? ?(?:LOT )?\d+\b| (?:TR|PM|TM) ?\d{4}[\d-]*(?:[:;]\d+)?| [\d-]*:\d+/g
  const city = new RegExp(' +(?=' + row.JURIS_NAME + '(?:,? CA)?(?:,? 9\\d{4}(?:-\\d{4})?)?[ ,]*$)')
  let whole = String(row.STREET_ADDRESS ?? '').toUpperCase()
    // A house with its own lot: the building is that of the tract, not a unit.
    .replace(/ UNIT: BLDG \d+ LOT \d+\b/, ',').replace(lots, ',').replace(city, ', ')
  if (row.JURIS_NAME === 'RIVERSIDE COUNTY') whole = whole.replace(behindType.town, ', $1 CA')
  whole = whole.replace(behindType.zip, ', ')
  const [first, ...rest] = whole.split(/\s*[\n,]\s*|\s{3,}/)
    .map((part) => part.replace(/\s+/g, ' ').replace(/\.$/, '').trim()).filter(Boolean)
  if (!first) return null
  const [, street, inline] = /^(.*?)(?: (?:(?:UNIT:?|APT|#) ?)+(.*))?$/.exec(first)
  let unit = inline ?? null, town = null, zip = null, plus4 = null, complete = false
  for (const part of rest) {
    const [place, name, state, five, four] = /^((?!CA\b)[A-Z][A-Z '-]*?)?(?: ?\b(CA|CALIFORNIA))?(?: ?\b(9[0-6]\d{3})(?:-?(\d{4}))?)?$/.exec(part) ?? []
    const extra = /^(?:(?:UNIT:?|APT|#) ?)+(.*)$/.exec(part)
    if (extra ? unit !== null : !place || (name && town) || (five && zip)) return null
    if (extra) unit = extra[1]
    // Long lines are cut off, so a town needs the state or the ZIP behind it.
    else [town, zip, plus4] = [town ?? name ?? null, zip ?? five ?? null, plus4 ?? (four === '0000' ? null : four) ?? null]
    complete ||= Boolean(state || five)
  }
  if (unit !== null && !/^(?:\d+[A-Z]?|[A-Z]\d*)$/.test(unit)) return null
  const [, number = null, line] = /^(?:([1-9]\d{0,4}[A-Z]?(?: 1\/2)?|1\d{5}) )?([A-Z0-9 .'-]+)$/.exec(street) ?? []
  if (!line || number === '99999') return null
  const words = line.replaceAll('.', ' ').trim().split(/ +/)
  const end = () => (words.length > 1 && direction.test(words.at(-1)) ? words.pop() : null)
  let post = words.length > 2 && Object.hasOwn(suffixes, words.at(-2)) && Object.hasOwn(compass, words.at(-1)) && !direction.test(words.at(-3)) ? compass[words.pop()] : end()
  const suffix = words.length > 1 && Object.hasOwn(suffixes, words.at(-1)) ? suffixes[words.pop()] : null
  post ??= end()
  const pre = words.length > 1 && direction.test(words[0]) ? words.shift() : null
  const name = words.join(' ')
  // A second number, a tract, a unit or a remark behind the street is not part of its name.
  if (!/^(?:\d+(?:ST|ND|RD|TH)|[A-Z][A-Z'-]*)(?: [A-Z][A-Z'-]*)*$/.test(name) || words.some((word) => direction.test(word)) ||
      /\b(?:TR|TRACT|LOT|BLDG|BUILDING|UNIT|APT|PHASE|ADU|JADU|SFR|SEE|TBD|UNKNOWN|UNASSIGNED|VACANT)\b| [A-Z]$/.test(name) ||
      (Object.hasOwn(suffixes, name) && !(suffix && !post && /^(?:CIRCLE|COURT|COVE|LANE|LOOP|TERRACE|TRAIL)$/.test(name))) || words.slice(1, -1).some((word) => Object.hasOwn(suffixes, word))) return null
  return {
    street_number: number, street_pre_directional_text: pre, street_name: name, street_suffix_type: suffix,
    street_post_directional_text: post, route_number: null, city_name: complete && town?.length > 2 ? town : null,
    // The "unit" of a detached house is its lot.
    unit_identifier: row.UNIT_CAT === 'SFD' ? null : unit, county_name: 'Riverside',
    state_code: 'CA', country_code: 'US', postal_code: zip, plus_four_postal_code: plus4,
  }
}

// Several parcel numbers in one row give "123456789,123456780", which is compared but not published.
function parcelNumber(value) {
  const parts = String(value ?? '').split(/,|\band\b/i).map((part) => part.trim())
  // Jurupa Valley writes 000-000-002 for a parcel that has no number yet.
  if (parts.every((part) => /^000/.test(part))) return null
  return parts.every((part) => /^\d{3}([- ]?)\d{3}\1\d{3}$/.test(part)) ? [...new Set(parts.map((part) => part.replace(/\D/g, '')))].join() : null
}

// "234-092039-" or "502600-001" is used only when no year writes the number well.
function misplacedHyphens(value) {
  const text = String(value ?? '').trim()
  return /^(?!000)\d{3}-*\d{3}-*\d{3}-*$/.test(text) ? text.replaceAll('-', '') : null
}

// The value that all rows agree on. Rows of different years can leave some of them empty.
function agreed(values) {
  const [value = null, ...others] = new Set(values.filter((entry) => entry !== null))
  if (others.length) throw new RangeError('conflict')
  return value
}

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject }) {
  const { captures, request_identifier } = input.captures
  // The city and the number.
  const [, city, number] = /^(.+) (\S*\d\S*)$/.exec(request_identifier) ?? []
  const rows = []
  // The capture and position of each row.
  const places = new Map()
  for (const { name, request } of captures) {
    if (!request?.url.startsWith('https://data.ca.gov/api/3/action/datastore_search')) return reject('INVALID_PERMIT_REQUEST')
    for (const [i, row] of JSON.parse(await readCapture(name)).entries()) {
      rows.push(row)
      places.set(row, [name, i])
    }
  }
  const numbers = (value) => String(value ?? '').toUpperCase().replaceAll('-', '').split(/[^A-Z0-9]+/)
  if (rows.some((row) => row.CNTY_NAME !== 'Riverside' || row.JURIS_NAME !== city || !numbers(row.JURS_TRACKING_ID).includes(number.replaceAll('-', '')))) return reject('PERMIT_NUMBER_MISMATCH')
  // Another year's row can lack the address.
  const located = rows.filter((row) => !/^(?:N\/?A|NULL|NO (?:ASSOCIATED )?ADDRESS|)$/i.test(String(row.STREET_ADDRESS ?? '').trim()))
  const addresses = located.map(parseAddress)
  // A year without the house number must agree with the year that has it.
  if (!addresses.some((entry) => entry?.street_number) || addresses.includes(null)) return reject('INVALID_SITUS_ADDRESS')
  const issues = rows.filter((row) => row.BP_ISSUE_DT1)
  // More units than one can stand for several permits.
  if (issues.some((row) => row.NO_BUILDING_PERMITS !== 1)) return reject('SEVERAL_UNITS')
  let address, issued, completed, apn
  try {
    address = Object.fromEntries(Object.keys(addresses[0]).map((key) => [key, agreed(addresses.map((entry) => entry[key]))]))
    issued = agreed(issues.map((row) => row.BP_ISSUE_DT1))
    completed = agreed(rows.map((row) => row.CO_ISSUE_DT1 || null))
    apn = agreed(rows.map((row) => parcelNumber(row.APN))) ?? agreed(rows.map((row) => misplacedHyphens(row.APN)))
  } catch (error) {
    if (error instanceof RangeError) return reject('CONFLICTING_PERMIT_RECORDS')
    throw error
  }
  const year = Math.min(...issues.map((row) => Number(row.YEAR)))
  const day = (value) => /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
  if (!day(issued) || Number(issued.slice(0, 4)) > year || Number(issued.slice(0, 4)) < year - 5 || (completed && (!day(completed) || completed < issued)))
    return reject('INCONSISTENT_PERMIT_DATES')
  if (!apn || apn.includes(',') || apn.startsWith('000')) return reject('INVALID_PARCEL_IDENTIFIER')

  // Record that column `key` of each row fed `entity.field` in the work ledger. Call it only for written fields.
  const from = (sources, key, entity, ...fields) => {
    for (const row of sources) {
      const [name, i] = places.get(row)
      for (const field of fields) map(name, [i, key], { entity, field })
    }
  }
  // The county, state and country are constants.
  for (const field of ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type',
    'street_post_directional_text', 'city_name', 'unit_identifier', 'postal_code', 'plus_four_postal_code'])
    if (address[field] != null) from(located.filter((row, i) => addresses[i][field] != null), 'STREET_ADDRESS', 'normalized_address', field)
  from(rows, 'JURS_TRACKING_ID', 'property_improvement', 'permit_number')
  from(issues, 'BP_ISSUE_DT1', 'property_improvement', 'permit_issue_date')
  const finals = rows.filter((row) => row.CO_ISSUE_DT1)
  if (completed) from(finals, 'CO_ISSUE_DT1', 'property_improvement', 'completion_date')
  if (completed) from(finals, 'CO_ISSUE_DT1', 'property_improvement', 'improvement_status')
  else from(issues, 'BP_ISSUE_DT1', 'property_improvement', 'improvement_status')
  const numbered = rows.filter((row) => parcelNumber(row.APN) === apn)
  from(numbered.length ? numbered : rows.filter((row) => misplacedHyphens(row.APN) === apn), 'APN', 'parcel', 'parcel_identifier')
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  await writeJson('normalized_address', address)
  await writeJson('property_improvement', {
    permit_number: number, permit_issue_date: issued, completion_date: completed,
    improvement_type: 'ResidentialConstruction', improvement_status: completed ? 'Completed' : 'Permitted', contractor_type: null,
  })
  await writeJson('parcel', { parcel_identifier: apn })
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  for (const [i, { name, request }] of captures.entries()) {
    const source = 'source_http_request_' + (i + 1)
    await writeJson(source, request)
    await link('source_http_request_has_source_document', source, input.capture_documents[name])
    for (const entity of ['normalized_address', 'property_improvement', 'parcel']) await link(entity + '_has_source_http_request', entity, source)
  }
}
