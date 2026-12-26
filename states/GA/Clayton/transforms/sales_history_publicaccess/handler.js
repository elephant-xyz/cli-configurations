import { load } from 'cheerio'
const tidy = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const upper = (s) => tidy(s).toUpperCase()
const isSuffix = (s) =>
  /^(ST|RD|PL|DR|TRCE|CIR|AVE|CT|LN|BLVD|TRL|PKWY|HWY|TER|WAY|PT|CV|XING|PASS|RDG|PLZ|WALK|PATH|RUN|SQ|BND|GLN|LOOP|VW|HL|CRK|GRV|MNR|MDW|VLY|PARK|HTS|LNDG|SPGS|LK)$/.test(s)
// A street that is not known is null.
function street(line) {
  const tokens = upper(line).replace(/\./g, '').split(' ').filter(Boolean)
  // Vacant land has a street but no number, or the number 0.
  const printed = /^\d+(?:-?[A-Z]|-\d+)?$/.test(tokens[0]) ? tokens.shift() : null
  const street_number = /^0*$/.test(printed ?? '') ? null : printed
  const name = tokens.join(' ')
  if (
    !/[A-Z]/.test(name) ||
    /\b(?:UNASSIGNED|UNKNOWN|NONE|NULL|TBD|VACANT|NO ADDRESS|UNAVAILABLE|N\/A|UNDETERMINED|NOT ASSIGNED|UNNAMED)\b|[,&/]/.test(name) ||
    /\b(APT|STE|UNIT|SUITE)\b|#/.test(name)
  )
    return { street_number, street_name: null, street_pre_directional_text: null, street_post_directional_text: null, street_suffix_type: null }
  const dir = (s) => /^(N|S|E|W|NE|NW|SE|SW)$/.test(s)
  const post = tokens.length > 1 && dir(tokens[tokens.length - 1]) ? tokens.pop() : null
  const suffixes = {
    STREET: 'ST',
    ROAD: 'RD',
    PLACE: 'PL',
    DRIVE: 'DR',
    TRACE: 'TRCE',
    CIRCLE: 'CIR',
    AVENUE: 'AVE',
    COURT: 'CT',
    LANE: 'LN',
    BOULEVARD: 'BLVD',
    TRAIL: 'TRL',
    PARKWAY: 'PKWY',
    HIGHWAY: 'HWY',
    TERRACE: 'TER',
  }
  const last = tokens[tokens.length - 1]
  const suffix = suffixes[last] || last
  const hasSuffix = tokens.length > 1 && isSuffix(suffix)
  if (hasSuffix) tokens.pop()
  const pre = tokens.length > 1 && dir(tokens[0]) ? tokens.shift() : null
  return {
    street_number,
    street_name: tokens.join(' '),
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: hasSuffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
  }
}

function date(s) {
  const v = tidy(s)
  if (!v) return null
  const numeric = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v)
  const raw = numeric
    ? numeric[3] + '-' + numeric[1].padStart(2, '0') + '-' + numeric[2].padStart(2, '0')
    : v
  const day = new Date(raw + 'T00:00:00Z')
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === raw ? raw : null
}

