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
  const required = ['dek-profile', 'value-history-main', 'tax-by-authority']
  const names = new Set(captures.map((c) => c.name))
  if (
    names.size !== captures.length ||
    required.some((key) => !names.has(key)) ||
    captures.some((c) => !required.includes(c.name) && !/^dek-profile-(\d{4})$/.test(c.name))
  )
    throw invalidSourceRecord;
  const req = (n) => captures.find((c) => c.name === n).request
  const docs = {}, heads = {}, origin = {}, classes = {}
  const tables = {},
    profiles = new Map()
  let id, year, site, primary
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
        (prior || ['oby', 'permits_summary', 'tax_by_authority'].includes(mode)) &&
        /-- No Data --/.test($('.holder').text())
      )
    )
      throw invalidSourceRecord;
    // The parcel did not exist yet in that year.
    if (prior && !$('div[id^="datalet_div"]').length) continue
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
    if (mode === 'dek_profile') {
      const summary = Object.fromEntries(sections.DEK_PROFILE || [])
      const status = sections.DEK_PROF_C1
      if (
        summary['Tax Year'] !== y ||
        profiles.has(y) ||
        status?.length !== 2 ||
        !/^Total *Millage Rate$/.test(status[0][5])
      )
        throw invalidSourceRecord;
      profiles.set(y, {
        source: key,
        rate: number(status[1][5]),
        billing: sections.DEK_PROF_C6,
        assessed: number(sections.DEK_PROF_C7?.slice(-1)[0]?.[2]),
        district: summary['Tax District/Description'],
        code: Object.fromEntries(sections.DEK_PROF_C2_2 || []).Exemptions,
        cells: {
          rate: status[1][cellsOf][5],
          year: cellOf(sections.DEK_PROFILE, 'Tax Year'),
          district: cellOf(sections.DEK_PROFILE, 'Tax District/Description'),
          code: cellOf(sections.DEK_PROF_C2_2, 'Exemptions'),
        },
      })
      if (!prior)
        for (const opt of $('#DTLNavigator_ddTaxYear option').toArray()) {
          const other = $(opt).attr('value')
          if (other !== y && !captures.some((c) => c.name === 'dek-profile-' + other))
            throw invalidSourceRecord;
        }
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
  const rows = (k) => (tables[k] || []).slice(1).filter((a) => !/^Total:?$/i.test(a[0]))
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
  async function file(mode, label) {
    const key = mode.replace(/_/g, '-')
    await emit(
      'file',
      'file',
      {
        name: 'Clayton County ' + label + ' ' + id,
        original_url: req(key).url + '?mode=' + mode + '&UseSearch=no&pin=' + encodeURIComponent(id),
      },
      key,
    )
    await link('property_has_file', 'property', 'file')
  }
  return { rows, fields, year: +year, property, file, id, site, profiles, emit, link, req, readCapture,
    cite, fromField, fromCell }
}
// Tax Commissioner amounts are cycle bills including charges to date. Paid
// and due columns are neither additional taxes nor original assessments.
async function assessments({ year, rows, fields, emit, link, profiles, cite, fromCell }) {
  if (number(fields('DEK_PROFILE')['Tax Year']) !== year) throw invalidSourceRecord;
  const totals = new Map()
  const cycles = new Set()
  // The rows that supplied each year's values.
  const bills = new Map(), values = new Map(), assessed = new Map()
  function entry(y) {
    if (!/^\d{4}$/.test(y)) throw Error('Bad tax year')
    if (!totals.has(y))
      totals.set(y, {
        tax_year: Number(y),
        property_building_amount: null,
        monthly_tax_amount: null,
        period_start_date: null,
        period_end_date: null,
      })
    return totals.get(y)
  }
  for (const row of rows('DEK_PROF_C6')) {
    const [y, cycle, billed] = row
    const key = y + '/' + cycle
    if (cycles.has(key) || number(billed) === null) throw Error('Duplicate or empty bill')
    cycles.add(key)
    const tax = entry(y)
    bills.set(y, [...(bills.get(y) || []), row])
    tax.yearly_tax_amount = Math.round(((tax.yearly_tax_amount || 0) + number(billed)) * 100) / 100
    const rate = profiles.get(y)?.rate
    if (rate != null) tax.millage_rate = rate
  }
  if (!cycles.size || !totals.has(String(year))) throw invalidSourceRecord;
  const bill = profiles.get(String(year)).billing
  const total = bill[bill.length - 1]
  if (
    !/^Total:?$/i.test(total[0]) ||
    Math.round(number(total[2]) * 100) !==
      [...totals.values()].reduce((n, t) => n + Math.round(t.yearly_tax_amount * 100), 0)
  )
    throw Error('Tax billing total mismatch')
  if (!rows('VALUE_HISTORY_MAIN').length || !rows('VALUE_HIST_ASMT').length)
    throw invalidSourceRecord;
  for (const row of rows('VALUE_HISTORY_MAIN')) {
    const [y, land, building, , total] = row
    const tax = entry(y)
    values.set(y, row)
    if (tax.property_market_value_amount !== undefined) throw invalidSourceRecord;
    tax.property_building_amount = number(building)
    if (land) tax.property_land_amount = number(land)
    if (total) tax.property_market_value_amount = number(total)
  }
  for (const row of rows('VALUE_HIST_ASMT')) {
    const [y, , , value] = row
    if (!value || entry(y).property_assessed_value_amount != null)
      throw Error('Duplicate or missing assessment')
    entry(y).property_assessed_value_amount = number(value)
    assessed.set(y, row)
  }
  for (const [y, profile] of profiles) {
    if (
      JSON.stringify(profile.billing) !== JSON.stringify(bill) ||
      !totals.has(y) ||
      (profile.assessed != null && profile.assessed !== totals.get(y).property_assessed_value_amount)
    )
      throw invalidSourceRecord;
  }
  for (const [y, tax] of totals) {
    const sources = []
    const profile = profiles.get(y)
    if (profile && profile.source !== 'dek-profile') sources.push(profile.source)
    if (tax.yearly_tax_amount != null) sources.push('dek_profile')
    if (tax.property_market_value_amount != null || tax.property_assessed_value_amount != null)
      sources.push('value_history_main')
    if (!sources.length) throw Error('Empty assessment')
    const name = 'tax_' + y
    await emit('tax', name, tax, ...sources)
    if (profile) {
      cite(profile.source, profile.cells.year, name, 'tax_year')
      if (tax.millage_rate != null) cite(profile.source, profile.cells.rate, name, 'millage_rate')
    }
    for (const row of bills.get(y) || []) {
      fromCell('DEK_PROF_C6', row, 0, name, 'tax_year')
      fromCell('DEK_PROF_C6', row, 2, name, 'yearly_tax_amount')
    }
    const row = values.get(y)
    if (row) {
      fromCell('VALUE_HISTORY_MAIN', row, 0, name, 'tax_year')
      if (tax.property_land_amount != null) fromCell('VALUE_HISTORY_MAIN', row, 1, name, 'property_land_amount')
      if (tax.property_building_amount != null)
        fromCell('VALUE_HISTORY_MAIN', row, 2, name, 'property_building_amount')
      if (tax.property_market_value_amount != null)
        fromCell('VALUE_HISTORY_MAIN', row, 4, name, 'property_market_value_amount')
    }
    if (assessed.has(y)) {
      fromCell('VALUE_HIST_ASMT', assessed.get(y), 0, name, 'tax_year')
      fromCell('VALUE_HIST_ASMT', assessed.get(y), 3, name, 'property_assessed_value_amount')
    }
    await link('property_has_tax', 'property', name)
    await link('tax_has_file', name, 'file')
  }
}
// Only published H1 and H5 categories. Neither implies a dollar amount.
function exemption(code) {
  return { H1: 'Homestead', H5: 'Wid/Vet/Dis' }[code]
}

