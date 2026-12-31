import { load } from 'cheerio'
const tidy = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const upper = (s) => tidy(s).toUpperCase()
// The cells each table row came from, so map() can attribute values to them.
const cellsOf = Symbol('cells')
// CSS path from the nearest uniquely-identified ancestor to node, in the form map() resolves directly.
function selectorOf($, node) {
  const steps = []
  for (let el = node; el && el.type === 'tag'; el = el.parent) {
    const id = el.attribs?.id
    if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && $('[id="' + id + '"]').length === 1)
      return ['#' + id, ...steps].join(' > ')
    if (el.name === 'html') return ['html', ...steps].join(' > ')
    steps.unshift(el.name + ':nth-child(' + ($(el).prevAll().length + 1) + ')')
  }
  return ['html', ...steps].join(' > ')
}
// The value cell of the last row with this label, the one Object.fromEntries keeps.
function cellOf(rows, label) {
  let cell
  for (const row of rows || []) if (row[0] === label) cell = row[cellsOf][1]
  return cell
}
function street(line) {
  const tokens = upper(line).replace(/\./g, '').split(' ')
  const street_number = tokens.shift()
  if (
    !/^[1-9]\d*[A-Z]?$/.test(street_number) ||
    !tokens.length ||
    !/[A-Z]/.test(tokens.join('')) ||
    /\b(?:UNASSIGNED|UNKNOWN|NONE|NULL|TBD|VACANT|NO ADDRESS|UNAVAILABLE|N\/A|UNDETERMINED|NOT ASSIGNED|UNNAMED)\b|[,&/]/.test(
      upper(line),
    ) ||
    /\b(APT|STE|UNIT|SUITE)\b|#/.test(upper(line))
  )
    throw invalidSourceRecord;
  const dir = (s) => /^(N|S|E|W|NE|NW|SE|SW)$/.test(s)
  const post = dir(tokens[tokens.length - 1]) ? tokens.pop() : null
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
  const hasSuffix =
    tokens.length > 1 &&
    /^(ST|RD|PL|DR|TRCE|CIR|AVE|CT|LN|BLVD|TRL|PKWY|HWY|TER|WAY|PT|CV|XING|PASS|RDG|PLZ|WALK|PATH|RUN|SQ|BND|GLN|LOOP|VW|HL|CRK|GRV|MNR|MDW|VLY|PARK|HTS|LNDG|SPGS|LK)$/.test(
      suffix,
    )
  if (hasSuffix) tokens.pop()
  const pre = tokens.length > 1 && dir(tokens[0]) ? tokens.shift() : null
  // A single letter inside a name with a street type is an initial.
  const initial = (s, i) => hasSuffix && s.length === 1 && i > 0 && i < tokens.length - 1
  if (!tokens.length || tokens.some((s, i) => dir(s) && !initial(s, i))) throw Error('Ambiguous street direction')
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
  if (!/^\d{4}-\d\d-\d\d$/.test(raw) || new Date(raw).toISOString().slice(0, 10) !== raw)
    throw invalidSourceRecord;
  return raw
}

function number(value) {
  const text = tidy(value).replace(/[$,]/g, '')
  if (!text) return null
  if (!/^-?\d*(?:\.\d+)?$/.test(text) || !Number.isFinite(Number(text)))
    throw Error('Invalid county number')
  return Number(text)
}