function number(value) {
  const text = tidy(value).replace(/[$,]/g, '')
  return /^-?(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : null
}

const root = 'https://publicaccess.claytoncountyga.gov'
async function cards({ input, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  const required = ['residential', 'report', 'transfers']
  const names = new Set(captures.map((c) => c.name))
  if (
    names.size !== captures.length ||
    required.some((key) => !names.has(key)) ||
    captures.some((c) => !required.includes(c.name))
  )
    throw invalidSourceRecord;
  const req = (n) => captures.find((c) => c.name === n).request
  const tables = {}
  let id, year, site, primary, moreBuildings
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  const source = (n) => 'source_http_request_' + n.replace(/-/g, '_')
  async function emit(type, name, fields, ...sources) {
    await writeJson(name, fields)
    for (const n of sources) await link(type + '_has_source_http_request', name, source(n))
  }
  for (const { name: key, request } of captures) {
    if (request.method !== 'GET' || !request.url.startsWith(root + '/'))
      throw Error('Unexpected Clayton request')
    await writeJson(source(key), request)
    const doc = input.capture_documents?.[key]
    if (doc) await link('source_http_request_has_source_document', source(key), doc)
    if (key === 'report' || key === 'transfers') continue
    const q = request.multiValueQueryString
    const $ = load(await readCapture(key))
    const prior = /^dek-profile-(\d{4})$/.exec(key)?.[1]
    const mode = prior ? 'dek_profile' : key.replace(/-/g, '_')
    const pin = $('#hdXPin').attr('value')
    const line = $('h1 td.DataletHeaderBottom[align="right"]')
    const current = upper(line.text())
    const y = $('#hdXTaxYr').attr('value')
    if (
      request.url !== root + '/Datalets/Datalet.aspx' ||
      !/^\d{5}[A-Z]? [A-Z0-9]{4,7}$/.test(pin) ||
      String(q.pin) !== pin ||
      $('#hdPin').attr('value') !== pin ||
      tidy($('h1 td.DataletHeaderTop').first().text()) !== 'PARID: ' + pin ||
      String(q.mode) !== mode ||
      $('#hdMode').attr('value') !== upper(mode) ||
      line.length !== 1 ||
      (id && id !== pin) ||
      !/^\d{4}$/.test(y) ||
      $('#hdTaxYear').attr('value') !== y ||
      (prior || year || y) !== y ||
      q.taxyr?.[0] !== prior
    )
      throw invalidSourceRecord;
    if (!prior && (!year || key === required[0])) {
      primary = key
      year = y
    }
    // An address that differs between the pages is not known.
    site = id && site !== current ? '' : current
    id = pin
    const empty = !$('div[id^="datalet_div"]').length
    if (empty && !/-- No Data --/.test($('.holder').text())) throw invalidSourceRecord;
    const sections = {}
    $('div[id^="datalet_div"]').each((_, div) => {
      const key = $(div).attr('name')
      const rows = []
      $(div)
        .find('table[id] tr')
        .each((_, tr) => {
          const cells = $(tr)
            .children('td')
            .toArray()
            .map((td) => tidy($(td).text()))
          if (cells.some(Boolean)) rows.push(cells)
        })
      if (sections[key] || (!prior && tables[key])) throw Error('Duplicate section ' + key)
      sections[key] = rows
      if (!prior) tables[key] = rows
    })
    if (mode === 'residential') {
      // The site says when a parcel has no residential card.
      if (!sections.RESIDENTIAL && !/-- No Data --/.test($('.holder').text())) throw invalidSourceRecord;
      moreBuildings = $('a[title="next page"]').length > 0
    }
  }
  if (!id || !year) throw invalidSourceRecord;
  const fields = (k) => Object.fromEntries(tables[k] || [])

  // The right-hand parcel header supplies the situs street. The owner table gives mailing data only.
  await emit(
    'normalized_address',
    'normalized_address',
    {
      ...street(site),
      city_name: null,
      postal_code: null,
      plus_four_postal_code: null,
      state_code: 'GA',
      country_code: 'US',
      county_name: 'Clayton',
      route_number: null,
      unit_identifier: null,
    },
    primary,
  )
  async function property(extra = {}, ...sources) {
    await emit(
      'property',
      'property',
      {
        parcel_identifier: id,
        property_type: 'LandParcel',
        property_legal_description_text: null,
        ...extra,
      },
      ...new Set([primary, ...sources]),
    )
    await link('property_has_address', 'property', 'normalized_address')
    // Required location relation. The header gives no survey or plat fields.
    await emit(
      'location',
      'location',
      { township: null, range: null, section: null, block: null },
      primary,
    )
    await link('property_has_location', 'property', 'location')
  }

  return { fields, hasBuilding: Boolean(tables.RESIDENTIAL), moreBuildings, year: +year, property, id, emit, link, req, readCapture }
}

// CSVSales includes separate instruments even when dates and consideration coincide.
async function transfers({ readCapture, req, fields, year, id, emit, link }) {
  const report = req('report'),
    download = req('transfers')
  const q = report.multiValueQueryString
  const token = download.multiValueQueryString.d
  const page = load(await readCapture('report'))
  if (
    report.url !== root + '/reports/ShowReport.aspx' ||
    String(q.parid) !== id ||
    String(q.taxyr) !== String(year) ||
    String(q.reportClass) !== 'CSVSales' ||
    download.url !== root + '/reports/showreport.aspx' ||
    String(download.multiValueQueryString.internal) !== 'csv' ||
    !/^[a-f0-9-]{36}$/i.test(String(token)) ||
    page('body').attr('onload') !== "window.location = 'showreport.aspx?internal=csv&d=" + token + "'"
  )
    throw invalidSourceRecord;
  const lines = (await readCapture('transfers')).trim().split(/\r?\n/)
  if (
    lines.shift() !== '"parid","sale_date","sale_price","sale_key","book","page","grantor","grantee"'
  )
    throw Error('Missing Sales CSV')
  const stated = []
  for (const line of new Set(lines)) {
    // Some names have quotes that the county does not double.
    const quoted = line.match(/"(?:[^"]|"")*"/g)
    const parts = quoted?.length === 8 && quoted.join(',') === line
      ? quoted.map((s) => s.slice(1, -1).replace(/""/g, '"'))
      : line.slice(1, -1).split('","')
    if (parts.length !== 8) continue
    const [pin, when, amount, key, book, page, grantor, grantee] = parts.map(tidy)
    if (pin !== id) throw invalidSourceRecord;
    const day = date(when.replace(/ 12:00:00 AM$/, ''))
    if (!day || !/^\d+$/.test(key)) continue
    stated.push({ day, price: number(amount) < 0 ? null : number(amount), key, book, page, grantor, grantee })
  }
  // Two different rows with one key do not say which is the sale.
  const sales = stated.filter((s) => stated.every((o) => o === s || o.key !== s.key))
  if (!sales.length) throw noSale
  // The portal may leave the summary blank even with dated CSV instruments,
  // and a parcel without a residential card has none.
  const latest = fields('APPEAL_SALE_INFO')
  const newest = sales.map((s) => s.day).sort().pop()
  const day = date(latest['Latest Sale Date'])
  const price = number(latest['Sale Price'])
  const matches = sales.filter((s) => s.day === newest && (price === null || s.price === price))
  const summarized = day === newest && matches.length === 1 ? matches[0] : null
  // The parcel has one latest sale. Of several instruments of one day it is the one
  // the summary states, then the one with the highest price: the others are often nominal.
  const chosen = (s) => day === newest && price !== null && s.price === price
  sales.sort(
    (a, b) =>
      b.day.localeCompare(a.day) || chosen(b) - chosen(a) || (b.price ?? -1) - (a.price ?? -1) || b.key.localeCompare(a.key),
  )
  await emit(
    'file',
    'file',
    {
      name: 'Clayton County Sales ' + id,
      original_url:
        report.url +
        '?reportClass=CSVSales&parid=' +
        encodeURIComponent(id) +
        '&taxyr=' +
        year +
        '&jur=000&internal=',
    },
    'report',
    'transfers',
  )
  await link('property_has_file', 'property', 'file')
  for (const [i, s] of sales.entries()) {
    const name = 'sales_history_' + s.key
    const facts = { ownership_transfer_date: s.day }
    if (s.price !== null) facts.purchase_price_amount = s.price
    await emit(
      'sales_history',
      name,
      facts,
      'transfers',
      ...(s === summarized ? ['residential'] : []),
    )
    if (i === 0) await link('property_has_sales_history', 'property', name)
    if (i === 0) await link('sales_history_has_file', name, 'file')
  }
}

async function mapPreparedRecord(ctx) {
  const c = await cards(ctx)
  const home = c.fields('RESIDENTIAL')
  // Only the first building's card is captured. It does not speak for the others.
  const known = !c.moreBuildings && number(home.Year) === c.year
  const built = known ? number(home['Year Built']) : null
  await c.property({
    // Without a residential card the parcel can be vacant, commercial or public.
    ...(c.hasBuilding ? { property_usage_type: 'Residential' } : {}),
    ...(built > 0 && built <= c.year ? { property_structure_built_year: built } : {}),
    ...(known && home['% Complete'] === '100%' ? { build_status: 'Improved' } : {}),
  })
  await transfers(c)
}

const invalidSourceRecord = Symbol("invalidSourceRecord")
const noSale = Symbol("noSale")


async function transformReport(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  // Other consumers use these captures from the same unchanged source archive.
  const other = new Set(["dek-profile","dek-profile-#","land","oby","permits-summary","value-history-main"])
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
    })
  } catch (error) {
    if (error === noSale) return context.skip('NO_QUALIFYING_SALE')
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}

// Read only this report's captures. Keep original request objects and map
// each local name back to the actual embedded document in the shared ZIP.
export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  const captures = [], names = new Map(), documents = Object.create(null)
  for (const item of archive.captures) {
    const parts = /^([cst]+)-(.+)$/.exec(item?.name)
    if (!parts || !item.request) return context.reject('INVALID_CAPTURE_METADATA')
    if (!parts[1].includes('c')) continue
    const name = parts[2]
    if (names.has(name)) return context.reject('DUPLICATE_CAPTURE')
    names.set(name, item.name)
    documents[name] = context.input.capture_documents?.[item.name]
    captures.push({ ...item, name })
  }
  if (!captures.length) return context.reject('MISSING_REPORT')
  function resolve(name) {
    if (!names.has(name)) throw Error('UNKNOWN_CAPTURE')
    return names.get(name)
  }
  return transformReport({
    ...context,
    input: { ...context.input, capture_documents: documents, captures: { ...archive, captures } },
    readCapture: name => context.readCapture(resolve(name)),
    readCaptureBytes: name => context.readCaptureBytes(resolve(name)),
  })
}
