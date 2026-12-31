const text = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (v) => text(v).toUpperCase()
const streetKey = (v) =>
  upper(v)
    .replace(/\./g, '')
    .replace(
      /\b(ROAD|LANE|DRIVE|WY|TRAIL|COURT|STREET|AVENUE|TRACE)$/,
      (x) =>
        ({
          ROAD: 'RD',
          LANE: 'LN',
          DRIVE: 'DR',
          WY: 'WAY',
          TRAIL: 'TRL',
          COURT: 'CT',
          STREET: 'ST',
          AVENUE: 'AVE',
          TRACE: 'TRCE',
        })[x],
    )

function address(line) {
  const parts = streetKey(line).split(' ')
  // Vacant land and common areas have a street but no number.
  const numbered = /^\d/.test(parts[0])
  const number = numbered ? parts.shift() : null
  const direction = /^(N|S|E|W|NE|NW|SE|SW)$/
  const post = direction.test(parts.at(-1)) ? parts.pop() : null
  const pre = direction.test(parts[0]) ? parts.shift() : null
  const suffix =
    'St Ave Blvd Cir Ct Dr Ln Pkwy Pl Rd Ter Trl Way Aly Hwy Sq Loop Path Pass Row Walk Cmn Cv Expy Trce Grv Vw Pt Run Vis Cres Plz Fwy Xing Rdg Gln Mtn'
      .split(' ')
      .find((v) => upper(v) === parts.at(-1))
  if (suffix) parts.pop()
  if (
    (numbered
      ? !/^[1-9]\d*[A-Z]?$/.test(number)
      : !suffix && !/ (?:AV|CR|HW|HL|OV|PS|PW|RU|TE|TL|TR|WA|XI)$| HWY? \d+$/.test(' ' + parts.join(' '))) ||
    !parts.length ||
    /\b(UNIT|STE|APT|SUITE)\b|#/.test(upper(line)) ||
    !/^[A-Z0-9 '-]*[A-Z][A-Z0-9 '-]*$/.test(parts.join(' ')) ||
    /\b(UNKNOWN|UNASSIGNED|TBD|UNNAMED|NOT ASSIGNED|NO ADDRESS|NULL|NONE|VACANT|UNAVAILABLE|UNDETERMINED|MULTIPLE|LOT|TRACT|PO BOX)\b/.test(
      upper(line),
    )
  )
    return null
  return {
    street_number: number,
    street_name: parts.join(' '),
    street_suffix_type: suffix ?? null,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    unit_identifier: null,
    route_number: null,
    city_name: null,
    state_code: 'GA',
    country_code: 'US',
    postal_code: null,
    plus_four_postal_code: null,
    county_name: 'Forsyth',
  }
}

// One bill of one tax year, as the wide search lists it. The parcel's own Summary page, when we have it, is published
// instead: it has the legal text, the values and every tax year.
const url = 'https://forsythproperty.assurancegov.com/Property/Search'

export async function handler(ctx) {
  const captures = ctx.input?.captures?.captures
  if (!Array.isArray(captures)) return ctx.block('UNSUPPORTED_CAPTURE_FORMAT')
  const [{ name, request, provenance } = {}] = captures
  const id = ctx.input.parcel?.parcel_identifier
  if (
    captures.length !== 1 || name !== 'search' || request?.method !== 'POST' || request.url !== url ||
    provenance?.source_id !== 'forsythsearch' || provenance.selector !== 'ParcelNumber=' + id
  )
    return ctx.reject('INVALID_CAPTURE_METADATA')
  const bills = JSON.parse(await ctx.readCapture('search'))
  const [bill] = bills
  const [, year, prefix] = /^PropertySearchYear=(\d{4})&PropertySearchType=parcel&SearchCriteria\.Criteria1=(\w+)%25$/.exec(request.body) ?? []
  // Two bills of one year can differ in owner, address and tax.
  if (bills.length !== 1) return ctx.reject('SEVERAL_BILLS')
  if (bill.PropertyType !== 'Real' || bill.TaxType !== 'REAL') return ctx.reject('NOT_REAL_PROPERTY')
  if (
    bill.ParcelNumber !== id || !/^[A-Z0-9]{3,5} +[A-Z0-9]{3,6}$/.test(id) || !prefix || !id.startsWith(prefix) || !bill.ParcelID ||
    bill.tyYEAR !== Number(year) || bill.tyYEAR_BILLING !== bill.tyYEAR
  )
    return ctx.reject('AMBIGUOUS_PARCEL')
  // Some rows have the parcel number in the place of the address.
  const situs = text(bill.PhysAddress) === text(id) ? null : address(bill.PhysAddress)
  if (!situs) return ctx.reject('INVALID_SITUS_ADDRESS')

  const source = 'source_http_request_search'
  const link = (type, from, to) => ctx.writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const put = async (name, value, cite = true) => {
    await ctx.writeJson(name, value)
    if (cite) await link(name + '_has_source_http_request', name, source)
  }
  // Record which key of the parcel's bill supplied each written field.
  const from = (key, entity, ...names) => {
    for (const field of names) ctx.map('search', [0, key], { entity, field })
  }
  await ctx.writeJson(source, request)
  await link('source_http_request_has_source_document', source, ctx.input.capture_documents.search)
  await put('property', { parcel_identifier: id, property_type: 'LandParcel', property_legal_description_text: null })
  await put('normalized_address', situs)
  from('ParcelNumber', 'property', 'parcel_identifier')
  from('PhysAddress', 'normalized_address', ...['street_number', 'street_name', 'street_suffix_type',
    'street_pre_directional_text', 'street_post_directional_text'].filter((field) => situs[field] != null))
  await link('property_has_address', 'property', 'normalized_address')
  // The search reports no legal text, so the location holds no value from it and cites no source.
  await put('location', { township: null, range: null, section: null, block: null, lot: null }, false)
  await link('property_has_location', 'property', 'location')
  await put('parcel', { parcel_identifier: id })
  from('ParcelNumber', 'parcel', 'parcel_identifier')
  await link('property_has_parcel', 'property', 'parcel')
}
