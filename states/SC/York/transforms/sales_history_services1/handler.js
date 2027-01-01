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
    for (const field of fields)
      map(name, ['features', i, 'attributes', key], { entity, field, class: cls })
  }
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
  for (const field of ['street_number', 'street_name', 'street_pre_directional_text',
    'street_post_directional_text', 'street_suffix_type', 'unit_identifier'])
    if (a[field] != null) from(p, 'PropertyAddress', 'normalized_address', 'normalized_address', field)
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
  for (const table of ['DeedHistory']) {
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
  if (apartments && units && !/\bWITH\b/i.test(p.Complex)) {
    property.number_of_units = units
    from(p, 'Complex', 'property', 'property', 'number_of_units')
    if (units > 10) {
      property.structure_form = 'MultiFamilyMoreThan10'
      from(p, 'Complex', 'property', 'property', 'structure_form')
    }
  }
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
  if (new Set(history.map((r) => r.OBJECTID)).size !== history.length)
    throw Error('Repeated York deed row')
  // Without any transfer the parcel must name none either.
  if (!history.length && (p.TransferBook || p.TransferPage || p.DateSold || p.SalePrice))
    throw Error('Conflicting parcel transfer')
  if (!history.length) throw noTransfer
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
  }
  // The Sales History group has no deed or party links.
  await emit(
    'file',
    'file',
    {
      name: 'York County Patriot deed history',
      original_url: requests.deedhistory.url,
    },
    'deedhistory',
  )
  await link('property_has_file', 'property', 'file')
  for (const [i, r] of history.entries())
    await link('sales_history_has_file', r === primary ? 'sales_history' : 'sales_history_' + (i + 1), 'file')
}

const invalidSourceRecord = Symbol("invalidSourceRecord")
const noTransfer = Symbol("noTransfer")


export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  // Other consumers use these captures from the same unchanged source archive.
  const other = new Set(["buildings","buildingsketcharea","land","ownership","propmain","sfyi"])
  const captures = archive.captures.filter(capture => !other.has(capture.name.replace(/\d+/g, '#')))
  if (!captures.length) return context.reject('MISSING_REQUIRED_CAPTURE')
  const input = { ...context.input, captures: { ...archive, captures } }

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
    if (error === noTransfer) return context.skip('NO_QUALIFYING_SALE')
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
