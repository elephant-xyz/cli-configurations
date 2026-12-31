const site = 'https://ezpermits.sbcounty.gov/SBC/Cap/CapDetail.aspx'

// The county's permit types with their kind of work. Signs and temporary structures have none.
const types = {
  ResidentialConstruction: ['Residential New Construction', 'Multi-Family New Construction', 'Residential Alteration', 'Residential Accessory'],
  CommercialConstruction: ['Non-Residential New Construction', 'Mixed Use New Construction', 'Non-Residential Accessory', 'Tenant Improvement'],
  BuildingAddition: ['Residential Addition', 'Non-Residential Addition'],
  Solar: ['Solar', 'Solar Residential', 'Solar with SolarAPP+', 'Solar Non-Residential'],
  Electrical: ['Electrical'], Plumbing: ['Plumbing'], MechanicalHVAC: ['Mechanical'], Roofing: ['ReRoof'], Demolition: ['Demolition'],
  PoolSpaInstallation: ['Pool and Spa'], Fencing: ['Wall and Fence'], MobileHomeRV: ['Manufactured Homes'],
  SiteDevelopment: ['Grading', 'Erosion Control'],
}
const actions = {
  New: ['Residential New Construction', 'Multi-Family New Construction', 'Non-Residential New Construction', 'Mixed Use New Construction'],
  Addition: ['Residential Addition', 'Non-Residential Addition'], Alteration: ['Residential Alteration', 'Tenant Improvement'],
  Replacement: ['ReRoof'], Remove: ['Demolition'],
}
// An expired, abandoned or closed permit does not say what became of the work.
const statuses = {
  Completed: ['Final'], Permitted: ['Issued'], Cancelled: ['Withdrawn', 'Void'],
  Planned: ['Submitted', 'Accepted', 'In Review', 'Awaiting Client Reply', 'Fees Invoiced', 'Approved', 'Ready to Issue', 'Open'],
}
const find = (map, name) => Object.keys(map).find(key => map[key].includes(name)) ?? null

