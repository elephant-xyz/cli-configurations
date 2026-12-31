const site = 'https://aca-prod.accela.com/PASCO/Cap/CapDetail.aspx'

// What the county's type, and after ":" the applicant's answers on its form, say about the work. The first match counts.
// Cell towers, signs, water features, security alarms and storm water of a building site have no kind of work.
const kinds = [
  [/Water Feature|^Sign|Fuel Tank|^Security/, null, null],
  [/^Demo\b|Demolition/, 'Demolition', 'Remove'],
  [/Roof [Oo]ver|Shingle Over/, 'Roofing', null],
  [/^Reroof|Re-Roof/, 'Roofing', 'Replacement'],
  [/Solar/, 'Solar', null],
  [/\b(?:Pool|Spa)\b.*Repair/, 'PoolSpaInstallation', 'Repair'],
  [/\b(?:Pool|Spa)\b/, 'PoolSpaInstallation', null],
  [/Irrigation/, 'LandscapeIrrigation', null],
  [/\bGas\b/, 'GasInstallation', null],
  [/Mechanical.*Changeout Only|AC Change Out/, 'MechanicalHVAC', 'Replacement'],
  [/Mechanical|AC Duct Work/, 'MechanicalHVAC', null],
  [/Electric|Generator|Wind Turbine/, 'Electrical', null],
  [/Plumbing|Water (?:Softener|Conditioning)/, 'Plumbing', null],
  [/^Fire\b/, 'FireProtectionSystem', null],
  [/Fences/, 'Fencing', null],
  [/Dock and Seawall/, 'DockAndShore', null],
  [/^Tree/, 'VegetationRemoval', 'Remove'],
  [/^Fill Permit/, 'SiteDevelopment', null],
  [/House Moved/, 'StructureMove', null],
  [/Manufactured Home Repair/, 'MobileHomeRV', 'Repair'],
  [/^RES - Replace MH/, 'MobileHomeRV', 'Replacement'],
  [/^Residential New: .*Manufactured|^RES - (?:Manuf|Pre-set Manufactured|RV)/, 'MobileHomeRV', null],
  [/Opening Protection|Window Awning|Canopy/, 'ShutterAwning', null],
  [/\bDoors?\b|\bWindows?\b|Skylight/, 'ExteriorOpeningsAndFinishes', null],
  // One old type for awnings, carports and screen rooms
  [/^RES - Awning/, 'GeneralBuilding', null],
  [/Aluminum Structure with Screen Roof/, 'ScreenEnclosure', null],
  [/^(?:Residential New|RES - New)/, 'ResidentialConstruction', 'New'],
  [/^(?:Commercial Multifamily|COM - Multi Family)/, 'ResidentialConstruction', null],
  [/^(?:Commercial New|COM - (?:New|Shell))/, 'CommercialConstruction', 'New'],
  [/\bAdditions?\b/, 'BuildingAddition', 'Addition'],
  [/^Residential Alteration|^RES - .*Remodel/, 'ResidentialConstruction', 'Alteration'],
  [/^Commercial Alteration|^COM - Interior Build Out/, 'CommercialConstruction', 'Alteration'],
  [/Repair|Reconstruction|Replace Dry Wall/, 'GeneralBuilding', 'Repair'],
  [/Shed\b|Add Deck|Concrete|Patio Slab/, 'GeneralBuilding', null],
]
// An expired or abandoned permit does not say what became of the work. A closed one does with its final inspection.
const statuses = {
  Completed: ['Closed', 'Complete', 'Final Inspection Complete'], Permitted: ['Permit Issued'],
  Cancelled: ['Withdrawn', 'Withdrawn/Rejected', 'Rejected', 'Voided'],
  Planned: ['Submitted', 'Approved', 'Approved with Conditions', 'Awaiting Plans', 'Awaiting Revisions', 'Revisions Required', 'Plan Review In Process',
    'In Review', 'Denied - More Info Required', 'Pending Permit Issuance', 'Pending Client Input', 'Pending Client Payment', 'Fees Pending'],
}