async function mapPreparedRecord(ctx) {
  const c = await cards(ctx)
  const residential = / - Residential/.test(c.fields('DEK_PROF_C2_2')['Property Class'])
  await c.property(residential ? { property_usage_type: 'Residential' } : {})
  if (residential) c.fromField('DEK_PROF_C2_2', 'Property Class', 'property', 'property_usage_type')
  await c.file('dek_profile', 'Tax Commissioner summary')
  await assessments(c)
  const code = c.profiles.get(String(c.year)).code
  if (exemption(code)) {
    await c.emit(
      'tax_exemption',
      'tax_exemption',
      { exemption_type: exemption(code), tax_year: c.year },
      'dek_profile',
    )
    c.fromField('DEK_PROF_C2_2', 'Exemptions', 'tax_exemption', 'exemption_type')
    c.fromField('DEK_PROFILE', 'Tax Year', 'tax_exemption', 'tax_year')
    await c.link('tax_has_exemptions', 'tax_' + c.year, 'tax_exemption')
  }
  // The group has one direct authority edge. Retain all other current codes
  // via their source links. GOV credits repeat the taxing authority.
  const seen = new Map()
  for (const [i, row] of c.rows('TAX_BY_AUTHORITY').entries()) {
    const [code, , title] = row
    if (!code || !title) throw Error('Incomplete authority')
    if (seen.has(code) && seen.get(code) !== title) throw Error('Conflicting authority')
    if (seen.has(code)) continue
    seen.set(code, title)
    const name = 'tax_authority_' + i
    const category = /^COUNTY/.test(code)
      ? 'County'
      : /^SCHOOL/.test(code)
        ? 'School District'
        : /^FIRE/.test(code)
          ? 'Fire District'
          : /CITY/.test(title)
            ? 'Municipal'
            : null
    await c.emit(
      'tax_authority',
      name,
      { authority_name: title, authority_account_identifier: code, authority_category: category },
      'tax_by_authority',
    )
    c.fromCell('TAX_BY_AUTHORITY', row, 2, name, 'authority_name')
    c.fromCell('TAX_BY_AUTHORITY', row, 0, name, 'authority_account_identifier')
    // The category comes from the code, or for a city from the name.
    if (category)
      c.fromCell('TAX_BY_AUTHORITY', row, category === 'Municipal' ? 2 : 0, name, 'authority_category')
    if (code === 'COUNTY - OPER') {
      await c.link('property_has_tax_authority', 'property', name)
      await c.link('tax_has_authority', 'tax_' + c.year, name)
    }
  }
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
  const input = context.input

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
    if (!parts[1].includes('t')) continue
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
