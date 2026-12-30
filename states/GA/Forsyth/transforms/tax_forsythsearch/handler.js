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

// The county's address line ends with the unit, cut after five characters: "2450 ATLANTA HW 1203", "110 SAMARITAN DR 101,1".
// Returns the line without it, and the unit: null for a cut one, a list, a range or a lot.
function splitUnit(line) {
  const words = line.split(' ')
  const type = words.findLastIndex((word, i) => i > (/^\d/.test(line) ? 1 : 0) &&
    /^(?:ROAD|LANE|DRIVE|WY|TRAIL|COURT|STREET|AVENUE|TRACE|ST|AVE?|BLVD|BV|CIR|CR|CT|DR|LN|PKWY|PW|PL|RD|TER?|TRL|TR|TL|WAY|WA|HWY?|SQ)$/.test(word))
  // "HAW CREEK CIR E 603"
  const end = type + (/^[NSEW]$/.test(words[type + 1]) && words.length > type + 2 && /^\d/.test(words[type + 2]) ? 2 : 1)
  const tail = words.slice(end).join(' ')
  if (
    type < 0 || !tail || /^(?:[NSEW]|NE|NW|SE|SW)$/.test(tail) ||
    // "GEORGIA HWY 400": a road, not a unit.
    (/^HWY?$/.test(words[type]) && /^(?:GEORGIA|GA|STATE|US)$/.test(words[type - 1])) ||
    !tail.split(/[ ,&/-]+/).every((word) => /^(?:|[A-Z]|[A-Z]?\d+[A-Z]?|\d+UN\d*|3RD|APT|UN|LOT|STE|BLDG?)$/.test(word))
  )
    return [line, null]
  const [, unit, building] = /^(?:(?:APT|UN) )?(?:(\d+(?:[ -]?[A-Z])?|[A-Z](?:-?\d+)?)(?: STE)?|(\d+)[ -]BLD)$/.exec(tail) ?? []
  return [words.slice(0, end).join(' '), building ? 'BLDG ' + building : unit ?? null]
}

// The parts that the line states. A part that cannot be read stays null.
function address(line) {
  const [street, unit] = splitUnit(streetKey(line))
  const parts = streetKey(street).split(' ')
  // Vacant land and common areas have a street but no number. "11TH ST" is a street.
  const numbered = /^\d+(?!\d*(?:ST|ND|RD|TH)$)/.test(parts[0])
  const number = numbered ? parts.shift() : null
  const direction = /^(N|S|E|W|NE|NW|SE|SW)$/
  const post = direction.test(parts.at(-1)) ? parts.pop() : null
  const pre = direction.test(parts[0]) ? parts.shift() : null
  const suffix =
    'St Ave Blvd Cir Ct Dr Ln Pkwy Pl Rd Ter Trl Way Aly Hwy Sq Loop Path Pass Row Walk Cmn Cv Expy Trce Grv Vw Pt Run Vis Cres Plz Fwy Xing Rdg Gln Mtn'
      .split(' ')
      .find((v) => upper(v) === parts.at(-1))
  if (suffix) parts.pop()
  // Two streets, a list or a place without a street are no street name.
  const named =
    /^[A-Z0-9 '-]*[A-Z][A-Z0-9 '-]*$/.test(parts.join(' ')) &&
    (numbered || suffix || !/\b(?:OR|0R|ETAL|ROADS|MOBILE HOME PARK)\b/.test(street)) &&
    !/\b(UNIT|STE|APT|SUITE|UNKNOWN|UNASSIGNED|TBD|UNNAMED|NOT ASSIGNED|NO ADDRESS|NULL|NONE|VACANT|UNAVAILABLE|UNDETERMINED|MULTIPLE|LOT|TRACT|PO BOX)\b/.test(street)
  return {
    street_number: named && /^[1-9]\d*[A-Z]?$/.test(number) ? number : null,
    street_name: named ? parts.join(' ') : null,
    street_suffix_type: (named && suffix) || null,
    street_pre_directional_text: named ? pre : null,
    street_post_directional_text: named ? post : null,
    // Without a house number, "NEAL CT 4" can be a unit or a number.
    unit_identifier: named && number ? unit : null,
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
    bill.ParcelNumber !== id || !prefix || !id.startsWith(prefix) || !bill.ParcelID ||
    bill.tyYEAR !== Number(year) || bill.tyYEAR_BILLING !== bill.tyYEAR
  )
    return ctx.reject('AMBIGUOUS_PARCEL')
  // Some rows have the parcel number in the place of the address.
  const situs = address(text(bill.PhysAddress) === text(id) ? '' : bill.PhysAddress)

  const source = 'source_http_request_search'
  const link = (type, from, to) => ctx.writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const put = async (name, value) => {
    await ctx.writeJson(name, value)
    await link(name + '_has_source_http_request', name, source)
  }
  await ctx.writeJson(source, request)
  await link('source_http_request_has_source_document', source, ctx.input.capture_documents.search)
  await put('property', { parcel_identifier: id, property_type: 'LandParcel', property_legal_description_text: null })
  await put('normalized_address', situs)
  await link('property_has_address', 'property', 'normalized_address')
  await put('location', { township: null, range: null, section: null, block: null, lot: null })
  await link('property_has_location', 'property', 'location')
  // The plain tax of the bill, paid or open: late charges are only in BalanceDue and AmountPaid.
  await put('tax', {
    tax_year: bill.tyYEAR, yearly_tax_amount: bill.TotalTax >= 0 ? bill.TotalTax : null, property_building_amount: null, monthly_tax_amount: null,
    period_start_date: null, period_end_date: null,
  })
  await link('property_has_tax', 'property', 'tax')
  await put('tax_authority', {
    authority_name: 'Forsyth County Tax Commissioner', authority_category: 'County', authority_account_identifier: /^[A-Z0-9]+$/.test(bill.Account) ? bill.Account : null,
  })
  await link('property_has_tax_authority', 'property', 'tax_authority')
  await link('tax_has_authority', 'tax', 'tax_authority')
  await put('file', { name: 'Forsyth County property tax search ' + bill.tyYEAR, original_url: url })
  await link('property_has_file', 'property', 'file')
  await link('tax_has_file', 'tax', 'file')
}
