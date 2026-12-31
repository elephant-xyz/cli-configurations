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
    throw invalidSourceRecord;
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

async function context(ctx) {
  const { input, map, readCapture, writeJson, writeRelationship } = ctx
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const requests = {}
  for (const { name, request } of input.captures.captures) {
    const key = 'source_http_request_' + name.replace(/-/g, '_')
    requests[name] = key
    await writeJson(key, request)
    await link('source_http_request_has_source_document', key, input.capture_documents[name])
  }
  async function put(type, key, value, ...sources) {
    await writeJson(key, value)
    for (const src of sources) if (requests[src]) await link(type + '_has_source_http_request', key, requests[src])
  }
  // Record which Summary cell supplied each written field. Call it only for written fields.
  const from = ($, node, entity, ...names) => {
    const selector = selectorOf($, node)
    for (const field of names) map('summary', selector, { entity, field })
  }

  const request = (name) => input.captures.captures.find((c) => c.name === name)?.request
  // A parcel found by a wide search has no search page. Its Summary names the parcel.
  const id = request('history')
    ? decodeURIComponent(request('history').body.split('SearchCriteria.Criteria1=')[1])
    : /<th[^>]*>\s*PARCEL\s*<\/th>\s*<td[^>]*>\s*([^<]*?)\s*<\/td>/.exec(await readCapture('summary'))?.[1]
  if (!/^[A-Z0-9]{3,5} +[A-Z0-9]{3,6}$/.test(id)) throw invalidSourceRecord;
  return { put, link, id, request, from }
}
import { load } from 'cheerio'

