const norm = (s) =>
  String(s ?? '')
    .trim()
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
const suffix = {
  AV: 'Ave',
  AVE: 'Ave',
  AVENUE: 'Ave',
  DR: 'Dr',
  DRIVE: 'Dr',
  RD: 'Rd',
  ROAD: 'Rd',
  PKWY: 'Pkwy',
  PARKWAY: 'Pkwy',
  CIR: 'Cir',
  CIRCLE: 'Cir',
  CT: 'Ct',
  COURT: 'Ct',
  LN: 'Ln',
  LANE: 'Ln',
  HWY: 'Hwy',
  HIGHWAY: 'Hwy',
  ST: 'St',
  STREET: 'St',
  TRL: 'Trl',
  TRAIL: 'Trl',
  PL: 'Pl',
  PLACE: 'Pl',
  BLVD: 'Blvd',
  BOULEVARD: 'Blvd',
  WAY: 'Way',
  TER: 'Ter',
  RUN: 'Run',
  LOOP: 'Loop',
  XING: 'Xing',
  CROSSING: 'Xing',
  TR: 'Trl',
  TRC: 'Trce',
  TRCE: 'Trce',
  RDG: 'Rdg',
  PT: 'Pt',
  WALK: 'Walk',
  GLN: 'Gln',
  HTS: 'Hts',
  ROW: 'Row',
  HL: 'Hl',
  PASS: 'Pass',
  PATH: 'Path',
  CV: 'Cv',
  LNDG: 'Lndg',
  BND: 'Bnd',
  BYP: 'Byp',
  BLF: 'Blf',
  HOLW: 'Holw',
  PLZ: 'Plz',
  KNL: 'Knl',
  SQ: 'Sq',
  CRST: 'Crst',
  HVN: 'Hvn',
  ALY: 'Aly',
  ALLEY: 'Aly',
  FRD: 'Frd',
  FRST: 'Frst',
  CRK: 'Crk',
  MDW: 'Mdw',
  EXT: 'Ext',
  COVE: 'Cv',
  POINT: 'Pt',
  TRACE: 'Trce',
  TERRACE: 'Ter',
  RIDGE: 'Rdg',
  LANDING: 'Lndg',
  EXTENSION: 'Ext',
}
// Vacant land often has a street but no house number, and some streets have no
// suffix ("3 INTREPID", "2404 HIGHWAY 160 W"). Absent parts stay null.
function siteAddress(raw) {
  const line = norm(raw).replace(/ ,/g, ',').replace(/,$/, '')
  const unit = line.match(
    /(?:,? (?:APT|UNIT|STE|SUITE)(?![A-Z])|,? ?#) *([A-Z0-9-]+(?: [A-Z0-9-]+)?)$/,
  )
  const parts = (unit ? line.slice(0, unit.index) : line)
    .replace(/^(\d+) ?1\/2 /, '$1½ ')
    .split(' ')
  const street_number = /^[1-9]\d{0,6}[A-Z½]?$/.test(parts[0])
    ? parts.shift().replace('½', ' 1/2')
    : null
  const dir = (s) =>
    ({ NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' })[s] ||
    (/^(?:N|S|E|W|NE|NW|SE|SW)$/.test(s) ? s : null)
  let street_post_directional_text = parts.length > 1 ? dir(parts.at(-1)) : null
  // "VILLAGE WEST" is a name: a spelled direction needs a suffix or a route before it.
  if (
    parts.at(-1)?.length > 2 &&
    !suffix[parts.at(-2)] &&
    !/^\d+$/.test(parts.at(-2))
  )
    street_post_directional_text = null
  if (street_post_directional_text) parts.pop()
  const street_suffix_type =
    (parts.length > 1 && suffix[parts.at(-1)]) || null
  if (street_suffix_type) parts.pop()
  const street_pre_directional_text = parts.length > 1 ? dir(parts[0]) : null
  if (street_pre_directional_text) parts.shift()
  const street_name = parts.join(' ')
  if (
    parts
      .slice(0, -1)
      .some(
        (word, i) =>
          suffix[word] && !/^H(?:IGH)?WA?Y$/.test(word) && /^\d/.test(parts[i + 1]),
      )
  )
    throw Error('Multiple numbered streets')
  if (
    !/^[A-Z0-9'-]+(?: [A-Z0-9'-]+)*$/.test(street_name) ||
    !/[A-Z]{2}/.test(street_name) ||
    /^(?:N|S|E|W)\b|\b(?:N|S|E|W)$|\b(?:NE|NW|SE|SW)\b/.test(street_name) ||
    // Without a house number a leading digit must be a numbered street.
    (!street_number && /^\d+(?!\d*(?:ST|ND|RD|TH)\b)/.test(street_name)) ||
    /\b(?:UNKNOWN|UNK|NONE|NULL|VACANT|NOT AVAILABLE|UNDETERMINED|TBA|UNASSIGNED|UNNAMED|TBD|UNAVAILABLE|NOT ASSIGNED|NO ADDRESS|LOT|TRACT|BOX \d+|UNIT|APT|MULTIPLE)\b/.test(
      street_name,
    ) ||
    /^(?:UNKNOWN|NONE|NULL|TBD)$/.test(unit?.[1])
  )
    throw invalidSourceRecord;
  return {
    country_code: 'US',
    state_code: 'SC',
    county_name: 'York',
    city_name: null,
    postal_code: null,
    plus_four_postal_code: null,
    street_number,
    street_name,
    street_pre_directional_text,
    street_post_directional_text,
    street_suffix_type,
    unit_identifier: unit?.[1] || null,
    route_number: null,
  }
}
// Words that no person's name has here. A missing person is better than a false one.
const notPerson =
  /\b(?:AND|OR|AS|OF|THE|TRUST|TRUSTEES?|ESTATE|ET ?AL|COUNTY|CITY|TOWN|STATES?|AUTHORITY|DEPARTMENT|DEPT|DIVISION|DISTRICT|COMMISSION|BOARD|SCHOOLS?|HOUSING|WATER|FEDERAL|NATIONAL|INTERNATIONAL|ASSOC|ASSN|ASSOCIATION|MORTGAGE|MTG|SAVINGS|LOAN|CREDIT|FUND|CORPORATION|CORP|COMPANY|[A-Z]*BANK|FSB|LEAS(?:E|ING)|HOMES|HOMEOWNERS|COMMUNITY|PROPERT(?:Y|IES)|REALTY|INVEST(?:MENTS?|ORS)|HOLDINGS|PARTNERS(?:HIP)?|LP|LLP|GP|GROUP|VENTURES?|ENTERPRISES|DEVELOP(?:MENT|ERS)|BUILDERS|CONSTRUCTION|SERVICES?|SOLUTIONS|CHURCH|TEMPLE|BAPTIST|METHODIST|PRESBYTERIAN|MINISTRIES|ARMY|CLUB|LODGE|CEMETERY|FOUNDATION|UNIVERSITY|COLLEGE|HOSPITAL|CO|HOA|TOWNHOUSES|TOWNHOMES|CONDOMINIUMS?|HEALTH|ALLIANCE|COMMUNICATIONS|CHIROPRACTIC|NATION)\b/i

// The legal description can print the unit of the address in the form of the plan.
function samePlanUnit({ street_number, unit_identifier }, legal) {
  const plain = (s) => s.replace(/[ -]/g, '')
  const site = plain(unit_identifier)
  const [, unit, letter = ''] = legal.match(/^UNIT #?([A-Z0-9-]+)(?: ([A-Z])\b)?/)
  const building = legal.match(/\bBLDG ([A-Z0-9]+)\b/)?.[1] ?? ''
  return (
    // "30 B" is UNIT 30-B or 30 B, "G 202" is UNIT 202 BLDG G and "C" at 1969 is UNIT 1969C.
    [plain(unit), plain(unit) + letter, building + plain(unit)].includes(site) ||
    street_number + site === plain(unit) ||
    // Unit 404 is UNIT 404-D1: the plan adds a type to the door number.
    (/^\d{3,}$/.test(site) && unit.startsWith(site + '-')) ||
    // Door C of a building is its third unit: UNIT H-3, UNIT 3 or 4130-3.
    (/^[A-Z]$/.test(site) &&
      Number(unit.match(/^(?:[A-Z]-?)?(\d{1,2})$/)?.[1]) === site.charCodeAt(0) - 64)
  )
}

function one(list, label) {
  if (list.length !== 1) throw Error('Expected one ' + label)
  return list[0]
}
async function mapPreparedRecord({
  input,
  map,
  readCapture,
  writeJson,
  writeRelationship,
}) {
  const captures = input.captures.captures
  const requests = {}
  const link = (type, from, to) =>
    writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  for (const { name, request } of captures) {
    requests[name] = request
    const key = 'source_http_request_' + name
    await writeJson(key, request)
    await link(
      'source_http_request_has_source_document',
      key,
      input.capture_documents[name],
    )
  }
  async function emit(type, key, value, source) {
    await writeJson(key, value)
    await link(
      type + '_has_source_http_request',
      key,
      'source_http_request_' + source,
    )
  }
  // Remember which capture and feature each attribute row came from.
  const origin = new Map()
  async function features(name) {
    const data = JSON.parse(await readCapture(name))
    if (data.error || data.exceededTransferLimit || !data.features)
      throw invalidSourceRecord;
    data.features.forEach((f, i) => origin.set(f.attributes, [name, i]))
    return data.features
  }
  // Record that attribute `key` of `row` fed each written field of `entity`.
  // Call it only for written fields: a mapped field missing from its output fails the transform.
  function from(row, key, entity, cls, ...fields) {
    const [name, i] = origin.get(row)
    const selector = key === 'rings' ? ['features', i, 'geometry', 'rings'] : ['features', i, 'attributes', key]
    for (const field of fields) map(name, selector, { entity, field, class: cls })
  }
  // Map the address text `key` of `row` to the address parts it supplied.
  function fromAddress(row, key, entity, address, parts) {
    for (const field of parts) if (address[field] != null) from(row, key, entity, 'normalized_address', field)
  }
  const streetParts = ['street_number', 'street_name', 'street_pre_directional_text',
    'street_post_directional_text', 'street_suffix_type']
  const where = requests.parcels.multiValueQueryString.where[0]
  const direct = /^TAXMAPID='(\d{10})'$/.exec(where)
  const id = direct ? direct[1] : input.parcel?.parcel_identifier
  function verifyPage(table, field, account) {
    const request = requests[table.toLowerCase()]
    const q = request.multiValueQueryString
    const layer = table === 'Parcels' ? table : 'Patriot_YCGIS_' + table
    if (request.method !== 'GET' || request.url !==
        'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/' + layer + '/FeatureServer/0/query' ||
        q.orderByFields?.[0] !== field + ' ASC,OBJECTID ASC' ||
        q.where?.length !== 1 || q.outFields?.[0] !== '*')
      throw invalidSourceRecord
    const [filter, lower, ...extra] = q.where[0].split(' AND ')
    if (extra.length || (lower !== undefined && (!lower.startsWith(field + ' >= ') ||
        !/^[1-9]\d*$/.test(lower.slice(field.length + 4)) || Number(lower.slice(field.length + 4)) > account)))
      throw invalidSourceRecord
    if (!where.startsWith('TAXMAPID IN (')) {
      if (filter !== field + ' > 0') throw invalidSourceRecord
    } else if (table === 'Parcels') {
      if (!/^TAXMAPID IN \('\d{10}'(?:,'\d{10}'){0,49}\)$/.test(filter) || !filter.includes("'" + id + "'"))
        throw invalidSourceRecord
    } else if (!filter.startsWith(field + ' IN (') ||
        !/^\d+(?:,\d+){0,49}\)$/.test(filter.slice(field.length + 5)) ||
        !filter.slice(field.length + 5, -1).split(',').includes(String(account)))
      throw invalidSourceRecord
  }
  if (!direct && (typeof id !== 'string' || !/^(?!0+$)\d{10}$/.test(id))) throw invalidSourceRecord
  if (
    !id ||
    [input.captures.request_identifier, input.parcel?.parcel_identifier].some(
      (v) => v != null && v !== id,
    )
  )
    throw invalidSourceRecord;

  const parcel = one(await features('parcels'), 'parcel')
  const p = parcel.attributes
  if (
    p.ParcelID !== id ||
    p.TAXMAPID !== id ||
    !Number.isSafeInteger(p.AprAccNum) ||
    p.AprAccNum <= 0
  )
    throw invalidSourceRecord;
  if (!direct) verifyPage('Parcels', 'AprAccNum', p.AprAccNum)
  const a = siteAddress(p.PropertyAddress)
  const legalUnit = norm(p.LegalDescription).match(
    /^UNIT #?([A-Z0-9-]+)\b/,
  )?.[1]
  if (legalUnit && a.unit_identifier && !samePlanUnit(a, norm(p.LegalDescription)))
    throw Error('Conflicting parcel unit')
  fromAddress(p, 'PropertyAddress', 'normalized_address', a, [...streetParts, 'unit_identifier'])
  if (legalUnit && !a.unit_identifier) from(p, 'LegalDescription', 'normalized_address', 'normalized_address', 'unit_identifier')
  const unitFrom = a.unit_identifier ? 'PropertyAddress' : legalUnit ? 'LegalDescription' : null
  if (legalUnit) a.unit_identifier ??= legalUnit
  if (
    /^RESIDENTIAL/.test(p.LandUseDesc) &&
    /^(?:MULTIPLE|VARIOUS)\b/.test(norm(p.LegalDescription))
  )
    throw Error('Multiple sites')
  await emit('normalized_address', 'normalized_address', a, 'parcels')
  const rows = {}
  for (const table of [
    'PropMain',
    'Ownership',
    'Land',
    'Buildings',
    'BuildingSketchArea',
    'Sfyi',
    'DeedHistory',
  ]) {
    const key = table.toLowerCase()
    if (direct) {
      if (requests[key].multiValueQueryString.where[0] !== 'PropertyID=' + p.AprAccNum)
        throw invalidSourceRecord
    } else {
      const field = table === 'DeedHistory' ? 'propertyid' :
        table === 'BuildingSketchArea' ? 'Propertyid' : 'PropertyID'
      verifyPage(table, field, p.AprAccNum)
    }
    rows[table] = (await features(key)).map((f) => f.attributes)
    if (
      rows[table].some(
        (r) => (r.PropertyID ?? r.propertyid ?? r.Propertyid) !== p.AprAccNum,
      )
    )
      throw invalidSourceRecord;
  }
  const apartments = /APARTMENT/i.test(p.BldgTypeDesc)
  const nursing = /CONVALESCENT/i.test(p.BldgTypeDesc)
  const property = {
    parcel_identifier: id,
    property_legal_description_text: p.LegalDescription?.trim() || null,
    property_type: 'LandParcel',
  }
  // BldgTypeDesc names condo units and manufactured homes; all else is land.
  // A Unit needs a unit identifier, so a condo without one stays LandParcel.
  if (/CONDO/.test(p.BldgTypeDesc) && unitFrom) property.property_type = 'Unit'
  if (/^(?:Attached )?Manufactured Home$/.test(p.BldgTypeDesc))
    property.property_type = 'ManufacturedHome'
  if (p.BldgTypeDesc?.trim()) from(p, 'BldgTypeDesc', 'property', 'property', 'property_type')
  if (property.property_type === 'Unit') from(p, unitFrom, 'property', 'property', 'property_type')
  from(p, 'TAXMAPID', 'property', 'property', 'parcel_identifier')
  if (property.property_legal_description_text)
    from(p, 'LegalDescription', 'property', 'property', 'property_legal_description_text')
  let usage = null
  if (p.BldgTypeDesc === 'Residential') {
    property.property_usage_type = 'Residential'
    usage = 'BldgTypeDesc'
  }
  if (nursing) {
    property.property_usage_type = 'SanitariumConvalescentHome'
    usage = 'BldgTypeDesc'
  } else if (apartments || /^RESIDENTIAL/.test(p.LandUseDesc)) {
    property.property_usage_type = 'Residential'
    usage = apartments ? 'BldgTypeDesc' : 'LandUseDesc'
  } else if (/^COMMERCIAL/.test(p.LandUseDesc)) {
    property.property_usage_type = 'Commercial'
    usage = 'LandUseDesc'
  }
  if (usage) from(p, usage, 'property', 'property', 'property_usage_type')
  if (p.ImprovedStatus === 'Improved') {
    property.build_status = 'Improved'
    from(p, 'ImprovedStatus', 'property', 'property', 'build_status')
  }
  if (p.YearBuilt > 1000) {
    property.property_structure_built_year = p.YearBuilt
    from(p, 'YearBuilt', 'property', 'property', 'property_structure_built_year')
  }
  if (p.subdivision?.trim()) {
    property.subdivision = p.subdivision.trim()
    from(p, 'subdivision', 'property', 'property', 'subdivision')
  }
  const units = Number(p.Complex?.match(/\b(\d+)\s+(?:TOTAL\s+)?UNITS\b/i)?.[1])
  let unitRows = []
  if (apartments && units && !/\bWITH\b/i.test(p.Complex)) {
    property.number_of_units = units
    unitRows = [[p, 'Complex']]
    if (units > 10) {
      property.structure_form = 'MultiFamilyMoreThan10'
      from(p, 'Complex', 'property', 'property', 'structure_form')
    }
  }
  if (
    rows.Buildings.length &&
    rows.Buildings.every(
      (b) => Number.isInteger(b.ResidentialUnits) && b.ResidentialUnits > 0,
    )
  ) {
    property.number_of_units = rows.Buildings.reduce(
      (s, b) => s + b.ResidentialUnits,
      0,
    )
    unitRows = rows.Buildings.map((b) => [b, 'ResidentialUnits'])
  }
  for (const [row, key] of unitRows) from(row, key, 'property', 'property', 'number_of_units')
  await emit('property', 'property', property, 'parcels')
  await link('property_has_address', 'property', 'normalized_address')

  const lot =
    p.LotNumber?.trim() ||
    p.LegalDescription?.match(/^LOT +(\d+)\b/i)?.[1] ||
    null
  const location = {
    lot,
    block: null,
    township: null,
    range: null,
    section: null,
    latitude: null,
    longitude: null,
  }
  // The group requires a location. Cite the parcel only when the location holds a value read from it.
  if (lot) {
    from(p, p.LotNumber?.trim() ? 'LotNumber' : 'LegalDescription', 'location', 'location', 'lot')
    await emit('location', 'location', location, 'parcels')
  } else await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  const history = rows.DeedHistory.sort(
    (a, b) => b.SaleDate - a.SaleDate || b.OBJECTID - a.OBJECTID,
  )
  if (
    p.TransferBook &&
    p.TransferPage &&
    !history.some(
      (r) =>
        r.Book === p.TransferBook &&
        r.Page === p.TransferPage &&
        (!p.DateSold || r.SaleDate === p.DateSold) &&
        (p.SalePrice == null || p.SalePrice === r.SalePrice),
    )
  )
    throw Error('Conflicting parcel transfer')
  // Without any transfer the parcel must name none either.
  if (!history.length && (p.TransferBook || p.TransferPage || p.DateSold || p.SalePrice))
    throw Error('Conflicting parcel transfer')
  if (new Set(history.map((r) => r.OBJECTID)).size !== history.length)
    throw Error('Repeated York deed row')
  const primary =
    history.find(
      (r) => r.Book === p.TransferBook && r.Page === p.TransferPage,
    ) || history[0]
  for (const [i, r] of history.entries()) {
    if (!Number.isFinite(r.SaleDate)) throw Error('Undated transfer')
    const key = r === primary ? 'sales_history' : 'sales_history_' + (i + 1)
    const sale = {
      ownership_transfer_date: new Date(r.SaleDate).toISOString().slice(0, 10),
    }
    from(r, 'SaleDate', key, 'sales_history', 'ownership_transfer_date')
    if (Number.isFinite(r.SalePrice) && r.SalePrice >= 0) {
      sale.purchase_price_amount = r.SalePrice
      from(r, 'SalePrice', key, 'sales_history', 'purchase_price_amount')
    }
    await emit('sales_history', key, sale, 'deedhistory')
    await link('property_has_sales_history', 'property', key)
    if (r.Book && r.Page) {
      const deed = 'deed_' + (i + 1)
      from(r, 'Book', deed, 'deed', 'book')
      from(r, 'Page', deed, 'deed', 'page')
      await emit('deed', deed, { book: r.Book, page: r.Page }, 'deedhistory')
      await link('sales_history_has_deed', key, deed)
    }
    for (const [role, value, column] of [
      ['grantor', r.Grantors, 'Grantors'],
      ['grantee', r.Grantees, 'Grantees'],
    ]) {
      const name = value?.trim()
      if (!name || /[;&]/.test(name)) continue
      // Party links are undirected as to buyer/seller. Do not turn a
      // historical party into a present owner.
      const organization =
        /\b(?:LLC|INC|CORP|CO|LIMITED|PTNRSHIP|ENTERPRISES|PROPERTIES|CENTER|(?<!LIFE )ESTATE|COMPANY|REALTY|PARTNERSHIP|APARTMENTS|BUILDERS AND DEVELOPERS|BANK|LTD|ASSOCIATES)\b/.test(
          name,
        ) ||
        [p.Owner1, p.Owner2, p.Owner3].some(
          (owner) =>
            owner &&
            name.length >= 20 &&
            owner.startsWith(name) &&
            /\b(LLC|INC|CORP)\b/.test(owner),
        )
      const person =
        name.match(/^([A-Z]+) +([A-Z]+) +([A-Z])(?: (II|III|IV))?$/) ||
        (p.Owner1 === name || p.Owner2 === name
          ? name.match(/^([A-Z]+) ([A-Z]+)(?: ([A-Z]+))?$/)
          : null)
      if (!organization && (!person || notPerson.test(name))) continue
      const type = organization ? 'company' : 'person'
      const party = type + '_' + role + '_' + (i + 1)
      const title = (s) => s[0] + s.slice(1).toLowerCase()
      if (organization) from(r, column, party, type, 'name')
      else
        from(r, column, party, type, 'last_name', 'first_name',
          ...(person[3] ? ['middle_name'] : []), ...(person[4] ? ['suffix_name'] : []))
      await emit(
        type,
        party,
        organization
          ? { name, sunbiz_document_number: null }
          : {
              birth_date: null,
              prefix_name: null,
              suffix_name: person[4] || null,
              us_citizenship_status: null,
              veteran_status: null,
              last_name: title(person[1]),
              first_name: title(person[2]),
              middle_name: person[3] ? title(person[3]) : null,
            },
        'deedhistory',
      )
      await link('sales_history_has_' + type, key, party)
    }
  }
  await link(
    'property_has_source_http_request',
    'property',
    'source_http_request_buildings',
  )
  const buildings = rows.Buildings.sort(
    (a, b) => a.BuildingSequence - b.BuildingSequence,
  )
  if (
    buildings.length !== (p.BuildingCount ?? 0) ||
    new Set(buildings.map((b) => b.BuildingID)).size !== buildings.length
  )
    throw Error('Incomplete building inventory')
  const paving = rows.Sfyi.filter(
    (s) =>
      /PAVING/i.test(s.SfyiDescription) && s.UomDescription === 'Square Feet',
  )
  const pools = rows.Sfyi.filter((s) =>
    /POOL/i.test(s.SfyiDescription + ' ' + s.ManualDescription),
  )
  const structures = new Map()
  let index = 0
  async function layout(type, b, area, finished, exterior, source, extra = {}) {
    const key = 'layout_' + ++index
    const fields = {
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
      space_type: type,
      space_type_index: String(index),
      size_square_feet: area,
      is_finished: finished,
      is_exterior: exterior,
      ...extra,
    }
    if (b) {
      fields.building_number = b.BuildingSequence
      from(b, 'BuildingSequence', key, 'layout', 'building_number')
    }
    if (b?.YearBuilt >= 1000) {
      fields.built_year = b.YearBuilt
      from(b, 'YearBuilt', key, 'layout', 'built_year')
    }
    await emit('layout', key, fields, source)
    if (source === 'buildingsketcharea')
      await link(
        'layout_has_source_http_request',
        key,
        'source_http_request_buildings',
      )
    await link('property_has_layout', 'property', key)
    return key
  }
  for (const b of buildings) {
    if (!(b.grossarea > 0)) continue
    const sketch = rows.BuildingSketchArea.filter(
      (s) => s.BuildingID === b.BuildingID,
    )
    const base = sketch.find((s) => s.SubAreaDescription === 'Commercial Area')
    const extra = {}
    const areaFields = []
    if (b.PercentAirConditioned === 100 && b.finishedarea > 0) {
      extra.area_under_air_sq_ft = b.finishedarea
      areaFields.push(['PercentAirConditioned', 'area_under_air_sq_ft'])
    }
    if (b.PercentHeated === 100 && b.finishedarea > 0) {
      extra.heated_area_sq_ft = b.finishedarea
      areaFields.push(['PercentHeated', 'heated_area_sq_ft'])
    }
    if (b.BuildingTypeDescription === 'Residential' && b.finishedarea > 0) {
      extra.livable_area_sq_ft = b.finishedarea
      areaFields.push(['BuildingTypeDescription', 'livable_area_sq_ft'])
    }
    const key = await layout(
      'Building',
      b,
      b.grossarea,
      b.finishedarea > 0,
      false,
      'buildings',
      extra,
    )
    // A building row with gross area is what makes this layout an interior Building.
    from(b, 'grossarea', key, 'layout', 'size_square_feet', 'space_type', 'is_exterior')
    from(b, 'finishedarea', key, 'layout', 'is_finished')
    for (const [flag, field] of areaFields) {
      from(b, 'finishedarea', key, 'layout', field)
      from(b, flag, key, 'layout', field)
    }
    const frame = {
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
      number_of_buildings: buildings.length,
    }

    // Source attributes of each structure field, as [row, attribute] pairs.
    const frameFrom = { number_of_buildings: [[p, 'BuildingCount']] }
    for (const [name, k] of [
      ['1 FLOOR LIVING', 'finished_base_area'],
      ['2ND FLOOR LIVING', 'finished_upper_story_area'],
      ['Basement finished', 'finished_basement_area'],
    ]) {
      const areas = sketch.filter((s) => s.SubAreaDescription === name)
      if (areas.length) {
        frame[k] = areas.reduce((n, r) => n + r.FinishedArea, 0)
        frameFrom[k] = areas.map((r) => [r, 'FinishedArea'])
      }
    }
    const stories = Number(b.StoryHeight)
    // Exclude inconsistent story counts when the finished footprint
    // and finished area show a different integer number of levels.
    if (
      stories > 0 &&
      !(stories === 1 && frame.finished_upper_story_area > 0) &&
      (!base?.Area ||
        base.FinishedArea <= base.Area ||
        base.FinishedArea / base.Area === stories)
    ) {
      frame.number_of_stories = stories
      frameFrom.number_of_stories = [[b, 'StoryHeight']]
    }
    if (
      base?.Area > 0 &&
      base.FinishedArea >= base.Area &&
      base.FinishedArea === b.finishedarea
    ) {
      frame.finished_base_area = base.Area
      frameFrom.finished_base_area = [[base, 'Area']]
      if (base.FinishedArea > base.Area) {
        frame.finished_upper_story_area = base.FinishedArea - base.Area
        frameFrom.finished_upper_story_area = [[base, 'FinishedArea'], [base, 'Area']]
      }
    }
    if (b.ExteriorWallDescription === 'BRICK') {
      frame.exterior_wall_material_primary = 'Brick'
      frameFrom.exterior_wall_material_primary = [[b, 'ExteriorWallDescription']]
    }
    const signature = JSON.stringify(frame)
    if (!structures.has(signature)) {
      const node = 'structure_' + (structures.size + 1)
      structures.set(signature, node)
      for (const [field, sources] of Object.entries(frameFrom))
        for (const [row, attr] of sources) from(row, attr, node, 'structure', field)
      await emit('structure', node, frame, 'buildings')
      if (sketch.length)
        await link(
          'structure_has_source_http_request',
          node,
          'source_http_request_buildingsketcharea',
        )
    }
    await link('layout_has_structure', key, structures.get(signature))
    if (b === buildings[0])
      await link(
        'property_has_structure',
        'property',
        structures.get(signature),
      )
    for (const [field, type] of [
      ['Baths', 'Full Bathroom'],
      ['HalfBaths', 'Half Bathroom / Powder Room'],
      ['ThreeQuarterBaths', 'Three-Quarter Bathroom'],
    ]) {
      if (Number.isInteger(b[field]) && b[field] > 0)
        for (let n = 0; n < b[field]; n++)
          from(b, field, await layout(type, b, null, true, false, 'buildings'), 'layout', 'space_type')
    }
    for (const s of sketch) {
      const type = {
        'Wood Deck': 'Deck',
        'Slab/Patio': 'Patio',
        '1 FLOOR LIVING': 'First Floor',
        '2ND FLOOR LIVING': 'Second Floor',
        'Basement finished': 'Basement',
        'COMM COV PCH': 'Porch',
        'COMMERCIAL COURTYARD': 'Courtyard',
        'PATIO STONE/BRICK': 'Patio',
        'Storage - Finished': 'Storage Room',
        'Porch Enclosed': 'Enclosed Porch',
        'Porch (Raised C/R)': 'Porch',
      }[s.SubAreaDescription]
      if (!type) continue
      const key = await layout(
        type,
        b,
        s.Area,
        s.FinishedArea > 0 || s.SubAreaDescription === 'Storage - Finished',
        !['Storage Room', 'First Floor', 'Second Floor', 'Basement'].includes(
          type,
        ),
        'buildingsketcharea',
      )
      from(s, 'SubAreaDescription', key, 'layout', 'space_type', 'is_exterior')
      if (s.Area != null) from(s, 'Area', key, 'layout', 'size_square_feet')
      from(s, 'FinishedArea', key, 'layout', 'is_finished')
      if (s.SubAreaDescription === 'Storage - Finished')
        from(s, 'SubAreaDescription', key, 'layout', 'is_finished')
    }
  }
  for (const pool of pools) {
    if (
      pool.UomDescription === 'Square Feet' &&
      pool.NumberOfUnits > 0 &&
      pool.YearBuilt >= 1000
    ) {
      const key = await layout(
        'Pool Area',
        null,
        pool.NumberOfUnits,
        true,
        pool.AttachedDescription === 'Detached',
        'sfyi',
        { built_year: pool.YearBuilt },
      )
      from(pool, /POOL/i.test(pool.SfyiDescription) ? 'SfyiDescription' : 'ManualDescription', key, 'layout', 'space_type')
      from(pool, 'NumberOfUnits', key, 'layout', 'size_square_feet')
      from(pool, 'AttachedDescription', key, 'layout', 'is_exterior')
      from(pool, 'YearBuilt', key, 'layout', 'built_year')
    }
  }
  const main = one(rows.PropMain, 'assessor account')
  const mainNumber = a.street_number?.match(/^\d+/)[0]
  if (
    main.ParcelID !== id ||
    (main.LocationStartNumber != null &&
      String(main.LocationStartNumber) !== mainNumber) ||
    (main.StreetName &&
      Object.entries(siteAddress('1 ' + main.StreetName)).some(
        ([key, value]) =>
          key !== 'street_number' && value !== null && a[key] !== value,
      )) ||
    (main.FormattedAddress &&
      JSON.stringify(siteAddress(main.FormattedAddress)) !==
        JSON.stringify(siteAddress(p.PropertyAddress)))
  )
    throw invalidSourceRecord;
  from(p, 'TAXMAPID', 'parcel', 'parcel', 'parcel_identifier')
  await emit('parcel', 'parcel', { parcel_identifier: id }, 'parcels')
  await link('property_has_parcel', 'property', 'parcel')
  await link(
    'property_has_source_http_request',
    'property',
    'source_http_request_propmain',
  )
  const rings = parcel.geometry.rings
  if (rings.length === 1) {
    from(p, 'rings', 'geometry_parcel', 'geometry', 'polygon')
    await emit(
      'geometry',
      'geometry_parcel',
      {
        polygon: rings[0].map(([longitude, latitude]) => ({
          longitude,
          latitude,
        })),
      },
      'parcels',
    )
    await link('parcel_has_geometry', 'parcel', 'geometry_parcel')
  }
  const land =
    rows.Land.length === 1 && rows.Land[0].UOMDesc === 'Acreage'
      ? rows.Land[0]
      : null
  const acres = land?.Area || p.deededacres
  if (acres > 0) {
    const lot = {
      lot_length_feet: null,
      lot_width_feet: null,
      landscaping_features: null,
      view: null,
      fencing_type: null,
      fence_height: null,
      fence_length: null,
      driveway_material: null,
      driveway_condition: null,
      lot_condition_issues: null,
      lot_size_acre: acres,
      lot_area_sqft: Math.round(acres * 43560),
      lot_type:
        acres > 0.25
          ? 'GreaterThanOneQuarterAcre'
          : 'LessThanOrEqualToOneQuarterAcre',
    }
    from(land ?? p, land ? 'Area' : 'deededacres', 'lot', 'lot', 'lot_size_acre', 'lot_area_sqft', 'lot_type')
    if (paving.length) {
      lot.paving_area_sqft = paving.reduce((sum, r) => sum + r.NumberOfUnits, 0)
      for (const r of paving) from(r, 'NumberOfUnits', 'lot', 'lot', 'paving_area_sqft')
    }
    await emit('lot', 'lot', lot, land ? 'land' : 'parcels')
    await link('property_has_lot', 'property', 'lot')
    if (paving.length)
      await link(
        'lot_has_source_http_request',
        'lot',
        'source_http_request_sfyi',
      )
  }
  for (const [i, r] of rows.Ownership.entries()) {
    const columns = [
      ['ownerlastname', 'OwnerFirstName', 'OwnerMiddleName', 'OwnerSuffix'],
      ['owner2lastname', 'Owner2FirstName', 'Owner2MiddleName', 'owner2suffix'],
      ['Owner3LastName', 'Owner3Firstname', 'Owner3MiddleName', 'Owner3Suffix'],
    ]
    const parties = columns.map((c) => c.map((k) => r[k]))
    for (let [n, [last, first, middle, suffixName]] of parties.entries()) {
      const [lastKey, firstKey, middleKey, suffixKey] = columns[n]
      const owner = last?.trim()
      first = first?.trim()
      middle = middle?.trim()
      if (!owner) continue
      const human = !!first
      if (human && notPerson.test([owner, first, middle].join(' '))) continue
      if (
        !human &&
        !/\b(?:LLC|INC|CORP|BANK|ENTERPRISES|PROPERTIES|COMPANY|LTD)\b/.test(
          owner,
        )
      )
        continue
      const type = human ? 'person' : 'company',
        key = type + '_owner_' + i + '_' + n
      const title = (s) =>
        s
          ?.trim()
          .toLowerCase()
          .replace(/(^|[ -])[a-z]/g, (c) => c.toUpperCase()) || null
      // "Smith & Mary" or a typing error such as "A;exander" is no single name.
      const plain = /^[A-Z][a-z]*(?:[ \-',.][A-Za-z][a-z]*)*$/
      const [firstName, lastName] = [first, owner].map((s) =>
        title(s)?.replace(/\.? +/g, ' '),
      )
      if (human && !(plain.test(firstName) && plain.test(lastName))) continue
      const party = human
        ? {
            birth_date: null,
            prefix_name: null,
            us_citizenship_status: null,
            veteran_status: null,
            first_name: firstName,
            middle_name: /^[A-Z][A-Za-z '.,-]*$/.test(title(middle))
              ? title(middle)
              : null,
            last_name: lastName,
            suffix_name:
              { JR: 'Jr.', SR: 'Sr.', II: 'II', III: 'III', IV: 'IV' }[
                norm(suffixName)
              ] || null,
          }
        : { name: owner, sunbiz_document_number: null }
      if (!human) from(r, lastKey, key, type, 'name')
      else {
        from(r, firstKey, key, type, 'first_name')
        from(r, lastKey, key, type, 'last_name')
        if (party.middle_name) from(r, middleKey, key, type, 'middle_name')
        if (party.suffix_name) from(r, suffixKey, key, type, 'suffix_name')
      }
      await emit(type, key, party, 'ownership')
      await link(type + '_has_property', key, 'property')
      const lineKey = ['StreetAddress1', 'StreetAddress2', 'StreetAddress3'].find(
        (k) => /^\d+ /.test(norm(r[k])),
      )
      const line = lineKey && norm(r[lineKey])
      const m = line?.match(
        /^(\d+) (.+?) ([A-Z]+)(?: (?:STE|UNIT|APT) ([\w-]+))?$/,
      )
      const zip = r.PostalCode?.match(/^(\d{5})(?:-(\d{4}))?$/)
      if (
        m &&
        suffix[m[3]] &&
        zip &&
        /^[A-Z '-]+$/.test(norm(r.City)) &&
        r.StateProvince &&
        !r.ForeignAddressFlag &&
        !/\b(?:[NS]?[EW]|[NS])\b/.test(m[2])
      ) {
        const address = 'normalized_address_mail_' + i + '_' + n
        const mail = {
          country_code: 'US',
          state_code: r.StateProvince,
          city_name: norm(r.City),
          postal_code: zip[1],
          plus_four_postal_code: zip[2] || null,
          street_number: m[1],
          street_name: m[2],
          street_suffix_type: suffix[m[3]],
          street_pre_directional_text: null,
          street_post_directional_text: null,
          unit_identifier: m[4] || r.ApartmentUnitNumber || null,
          route_number: null,
        }
        const at = (k, ...fields) => from(r, k, address, 'normalized_address', ...fields)
        at('StateProvince', 'state_code')
        at('City', 'city_name')
        at('PostalCode', 'postal_code', ...(zip[2] ? ['plus_four_postal_code'] : []))
        at(lineKey, 'street_number', 'street_name', 'street_suffix_type')
        if (m[4]) at(lineKey, 'unit_identifier')
        else if (mail.unit_identifier) at('ApartmentUnitNumber', 'unit_identifier')
        await emit('normalized_address', address, mail, 'ownership')
        await link(type + '_has_mailing_address', key, address)
      }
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
