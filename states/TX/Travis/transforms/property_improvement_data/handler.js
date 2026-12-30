const api = 'https://data.austintexas.gov/resource/3syk-w9eu.json'
// Select only permit evidence. Applicant and contractor contact columns must
// never enter the capture. Reject any wider response or inline contact details.
const fields = [
  'project_id', 'permit_number', 'issue_date', 'tcad_id', 'permittype', 'permit_type_desc',
  'original_address1', 'original_city', 'original_state', 'original_zip', 'permit_location',
  'applieddate', 'completed_date', 'status_current', 'work_class', 'permit_class',
  'permit_class_mapped', 'certificate_of_occupancy', 'description', 'legal_description',
  'housing_units', 'number_of_floors', 'total_new_add_sqft', 'contractor_trade',
  'contractor_company_name', 'link',
]
// The source leaves the description out when it holds a telephone number or an email address.
const withoutDescription = fields.filter((name) => name !== 'description')
function safePermit(row) {
  const contact = /[^\s@]+@[^\s@]+|(?:^|\D)(?:\+?1[ .-]*)?(?:\(\d{3}\)|\d{3})[ .-]*\d{3}[ .-]*\d{4}(?!\d)|\b\d{3}[-. ]\d{4}\b|\b(?:tel|mailto):/i
  return Object.keys(row).every((key) => {
    if (!fields.includes(key)) return false
    const value = row[key]
    if (key === 'link')
      return value == null || (
        Object.keys(value).length === 1 &&
        value.url === 'https://abc.austintexas.gov/web/permit/public-search-other?t_detail=1&t_selected_folderrsn=' + row.project_id
      )
    if (value == null) return true
    if (typeof value !== 'string') return false
    // A legal description has acres and lot numbers that look like a telephone number ("212.0789 AC").
    if (key === 'legal_description') return !/[^\s@]@[^\s@]+\.[a-z]|\b(?:tel|mailto):/i.test(value)
    return ['project_id', 'tcad_id', 'permit_number'].includes(key) || !contact.test(value)
  })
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

// Words that stand where a place is not known. Such a part of the address stays empty.
const unplaced = /\b(?:UNKNOWN|UNK|UNASSIGNED|NOT ASSIGNED|NONE|TBD|UNADDRESSED|NO SITUS|N\/?A|NULL|NO ADDRESS|NOT AVAILABLE|UNAVAILABLE|UNNAMED|UNDETERMINED|PO BOX)\b/

function address(number, line, city, zip, county, unit = null) {
  // "INTERSTATE HY 35 BLDG B" is on Interstate Hy 35. "SPACE LN" is a street.
  const words = street(clean(line).replace(/(?<=\S) ?(?:#|\b(?:APT|UNIT|STE|SUITE|BLDG|BUILDING|LOT|SPACE)\b(?! [A-Z]{2,}$)).*$/, '')).split(' ')
  const suffix = 'Dr St Ln Blvd Pl Way Trl Ave Ct Ter Loop Cir Rd Pkwy Cv Path Hwy Pass Run Sq Bnd Xing'
    .split(' ')
    .find((x) => x.toUpperCase() === words.at(-1))
  if (suffix) words.pop()
  // In "S H 45" (State Highway 45) the S is no direction.
  const pre = words.length > 1 && !/^S H \d/.test(words.join(' ')) && /^(?:N|S|E|W|NE|NW|SE|SW)$/.test(words[0]) ? words.shift() : null
  // TCAD prints "E 38 ST" for East 38th Street.
  const numbered = suffix && /^\d+(?: 1\/2)?$/.test(words.join(' '))
  if (numbered && words.length === 1) words[0] += /1\d$/.test(words[0]) ? 'TH' : ({ 1: 'ST', 2: 'ND', 3: 'RD' }[words[0].at(-1)] ?? 'TH')
  const named = (numbered || /[A-Z]/.test(words.join(' '))) && !unplaced.test(clean(line))
  const town = clean(city)
  const post = /^(?!00000|99999)(\d{5})(?:-(\d{4}))?$/.exec(zip ?? '')
  return {
    street_number: /^[1-9]/.test(number ?? '') ? number : null,
    street_pre_directional_text: named ? pre : null,
    street_name: named ? words.join(' ') : null,
    street_suffix_type: (named && suffix) || null,
    street_post_directional_text: null,
    route_number: null,
    unit_identifier: /[A-Z0-9]/i.test(unit ?? '') && !/^(?:0+|UNKNOWN|NONE|NULL|NA|TBD)$/i.test(unit) ? unit : null,
    city_name: /^[A-Z][A-Z '-]*$/.test(town) && !unplaced.test(town) ? town : null,
    state_code: 'TX',
    country_code: 'US',
    postal_code: post?.[1] ?? null,
    plus_four_postal_code: post?.[2] ?? null,
    ...(county ? { county_name: county } : {}),
  }
}

function day(timestamp) {
  if (timestamp == null) return null
  if (
    typeof timestamp !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T00:00:00\.000$/.test(timestamp) ||
    !Number.isFinite(Date.parse(timestamp + 'Z')) ||
    new Date(timestamp + 'Z').toISOString() !== timestamp + 'Z'
  )
    return null
  return timestamp.slice(0, 10)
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
  const request = captures[0]?.request
  const query = request?.multiValueQueryString
  if (
    captures.length !== 1 ||
    captures[0].name !== 'permit' ||
    request?.url !== api ||
    request.method !== 'GET' ||
    Object.keys(query ?? {})
      .sort()
      .join() !== '$select,issue_date,permit_number,project_id' ||
    !Array.isArray(query.$select) ||
    query.$select.length !== 1 ||
    ![fields, withoutDescription].some((names) => query.$select[0] === names.join(','))
  )
    throw invalidSourceRecord;
  const rows = JSON.parse(await readCapture('permit'))
  const p = rows?.[0]
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !p ||
    !safePermit(p) ||
    ['project_id', 'permit_number', 'issue_date'].some(
      (k) =>
        !Array.isArray(query[k]) || query[k].length !== 1 || typeof p[k] !== 'string' || query[k][0] !== p[k]
    ) ||
    !/^[1-9]\d*$/.test(p.project_id) ||
    !/^\d{4}-\d+ [A-Z]+$/.test(p.permit_number) ||
    !p.permittype ||
    !p.permit_number.endsWith(' ' + p.permittype) ||
    typeof p.tcad_id !== 'string' ||
    !/^(?!0{10}$|9{10}$)\d{10}$/.test(p.tcad_id)
  )
    throw invalidSourceRecord;
  // Split "100 OAK DR BLDG 4 UNIT 12". Keep both qualifiers: unit numbers can repeat across buildings.
  const line = clean(p.original_address1)
  const none = (value) => (/^(?:0+|UNKNOWN|NONE|NULL|NA|TBD|-+)$/.test(value ?? '') ? undefined : value)
  const [, number = null, name = line, ...parts] =
    /^(\d+[A-Z]?(?: \d+\/\d+)?) (.+?)(?: BLDG (.+?)(?: UNIT (.+))?|\s+(?:APT |UNIT |STE |SUITE |#\s*)(.+))?$/.exec(line) ?? []
  const [bldg, bldgUnit, plain] = parts.map(none)
  // permit_location is typed by hand, sometimes behind a note, and can be misspelled or name a neighbour. The address
  // column counts. When the location names another unit, the unit is unclear and is left out.
  const words = (value) => ' ' + clean(value).replace(/[^A-Z0-9/]+|\/(?!2\b)/g, ' ')
    .replace(/\bPARKWAY\b/g, 'PKWY').replace(/\b(?:DRIVE|LANE|STREET|ROAD|COURT|AVENUE|BOULEVARD|TRAIL)\b/g, street).trim() + ' '
  const base = words([number, name].filter(Boolean).join(' '))
  const rest = words(line).slice(base.length)
  const location = words(p.permit_location || line)
  const agrees = location.includes(base) ? location.slice(location.indexOf(base) + base.length) === rest : rest && location.endsWith(' ' + rest)
  const unit = !agrees ? null : bldg ? ['BLDG ' + bldg, bldgUnit && 'UNIT ' + bldgUnit].filter(Boolean).join(' ') : bldgUnit ?? plain ?? null
  const situs = address(number, name, p.original_city || null, p.original_zip || null, 'Travis', unit)
  const issue = day(p.issue_date)
  let applied = day(p.applieddate)
  let closed = day(p.completed_date)
  // Leave out a date that contradicts the issue date.
  if (applied > issue) applied = null
  if (closed && closed < issue) closed = null

  // Record that column `key` of the permit fed the written, non-null `fields` of `entity`. A mapped field missing
  // from its output fails the transform.
  const from = (key, entity, value, ...fields) => {
    for (const field of fields) if (value[field] != null) map('permit', [0, key], { entity, field })
  }
  // Number, street, unit and building all come from the address column.
  from('original_address1', 'normalized_address', situs, 'street_number', 'street_pre_directional_text', 'street_name',
    'street_suffix_type', 'unit_identifier')
  from('original_city', 'normalized_address', situs, 'city_name')
  from('original_zip', 'normalized_address', situs, 'postal_code', 'plus_four_postal_code')
  from('tcad_id', 'parcel', { parcel_identifier: p.tcad_id }, 'parcel_identifier')
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const ref = 'source_http_request_permit'
  await writeJson(ref, request)
  await link('source_http_request_has_source_document', ref, input.capture_documents.permit)
  async function emit(type, value) {
    await writeJson(type, value)
    await link(type + '_has_source_http_request', type, ref)
  }

  await emit('normalized_address', situs)
  // Austin publishes the Travis geographic ID, distinct from TCAD's numeric PID.
  await emit('parcel', { parcel_identifier: p.tcad_id })
  const property = {
    parcel_identifier: p.tcad_id,
    property_type: !unit ? 'LandParcel' : bldg && !bldgUnit ? 'Building' : 'Unit',
    property_legal_description_text: p.legal_description || null,
    subdivision: legalLot(p.legal_description).subdivision,
  }
  if (['Residential', 'Commercial'].includes(p.permit_class_mapped))
    property.property_usage_type = p.permit_class_mapped
  const home =
    p.permittype === 'BP' &&
    p.work_class === 'New' &&
    p.status_current === 'Final' &&
    p.permit_class_mapped === 'Residential' &&
    p.certificate_of_occupancy === 'Yes' &&
    /Single Family Houses|single.family (?:residence|home)/i.test([p.permit_class, p.description].join(' '))
  if (home && Number(p.housing_units) > 0) property.number_of_units = Number(p.housing_units)
  from('tcad_id', 'property', property, 'parcel_identifier')
  if (property.property_type !== 'LandParcel') from('original_address1', 'property', property, 'property_type')
  from('legal_description', 'property', property, 'property_legal_description_text', 'subdivision')
  from('permit_class_mapped', 'property', property, 'property_usage_type')
  from('housing_units', 'property', property, 'number_of_units')
  await emit('property', property)

  let type = { EP: 'Electrical', PP: 'Plumbing', MP: 'MechanicalHVAC', DS: 'DrivewayPermit' }[p.permittype]
  const description = p.description || ''
  let action =
    {
      New: 'New',
      'Addition and Remodel': 'Addition',
      Addition: 'Addition',
      Demolition: 'Remove',
      'Change Out': 'Replacement',
      Remodel: 'Alteration',
      Repair: 'Repair',
    }[p.work_class] ?? null
  if (p.permittype === 'BP') {
    type =
      p.work_class === 'Demolition'
        ? 'Demolition'
        : action === 'Addition'
          ? 'BuildingAddition'
          : p.work_class === 'New' && p.permit_class_mapped === 'Residential'
            ? 'ResidentialConstruction'
            : 'GeneralBuilding'
    if (p.work_class === 'New' && p.permit_class_mapped === 'Commercial') type = 'CommercialConstruction'
    if (/^replace windows/i.test(description)) {
      type = 'ExteriorOpeningsAndFinishes'
      action = 'Replacement'
    }
    if (/^repair\b/i.test(description)) action = 'Repair'
  }
  if (p.work_class === 'Irrigation') type = 'LandscapeIrrigation'
  if (/install new solar/i.test(description)) type = 'Solar'
  const trade = p.contractor_trade
  const status = { Final: 'Completed', Active: 'Permitted', Cancelled: 'Cancelled', Withdrawn: 'Cancelled' }[
    p.status_current
  ]
  const improvement = {
    permit_number: p.permit_number,
    application_received_date: applied,
    permit_issue_date: issue,
    improvement_type: type ?? null,
    improvement_action: action,
    improvement_status: status ?? null,
    permit_close_date: closed,
    completion_date: null,
    contractor_type:
      trade === 'General Contractor'
        ? 'GeneralContractor'
        : /^(Plumbing|Mechanical|Electrical) Contractor$/.test(trade)
          ? 'Specialist'
          : null,
  }
  // completed_date denotes permit closure. statusdate can also change on expiry updates.
  const key = 'property_improvement'
  from('permit_number', key, improvement, 'permit_number')
  from('applieddate', key, improvement, 'application_received_date')
  from('issue_date', key, improvement, 'permit_issue_date')
  // The columns that decided the improvement type and action.
  const typeKeys = {
    Solar: ['description'], LandscapeIrrigation: ['work_class'], ExteriorOpeningsAndFinishes: ['permittype', 'description'],
    ResidentialConstruction: ['permittype', 'work_class', 'permit_class_mapped'],
    CommercialConstruction: ['permittype', 'work_class', 'permit_class_mapped'],
    Demolition: ['permittype', 'work_class'], BuildingAddition: ['permittype', 'work_class'], GeneralBuilding: ['permittype', 'work_class'],
  }[improvement.improvement_type] ?? ['permittype']
  for (const column of typeKeys) from(column, key, improvement, 'improvement_type')
  const described = p.permittype === 'BP' && /^(?:replace windows|repair\b)/i.test(description)
  from(described ? 'description' : 'work_class', key, improvement, 'improvement_action')
  from('status_current', key, improvement, 'improvement_status')
  from('completed_date', key, improvement, 'permit_close_date')
  from('contractor_trade', key, improvement, 'contractor_type')
  await emit(key, improvement)
  await link('property_has_property_improvement', 'property', key)
  await link('parcel_has_property_improvement', 'parcel', key)
  await link('property_improvement_has_address', key, 'normalized_address')
  if (p.link?.url) {
    await emit('file', {
      name: [p.permit_number, p.permit_type_desc].filter(Boolean).join(' '),
      original_url: p.link.url,
    })
    await link('property_improvement_has_file', key, 'file')
  }
  const company = p.contractor_company_name?.replace(/\s*(?:\(DO NOT USE\)|\(MAIN\)|\*MAIN\*)$/i, '').trim()
  if (company && !/^(?:N\/?A|UNKNOWN|NONE|OWNER|HOMEOWNER|SELF)$/i.test(company)) {
    from('contractor_company_name', 'company', { name: company }, 'name')
    await emit('company', { name: company, sunbiz_document_number: null })
    await link('property_improvement_has_contractor', key, 'company')
  }

  // Footage for a remodel or trade permit need not describe the whole building.
  if (home) {
    const structure = {
      architectural_style_type: null,
      attachment_type: null,
      exterior_wall_material_primary: null,
      exterior_wall_material_secondary: null,
      exterior_wall_condition: null,
      exterior_wall_insulation_type: null,
      flooring_material_primary: null,
      flooring_material_secondary: null,
      subfloor_material: null,
      flooring_condition: null,
      interior_wall_structure_material: null,
      interior_wall_surface_material_primary: null,
      interior_wall_surface_material_secondary: null,
      interior_wall_finish_primary: null,
      interior_wall_finish_secondary: null,
      interior_wall_condition: null,
      roof_covering_material: null,
      roof_underlayment_type: null,
      roof_structure_material: null,
      roof_design_type: null,
      roof_condition: null,
      roof_age_years: null,
      gutters_material: null,
      gutters_condition: null,
      roof_material_type: null,
      foundation_type: null,
      foundation_material: null,
      foundation_waterproofing: null,
      foundation_condition: null,
      ceiling_structure_material: null,
      ceiling_surface_material: null,
      ceiling_insulation_type: null,
      ceiling_height_average: null,
      ceiling_condition: null,
      exterior_door_material: null,
      interior_door_material: null,
      window_frame_material: null,
      window_glazing_type: null,
      window_operation_type: null,
      window_screen_material: null,
      primary_framing_material: null,
      secondary_framing_material: null,
      structural_damage_indicators: null,
      number_of_stories: Number(p.number_of_floors) > 0 ? Number(p.number_of_floors) : null,
    }
    from('number_of_floors', 'structure', structure, 'number_of_stories')
    // Cite the permit for the structure and the layout only when they hold a value read from it.
    if (structure.number_of_stories != null) await emit('structure', structure)
    else await writeJson('structure', structure)
    const layout = {
      flooring_material_type: null,
      has_windows: null,
      window_design_type: null,
      window_material_type: null,
      window_treatment_type: null,
      furnished: null,
      paint_condition: null,
      flooring_wear: null,
      clutter_level: null,
      visible_damage: null,
      countertop_material: null,
      cabinet_style: null,
      fixture_finish_quality: null,
      design_style: null,
      natural_light_quality: null,
      decor_elements: null,
      pool_type: null,
      pool_equipment: null,
      spa_type: null,
      safety_features: null,
      view_type: null,
      lighting_features: null,
      condition_issues: null,
      pool_condition: null,
      pool_surface_type: null,
      pool_water_quality: null,
      space_type: 'Building',
      space_type_index: '1',
      is_finished: true,
      is_exterior: false,
      size_square_feet: Number(p.total_new_add_sqft) > 0 ? Number(p.total_new_add_sqft) : null,
    }
    from('total_new_add_sqft', 'layout', layout, 'size_square_feet')
    if (layout.size_square_feet != null) await emit('layout', layout)
    else await writeJson('layout', layout)
    await link('property_improvement_has_structure', key, 'structure')
    await link('property_improvement_has_layout', key, 'layout')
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
