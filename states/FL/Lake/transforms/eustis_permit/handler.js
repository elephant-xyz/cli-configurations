const url = 'https://app.govwell.com/api/graphql'

// The city's permit types with their kind of work. Signs, temporary structures, changes of use and Legacy have none.
const kinds = {
  'Re-Roof': ['Roofing', 'Replacement'],
  'AC Changeout': ['MechanicalHVAC', 'Replacement'],
  Mechanical: ['MechanicalHVAC'],
  Electrical: ['Electrical'],
  'Low Voltage': ['Electrical'],
  Generator: ['Electrical'],
  Plumbing: ['Plumbing'],
  Gas: ['GasInstallation'],
  Solar: ['Solar'],
  Fire: ['FireProtectionSystem'],
  'Window + Door Replacement': ['ExteriorOpeningsAndFinishes', 'Replacement'],
  'Residential: SFR/Duplex': ['ResidentialConstruction'],
  'Residential: Multi-family': ['ResidentialConstruction'],
  'Residential: Reno + Remodel': ['ResidentialConstruction', 'Alteration'],
  'Residential: Addition': ['BuildingAddition', 'Addition'],
  'Commercial: New Construction': ['CommercialConstruction', 'New'],
  'Commercial: Reno + Remodel': ['CommercialConstruction', 'Alteration'],
  'Commercial: Addition': ['BuildingAddition', 'Addition'],
  'Pools + Spas': ['PoolSpaInstallation'],
  'Screened Enclosure': ['ScreenEnclosure'],
  'Accessory Structure': ['GeneralBuilding'],
  'Driveway/Patio': ['GeneralBuilding'],
  Demolition: ['Demolition', 'Remove'],
  'Docks/Piers/Boathouses/Seawall': ['DockAndShore'],
  'Utility/Water Meter/Sewer Connect': ['UtilitiesConnection'],
  'Utility Connection - Outside City Limits': ['UtilitiesConnection'],
  'Site Development': ['SiteDevelopment'],
  'Retaining Wall': ['SiteDevelopment'],
  Mobile: ['MobileHomeRV'],
  'Mobile Homes': ['MobileHomeRV'],
}
// An expired permit does not say what became of the work.
const statuses = {
  Complete: 'Completed', Issued: 'Permitted', 'Close Out': 'Permitted', 'Pending CO/CC': 'Permitted', Void: 'Cancelled', Denied: 'Cancelled',
  Submitted: 'Planned', 'In Progress': 'Planned', Paid: 'Planned',
}

const suffixes = {
  AVE: 'Ave', BLVD: 'Blvd', CIR: 'Cir', CT: 'Ct', DR: 'Dr', HWY: 'Hwy', LN: 'Ln', LOOP: 'Loop', PL: 'Pl', RD: 'Rd', ST: 'St', TER: 'Ter',
  TRL: 'Trl', WAY: 'Way',
}
const directions = { N: 'N', S: 'S', E: 'E', W: 'W', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' }

/** The site, for example "551 SAMPLE DR APARTMENT 6206, EUSTIS, FL 32726". A street that cannot be read stays empty. */
function site(text) {
  const [, street, unit = null, place] = /^(.*?)(?:,? (?:UNIT|APARTMENT|APT|SUITE|STE) ([A-Z0-9-]+))?(?:, (.*))?$/.exec(text.toUpperCase().replace(/\s+/g, ' ').trim())
  const [, city = null, zip = null] = /^([A-Z ]+), FL(?: (3\d{4}))?$/.exec(place ?? '') ?? []
  const words = street.split(' ')
  const number = /^[1-9]\d*[A-Z]?$/.test(words[0]) ? words.shift() : null
  const pre = words.length > 2 ? directions[words[0]] ?? null : null
  if (pre) words.shift()
  const post = words.length > 2 ? directions[words.at(-1)] ?? null : null
  if (post) words.pop()
  const suffix = words.length > 1 ? suffixes[words.at(-1)] ?? null : null
  if (suffix) words.pop()
  const name = words.join(' ')
  // The second rule is the lexicon's own.
  const good = number && /^[A-Z0-9][A-Z0-9' -]*$/.test(name) && !/\b(?:N|E|S|W|NE|NW|SE|SW)\b/.test(name) && /[A-Z]/.test(name)
  return {
    street_number: good ? number : null, street_pre_directional_text: good ? pre : null,
    street_name: good ? name : null, street_suffix_type: good ? suffix : null,
    street_post_directional_text: good ? post : null, unit_identifier: good ? unit : null,
    route_number: null, city_name: city, postal_code: zip, plus_four_postal_code: null,
    county_name: 'Lake', state_code: 'FL', country_code: 'US',
  }
}

const hour = 3600000
/** The nth Sunday of a month. */
const sunday = (year, month, nth) => Date.UTC(year, month, 7 * nth - new Date(Date.UTC(year, month, 7 * nth)).getUTCDay())
/** The day in Eustis. The time is in UTC, and midnight there for the permits of the city's former system. The CLI has no Intl. */
function day(time) {
  if (!time) return null
  const at = Date.parse(time)
  const year = new Date(at).getUTCFullYear()
  // The summer time of today is longer than the one before 2007, which leaves a midnight on its day.
  const summer = at >= sunday(year, 2, 2) + 7 * hour && at < sunday(year, 10, 1) + 6 * hour
  return new Date(at - (summer ? 4 : 5) * hour).toISOString().slice(0, 10)
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
  const [{ name, request }, ...others] = input.captures.captures
  if (others.length || name !== 'permit' || request?.method !== 'POST' || request.url !== url) return reject('INVALID_PERMIT_REQUEST')
  const permit = JSON.parse(await readCapture('permit'))
  if (!permit.number) return reject('INVALID_PERMIT_NUMBER')
  // Section, township and range. The last two are never 00.
  if (!/^\d\d(?!00)\d\d(?!00)\d\d[A-Z0-9]{12}$/.test(permit.parcel)) return reject('INVALID_PARCEL_IDENTIFIER')
  const address = site(permit.address ?? '')
  if (!address.street_name && !address.city_name) return reject('NO_ADDRESS')
  const [submitted, issued, closed] = [permit.submitted, permit.issued, permit.closed].map(day)
  const status = statuses[permit.status] ?? null
  const [improvement_type = null, improvement_action = null] = kinds[permit.type] ?? []
  await writeJson('address', address)
  await writeJson('parcel', { parcel_identifier: permit.parcel })
  await writeJson('property_improvement', {
    permit_number: permit.number,
    // An application after the issue date contradicts itself.
    application_received_date: issued && issued < submitted ? null : submitted,
    permit_issue_date: issued,
    // The city has no date of the last inspection. It closed many finished permits together, months later.
    completion_date: null,
    permit_close_date: closed,
    improvement_type, improvement_action,
    improvement_status: status === 'Planned' && issued ? 'Permitted' : status,
    contractor_type: null,
  })
  await writeJson('source_http_request', request)
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  await link('property_improvement_has_address', 'property_improvement', 'address')
  await link('property_improvement_has_source_http_request', 'property_improvement', 'source_http_request')
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.permit)
}