function table($, selector) {
  const result = []
  $(selector).each((_, row) => {
    const cells = []
    // Keep each row's cells, so a value can be attributed to the cell it came from.
    cells.nodes = $(row).children('th,td').toArray()
    $(row)
      .children('th,td')
      .each((_, el) => cells.push(text($(el).text())))
    if (cells.length) result.push(cells)
  })
  return result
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

// What a tax bill says about itself: the number that its text shows, and the parameters of the link to its
// payment history, sorted and as printed.
function billIdentity(html, $) {
  const numbers = [...$('body').text().matchAll(/Bill No:\s*(\S+)/g)].map((m) => m[1])
  const links = [...html.replaceAll('&amp;', '&').matchAll(/(["'])[^"']*TaxHistory\?(.*?)\1/gs)]
  return [...new Set([...numbers, ...links.map((m) => m[2].split('&').sort().join('&'))])].join(' ')
}

// The annual bills of a parcel whose newest bill is paid. The history adds late charges to the
// tax of older years, so their tax amount stays empty.
function summaryRecords(html, summary, history, facts, c) {
  const bills = table(summary, '#collapseTaxInfo tbody tr')
  const [number, year, type, base, , , , due] = bills[0] ?? []
  const { pcliID, pan } = c.request('summary').multiValueQueryString ?? {}
  if (
    bills.length !== 1 || number !== facts['BILL NUMBER'] || type !== 'REAL' || !due || money(due) !== 0 ||
    year !== history[0]?.[0] || !isNewestBill(html, pcliID + ',' + pan, history.map((r) => r[0]))
  )
    throw invalidSourceRecord;
  return history.map(([y], i) => ({
    ParcelNumber: c.id, ParcelID: c.id, PropertyType: 'Real', PhysAddress: facts['PROPERTY ADDRESS'],
    tyYEAR: Number(y), tyYEAR_BILLING: Number(y), TotalTax: null,
    ...(i === 0 && {
      TotalTax: money(base), BalanceDue: 0, BillNum: number, Account: facts['ACCOUNT NUMBER'], ParcelInfoID: Number(pcliID),
    }),
  }))
}

async function assessment(ctx, c) {
  const html = await ctx.readCapture('summary')
  const summary = load(html)
  const factRows = table(summary, '#collapseParcelInfo tr')
  const facts = Object.fromEntries(factRows)
  const cells = Object.fromEntries(factRows.map((r) => [r[0], r.nodes[1]]))
  const history = table(summary, '#collapseTaxHistory tr').filter((r) => /^\d{4}$/.test(r[0]))

  const searched = !!c.request('history')
  const m = searched && /"data":\{"Data":(\[.*?\]),"Total":(\d+)/.exec(await ctx.readCapture('history'))
  if (searched && !m) throw Error('Missing tax records')
  const records = (m ? JSON.parse(m[1]) : summaryRecords(html, summary, history, facts, c)).sort((a, b) => b.tyYEAR - a.tyYEAR)
  const current = records[0],
    settled = records.find((r) => r.BalanceDue === 0)
  if (
    !settled ||
    !current.ParcelID || current.PhysAddress === c.id ||
    (m && records.length !== Number(m[2])) ||
    records.some(
      (r) =>
        r.ParcelNumber !== c.id ||
        r.PropertyType !== 'Real' ||
        r.ParcelID !== current.ParcelID ||
        // Older years can print another street for the same parcel. The two
        // parcel identifiers tie the years together, not the address.
        !Number.isInteger(r.tyYEAR),
    ) ||
    text(c.id) !== facts.PARCEL ||
    settled.Account !== facts['ACCOUNT NUMBER'] ||
    settled.BillNum !== facts['BILL NUMBER'] ||
    !facts['LEGAL DESCRIPTION'] ||
    streetKey(facts['PROPERTY ADDRESS']) !== streetKey(current.PhysAddress)
  )
    throw invalidSourceRecord;
  // The bill page is optional: the source can leave it out to save a request.
  const hasBill = ctx.input.captures.captures.some((x) => x.name === 'taxbill')
  if (hasBill && settled !== current) throw invalidSourceRecord;
  const sources = hasBill ? ['summary', 'taxbill'] : ['summary']
  if (ctx.input.captures.captures.length !== sources.length + (searched ? 1 : 0)) throw invalidSourceRecord;
  for (const name of sources) {
    const q = c.request(name).multiValueQueryString
    if (q.pan?.[0] !== settled.Account || q.pcliID?.[0] !== String(settled.ParcelInfoID))
      throw Error('Wrong tax account')
  }
  const legal = facts['LEGAL DESCRIPTION']
  const lot = /\b(?:LT|LOT)\s*(\d+)\b/i.exec(legal)?.[1] ?? null
  let rows = [],
    credit = 0
  if (hasBill) {
    const page = await ctx.readCapture('taxbill')
    const tax = load(page)
    const body = text(tax('body').text())
    rows = table(tax, 'tr')
    const credits = [...body.matchAll(/HTRG Credit (-?\$[0-9,.]+)/gi)]
    if (credits.length > 1) throw Error('Ambiguous tax credit')
    if (credits.length) credit = money(credits[0][1])
    const locations = [...body.matchAll(/Map\/Parcel: (.*?) Location: /g)]
    if (
      !locations.length ||
      locations.some(
        (x) =>
          x[1] !== text(c.id) ||
          !body.slice(x.index + x[0].length).startsWith(facts['PROPERTY ADDRESS'] + ' '),
      ) ||
      (searched
        ? !body.includes(current.tyYEAR + '-' + current.BillNum)
        : billIdentity(page, tax) !==
          current.tyYEAR + '-' + current.BillNum + ' pan=' + current.Account + '&pcliID=' + current.ParcelInfoID) ||
      !rows.some((r) => r.length === 1 && r[0] === legal)
    )
      throw invalidSourceRecord;
  }
  return {
    records,
    legal,
    lot,
    sources,
    rows,
    hasBill,
    searched,
    credit,
    history,
    $: summary,
    cells,
    taxes: searched ? null : table(summary, '#collapseTaxInfo tbody tr')[0],
  }
}
async function mapPreparedRecord(ctx) {
  const c = await context(ctx)
  const bill = await assessment(ctx, c)
  const { put, link, id } = c
  const current = bill.records[0]
  const situs = address(current.PhysAddress)
  await put(
    'normalized_address',
    'normalized_address',
    situs,
    'history',
    ...bill.sources,
  )
  await put(
    'property',
    'property',
    { parcel_identifier: id, property_type: 'LandParcel', property_legal_description_text: bill.legal },
    ...bill.sources,
  )
  c.from(bill.$, bill.cells['PROPERTY ADDRESS'], 'normalized_address', ...['street_number', 'street_name', 'street_suffix_type',
    'street_pre_directional_text', 'street_post_directional_text'].filter((field) => situs[field] != null))
  c.from(bill.$, bill.cells.PARCEL, 'property', 'parcel_identifier')
  c.from(bill.$, bill.cells['LEGAL DESCRIPTION'], 'property', 'property_legal_description_text')
  // Without a lot the location holds no value from the page, so it cites no source.
  await put(
    'location',
    'location',
    { township: null, range: null, section: null, block: null, lot: bill.lot },
    ...(bill.lot !== null ? ['summary'] : []),
  )
  if (bill.lot !== null) c.from(bill.$, bill.cells['LEGAL DESCRIPTION'], 'location', 'lot')
  await link('property_has_address', 'property', 'normalized_address')
  await link('property_has_location', 'property', 'location')
  await taxes(c, bill)
  const r = bill.hasBill ? current : bill.records.find((x) => x.BalanceDue === 0)
  await c.put(
    'file',
    'file',
    {
      name: bill.hasBill
        ? 'Forsyth County property tax statement ' + r.tyYEAR
        : 'Forsyth County tax history through ' + current.tyYEAR,
      original_url:
        'https://forsythproperty.assurancegov.com/Property/' +
        (bill.hasBill ? 'TaxBill' : 'Summary') +
        '?pcliID=' +
        r.ParcelInfoID +
        '&pan=' +
        r.Account,
    },
    bill.hasBill ? 'taxbill' : 'summary',
  )
  await c.link('property_has_file', 'property', 'file')
  await c.link('tax_has_file', 'tax', 'file')
}
function money(cell) {
  const v = text(cell).replace(/[,$ ]/g, '')
  if (!/^-?\d+(?:\.\d+)?$/.test(v)) throw Error('Invalid monetary field')
  return Number(v)
}
// The history prints a bare dollar sign for a missing value, such as the
// assessment of an exempt parcel, and a negative one on some old bills.
const value = (cell) => (/\d/.test(cell ?? '') && money(cell) >= 0 ? money(cell) : null)
async function taxes(c, b) {
  const current = b.records[0]
  if (
    b.records.length !== b.history.length ||
    new Set(b.records.map((r) => r.tyYEAR)).size !== b.records.length
  )
    throw Error('Incomplete or ambiguous annual history')
  let amounts = {},
    exemptions = []
  if (b.hasBill) {
    const values = b.rows[b.rows.findIndex((row) => row[0] === 'Building Value') + 1]
    const total = b.rows.find((row) => row[0] === 'TOTAL' && row.length === 8)
    const entities = b.rows.filter((row) => row.length === 7 && row[1]?.startsWith('$'))
    if (!values || values.length !== 6 || !total || !entities.length)
      throw Error('Incomplete tax statement')
    const fields = {
      'COUNTY M&O': 'county_taxable_value_amount',
      'SCHOOL M&O': 'school_taxable_value_amount',
      'FIRE DISTRICT': 'special_district_taxable_value_amount',
      'CITY M&O': 'city_taxable_value_amount',
    }
    amounts = {
      property_building_amount: money(values[0]),
      property_land_amount: money(values[1]),
      property_market_value_amount: money(values[2]),
      millage_rate: money(total[6]),
    }
    const assessment = b.history.find((r) => r[0] === String(current.tyYEAR))?.[5]
    if (
      !assessment ||
      amounts.property_building_amount + amounts.property_land_amount !==
        amounts.property_market_value_amount ||
      Math.abs(money(total[7]) + b.credit - current.TotalTax) > 0.01
    )
      throw Error('Conflicting bill or payment amount')
    for (const row of entities) {
      if (money(row[1]) !== amounts.property_market_value_amount || money(row[2]) !== (value(assessment) ?? 0))
        throw invalidSourceRecord;
      if (fields[row[0]]) amounts[fields[row[0]]] = money(row[4])
      if (row[3] && money(row[3]) !== 0) exemptions.push(row)
    }
    const bases = new Set(entities.map((row) => money(row[4])))
    if (bases.size === 1) amounts.property_taxable_value_amount = money(entities[0][4])
    if (
      !Number.isFinite(current.TotalTax) ||
      Math.abs(entities.reduce((n, row) => n + money(row[6]), 0) - money(total[7])) > 0.02
    )
      throw invalidSourceRecord;
  }
  await c.put(
    'tax_authority',
    'tax_authority',
    {
      authority_name: 'Forsyth County Tax Commissioner',
      authority_category: 'County',
      authority_account_identifier: current.Account,
    },
    'summary',
    'history',
  )
  if (!b.searched) c.from(b.$, b.cells['ACCOUNT NUMBER'], 'tax_authority', 'authority_account_identifier')
  await c.link('property_has_tax_authority', 'property', 'tax_authority')
  for (const record of b.records) {
    const year = record.tyYEAR
    const row = b.history.find((r) => r[0] === String(year))
    if (!row || row.length !== 6 || ((b.searched || record === current) && !Number.isFinite(record.TotalTax)) || record.tyYEAR_BILLING !== year)
      throw invalidSourceRecord;
    const appraised = value(row[4]), assessed = value(row[5])
    // Appraised and market values can differ. Use the explicit fair market
    // value on a statement, keeping the assessment as a separate field.
    const name = record === current ? 'tax' : 'tax_' + year
    // The summary includes ancillary charges. The search grid reports base tax separately.
    await c.put(
      'tax',
      name,
      {
        tax_year: year,
        yearly_tax_amount: record.TotalTax,
        property_building_amount: null,
        monthly_tax_amount: null,
        period_start_date: null,
        period_end_date: null,
        ...(appraised !== null && { property_market_value_amount: appraised }),
        ...(assessed !== null && { property_assessed_value_amount: assessed }),
        ...(record === current && amounts),
      },
      'history',
      'summary',
      ...(record === current && b.hasBill ? ['taxbill'] : []),
    )
    if (!b.searched) {
      c.from(b.$, row.nodes[0], name, 'tax_year')
      if (appraised !== null) c.from(b.$, row.nodes[4], name, 'property_market_value_amount')
      if (assessed !== null) c.from(b.$, row.nodes[5], name, 'property_assessed_value_amount')
      // The newest year's tax is the TAXES cell of its bill.
      if (record === current) c.from(b.$, b.taxes.nodes[3], name, 'yearly_tax_amount')
    }
    await c.link('property_has_tax', 'property', name)
    if (record === current) {
      await c.link('tax_has_authority', 'tax', 'tax_authority')
      // Only one direct exemption edge exists. Retain each levy-specific
      // exemption with its own rate, taxable base and statement provenance.
      for (const [i, line] of exemptions.entries()) {
        const key = 'tax_exemption_' + i
        await c.put(
          'tax_exemption',
          key,
          {
            tax_year: year,
            exemption_type: null,
            exemption_value: Math.abs(money(line[3])),
            taxable_value_amount: money(line[4]),
            tax_rate: money(line[5]) / 10,
          },
          'taxbill',
        )
        if (line[0] === 'COUNTY M&O' || exemptions.length === 1)
          await c.link('tax_has_exemptions', 'tax', key)
      }
    }
  }
}

const invalidSourceRecord = Symbol("invalidSourceRecord")


export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  // The publication priority knows this source by its Summary page alone. One record with another request
  // would stop the publication of the whole group.
  if (archive.captures.some((c) => c.name !== 'summary')) return context.reject('UNRANKED_REQUEST')
  const input = context.input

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
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
