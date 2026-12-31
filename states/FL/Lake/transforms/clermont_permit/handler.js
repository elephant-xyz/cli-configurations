const url = 'https://etrakit.clermontfl.org/eTRAKiT3/Search/permit.aspx'
const roll = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query'

// The city's permit types with their kind of work. Signs, tents, events, fuel tanks, inspections, fees and changes of use have none.
const types = {
  Roofing: ['ROOF/REROOF'],
  ResidentialConstruction: ['SINGLE FAMILY DETACHED', 'SINGLE FAMILY DETACHED PP', 'SINGLE FAMILY DETACHED PP2', 'SINGLE FAMILY ATTACHED',
    'SINGLE FAMILY ATTACHED PP', 'SINGLE FAMILY ATTACHED PP2', 'TWO FAMILY BLDG', 'THREE/FOUR FAMILY BLDG', 'FIVE OR MORE FAMILY BLDG',
    'ACCESSORY DWELLING UNIT', 'RESIDENTIAL GARAGE/CARPORT', 'RESIDENTAL ALTERATION',
    // Until 2014 also screen rooms and repairs.
    'RESIDENTIAL ADDITIONS'],
  CommercialConstruction: ['NONRESD AND NONHOUSEKEEPING', 'OTHER NONHOUSEKEEPING SHELTER', 'BUILD OUT', 'STORES/CUSTOMER SERVICE',
    'OFFICES/BANKS/PROFESSIONAL', 'SCHOOL/EDUCATIONAL', 'SCHOOL/COLLEGES', 'CHURCHES/RELIGIOUS BLDG', 'HOSPITAL/INSTITUTION',
    'HOTEL/MOTEL', 'AMUSEMENT/SOCIAL/RECREATION', 'INDUSTRIAL BLDG', 'SERVICE STATIONS/REPAIRS', 'MIXED USE'],
  // Sheds of homes and stores, patio covers and screen rooms alike
  GeneralBuilding: ['OTHER NONRESIDENTIAL BLDG', 'OTHER NONRESDENTIAL BLDG', 'STRUCTURES OTHER BLDG', 'ALUMINUM STRUCTURES', 'CONCRETE/DRIVEWAY/PATIO',
    'CONCRETE SLAB', 'FOUNDATION ONLY', 'CHANGE OF USE W/ ALTER', 'PARKING GARAGES'],
  MechanicalHVAC: ['MECHANICAL', 'MECHANICAL HOOD SYSTEM'],
  Electrical: ['ELECTRICAL', 'LOW VOLTAGE', 'SITE LIGHTING'],
  Plumbing: ['PLUMBING'],
  Solar: ['PHOTOVOLTAIC SYSTEM'],
  Fencing: ['FENCE'],
  VegetationRemoval: ['TREE REMOVAL'],
  ScreenEnclosure: ['POOL ENCLOSURE'],
  PoolSpaInstallation: ['RESIDENTIAL POOL', 'COMMERCIAL POOL'],
  FireProtectionSystem: ['FIRE SPRINKLERS', 'ALARMS FIRE', 'FIRE LINES UNDERGROUND', 'FIRE ALARM MONITORING', 'FIRE SUPPRESSION SYSTEM',
    'FIRE ACCESS CONTROL'],
  GasInstallation: ['GAS/LP OR NATURAL'],
  UtilitiesConnection: ['METER ONLY'],
  Demolition: ['DEMOLITION'],
  DockAndShore: ['MARINE STRUCTURES'],
  SiteDevelopment: ['RETAINING WALL'],
  ExteriorOpeningsAndFinishes: ['STUCCO', 'VINYL SIDING'],
  MobileHomeRV: ['MOBILE HOME SETUP'],
  LandscapeIrrigation: ['IRRIGATION'],
  ZoningVerificationLetter: ['ZONING VERIFICATIONS'],
}
const actions = {
  New: ['SINGLE FAMILY DETACHED', 'SINGLE FAMILY DETACHED PP', 'SINGLE FAMILY DETACHED PP2', 'SINGLE FAMILY ATTACHED',
    'SINGLE FAMILY ATTACHED PP', 'SINGLE FAMILY ATTACHED PP2', 'TWO FAMILY BLDG', 'THREE/FOUR FAMILY BLDG', 'FIVE OR MORE FAMILY BLDG'],
  Alteration: ['RESIDENTAL ALTERATION', 'BUILD OUT', 'CHANGE OF USE W/ ALTER'],
  Remove: ['TREE REMOVAL', 'DEMOLITION'],
}
// An expired or closed permit does not say what became of the work.
const statuses = {
  Completed: ['FINALED', 'CO ISSUED'], Permitted: ['ISSUED'], Cancelled: ['VOID'],
  Planned: ['APPROVED', 'IN REVIEW', 'PENDING INFORMATION', 'WEB'],
}
const find = (map, name) => Object.keys(map).find(key => map[key].includes(name)) ?? null

