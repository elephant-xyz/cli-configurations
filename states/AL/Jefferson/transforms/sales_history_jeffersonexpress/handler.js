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
async function transfers(c) {
  const deeds = await c.rows('deeds', 'DeedDetail')
  if (!deeds.length) throw noPublishedTransfer
  if (
    new Set(deeds.map((d) => d.Id)).size !== deeds.length ||
    deeds.some((d) => !Number.isSafeInteger(d.Id))
  )
    throw invalidSourceRecord;
  const row = new Map(deeds.map((d, k) => [d, k]))
  deeds.sort((a, b) => b.SaleDate.localeCompare(a.SaleDate))
  for (const [i, d] of deeds.entries()) {
    if (d.InstrNum != null && typeof d.InstrNum !== 'string') throw Error('Invalid instrument type')
    if (d.SalePrice != null && (!Number.isFinite(d.SalePrice) || d.SalePrice < 0))
      throw Error('Invalid sale price')
    const date = d.SaleDate.slice(0, 10)
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date)
      throw invalidSourceRecord;
    const sale = 'sales_history_' + i
    c.from('deeds', [row.get(d), 'SaleDate'], 'sales_history', sale, 'ownership_transfer_date')
    if (d.SalePrice > 0) c.from('deeds', [row.get(d), 'SalePrice'], 'sales_history', sale, 'purchase_price_amount')
    await c.emit(
      'sales_history',
      sale,
      {
        ownership_transfer_date: date,
        purchase_price_amount: d.SalePrice > 0 ? d.SalePrice : undefined,
      },
      'deeds',
    )
    if (i === 0) await c.link('property_has_sales_history', 'property', sale)
    // Older deeds are typed as book-page or book/page; the recorder's own link drops the separator.
    const instrument = tidy(d.InstrNum)
      .replace(/^(\d+)[-/](\d+)$/, '$1$2')
      .replace(/^0+$/, '')
    if (
      instrument &&
      ((tidy(d.DBook) && tidy(d.DPage) && tidy(d.DBook) + tidy(d.DPage) !== instrument) ||
        (d.DeedUrl && !d.DeedUrl.endsWith('quickSearchSelection=%3A%22' + instrument + '%22')))
    )
      throw invalidSourceRecord;
    const file = 'file_record_' + i
    if (
      instrument &&
      d.DeedUrl?.startsWith('https://landmarkweb.jccal.org/LandmarkWeb/search/index?')
    ) {
      await c.emit(
        'file',
        file,
        { name: 'Jefferson County recorded instrument ' + instrument, original_url: d.DeedUrl },
        'deeds',
      )
      await c.link('property_has_file', 'property', file)
      if (i === 0) await c.link('sales_history_has_file', sale, file)
    }
  }
}

async function mapPreparedRecord(ctx) {
  const c = await assessment(ctx)
  await c.property()
  await c.emit(
    'file',
    'file',
    { name: 'Jefferson County deeds ' + c.id, original_url: c.req('deeds').url },
    'deeds',
  )
  await c.link('property_has_file', 'property', 'file')
  await transfers(c)
}

const noPublishedTransfer = Symbol("noPublishedTransfer")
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
  const other = new Set(["appendage-#","buildings","charges-#","constunits-#","extfeature-#","land","misc"])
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
      map: (...args) => { pending.push(['map', args]) },
    })
  } catch (error) {
    if (error === noPublishedTransfer) return context.skip('NO_QUALIFYING_SALE')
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
    map: (name, ...args) => context.map(resolve(name), ...args),
  })
}
