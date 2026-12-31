const norm = (s) =>
  String(s ?? '')
    .trim()
    .toUpperCase()
    .replace(/[.’]/g, (c) => (c === '.' ? '' : "'"))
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
// A permit can name a road without a house number. Absent parts stay null.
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
  // The assessor prints HIGHWAY 160.
  const street_name = parts.join(' ').replace(/^((?:US|SC) )?HWY (?=\d)/, '$1HIGHWAY ')
  if (
    parts
      .slice(0, -1)
      .some(
        (word, i) =>
          suffix[word] && !/^H(?:IGH)?WA?Y$/.test(word) && /^\d/.test(parts[i + 1]),
      )
  )
    return null
  if (
    !/^[A-Z0-9'-]+(?: [A-Z0-9'-]+)*$/.test(street_name) ||
    !/[A-Z]{2}/.test(street_name) ||
    /^(?:N|S|E|W)\b|\b(?:N|S|E|W)$|\b(?:NE|NW|SE|SW)\b/.test(street_name) ||
    // Without a house number the text must clearly be one road.
    (!street_number &&
      (/^\d+(?!\d*(?:ST|ND|RD|TH)\b)/.test(street_name) ||
        (!street_suffix_type &&
          !/^(?:(?:US|SC|HIGHWAY|SC HIGHWAY|US HIGHWAY) \d+|AVENUE OF THE [A-Z]+)$/.test(
            street_name,
          )))) ||
    /\b(?:AND|AT|OFF|NEAR|CORNER|INTERSECTION|BLOCK|LOTS|PHASE)\b/.test(
      street_name,
    ) ||
    /\b(?:UNKNOWN|UNK|NONE|NULL|VACANT|NOT AVAILABLE|UNDETERMINED|TBA|UNASSIGNED|UNNAMED|TBD|UNAVAILABLE|NOT ASSIGNED|NO ADDRESS|LOT|TRACT|BOX \d+|UNIT|APT|MULTIPLE)\b/.test(
      street_name,
    ) ||
    /^(?:UNKNOWN|NONE|NULL|TBD)$/.test(unit?.[1])
  )
    return null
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
export async function handler({
  reject,
  skip,
  block,
  input,
  map,
  readCapture,
  writeJson,
  writeRelationship,
}) {
  const captures = input?.captures?.captures
  if (!Array.isArray(captures)) return block('UNSUPPORTED_CAPTURE_FORMAT')
  if (
    captures.length !== 1 ||
    captures[0]?.name !== 'permit' ||
    !captures[0].request
  )
    return reject('INVALID_PERMIT_CAPTURE')
  const request = captures[0].request
  const link = (type, from, to) =>
    writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  async function emit(type, key, value, source) {
    await writeJson(key, value)
    await link(
      type + '_has_source_http_request',
      key,
      'source_http_request_' + source,
    )
  }

  const data = JSON.parse(await readCapture('permit'))
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1)
    return reject('INVALID_PERMIT_CAPTURE')
  const r = data.features[0].attributes
  const day = (ms) => {
    if (!Number.isSafeInteger(ms) || ms <= 0) throw Error('Missing permit date')
    return new Date(ms).toISOString().slice(0, 10)
  }
  const printed = String(r.PermitNumber ?? '').trim()
  // Some approvals have no number yet. The same row gets one later.
  if (/^(?:|TBD|N\/A|LCP ?\(PLAT ONLY\))$/i.test(printed))
    return skip('NO_PERMIT_NUMBER')
  if (
    !/^(?:\d{2,10}(?:-\d+)?|\d{2}-\d{5}(?:A|EXP|EXT|SP\d{2,3}|RO(?:SP\d{3}|EXP| ?\d)?)|YCP \d{2}-\d{2})$/.test(
      printed,
    )
  )
    return reject('INVALID_PERMIT_NUMBER')
  const approved = day(r.DateApproved)
  const next = day(Date.parse(approved) + 86400000)
  const where =
    'OBJECTID=' +
    r.OBJECTID +
    " AND DateApproved >= DATE '" +
    approved +
    "' AND DateApproved < DATE '" +
    next +
    "'"
  if (
    !Number.isSafeInteger(r.OBJECTID) ||
    r.OBJECTID <= 0 ||
    r.STATUS?.trim() !== 'APPROVED' ||
    // Older downloads also have the number in the query.
    request.multiValueQueryString.where
      .join()
      .replace(" AND PermitNumber='" + printed + "'", '') !== where
  )
    return reject('STORMWATER_APPROVAL_MISMATCH')
  // "OAK RD (394)", "OAK RD 394" and "OAK RD, 394". With several numbers or a
  // block, "OAK RD (394, 398)", only the road is certain.
  // "HIGHWAY (160)" is a route and has no house number.
  const house = (all, street, number) =>
    /^(?:(?:US|SC|STATE|OLD|NEW) )?H(?:IGH)?WA?Y$/.test(street) ? '' : number + ' ' + street
  const road = norm(r.RoadLocation)
    .replace(/\( /g, '(')
    .replace(/^BLOCK OF (.+) \(\d+\)$/, '$1')
    .replace(/^([A-Z][^(]*?),? ?\((\d+)\)$/, house)
    .replace(/^([A-Z][A-Z ]+), (\d+)$/, house)
    .replace(/^([A-Z][A-Z ]*? [A-Z]+) (\d+)$/, (all, street, number) =>
      /^H(?:IGH)?WA?Y$/.test(street.split(' ').at(-1)) ||
      !suffix[street.split(' ').at(-1)]
        ? all
        : number + ' ' + street,
    )
    .replace(
      /^([A-Z][^(]*?),? ?\(\d+(?:(?:,| &| AND|-) ?\d+)*(?: (?:BLOCK|BLK))?\)$/,
      '$1',
    )
  const address = siteAddress(road)
  if (!address) return reject('INVALID_PERMIT_SITUS')
  // Several parcels, or a date typed in this column, name no single parcel.
  const id = /^(?!0+$)\d{10}$/.exec(r.TaxmapIDVerified?.trim())?.[0]
  const known = (ms) => (Number.isSafeInteger(ms) && ms > 0 ? day(ms) : null)
  // A date that contradicts the approval is left out.
  let received = known(r.DateReceived)
  if (received > approved) received = null
  // DateApproved records plan approval. FinGradPermit is the final grading permit date.
  let issue = known(r.FinGradPermit)
  if (issue < approved) issue = null
  const item = {
    permit_number: printed,
    improvement_type: 'SiteDevelopment',
    improvement_status: 'Permitted',
    contractor_type: null,
    application_received_date: received,
    permit_issue_date: issue,
    completion_date: null,
  }
  if (r.FeeDue != null) {
    if (!Number.isFinite(r.FeeDue) || r.FeeDue < 0)
      throw Error('Invalid permit fee')
    item.fee = r.FeeDue
  }
  // Record that permit attribute `key` fed each written field of `entity`.
  // Call it only for written fields: a mapped field missing from its output fails the transform.
  const from = (key, entity, ...fields) => {
    for (const field of fields)
      map('permit', ['features', 0, 'attributes', key], { entity, field })
  }
  from('PermitNumber', 'property_improvement', 'permit_number')
  // Permitted: only rows whose STATUS is APPROVED get this far.
  from('STATUS', 'property_improvement', 'improvement_status')
  if (received) from('DateReceived', 'property_improvement', 'application_received_date')
  if (issue) from('FinGradPermit', 'property_improvement', 'permit_issue_date')
  if ('fee' in item) from('FeeDue', 'property_improvement', 'fee')
  for (const field of ['street_number', 'street_name', 'street_pre_directional_text',
    'street_post_directional_text', 'street_suffix_type', 'unit_identifier'])
    if (address[field] != null) from('RoadLocation', 'normalized_address', field)
  if (id) from('TaxmapIDVerified', 'parcel', 'parcel_identifier')
  await writeJson('source_http_request_permit', request)
  await link(
    'source_http_request_has_source_document',
    'source_http_request_permit',
    input.capture_documents.permit,
  )
  await emit('property_improvement', 'property_improvement', item, 'permit')
  await emit('normalized_address', 'normalized_address', address, 'permit')
  await link(
    'property_improvement_has_address',
    'property_improvement',
    'normalized_address',
  )
  if (id) {
    await emit('parcel', 'parcel', { parcel_identifier: id }, 'permit')
    await link(
      'parcel_has_property_improvement',
      'parcel',
      'property_improvement',
    )
  }
}
