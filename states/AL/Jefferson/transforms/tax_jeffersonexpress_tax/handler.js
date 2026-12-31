const tidy = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const upper = (value) => tidy(value).toUpperCase()
const parcelKey = (value) => tidy(value).replace(/[ .-]/g, '')
function street(value) {
  const tokens = upper(value).replace(/\./g, '').split(' ')
  const street_number = tokens.shift()
  const direction = /^(N|S|E|W|NE|SE|NW|SW)$/
  const post = direction.test(tokens.at(-1)) ? tokens.pop() : null
  const pre = direction.test(tokens[0]) && tokens.length > 2 ? tokens.shift() : null
  const names = {
    AVENUE: 'AVE',
    CIRCLE: 'CIR',
    COURT: 'CT',
    DRIVE: 'DR',
    STREET: 'ST',
    LANE: 'LN',
    ROAD: 'RD',
    BOULEVARD: 'BLVD',
    PLACE: 'PL',
    PARKWAY: 'PKWY',
    TRAIL: 'TRL',
    HIGHWAY: 'HWY',
    TERRACE: 'TER',
  }
  let suffix = names[tokens.at(-1)] || tokens.at(-1)
  if (
    tokens.length > 1 &&
    /^(AVE|CIR|CT|DR|ST|LN|RD|BLVD|PL|PKWY|TRL|HWY|TER|WAY|TRCE|PT|CV|LOOP|PASS|PATH|RDG|RUN|GLN|SQ|BND|GRV|XING)$/.test(
      suffix,
    )
  )
    tokens.pop()
  else suffix = null
  if (
    !/^[1-9]\d*[A-Z]?$/.test(street_number) ||
    !tokens.length ||
    /[;,&/]|\bP\.?O\.? BOX\b/i.test(value) ||
    !/[A-Z]/.test(tokens.join(' ')) ||
    /\b(UNKNOWN|UNASSIGNED|VACANT|TBD|NONE|NULL|NA|N\/A|NO ADDRESS|NO SITUS|NOT AVAILABLE|UNDETERMINED|UNNAMED|UNADDRESSED|NO NAME|NOT ASSIGNED|NO STREET|ADDRESS PENDING|UNAVAILABLE)\b/.test(
      upper(value),
    ) ||
    /#|\b(APT|STE|SUITE|UNIT|BLDG)\b/i.test(value)
  )
    throw invalidSourceRecord;
  return {
    street_number,
    street_name: tokens.join(' '),
    street_suffix_type: suffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
  }
}
function situs(card) {
  const city = upper(card.PropCity)
  const zip = /^(\d{5})(?:-?(\d{4}))?$/.exec(tidy(card.PropZip))
  if (
    upper(card.PropState) !== 'AL' ||
    !zip ||
    /^(00000|99999)$/.test(zip[1]) ||
    (city &&
      (!/^[A-Z][A-Z '-]+$/.test(city) ||
        /^(UNKNOWN|NONE|NULL|NA|N A|UNASSIGNED|NOT AVAILABLE|TBD)$/.test(city)))
  )
    throw Error('Invalid property locality')
  let line = upper(card.PropAddr1)
  const unit = /(?:^|\s)(?:APT\.?|UNIT|STE\.?|SUITE|#)\s*#?([A-Z0-9-]+)$/
  const inline = unit.exec(line)
  const second = upper(card.PropAddr2)
  const other = unit.exec(second)
  if ((second && (!other || other.index !== 0)) || (inline && other && inline[1] !== other[1]))
    throw Error('Ambiguous property unit')
  if (inline) line = line.slice(0, inline.index)
  const unit_identifier = inline?.[1] || other?.[1] || null
  if (unit_identifier && /^(0+|NONE|NA|TBD|UNKNOWN|NULL)$/.test(unit_identifier))
    throw Error('Invalid property unit')
  return {
    ...street(line),
    unit_identifier,
    city_name: city || null,
    state_code: upper(card.PropState),
    postal_code: zip[1],
    plus_four_postal_code: zip[2] && zip[2] !== '0000' ? zip[2] : null,
    county_name: 'Jefferson',
    country_code: 'US',
    route_number: null,
  }
}
// The assessor's lot when it is not simply the first lot printed in the legal description, such as
// "5-B" or "6&7". The field is short, so a longer list is cut off: "14&" for "LOTS 14 & 15 & 16".
// Read those from the legal description, up to any earlier plat it resurveys.
function assessedLot(lot, legal) {
  if (!/[&-]$/.test(lot)) return lot
  const number = String.raw`\d+[A-Z]?\b(?![.'"/%]|\s*(?:\d+\s*)?(?:FT|FEET|IN|INCHES|AC|ACS|ACRES)\b)`
  const joiner = String.raw`\s*(?:,\s*&|&|,|\bAND\b|\bTHRU\b|\bTO\b|-|\s)\s*`
  const found = new RegExp(String.raw`\bLOTS?\s+(${number}(?:${joiner}${number})*)`, 'g')
  const lots = [...upper(legal).split(/\bRESUR/)[0].matchAll(found)].map((m) => m[1])
  const first = /^\d+[A-Z]?/.exec(lot)?.[0]
  const named = lots.join(' & ').match(/\d+[A-Z]?/g) || []
  return named.includes(first) ? [...new Set(lots)].join(' & ') : lot.replace(/[&-]+$/, '')
}
// Record that `path` in capture `name` fed `fields` of entity `key`, of class `type`. Call it only for written fields:
// a mapped field missing from its output fails the transform.
const attribution = (map) => (name, path, type, key, ...fields) => {
  for (const field of fields) map(name, path, { entity: key, field, class: type })
}
// Attribute a written situs or mailing address to the card columns it came from.
function mapAddress(from, name, key, address, columns) {
  const [line, second, city, state, zip] = columns
  const parts = ['street_number', 'street_name', 'street_suffix_type', 'street_pre_directional_text',
    'street_post_directional_text'].filter((f) => address[f])
  from(name, [0, line], 'normalized_address', key, ...parts)
  if (address.unit_identifier) {
    const inline = /(?:^|\s)(?:APT\.?|UNIT|STE\.?|SUITE|#)\s*#?([A-Z0-9-]+)$/.test(upper(address.line))
    from(name, [0, inline ? line : second], 'normalized_address', key, 'unit_identifier')
  }
  if (address.city_name) from(name, [0, city], 'normalized_address', key, 'city_name')
  from(name, [0, state], 'normalized_address', key, 'state_code')
  from(name, [0, zip], 'normalized_address', key, ...['postal_code', 'plus_four_postal_code'].filter((f) => address[f]))
}
async function assessment({ input, map, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  if (new Set(captures.map((c) => c.name)).size !== captures.length)
    throw invalidSourceRecord;
  const req = (name) => captures.find((c) => c.name === name)?.request
  const parcelno = req('years')?.json?.parcelno
  if (
    typeof parcelno !== 'string' ||
    !/^\d{2} \d{2} \d{2} \d \d{3} \d{3}\.\d{3}$/.test(parcelno) ||
    req('years').json.proptype !== 'RP'
  )
    throw invalidSourceRecord;
  const id = parcelKey(parcelno)
  const host = 'https://jeffersonexpress.capturecama.com'
  async function rows(name, method, year, building) {
    const request = req(name),
      body = request?.json
    if (!request) throw invalidSourceRecord
    const records = JSON.parse(await readCapture(name))
    if (
      request?.url !== host + '/Get' + method ||
      request.method !== 'POST' ||
      body?.parcelno !== parcelno ||
      body.tenantUrl !== 'https://eringcapture.jccal.org' ||
      body.expressUrl !== host ||
      (year != null && body.recordyear !== year) ||
      (building && body.bldgid !== building.Id) ||
      !Array.isArray(records) ||
      records.some(
        (r) =>
          (name !== 'years' && !r.ParcelNo && !r.ParcelNum) ||
          [r.ParcelNo, r.ParcelNum].some(
            (v) => v != null && (typeof v !== 'string' || v.trim() !== parcelno),
          ) ||
          (year != null && r.RecordYear !== year) ||
          (building &&
            (r.BldgNo !== building.BldgNo ||
              [r.BuildingId, r.BldgId].some((v) => v != null && v !== building.Id))),
      )
    )
      throw invalidSourceRecord;
    return records
  }
  const years = await rows('years', 'ParcelSpecificSearchYears')
  const values = years.map((r) => r.RecordYear)
  if (
    !values.length ||
    values.some((y) => !Number.isInteger(y) || y < 1900) ||
    new Set(values).size !== values.length
  )
    throw invalidSourceRecord
  const year = Math.max(...values)
  const cards = await rows('current', 'ParcelDetail', year)
  if (cards.length !== 1) throw invalidSourceRecord
  const current = cards[0],
    address = situs(current)
  const from = attribution(map)
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  const source = (name) => 'source_http_request_' + name.replace(/-/g, '_')
  for (const { name, request } of captures) {
    await writeJson(source(name), request)
    if (input.capture_documents?.[name])
      await link(
        'source_http_request_has_source_document',
        source(name),
        input.capture_documents[name],
      )
  }
  async function emit(type, name, fields, ...sources) {
    await writeJson(name, fields)
    for (const n of sources) await link(type + '_has_source_http_request', name, source(n))
  }
  mapAddress(from, 'current', 'normalized_address', { ...address, line: current.PropAddr1 },
    ['PropAddr1', 'PropAddr2', 'PropCity', 'PropState', 'PropZip'])
  await emit('normalized_address', 'normalized_address', address, 'current')
  async function property(extra = {}, ...sources) {
    const legal = tidy(current.MetesBounds)
    from('current', [0, 'ParcelNo'], 'property', 'property', 'parcel_identifier')
    if (legal) from('current', [0, 'MetesBounds'], 'property', 'property', 'property_legal_description_text')
    if (tidy(current.SubDiv1)) from('current', [0, 'SubDiv1'], 'property', 'property', 'subdivision')
    await emit(
      'property',
      'property',
      {
        parcel_identifier: id,
        property_type: 'LandParcel',
        property_legal_description_text: legal || null,
        subdivision: tidy(current.SubDiv1) || undefined,
        ...extra,
      },
      'current',
      ...sources,
    )
    await link('property_has_address', 'property', 'normalized_address')
    const field = (v) => (tidy(v) && !/^0+(\.0+)?$/.test(tidy(v)) ? tidy(v) : null)
    const printedLot = /\bLOTS?\s+([0-9]+[A-Z]?)(?=\s|$)/i.exec(legal)?.[1]
    const lot1 = field(current.Lot1)
    const assessed = printedLot && lot1 && printedLot !== lot1 && assessedLot(lot1, legal)
    const listed = /\bLOTS\s+([\dA-Z]+\s*&\s*[\dA-Z]+)/i.exec(legal)?.[1]
    const lots = [field(current.Lot1), field(current.Lot2)].filter(Boolean).join(' & ')
    const lot = assessed || listed || lots || null
    const location = {
      lot,
      block: field(current.Block1) || /\bBLK (\w+)/.exec(legal)?.[1] || null,
      section: field(current.Sec1),
      township: field(current.Township1),
      range: field(current.Range1),
    }
    const card = (key, ...fields) => from('current', [0, key], 'location', 'location', ...fields)
    if (assessed) {
      card('Lot1', 'lot')
      if (/[&-]$/.test(lot1)) card('MetesBounds', 'lot')
    } else if (listed) card('MetesBounds', 'lot')
    else for (const key of ['Lot1', 'Lot2']) if (field(current[key])) card(key, 'lot')
    if (location.block) card(field(current.Block1) ? 'Block1' : 'MetesBounds', 'block')
    for (const [key, f] of [['Sec1', 'section'], ['Township1', 'township'], ['Range1', 'range']])
      if (location[f]) card(key, f)
    // Cite the card only when the location holds a value read from it.
    const cited = Object.values(location).some((v) => v != null)
    await emit('location', 'location', location, ...(cited ? ['current'] : []))
    await link('property_has_location', 'property', 'location')
  }
  return { id, req, emit, link, rows, year, years, current, address, property, from }
}
function assessmentValues(r) {
  return {
    property_building_amount: r.TotalBldgValue ?? null,
    property_land_amount: r.TotalLandValue ?? undefined,
    property_market_value_amount: r.FinalValue ?? undefined,
    property_assessed_value_amount: r.AssessedValue ?? undefined,
    property_taxable_value_amount: r.TaxableValue ?? undefined,
  }
}
const cents = (value) => Math.round(value * 100) / 100
// The card columns behind each assessment value.
const assessmentColumns = {
  property_building_amount: 'TotalBldgValue',
  property_land_amount: 'TotalLandValue',
  property_market_value_amount: 'FinalValue',
  property_assessed_value_amount: 'AssessedValue',
  property_taxable_value_amount: 'TaxableValue',
}
// Keep the portal's parcel-wide TaxableValue separate from the assessed
// base after jurisdiction-specific exemptions. Rates are mills per $1,000.
async function charges(c, card, tax, edges) {
  if (!card.ReceiptNo) return []
  const source = 'charges-' + card.RecordYear
  if (c.req(source)?.json?.receiptnum !== card.ReceiptNo) throw Error('Receipt mismatch')
  const items = await c.rows(source, 'TaxDetail', card.RecordYear)
  if (
    !items.length ||
    items.some(
      (r) =>
        ![r.ItemTotalTax, r.ItemValue, r.ItemExmtValue].every(Number.isFinite) ||
        !tidy(r.MillageRate) ||
        !Number.isFinite(Number(r.MillageRate)) ||
        Number(r.MillageRate) < 0,
    )
  )
    throw Error('Missing tax distribution')
  if (cents(items.reduce((sum, r) => sum + r.ItemTotalTax, 0)) !== cents(card.TotalTax))
    throw Error('Tax distribution mismatch')
  const active = items.filter((r) => Number(r.MillageRate) > 0)
  const taxable = (r) => r.ItemValue - r.ItemExmtValue
  const key = 'tax_' + card.RecordYear
  const item = (r, column, type, name, ...fields) =>
    c.from(source, [items.indexOf(r), column], type, name, ...fields)
  if (
    active.some(
      (r) =>
        r.ItemValue !== card.AssessedValue || r.ItemExmtValue < 0 || r.ItemExmtValue > r.ItemValue,
    )
  )
    throw Error('Inconsistent tax basis')
  if (active.length) {
    if (active.every((r) => r.ItemExmtValue === active[0].ItemExmtValue)) {
      tax.property_exemption_amount = active[0].ItemExmtValue
      for (const r of active) item(r, 'ItemExmtValue', 'tax', key, 'property_exemption_amount')
    }
    tax.millage_rate = Number(active.reduce((sum, r) => sum + Number(r.MillageRate), 0).toFixed(6))
    for (const r of active) item(r, 'MillageRate', 'tax', key, 'millage_rate')
    for (const [pattern, field] of [
      [/^CITY$/, 'city_taxable_value_amount'],
      [/^COUNTY$/, 'county_taxable_value_amount'],
      [/SCHOOL/, 'school_taxable_value_amount'],
    ]) {
      const values = new Set(active.filter((r) => pattern.test(r.MillageType)).map(taxable))
      if (values.size === 1) tax[field] = [...values][0]
      if (values.size === 1)
        for (const r of active.filter((r) => pattern.test(r.MillageType)))
          for (const column of ['ItemValue', 'ItemExmtValue']) item(r, column, 'tax', key, field)
    }
  }
  for (const [i, r] of active.entries()) {
    const type = r.MillageType
    const category =
      { STATE: 'State', COUNTY: 'County', CITY: 'Municipal' }[type] ||
      (/SCHOOL/.test(type) ? 'School District' : null)
    const title = { STATE: 'Alabama', COUNTY: 'Jefferson County', CITY: tidy(r.MunDesc) }[type]
    const entity = 'tax_authority'
    const name = entity + '_' + i
    if (card.RecordYear === c.year && title) {
      // The county authority is a constant linked to the property: do not cite it. A city's name and the
      // state authority's category come from its distribution row; the citation is the state authority's only link.
      if (type === 'CITY') item(r, 'MunDesc', entity, name, 'authority_name')
      if (type === 'STATE') item(r, 'MillageType', entity, name, 'authority_category')
      await c.emit(
        entity,
        name,
        { authority_name: title, authority_category: category, authority_account_identifier: null },
        ...(type === 'COUNTY' ? [] : [source]),
      )
      if (type === 'COUNTY') {
        await c.link('property_has_tax_authority', 'property', name)
        edges.push(['tax_has_authority', name])
      }
    }
    if (r.ItemExmtValue > 0) {
      const exemption = 'tax_exemption_' + card.RecordYear + '_' + i
      item(r, 'RecordYear', 'tax_exemption', exemption, 'tax_year')
      item(r, 'ItemExmtValue', 'tax_exemption', exemption, 'exemption_value', 'taxable_value_amount')
      item(r, 'ItemValue', 'tax_exemption', exemption, 'taxable_value_amount')
      item(r, 'MillageRate', 'tax_exemption', exemption, 'tax_rate')
      await c.emit(
        'tax_exemption',
        exemption,
        {
          tax_year: card.RecordYear,
          exemption_value: r.ItemExmtValue,
          taxable_value_amount: taxable(r),
          tax_rate: Number(r.MillageRate) / 10,
        },
        source,
      )
      if (type === 'COUNTY' && card.RecordYear === c.year)
        edges.push(['tax_has_exemptions', exemption])
    }
  }
  return [source]
}

async function mapPreparedRecord(ctx) {
  const c = await assessment(ctx)
  await c.property()
  await c.emit(
    'file',
    'file',
    { name: 'Jefferson County payments ' + c.id, original_url: c.req('payments').url },
    'payments',
  )
  await c.link('property_has_file', 'property', 'file')
  const records = new Map()
  function entry(y, source) {
    if (!Number.isInteger(y) || y < 1800) throw Error('Invalid tax year')
    if (!records.has(y))
      records.set(y, {
        fields: {
          tax_year: y,
          monthly_tax_amount: null,
          period_start_date: null,
          period_end_date: null,
          property_building_amount: null,
        },
        sources: new Set(),
        edges: [],
        offers: [],
      })
    const r = records.get(y)
    r.sources.add(source)
    return r.fields
  }
  // Note that `path` in capture `name` holds `value` for `field` of year `y`. A year's field maps to every capture
  // that holds its final value.
  function offer(y, name, path, field, value) {
    records.get(y).offers.push([name, path, field, value])
  }
  function offerValues(y, name, row, r) {
    offer(y, name, [row, 'RecordYear'], 'tax_year', r.RecordYear)
    for (const [field, column] of Object.entries(assessmentColumns))
      offer(y, name, [row, column], field, r[column])
  }
  // The ownership roll includes preliminary valuations beyond the collection year.
  const rolls = new Set()
  const receipts = new Map()
  if (c.req('payments')?.json?.recordyear !== c.year) throw invalidSourceRecord;
  for (const [k, r] of (await c.rows('rolls', 'OwnershipHistory')).entries()) {
    if (rolls.has(r.RecordYear)) throw Error('Duplicate assessment year')
    rolls.add(r.RecordYear)
    Object.assign(entry(r.RecordYear, 'rolls'), assessmentValues(r))
    offerValues(r.RecordYear, 'rolls', k, r)
  }
  const payments = await c.rows('payments', 'TaxPmts')
  if (!rolls.size || !payments.length) throw invalidSourceRecord
  for (const [k, r] of payments.entries()) {
    if (!Number.isFinite(r.TotalTax) || r.TotalTax < 0) throw Error('Missing annual tax')
    if (receipts.has(r.RecordYear)) throw Error('Ambiguous annual receipts')
    receipts.set(r.RecordYear, r.ReceiptNo)
    const tax = entry(r.RecordYear, 'payments')
    tax.yearly_tax_amount = cents(r.TotalTax)
    offer(r.RecordYear, 'payments', [k, 'RecordYear'], 'tax_year', r.RecordYear)
    offer(r.RecordYear, 'payments', [k, 'TotalTax'], 'yearly_tax_amount', cents(r.TotalTax))
  }
  for (const { RecordYear: y } of c.years) {
    const name = y === c.year ? 'current' : 'year-' + y
    const cards = await c.rows(name, 'ParcelDetail', y)
    if (cards.length !== 1) throw Error('Missing annual card')
    const r = cards[0],
      tax = entry(y, name)
    const address = situs(r)
    if (
      Object.entries(address).some(
        ([k, v]) =>
          (v != null && c.address[k] != null && v !== c.address[k]) ||
          (k === 'unit_identifier' && v !== c.address[k]),
      )
    )
      throw invalidSourceRecord;
    if (
      receipts.has(y) &&
      (receipts.get(y) !== r.ReceiptNo || tax.yearly_tax_amount !== cents(r.TotalTax))
    )
      throw invalidSourceRecord;
    const fields = assessmentValues(r)
    if (Object.entries(fields).some(([k, v]) => tax[k] != null && v !== tax[k]))
      throw invalidSourceRecord;
    Object.assign(tax, fields)
    offerValues(y, name, 0, r)
    if (Number.isFinite(r.TotalTax)) offer(y, name, [0, 'TotalTax'], 'yearly_tax_amount', cents(r.TotalTax))
    for (const source of await charges(c, r, tax, records.get(y).edges)) entry(y, source)
    if (tax.yearly_tax_amount == null && Number.isFinite(r.TotalTax))
      tax.yearly_tax_amount = cents(r.TotalTax)
  }
  for (const [year, { fields, sources, edges, offers }] of records) {
    for (const [name, path, field, value] of offers)
      if (fields[field] != null && fields[field] === value) c.from(name, path, 'tax', 'tax_' + year, field)
    await c.emit('tax', 'tax_' + year, fields, ...sources)
    for (const [type, to] of edges) await c.link(type, 'tax_' + year, to)
    if (sources.has('payments')) await c.link('tax_has_file', 'tax_' + year, 'file')
    await c.link('property_has_tax', 'property', 'tax_' + year)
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