const suffixes = Object.fromEntries(('ALLEY Aly AVENUE Ave BEND Bnd BOULEVARD Blvd BRANCH Br BYPASS Byp CAUSEWAY Cswy CENTER Ctr CIRCLE Cir COMMONS Cmns ' +
  'CORNER Cor COURT Ct COVE Cv CREEK Crk CRESCENT Cres CREST Crst CROSSING Xing CURVE Curv DRIVE Dr ESTATES Ests EXPRESSWAY Expy EXTENSION Ext ' +
  'FREEWAY Fwy GATEWAY Gtwy GREEN Grn HAVEN Hvn HEIGHTS Hts HIGHWAY Hwy HOLLOW Holw ISLE Isle JUNCTION Jct LANDING Lndg LANE Ln LOOP Loop MALL Mall ' +
  'MANOR Mnr MEWS Mews OVAL Oval PARK Park PARKWAY Pkwy PASS Pass PATH Path PIKE Pike PLACE Pl PLAZA Plz POINT Pt ROAD Rd ROUTE Rte ROW Row RUN Run ' +
  'SPUR Spur SQUARE Sq STREET St TERRACE Ter TRACE Trce TRAIL Trl TURNPIKE Tpke VIEW Vw VISTA Vis WALK Walk WAY Way').match(/\S+ \S+/g).map(pair => pair.split(' ')))