const root = 'https://publicaccess.claytoncountyga.gov'
async function cards({ input, map, readCapture, writeJson, writeRelationship }) {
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
  const docs = {}, heads = {}, origin = {}, classes = {}
  const tables = {}
  let id, year, site, primary, moreBuildings
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  const source = (n) => 'source_http_request_' + n.replace(/-/g, '_')
  async function emit(type, name, fields, ...sources) {
    classes[name] = type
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
    docs[key] = $
    const prior = /^dek-profile-(\d{4})$/.exec(key)?.[1]
    const mode = prior ? 'dek_profile' : key.replace(/-/g, '_')
    const pin = $('#hdXPin').attr('value')
    const line = $('h1 td.DataletHeaderBottom[align="right"]')
    const current = upper(line.text())
    const y = $('#hdXTaxYr').attr('value')
    heads[key] = { site: line[0], pin: $('h1 td.DataletHeaderTop').first()[0] }
    if (
      request.url !== root + '/Datalets/Datalet.aspx' ||
      !/^\d{5}[A-Z]? [A-Z0-9]{4,7}$/.test(pin) ||
      String(q.pin) !== pin ||
      $('#hdPin').attr('value') !== pin ||
      tidy($('h1 td.DataletHeaderTop').first().text()) !== 'PARID: ' + pin ||
      String(q.mode) !== mode ||
      $('#hdMode').attr('value') !== upper(mode) ||
      line.length !== 1 ||
      !current ||
      (id && id !== pin) ||
      (site && site !== current) ||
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
    id = pin
    site = current
    if (
      !$('div[id^="datalet_div"]').length &&
      !(
        ['residential', 'oby', 'permits_summary', 'tax_by_authority'].includes(mode) &&
        /-- No Data --/.test($('.holder').text())
      )
    )
      throw invalidSourceRecord;
    const sections = {}
    $('div[id^="datalet_div"]').each((_, div) => {
      const key = $(div).attr('name')
      const rows = []
      $(div)
        .find('table[id] tr')
        .each((_, tr) => {
          const tds = $(tr).children('td').toArray()
          const cells = tds.map((td) => tidy($(td).text()))
          cells[cellsOf] = tds
          if (cells.some(Boolean)) rows.push(cells)
        })
      if (sections[key] || (!prior && tables[key])) throw Error('Duplicate section ' + key)
      sections[key] = rows
      if (!prior) tables[key] = rows
    })
    if (!prior) for (const name in sections) origin[name] = key
    if (mode === 'residential') {
      // The site says when a parcel has no residential card.
      if (!sections.RESIDENTIAL && !/-- No Data --/.test($('.holder').text())) throw invalidSourceRecord;
      moreBuildings = $('a[title="next page"]').length > 0
    }
  }
  if (!id || !year) throw invalidSourceRecord;
  const fields = (k) => Object.fromEntries(tables[k] || [])
  // Attribute entity fields to the page cells that supplied them. Call after the entity's emit.
  const cite = (key, nodes, entity, ...names) => {
    for (const node of [nodes].flat()) {
      if (!node) throw Error('Missing source cell for ' + entity)
      const selector = selectorOf(docs[key], node)
      for (const field of names) map(key, selector, { entity, field, class: classes[entity] })
    }
  }
  // A labelled field of a current-year section, or one cell of a section row.
  const fromField = (section, label, entity, ...names) =>
    cite(origin[section], cellOf(tables[section], label), entity, ...names)
  const fromCell = (section, row, column, entity, ...names) =>
    cite(origin[section], row[cellsOf][column], entity, ...names)
  // The parcel header: the situs street and the PARID line.
  const fromHead = (key, part, entity, ...names) => cite(key, heads[key][part], entity, ...names)
  // Street fields read from a line, without the constants.
  const present = (value, ...names) => names.filter((n) => value[n] != null)
  const streetFields = ['street_number', 'street_name', 'street_suffix_type',
    'street_pre_directional_text', 'street_post_directional_text']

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
  fromHead(primary, 'site', 'normalized_address', ...present(street(site), ...streetFields))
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
    // Every cited page shows the parcel number in its header.
    for (const n of new Set([primary, ...sources])) fromHead(n.replace(/_/g, '-'), 'pin', 'property', 'parcel_identifier')
    await link('property_has_address', 'property', 'normalized_address')
    // Required location relation. The header gives no survey or plat fields,
    // so the empty location cites no source.
    await emit('location', 'location', { township: null, range: null, section: null, block: null })
    await link('property_has_location', 'property', 'location')
  }

  return { fields, hasBuilding: Boolean(tables.RESIDENTIAL), moreBuildings, year: +year, property, id, emit, link, req, readCapture,
    fromField }
}

