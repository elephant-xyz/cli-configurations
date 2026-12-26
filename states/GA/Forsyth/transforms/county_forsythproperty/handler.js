import { load } from 'cheerio'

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

// The Summary's own year selector lists every bill with its ids. The opened bill must be its newest one,
// and the tax history must show the same years.
function isNewestBill(html, bill, years) {
  const [, opened, list] = /"value":"([^"]*)","dataSource":(\[\{.*?\}\])/.exec(html) ?? []
  const bills = JSON.parse(list ?? '[]').sort((a, b) => b.TaxYear - a.TaxYear)
  return (
    opened === bill && bills[0]?.YearData === bill && bills.every((b) => b.TaxYearBilling === b.TaxYear) &&
    bills.map((b) => b.TaxYear).join() === years.join()
  )
}

// A parcel found by a wide search has no search page. Its Summary shows the newest bill, which must be paid.
function newestBill(html, $, { pcliID, pan }) {
  const facts = $('#collapseParcelInfo tr').toArray()
  const fact = (name) =>
    facts.filter((row) => text($(row).children('th').text()) === name).map((row) => $(row).children('td').text().trim())[0]
  const bills = $('#collapseTaxInfo tbody tr').toArray().map((row) => $(row).children('td').toArray().map((td) => text($(td).text())))
  const years = $('#collapseTaxHistory tr').toArray().map((row) => text($(row).children().first().text())).filter((y) => /^\d{4}$/.test(y))
  const [number, year, type, , , , , due] = bills[0] ?? []
  if (
    bills.length !== 1 || number !== fact('BILL NUMBER') || type !== 'REAL' || !/^\$ ?0\.00$/.test(due) ||
    year !== years[0] || !isNewestBill(html, pcliID + ',' + pan, years)
  )
    return []
  const id = fact('PARCEL')
  return [{
    ParcelNumber: id, ParcelID: id, PropertyType: 'Real', PhysAddress: fact('PROPERTY ADDRESS'), tyYEAR: Number(year),
    BalanceDue: 0, BillNum: number, Account: fact('ACCOUNT NUMBER'), ParcelInfoID: Number(pcliID),
  }]
}

// One settled bill identifies the parcel. The tax history confirms its current
// situs even when that bill is from an earlier year. Never use the mailing address.
export async function handler(ctx) {
  const captures = ctx.input?.captures?.captures
  if (!Array.isArray(captures)) return ctx.block('UNSUPPORTED_CAPTURE_FORMAT')
  // The publication priority knows this source by its Summary page alone. One record with another request
  // would stop the publication of the whole group.
  if (captures.some((c) => c.name !== 'summary')) return ctx.reject('UNRANKED_REQUEST')
  const requests = new Map(captures.map((c) => [c.name, c.request]))
  const history = requests.get('history')
  const summary = requests.get('summary')
  if (!summary) return ctx.reject('MISSING_CAPTURE')
  const root = 'https://forsythproperty.assurancegov.com/Property/'
  if (
    requests.size !== captures.length ||
    (history &&
      (history.method !== 'POST' || history.url !== root + 'Search' || typeof history.body !== 'string'))
  )
    return ctx.reject('INVALID_CAPTURE_METADATA')

  const html = await ctx.readCapture('summary')
  const $ = load(html)
  const raw = history && /"data":\{"Data":(\[.*?\]),"Total":(\d+)/.exec(await ctx.readCapture('history'))
  if (history && !raw) return ctx.reject('MISSING_TAX_HISTORY')
  const rows = (raw ? JSON.parse(raw[1]) : newestBill(html, $, summary.multiValueQueryString ?? {})).sort((a, b) => b.tyYEAR - a.tyYEAR)
  const current = rows[0]
  const settled = rows.find((row) => row.BalanceDue === 0)
  const id = current?.ParcelNumber
  if (
    !settled ||
    !text(id) ||
    !Number.isSafeInteger(settled.ParcelInfoID) ||
    !settled.Account ||
    !settled.BillNum ||
    (history &&
      (history.body !==
        'PropertySearchYear=0&PropertySearchType=parcel&SearchCriteria.Criteria1=' +
          encodeURIComponent(id) ||
        rows.length !== Number(raw[2]))) ||
    !current.ParcelID ||
    rows.some(
      (row, i) =>
        row.ParcelNumber !== id ||
        row.PropertyType !== 'Real' ||
        row.ParcelID !== current.ParcelID ||
        !Number.isInteger(row.tyYEAR) ||
        (i > 0 && row.tyYEAR === rows[i - 1].tyYEAR),
    )
  )
    return ctx.reject('AMBIGUOUS_PARCEL')

  // The bill page is optional: the source can leave it out to save a request.
  const hasBill = requests.has('taxbill')
  if (captures.length !== 1 + (history ? 1 : 0) + (hasBill ? 1 : 0) || (hasBill && settled !== current)) return ctx.reject('INVALID_CAPTURE_METADATA')
  for (const page of hasBill ? ['Summary', 'TaxBill'] : ['Summary']) {
    const req = requests.get(page.toLowerCase())
    const query = req?.multiValueQueryString
    if (
      req?.method !== 'GET' ||
      req.url !== root + page ||
      query?.pan?.length !== 1 ||
      query.pan[0] !== settled.Account ||
      query?.pcliID?.length !== 1 ||
      query.pcliID[0] !== String(settled.ParcelInfoID)
    )
      return ctx.reject('INVALID_CAPTURE_METADATA')
  }

  const fields = new Map()
  for (const row of $('#collapseParcelInfo tr')) {
    const name = text($(row).children('th').text())
    if (!name) continue
    if (fields.has(name)) return ctx.reject('AMBIGUOUS_PARCEL')
    fields.set(name, text($(row).children('td').text()))
  }
  const legal = fields.get('LEGAL DESCRIPTION')?.replace(/^(?:NONE|UNKNOWN|N\/A|NULL)$/i, '') || null
  if (
    fields.get('PARCEL') !== text(id) ||
    fields.get('ACCOUNT NUMBER') !== settled.Account ||
    fields.get('BILL NUMBER') !== settled.BillNum
  )
    return ctx.reject('INVALID_SOURCE_EVIDENCE')
  // Some rows have the parcel number in the place of the address. Two different addresses are none.
  const situs = address(
    text(current.PhysAddress) === text(id) || streetKey(fields.get('PROPERTY ADDRESS')) !== streetKey(current.PhysAddress)
      ? '' : current.PhysAddress,
  )

  const link = (type, from, to) =>
    ctx.writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  for (const [name, request] of requests) {
    const key = 'source_http_request_' + name
    await ctx.writeJson(key, request)
    await link('source_http_request_has_source_document', key, ctx.input.capture_documents[name])
  }
  const put = async (name, value) => {
    await ctx.writeJson(name, value)
    for (const source of history ? ['history', 'summary'] : ['summary'])
      await link(name + '_has_source_http_request', name, 'source_http_request_' + source)
  }
  await put('property', {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: legal,
  })
  await put('parcel', { parcel_identifier: id })
  await put('normalized_address', situs)
  await link('property_has_parcel', 'property', 'parcel')
  await link('property_has_address', 'property', 'normalized_address')
  const lots = [...(legal ?? '').matchAll(/\b(?:LT|LOT)\s*(\d+)\b/gi)]
  const lot = lots.length === 1 ? lots[0][1] : null
  await put('location', { township: null, range: null, section: null, block: null, lot })
  await link('property_has_location', 'property', 'location')
}
