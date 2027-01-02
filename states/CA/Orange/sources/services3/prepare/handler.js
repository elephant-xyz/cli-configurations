const endpoint =
  'https://services3.arcgis.com/hPs600I3X0RTaaaq/arcgis/rest/services/Accela_Building_Permits/FeatureServer/0/query'
// The public view exposes Accela calendar dates as UTC midnight milliseconds.
function date(value) {
  if (!Number.isSafeInteger(value) || value % 86400000 !== 0 || value <= 0)
    throw Error('Missing or invalid permit date')
  return new Date(value).toISOString().slice(0, 10)
}
function identity(a) {
  if (
    !Number.isSafeInteger(a?.OBJECTID) ||
    a.OBJECTID < 1 ||
    typeof a.casenumber !== 'string' ||
    !/^[A-Z0-9-]+$/.test(a.casenumber)
  )
    throw Error('Invalid permit identifier')
  return {
    request_identifier: String(a.OBJECTID),
    permit_number: a.casenumber,
    issued: date(a.permitissued),
  }
}
// An expired or closed permit does not say what became of the work.
const statuses = {
  Finaled: 'Completed', Issued: 'Permitted', Void: 'Cancelled', Withdrawn: 'Cancelled',
  'On Hold': 'OnHold', Expired: null, 'Case Closed': null,
}
// Six digits or more are a range of numbers that lost its dash: 10001010 is 1000-1010.
function joined(line) {
  const number = /^\d{6,}/.exec(line)?.[0]
  if (!number) return null
  const half = number.length / 2
  const [first, last] = [number.slice(0, half), number.slice(half)]
  if (number.length % 2 || +first >= +last || (last - first) % 2)
    throw Error('Missing or ambiguous permit site')
  return [first, last]
}
function detail(data) {
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1)
    throw Error('Expected a single permit')
  const a = data.features[0].attributes
  const key = identity(a)
  const m = /^(.+) (ANAHEIM), CA(?: (92\d{3})(?:-(\d{4}))?)?$/.exec(
    a.address?.trim().toUpperCase().replace(/\s+/g, ' '),
  )
  if (!m) throw Error('Missing or ambiguous permit site')
  const range = joined(m[1])
  const address = street(m[1], m[2], m[3])
  if (range) {
    // 1/2 can belong to either end, and in 100110 SAMPLE AVE 104 the last number is no unit.
    const unit = +address.unit_identifier
    if (address.street_number !== range.join('') || (unit >= +range[0] && unit <= +range[1]))
      throw Error('Missing or ambiguous permit site')
    address.street_number = range.join('-')
  }
  address.plus_four_postal_code = m[4] ?? null
  if (typeof a.parcel !== 'string' || !/^\d{8}$/.test(a.parcel) || /^0+$/.test(a.parcel))
    throw Error('Missing or ambiguous permit parcel')
  if (!Object.hasOwn(statuses, a.casestatus)) throw Error('Unconfirmed issuance')
  let applied = a.applicationreceived == null ? null : date(a.applicationreceived)
  let final = a.permitfinalized == null ? null : date(a.permitfinalized)
  // The city leaves out most final dates. A date in the wrong order is no fact.
  if (applied > key.issued) applied = null
  if (final && final < key.issued) final = null
  return { a, key, address, applied, final }
}
function predicate(key) {
  return (
    'OBJECTID=' +
    key.request_identifier +
    " AND casenumber='" +
    key.permit_number +
    "' AND permitissued=DATE '" +
    key.issued +
    "'"
  )
}

