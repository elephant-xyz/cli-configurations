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

// CSS path from the nearest uniquely-identified ancestor to node, in the form map() resolves directly.
function selectorOf($, node) {
  const steps = []
  for (let el = node; el && el.type === 'tag'; el = el.parent) {
    const id = el.attribs?.id
    if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && $('[id="' + id + '"]').length === 1)
      return ['#' + id, ...steps].join(' > ')
    if (el.name === 'html') return ['html', ...steps].join(' > ')
    const index = (el.parent?.children || []).filter((c) => c.type === 'tag').indexOf(el) + 1
    steps.unshift(el.name + ':nth-child(' + index + ')')
  }
  return ['html', ...steps].join(' > ')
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
    typeof id !== 'string' ||
    !Number.isSafeInteger(settled.ParcelInfoID) ||
    !settled.Account ||
    !settled.BillNum ||
    !/^[A-Z0-9]{3,5} +[A-Z0-9]{3,6}$/.test(id) ||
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

  const fields = new Map(),
    cells = new Map()
  for (const row of $('#collapseParcelInfo tr')) {
    const name = text($(row).children('th').text())
    if (!name) continue
    if (fields.has(name)) return ctx.reject('AMBIGUOUS_PARCEL')
    fields.set(name, text($(row).children('td').text()))
    cells.set(name, $(row).children('td')[0])
  }
  const legal = fields.get('LEGAL DESCRIPTION')
  if (
    !legal ||
    /^(?:NONE|UNKNOWN|N\/A|NULL)$/i.test(legal) ||
    fields.get('PARCEL') !== text(id) ||
    fields.get('ACCOUNT NUMBER') !== settled.Account ||
    fields.get('BILL NUMBER') !== settled.BillNum
  )
    return ctx.reject('INVALID_SOURCE_EVIDENCE')
  const situs = address(current.PhysAddress)
  if (!situs || streetKey(fields.get('PROPERTY ADDRESS')) !== streetKey(current.PhysAddress))
    return ctx.reject('INVALID_SITUS_ADDRESS')

  const link = (type, from, to) =>
    ctx.writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  for (const [name, request] of requests) {
    const key = 'source_http_request_' + name
    await ctx.writeJson(key, request)
    await link('source_http_request_has_source_document', key, ctx.input.capture_documents[name])
  }
  const put = async (name, value, cite = true) => {
    await ctx.writeJson(name, value)
    if (cite)
      for (const source of history ? ['history', 'summary'] : ['summary'])
        await link(name + '_has_source_http_request', name, 'source_http_request_' + source)
  }
  // Record which Parcel Info cell of the Summary supplied each written field.
  const from = (label, entity, ...names) => {
    const selector = selectorOf($, cells.get(label))
    for (const field of names) ctx.map('summary', selector, { entity, field })
  }
  await put('property', {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: legal,
  })
  await put('parcel', { parcel_identifier: id })
  await put('normalized_address', situs)
  from('PARCEL', 'property', 'parcel_identifier')
  from('LEGAL DESCRIPTION', 'property', 'property_legal_description_text')
  from('PARCEL', 'parcel', 'parcel_identifier')
  from('PROPERTY ADDRESS', 'normalized_address', ...['street_number', 'street_name', 'street_suffix_type',
    'street_pre_directional_text', 'street_post_directional_text'].filter((field) => situs[field] != null))
  await link('property_has_parcel', 'property', 'parcel')
  await link('property_has_address', 'property', 'normalized_address')
  const lots = [...legal.matchAll(/\b(?:LT|LOT)\s*(\d+)\b/gi)]
  const lot = lots.length === 1 ? lots[0][1] : null
  // Without a lot the location holds no value from the page, so it cites no source.
  await put('location', { township: null, range: null, section: null, block: null, lot }, lot !== null)
  if (lot !== null) from('LEGAL DESCRIPTION', 'location', 'lot')
  await link('property_has_location', 'property', 'location')
}