// CSVSales includes separate instruments even when dates and consideration coincide.
async function transfers({ readCapture, req, fields, hasBuilding, year, id, emit, link, fromField }) {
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
    lines.shift() !== '"parid","sale_date","sale_price","sale_key","book","page","grantor","grantee"' ||
    !lines.length
  )
    throw Error('Missing Sales CSV')
  const seen = new Set()
  const sales = lines
    .map((line) => {
      const parts = line.match(/"(?:[^"]|"")*"/g)
      if (parts?.length !== 8 || parts.join(',') !== line) throw Error('Unrecognized transfer row')
      const [pin, when, amount, key, book, page, grantor, grantee] = parts.map((s) =>
        tidy(s.slice(1, -1).replace(/""/g, '"')),
      )
      const day = date(when.replace(/ 12:00:00 AM$/, ''))
      const price = number(amount)
      if (pin !== id || !day || !/^\d+$/.test(key) || seen.has(key) || price < 0)
        throw invalidSourceRecord;
      seen.add(key)
      return { day, price, key, book, page, grantor, grantee }
    })
    .sort((a, b) => (a.day === b.day ? b.key.localeCompare(a.key) : b.day.localeCompare(a.day)))
  const latest = fields('APPEAL_SALE_INFO')
  // The portal may leave the summary blank even with dated CSV instruments,
  // and a parcel without a residential card has none.
  // Keep ties ambiguous unless the supplied summary selects one instrument.
  if (hasBuilding && !Object.prototype.hasOwnProperty.call(latest, 'Latest Sale Date')) throw invalidSourceRecord
  const day = date(latest['Latest Sale Date'])
  const price = number(latest['Sale Price'])
  const newest = sales[0].day
  if (day && day !== newest) throw invalidSourceRecord
  const matches = sales.filter((s) => s.day === newest && (price === null || s.price === price))
  if (matches.length !== 1) throw invalidSourceRecord
  const latestIndex = sales.indexOf(matches[0])
  if (latestIndex > 0) sales.unshift(...sales.splice(latestIndex, 1))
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
      ...(i === 0 && day ? ['residential'] : []),
    )
    // Values read from the Sales CSV cannot be attributed. The summary that repeats them can.
    if (i === 0 && day) {
      fromField('APPEAL_SALE_INFO', 'Latest Sale Date', name, 'ownership_transfer_date')
      if (price !== null) fromField('APPEAL_SALE_INFO', 'Sale Price', name, 'purchase_price_amount')
    }
    if (i === 0) await link('property_has_sales_history', 'property', name)
    if (i === 0) await link('sales_history_has_file', name, 'file')
  }
}

async function mapPreparedRecord(ctx) {
  const c = await cards(ctx)
  const home = c.fields('RESIDENTIAL')
  if (c.hasBuilding && number(home.Year) !== c.year) throw invalidSourceRecord;
  // Only the first building's card is captured. It does not speak for the others.
  const built = c.moreBuildings ? null : number(home['Year Built'])
  const extra = {
    // Without a residential card the parcel can be vacant, commercial or public.
    ...(c.hasBuilding ? { property_usage_type: 'Residential' } : {}),
    ...(built > 0 && built <= c.year ? { property_structure_built_year: built } : {}),
    ...(!c.moreBuildings && home['% Complete'] === '100%' ? { build_status: 'Improved' } : {}),
  }
  await c.property(extra)
  if (extra.property_structure_built_year)
    c.fromField('RESIDENTIAL', 'Year Built', 'property', 'property_structure_built_year')
  if (extra.build_status) c.fromField('RESIDENTIAL', '% Complete', 'property', 'build_status')
  // The residential dwelling card is what makes the parcel Residential.
  if (extra.property_usage_type && home['Card #'] != null)
    c.fromField('RESIDENTIAL', 'Card #', 'property', 'property_usage_type')
  await transfers(c)
}

const invalidSourceRecord = Symbol("invalidSourceRecord")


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
  const mapped = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
      map: (...args) => { mapped.push(args) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
  for (const args of mapped) await context.map(...args)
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
    map: (name, ...args) => context.map(resolve(name), ...args),
  })
}