// Many streets have no type (VIA SAMPLE) and many units no mark (SAMPLE ST 5).
function ending(parts, post, unit) {
  // Streets of Anaheim without a type, before a unit without a mark.
  const known = /^(BROADWAY|CAMINO VISTA|CENTER STREET PROM(?:ENADE)?)(?: ([A-DF-MO-RT-VX-Z]|[A-Z]?[1-9]\d{0,3}[A-Z]?))?$/.exec(parts.join(' '))
  if (known && !post && !(unit && known[2])) {
    parts.splice(0, parts.length, ...known[1].replace(/PROM$/, 'PROMENADE').split(' '))
    return { suffix: null, post, unit: unit ?? known[2] ?? null }
  }
  const types = {
    STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', DRIVE: 'Dr', COURT: 'Ct', PLACE: 'Pl', LANE: 'Ln',
    CIRCLE: 'Cir', BOULEVARD: 'Blvd', BND: 'Bnd', RDG: 'Rdg', IS: 'Is', MNR: 'Mnr', MANOR: 'Mnr',
  }
  const at = parts.findLastIndex((p, i) => i > 0 && (types[p] || suffixOf(p)))
  if (at > 0) {
    const suffix = types[parts[at]] ?? suffixOf(parts[at])
    const rest = parts.splice(at).slice(1).join(' ')
    if (!rest) return { suffix, post, unit }
    if (!post && !unit && /^(?:NORTH|SOUTH|EAST|WEST)$/.test(rest))
      return { suffix, post: rest[0], unit }
    // Two joined unit numbers (7-12).
    if (!post && !unit && /^[A-Z]?[1-9]\d{0,3}-\d{1,4}$/.test(rest))
      return { suffix, post, unit: rest }
    if (!post && !unit && /^(?!9\d{4}$)(?:[A-Z]|(?:[A-Z]-?|[A-DF-MO-RT-VX-Z] )?\d{1,5}[A-Z]?)$/.test(rest))
      return { suffix, post, unit: rest }
  } else if (
    parts.every((p) => /^[A-Z][A-Z'-]*[A-Z]$/.test(p) && /[AEIOUY]/.test(p)) &&
    !(parts.length === 1 && (suffixOf(parts[0]) || /^(?:VIA|CALLE|AVENIDA|CAMINO|PASEO)$/.test(parts[0])))
  )
    return { suffix: null, post, unit }
  throw Error('Unrecognized street suffix or unmarked unit')
}
const suffixOf = (word) =>
  'St Ave Way Rd Dr Ct Pl Ln Cir Blvd Pkwy Trl Hwy Ter Loop Sq Aly Vis Plz Path Cv Pt Grv Holw Cor Row Walk Park'
    .split(' ')
    .find((v) => v.toUpperCase() === word)
function street(raw, city, zip = null) {
  const line = raw.trim().toUpperCase().replace(/\s+/g, ' ')
  const match = /^([1-9]\d*(?: 1\/2)?) ([A-Z0-9' -]+?)(?: (?:(?:APT |UNIT |STE |# ?)([A-Z0-9-]+)|(BLDG (?:[A-Z]|[A-Z]?[1-9]\d{0,3}[A-Z]?))))?$/.exec(line)
  if (
    !match ||
    /\b(?:UNKNOWN|UNK|UNASSIGNED|UNAVAILABLE|VACANT|NONE|NULL|TBD|SITUS|ADDRESS|PENDING|UNNAMED|UNDETERMINED|NOT ASSIGNED|NO STREET|NO NAME|NA|PO BOX|MULTIPLE|VARIOUS|TEST)\b/.test(
      match[2],
    ) ||
    /\b(?:APT|UNIT|STE|SUITE|LOT|BLDG)\b/.test(match[2]) ||
    /^(?:NONE|NA|UNKNOWN|0+)$/.test(match[3])
  )
    throw Error('Missing or ambiguous situs')
  const parts = match[2].split(' ')
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const pre = parts.length > 1 && direction.test(parts[0]) ? parts.shift() : null
  let post = parts.length > 2 && direction.test(parts[parts.length - 1]) ? parts.pop() : null
  let suffix = suffixOf(parts[parts.length - 1])
  let unit = match[3] ?? match[4] ?? null
  if (suffix && parts.length > 1) parts.pop()
  else ({ suffix, post, unit } = ending(parts, post, unit))
  if (parts.some((p) => direction.test(p) || !/[A-Z]/.test(p)))
    throw Error('Ambiguous street or unit')
  return {
    country_code: 'US',
    state_code: 'CA',
    county_name: 'Orange',
    city_name: city,
    street_number: match[1],
    street_name: parts.join(' '),
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix,
    postal_code: zip,
    plus_four_postal_code: null,
    unit_identifier: unit,
    route_number: null,
  }
}

function calendar(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && date(Date.parse(s)) === s
}
async function query(tools, where, fields, offset = 0) {
  const response = await tools.http.request({
    url: endpoint,
    multiValueQueryString: {
      where: [where],
      outFields: [fields],
      returnGeometry: ['false'],
      orderByFields: ['OBJECTID ASC'],
      resultOffset: [String(offset)],
      resultRecordCount: ['500'],
      f: ['json'],
    },
  })
  if (response.status !== 200) throw Error('Anaheim HTTP ' + response.status)
  const data = response.json()
  if (data.error || !Array.isArray(data.features)) throw Error('Invalid Anaheim permit query')
  return { response, data }
}
export async function list({ from, to, params, tools }) {
  if (Object.keys(params ?? {}).length || !calendar(from) || !calendar(to) || from > to)
    throw Error('Expected only an inclusive date range')
  const where = "permitissued >= DATE '" + from + "' AND permitissued <= DATE '" + to + "'"
  const rows = []
  let last = 0
  for (;;) {
    const { data } = await query(tools, where, 'OBJECTID,casenumber,permitissued', rows.length)
    for (const { attributes: a } of data.features) {
      const key = identity(a)
      if (a.OBJECTID <= last || key.issued < from || key.issued > to)
        throw Error('Duplicate, unordered or out-of-range permit')
      last = a.OBJECTID
      rows.push(key)
    }
    if (!data.exceededTransferLimit) break
    if (!data.features.length) throw Error('Incomplete permit results')
  }
  return { rows, listed_count: rows.length }
}
export async function fetch({ input, params, tools }) {
  if (
    Object.keys(params ?? {}).length ||
    !input ||
    Object.keys(input).sort().join() !== 'issued,permit_number,request_identifier' ||
    typeof input.request_identifier !== 'string' ||
    !/^[1-9]\d*$/.test(input.request_identifier) ||
    typeof input.permit_number !== 'string' ||
    !/^[A-Z0-9-]+$/.test(input.permit_number) ||
    !calendar(input.issued)
  )
    throw Error('Expected an unchanged permit listing')
  const { response, data } = await query(tools, predicate(input), '*')
  const { key } = detail(data)
  if (Object.keys(key).some((k) => key[k] !== input[k]))
    throw Error('Returned permit differs from listing')
  await tools.capture.save('permit', response)
}