const suffixes = {
  Ave: 'AV AVE AVENUE', Aly: 'ALLEY ALY', Blvd: 'BV BLVD BOULEVARD', Bnd: 'BEND BND', Cir: 'CR CIR CIRCLE', Ct: 'CT COURT',
  Cv: 'COVE CV', Dr: 'DR DRIVE', Gln: 'GLN GLEN', Hwy: 'HY HWY HIGHWAY', Ln: 'LN LANE', Lndg: 'LANDING LNDG', Loop: 'LP LOOP',
  Pass: 'PASS', Path: 'PATH', Pkwy: 'PY PKWY PARKWAY', Pl: 'PL PLACE', Pt: 'PT', Rd: 'RD ROAD', Rdg: 'RDG', Run: 'RUN', Sq: 'SQ SQUARE',
  St: 'ST STREET', Ter: 'TER TERR TERRACE', Trl: 'TL TRL TRAIL', Walk: 'WALK', Way: 'WY WAY',
}
const suffixOf = word => Object.keys(suffixes).find(key => suffixes[key].split(' ').includes(word)) ?? null
const directions = { N: 'NORTH', S: 'SOUTH', E: 'EAST', W: 'WEST', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW' }
const directionOf = word => Object.keys(directions).find(key => key === word || directions[key] === word) ?? null

/** The site, for example "3420 SHALLOW CV CLERMONT FL 34" with "CLERMONT, FL, 34711". A street that cannot be read stays empty. */
function site(text, place) {
  let street = text.toUpperCase().replace(/[.']|\([^)]*\)/g, '').replace(/\s+/g, ' ').trim()
  let city = /^(?:UNINCORPORATED )?((?!FL\b)[A-Z][A-Z ]*)(?:,|$)/.exec(place.toUpperCase())?.[1] ?? null
  // Many go on with the city, and the older ones end after 30 characters.
  for (const { index, 0: gap } of (' ' + street).matchAll(/,? /g)) {
    const rest = (' ' + street).slice(index + gap.length)
    const town = (city ? [city] : ['CLERMONT', 'MINNEOLA', 'WINTER GARDEN'])
      .find(town => (town + ' FL 99999').startsWith(rest.replace(/\d/g, '9')))
    if (!town || rest.length < town.length && street.length < 29) continue
    if (rest.length >= town.length) city = town
    street = (' ' + street).slice(0, index).trim()
    break
  }
  let unit = null
  street = street.replace(/(?:,| -)? (?:(?:UNIT|APT|SUITE|STE|KIOSK|BUILDING|BLDG|BLD|LOT|BAY(?= [A-Z]?-?\d))\b|#)[ #]*(.*)$/, (_, all) => {
    // BLDG 2 UNIT 101 is 101, and so is UNIT 101 BLDG 2.
    const rest = all.replace(/^.*\b(?:UNIT|APT|SUITE|STE) /, '').replace(/ (?:BLDG|BLD) \S+$/, '')
    unit = /^(?:[A-Z]|[A-Z0-9]*\d[A-Z0-9]*)(?:-[A-Z0-9]+)?$/.test(rest) ? rest : null
    return ''
  })
  // After a house number the street ends with its route number or its last suffix. A unit may follow: 1200 DISSTON AVE 100, 2443 HWY 27 A
  const words = street.split(' ')
  const route = /^(?:.+? \d+ (?:HWY|HIGHWAY)|(?:.* )?(?:HWY|HIGHWAY|US|SR|CR|(?:STATE|COUNTY|CO) (?:ROAD|RD)) \d+[A-Z]?)(?= |$)/.exec(street)?.[0].split(' ').length
  const end = route ?? words.reduce((end, word, at) => at > 1 && suffixOf(word) ? at + 1 : end, words.length)
  const tail = /^\d/.test(street) ? words.splice(end).join(' ') : ''
  if (directionOf(tail)) words.push(tail)
  else if (/^(?:[A-Z]|[A-Z]?-?\d+[A-Z]?|[A-Z]-\d+|\d+-[A-Z])$/.test(tail) && !/^0+$/.test(tail)) unit ??= tail
  const number = /^[1-9]\d*(?:-\d+)?$/.test(words[0]) ? words.shift() : null
  const pre = words.length > 2 || words.length > 1 && !suffixOf(words[1]) ? directionOf(words[0]) : null
  if (pre) words.shift()
  // A last E is east or the unit E.
  const last = words.length > 1 && directionOf(words.at(-1)) ? words.pop() : ''
  const post = last.length > 1 ? directionOf(last) : null
  const suffix = words.length > 1 ? suffixOf(words.at(-1)) : null
  if (suffix) words.pop()
  const name = words.join(' ')
  const good = /^[A-Z0-9][A-Z0-9 -]*$/.test(name) && (/[A-Z]/.test(name) || suffix === 'Hwy') &&
    // The first three are the lexicon's own rule.
    !/\b(?:NE|NW|SE|SW)\b|^[NSEW]\b|\b[NSEW]$|^(?:NA|US)$| -|- |\b(?:BLDG|UNKNOWN|UNASSIGNED|TBD|VACANT|ADDRESS|PO BOX)\b/.test(name) &&
    // A second house number
    !/^\d+ |\d\D+\d/.test(name) && (route || !/ \d+[A-Z]?(?: |$)/.test(name)) &&
    // A place and not a street
    !/\b(?:ALONG|AND|AT|BACKSIDE|BEHIND|BETWEEN|BY|CORNER|ENTRANCE|FOR|FROM|LOTS?|NEAR|NEXT|OF|OFF|ON|OR|PAD|PERIMETER|PHASE|SEE|SIDE|THRU|TRACT|UNITS?)\b/.test(number ? name : street)
  return {
    street_number: good ? number : null, street_pre_directional_text: (good && pre) || null,
    street_name: good ? name : null, street_suffix_type: good ? suffix : null,
    street_post_directional_text: (good && post) || null, unit_identifier: good ? unit : null,
    route_number: null, city_name: city, postal_code: /\b3\d{4}\b/.exec(place)?.[0] ?? null, plus_four_postal_code: null,
    county_name: 'Lake', state_code: 'FL', country_code: 'US',
  }
}

function day(text) {
  const parts = /^(\d\d?)\/(\d\d?)\/(\d{4})\b/.exec(text)
  return parts ? [parts[3], parts[1].padStart(2, '0'), parts[2].padStart(2, '0')].join('-') : null
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const permit = JSON.parse(await readCapture('permit'))
  const requests = Object.fromEntries(input.captures.captures.map(({ name, request }) => [name, request]))
  if (requests.permit?.method !== 'GET' || requests.permit.url !== url ||
      requests.permit.multiValueQueryString?.activityNo?.join() !== permit.number)
    return reject('INVALID_PERMIT_REQUEST')
  if (!requests.parcel) return reject('NO_PARCEL_IDENTIFIER')
  if (![url, roll].includes(requests.parcel.url)) return reject('INVALID_PARCEL_REQUEST')
  const parcel = JSON.parse(await readCapture('parcel')).PARCEL_ID.replace(/-/g, '')
  // Section, township and range. The last two are never 00.
  if (!/^\d\d(?!00)\d\d(?!00)\d\d[A-Z0-9]{12}$/.test(parcel)) return reject('INVALID_PARCEL_IDENTIFIER')

  // The city also has burglar alarms.
  const type = (permit.type + (permit.type === 'ALARMS' ? ' ' + permit.subtype : '')).replace(/\s+/g, ' ')
  const status = find(statuses, permit.status)
  const [applied, issued, finaled] = [permit.applied, permit.issued, permit.finaled].map(day)
  await writeJson('address', site(permit.address ?? '', permit.place ?? ''))
  // Attribute each written field to the capture keys that supplied it.
  const cite = (entity, value, keys, capture = 'permit') => {
    for (const [field, from] of Object.entries(keys))
      if (value[field] != null) for (const k of [].concat(from)) map(capture, [k], { entity, field })
  }
  await writeJson('parcel', { parcel_identifier: parcel })
  cite('parcel', { parcel_identifier: parcel }, { parcel_identifier: 'PARCEL_ID' }, 'parcel')
  const kind = permit.type === 'ALARMS' ? ['type', 'subtype'] : 'type'
  const improvement = {
    permit_number: permit.number,
    // An application after the issue date contradicts itself.
    application_received_date: issued && issued < applied ? null : applied,
    permit_issue_date: issued,
    // A completion before the issue date contradicts itself.
    completion_date: status === 'Completed' && finaled && !(finaled < issued) ? finaled : null,
    improvement_type: find(types, type),
    improvement_status: status,
    improvement_action: type === 'ROOF/REROOF' && permit.reroof ? 'Replacement' : find(actions, type),
    contractor_type: null,
  }
  await writeJson('property_improvement', improvement)
  cite('property_improvement', improvement, {
    permit_number: 'number', application_received_date: 'applied', permit_issue_date: 'issued',
    completion_date: ['finaled', 'status'], improvement_type: kind, improvement_status: 'status',
    improvement_action: type === 'ROOF/REROOF' && permit.reroof ? ['type', 'reroof'] : kind,
  })
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  await link('property_improvement_has_address', 'property_improvement', 'address')
  for (const name of Object.keys(requests)) {
    await writeJson(name + '_request', requests[name])
    await link('property_improvement_has_source_http_request', 'property_improvement', name + '_request')
    await link('source_http_request_has_source_document', name + '_request', input.capture_documents[name])
  }
  if (permit.contractor) {
    await writeJson('company', { name: permit.contractor, sunbiz_document_number: null })
    cite('company', { name: permit.contractor }, { name: 'contractor' })
    await link('property_improvement_has_contractor', 'property_improvement', 'company')
  }
}