const directions = { N: 'N', S: 'S', E: 'E', W: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' }

/** The site: "4416 BRUCE B DOWNS BOULEVARD", "SUITE 101" and "WESLEY CHAPEL FL 33543". A street that cannot be read stays empty. */
function address(street, unit, place) {
  const words = street.toUpperCase().replaceAll('.', '').split(' ')
  const number = /^[1-9]\d*[A-Z]?$/.test(words[0]) ? words.shift() : null
  const pre = words.length > 1 && !(words.length === 2 && suffixes[words[1]]) ? directions[words[0]] ?? null : null
  if (pre) words.shift()
  const post = words.length > 1 ? directions[words.at(-1)] ?? null : null
  if (post) words.pop()
  const suffix = words.length > 1 ? suffixes[words.at(-1)] ?? null : null
  if (suffix) words.pop()
  const name = words.join(' ')
  const good = number && /^[A-Z0-9][A-Z0-9' -]*$/.test(name) && /[A-Z]/.test(name) &&
    // The first is the lexicon's own rule.
    !/\b(?:N|E|S|W|NE|NW|SE|SW)\b|\b(?:UNKNOWN|UNASSIGNED|TBD|VACANT|ADDRESS|LOT|UNIT|APT|SUITE|BLDG|AND|NEAR|PO BOX)\b/.test(name)
  const [, city, zip, plus4] = /^([A-Z][A-Z ]*?),? FL(?: (3[34]\d{3})(?:-(\d{4}))?)?$/.exec(place.toUpperCase()) ?? []
  return {
    street_number: good ? number : null, street_pre_directional_text: good ? pre : null,
    street_name: good ? name : null, street_suffix_type: good ? suffix : null, street_post_directional_text: good ? post : null,
    unit_identifier: good ? /^(?:(?:UNIT|APT|SUITE|STE|#) ?)?([A-Z]?\d+[A-Z]?|[A-Z]|\d+-\d+)$/.exec(unit.toUpperCase())?.[1] ?? null : null,
    route_number: null, city_name: city ?? null, postal_code: zip ?? null, plus_four_postal_code: plus4 ?? null,
    county_name: 'Pasco', state_code: 'FL', country_code: 'US',
  }
}

/** What the applicant answered on the form. A storm can be named: "Hurricane Milton". */
const answers = fields => Object.fromEntries(Object.entries(fields).flatMap(([name, text]) =>
  /^(?:No|Not Applicable)$/.test(text) ? [[name, false]] : /^(?:Yes|Hurricane|Tropical Storm)\b/.test(text) ? [[name, true]] : []))

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const [permit, progress] = await Promise.all(['permit', 'progress'].map(async name => JSON.parse(await readCapture(name))))
  const requests = Object.fromEntries(input.captures.captures.map(({ name, request }) => [name, request]))
  if (requests.permit?.method !== 'GET' || requests.permit.url !== site || requests.progress?.url !== site + '/GetProcessingData' ||
      permit.number !== input.captures.request_identifier)
    return reject('INVALID_PERMIT_REQUEST')
  // Section, township, range, subdivision, block and lot
  const parcels = permit.parcels.filter(number => /^(?!00)\d\d (?!00)\d\d (?!00)\d\d [A-Z\d]{4} [A-Z\d]{5} [A-Z\d]{4}$/.test(number)).map(number => number.replaceAll(' ', '-'))
  // Attribute the written fields of an entity to the capture keys that supplied them.
  const cite = (capture, keys, entity, value, ...fields) => {
    for (const key of keys) for (const field of fields) if (value[field] != null) map(capture, [key].flat(), { entity, field })
  }
  const location = address(permit.street ?? '', permit.unit ?? '', permit.place ?? '')
  if (!parcels.length && !location.street_name) return reject('NO_PARCEL_OR_ADDRESS')

  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const { issued, finaled, closed } = progress
  const work = permit.type + ': ' + [permit.work, permit.residence, permit.group].filter(Boolean).join(', ')
  const [, kind, action] = kinds.find(([text]) => text.test(work)) ?? []
  // "Addition - Aluminum Structure with Screen Roof", "New Tank", "Alteration to Existing System"
  const [own] = [permit.work, permit.change].flatMap(answer => /^(?:Standard )?(Addition|Alteration|New)\b/.exec(answer)?.[1] ?? [])
  const status = Object.keys(statuses).find(key => statuses[key].includes(permit.status)) ?? null
  // Without a site on the page this says the county only. The lexicon demands an address.
  await writeJson('address', location)
  const improvement = {
    permit_number: permit.number,
    permit_issue_date: issued,
    // A completion before the issue date or after the closing contradicts itself.
    completion_date: status === 'Completed' && finaled && !(finaled < issued) && !(closed < finaled) ? finaled : null,
    improvement_type: kind ?? null,
    // Plans can change after the permit was issued.
    improvement_status: status === 'Planned' && issued ? 'Permitted' : permit.status === 'Closed' && !finaled ? null : status,
    improvement_action: permit.replacement === 'Yes' ? 'Replacement' : action ?? own ?? null,
    contractor_type: null,
    final_inspection_date: finaled,
    permit_close_date: closed,
    ...answers({ is_disaster_recovery: permit.storm, private_provider_inspections: permit.outsourced_inspections, private_provider_plan_review: permit.outsourced_review }),
    ...(permit.owner_builder ? { is_owner_builder: true } : {}),
  }
  await writeJson('property_improvement', improvement)
  // The type and the form's answers together name the kind of work.
  const described = ['type', 'work', 'residence', 'group'].filter(key => permit[key])
  cite('permit', ['number'], 'property_improvement', improvement, 'permit_number')
  cite('progress', ['issued'], 'property_improvement', improvement, 'permit_issue_date')
  cite('progress', ['finaled'], 'property_improvement', improvement, 'completion_date', 'final_inspection_date')
  cite('progress', ['closed'], 'property_improvement', improvement, 'permit_close_date')
  cite('permit', described, 'property_improvement', improvement, 'improvement_type')
  cite('permit', ['status'], 'property_improvement', improvement, 'improvement_status')
  if (status === 'Planned' && issued) cite('progress', ['issued'], 'property_improvement', improvement, 'improvement_status')
  cite('permit', permit.replacement === 'Yes' ? ['replacement'] : action ? described :
    [['work', 'change'].find(key => /^(?:Standard )?(Addition|Alteration|New)\b/.test(permit[key]))],
    'property_improvement', improvement, 'improvement_action')
  cite('permit', ['storm'], 'property_improvement', improvement, 'is_disaster_recovery')
  cite('permit', ['outsourced_inspections'], 'property_improvement', improvement, 'private_provider_inspections')
  cite('permit', ['outsourced_review'], 'property_improvement', improvement, 'private_provider_plan_review')
  cite('permit', ['owner_builder'], 'property_improvement', improvement, 'is_owner_builder')
  await link('property_improvement_has_address', 'property_improvement', 'address')
  for (const [i, parcel_identifier] of parcels.entries()) {
    await writeJson('parcel_' + (i + 1), { parcel_identifier })
    cite('permit', [['parcels', permit.parcels.indexOf(parcel_identifier.replaceAll('-', ' '))]], 'parcel_' + (i + 1), { parcel_identifier }, 'parcel_identifier')
    await link('parcel_has_property_improvement', 'parcel_' + (i + 1), 'property_improvement')
  }
  for (const [i, name] of permit.companies.entries()) {
    await writeJson('company_' + (i + 1), { name, sunbiz_document_number: null })
    cite('permit', [['companies', i]], 'company_' + (i + 1), { name }, 'name')
    await link('property_improvement_has_contractor', 'property_improvement', 'company_' + (i + 1))
  }
  for (const name of ['permit', 'progress']) {
    await writeJson(name + '_request', requests[name])
    await link('property_improvement_has_source_http_request', 'property_improvement', name + '_request')
    await link('source_http_request_has_source_document', name + '_request', input.capture_documents[name])
  }
}