const suffixes = {
  TR: 'Trl', TERRACE: 'Ter', EXPRESSWAY: 'Expy', CRESCENT: 'Cres',
  ...Object.fromEntries(('Aly Ave Blvd Bnd Br Brg Byp Cir Cmn Cres Cswy Ct Ctr Cv Cyn Dr Expy Fwy Gdns Gln Hwy Ln Lndg Loop Mnr Park Pass Path Pike ' +
    'Pkwy Pl Pt Rd Rdg Row Rte Run Spur Sq St Ter Trl Vw Walk Way').split(' ').map(key => [key.toUpperCase(), key])),
}
const directions = { N: 'N', S: 'S', E: 'E', W: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' }

/** The site: "4794 N F ST, 12" and "SAN BERNARDINO CA 92407". A street that cannot be read stays empty. */
function address(text, place) {
  const [line, unit] = text.toUpperCase().replace('*TEMP* ', '').replaceAll('.', '').split(/, */)
  const words = line.split(' ')
  const number = /^[1-9]\d*[A-Z]?$/.test(words[0]) ? words.shift() : null
  const pre = words.length > 1 && !(words.length === 2 && suffixes[words[1]]) && /^[NSEW]{1,2}$/.test(words[0]) ? directions[words.shift()] : null
  const post = words.length > 1 ? directions[words.at(-1)] ?? null : null
  if (post) words.pop()
  const suffix = words.length > 1 ? suffixes[words.at(-1)] ?? null : null
  if (suffix) words.pop()
  const name = words.join(' ')
  const good = number && /^[A-Z0-9][A-Z0-9' -]*$/.test(name) && /[A-Z]/.test(name) &&
    // The first is the lexicon's own rule.
    !/\b(?:NE|NW|SE|SW)\b|^[NSEW]\b|\b[NSEW]$|\b(?:UNKNOWN|UNASSIGNED|TBD|VACANT|ADDRESS|LOT|UNIT|APT|SUITE|BLDG|AND|NEAR|PO BOX)\b/.test(name)
  const [, city, zip, plus4] = /^((?!CA\b)[A-Z0-9][A-Z0-9 ()'-]*?)??(?: ?\bCA)?(?: (\d+)(?:-(\d{4}))?)?$/.exec(place.toUpperCase()) ?? []
  // Written as in the county's parcels
  const town = city?.replace(/^29 PALMS$/, 'TWENTYNINE PALMS').replace(/ \(HELEND.*| OUTSIDE$/, '')
  return {
    street_number: good ? number : null, street_pre_directional_text: good ? pre : null,
    street_name: good ? name : null, street_suffix_type: good ? suffix : null, street_post_directional_text: good ? post : null,
    // "U 1-2" are several units, and TEMP is none. A long number is a second house number.
    unit_identifier: good ? /^(?:(?:U|UNIT|APT|SUITE|STE|BLDG|#) ?)?(\d{1,3}[A-Z]?|[A-Z]\d{0,3})$/.exec(unit ?? '')?.[1] ?? null : null,
    route_number: null, city_name: /^[A-Z][A-Z '-]*$/.test(town ?? '') ? town : null, postal_code: /^9[0-6]\d{3}$/.test(zip) ? zip : null, plus_four_postal_code: plus4 ?? null,
    county_name: 'San Bernardino', state_code: 'CA', country_code: 'US',
  }
}

export async function handler({ input, map, readCapture, writeJson, writeRelationship, reject }) {
  const [permit, progress] = await Promise.all(['permit', 'progress'].map(async name => JSON.parse(await readCapture(name))))
  const requests = Object.fromEntries(input.captures.captures.map(({ name, request }) => [name, request]))
  if (requests.permit?.method !== 'GET' || requests.permit.url !== site || requests.progress?.url !== site + '/GetProcessingData' ||
      permit.number !== input.captures.request_identifier)
    return reject('INVALID_PERMIT_REQUEST')
  if (permit.no_permit) return reject('NOT_A_PERMIT')
  // Nine digits. After them come four zeros, or a letter and three digits for a right to use that land.
  const parcels = [...new Set(permit.parcels.map(number => /^(?!0000)(\d{9})(?:0000|[A-Z]\d{3})?$/.exec(number)?.[1]).filter(Boolean))]
  const location = address(permit.street ?? '', permit.place ?? '')
  if (!parcels.length && !location.street_name) return reject('NO_PARCEL_OR_ADDRESS')

  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const { issued, finaled } = progress
  const status = find(statuses, permit.status)
  const improvement = {
    permit_number: permit.number,
    permit_issue_date: issued,
    // A completion before the issue date contradicts itself.
    completion_date: status === 'Completed' && finaled && !(finaled < issued) ? finaled : null,
    // Most of "Wall and Fence" are retaining walls.
    improvement_type: permit.type === 'Wall and Fence' && !permit.fence || permit.type === 'Mechanical' && permit.elevator ? null : find(types, permit.type),
    // Plans can change after the permit was issued.
    improvement_status: status === 'Planned' && issued ? 'Permitted' : status,
    // An addition, a conversion, a legalization or a renewed permit is no new building.
    improvement_action: permit.existing && find(actions, permit.type) === 'New' ? null : find(actions, permit.type),
    contractor_type: null,
  }
  // Record that key `key` of a capture fed `entity.field` in the work ledger. Call it only for written fields.
  const from = (name, key, entity, field, kind) => map(name, [key].flat(), { entity, field, ...(kind && { class: kind }) })
  from('permit', 'number', 'property_improvement', 'permit_number')
  if (improvement.permit_issue_date) from('progress', 'issued', 'property_improvement', 'permit_issue_date')
  if (improvement.completion_date) {
    from('progress', 'finaled', 'property_improvement', 'completion_date')
    from('permit', 'status', 'property_improvement', 'completion_date')
  }
  if (improvement.improvement_type) from('permit', 'type', 'property_improvement', 'improvement_type')
  if (improvement.improvement_type && permit.type === 'Wall and Fence') from('permit', 'fence', 'property_improvement', 'improvement_type')
  if (improvement.improvement_status) from('permit', 'status', 'property_improvement', 'improvement_status')
  if (status === 'Planned' && issued) from('progress', 'issued', 'property_improvement', 'improvement_status')
  if (improvement.improvement_action) from('permit', 'type', 'property_improvement', 'improvement_action')
  // The street line holds the street and unit; the place line holds the city and ZIP.
  for (const field of ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type', 'street_post_directional_text', 'unit_identifier'])
    if (location[field]) from('permit', 'street', 'address', field, 'normalized_address')
  for (const field of ['city_name', 'postal_code', 'plus_four_postal_code'])
    if (location[field]) from('permit', 'place', 'address', field, 'normalized_address')
  await writeJson('property_improvement', improvement)
  // Without a site on the page this says the county only. The lexicon demands an address.
  await writeJson('address', location)
  await link('property_improvement_has_address', 'property_improvement', 'address')
  for (const [i, parcel_identifier] of parcels.entries()) {
    for (const [at, number] of permit.parcels.entries())
      if (/^(?!0000)(\d{9})(?:0000|[A-Z]\d{3})?$/.exec(number)?.[1] === parcel_identifier)
        from('permit', ['parcels', at], 'parcel_' + (i + 1), 'parcel_identifier')
    await writeJson('parcel_' + (i + 1), { parcel_identifier })
    await link('parcel_has_property_improvement', 'parcel_' + (i + 1), 'property_improvement')
  }
  for (const name of ['permit', 'progress']) {
    await writeJson(name + '_request', requests[name])
    await link('property_improvement_has_source_http_request', 'property_improvement', name + '_request')
    await link('source_http_request_has_source_document', name + '_request', input.capture_documents[name])
  }
}
