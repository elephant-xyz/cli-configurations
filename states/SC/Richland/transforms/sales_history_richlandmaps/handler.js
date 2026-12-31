import { load } from 'cheerio'

const clean = (s) => s.trim().toUpperCase().replace(/\s+/g, ' ')
function street(s) {
  const words = {
    STREET: 'ST',
    ROAD: 'RD',
    AVENUE: 'AVE',
    DRIVE: 'DR',
    LANE: 'LN',
    COURT: 'CT',
    BOULEVARD: 'BLVD',
    CIRCLE: 'CIR',
    TRAIL: 'TRL',
    PLACE: 'PL',
  }
  return clean(s)
    .replace(/\./g, '')
    .replace(/\b[A-Z]+$/, (w) => words[w] || w)
}
// The name of a lot or a block. A part of one ("LOT PT 5") or several ("LOT 6 & 7", "LOT 6 7") give none.
function onlyOne(legal, word) {
  const [, name, rest] = legal?.match(new RegExp(word + '\\s+([\\w-]+)(.*)', 'i')) ?? []
  const range = /^([1-9]\d*)-(\d+)$/.exec(name)
  return name && /^(?!(?:PT|NO|OF|TO)$)(?:[A-Z]{1,2}|[A-Z]-[A-Z]|(?=.*\d)[\w-]+)$/i.test(name) && !(range && +range[1] < +range[2]) &&
    !/^\s*(?:(?:PT|PART|THRU)\b|(?:[&,]|(?:AND|TO)\b)\s*(?:(?:PT|PART|LOT) |\d{1,3}[A-Z]?\b(?!\s*X)|[A-Z]\b)|(?:\d{1,3}[A-Z]?|[A-Z])(?=[\s,&])(?!\s*X))/i.test(rest) ? name : null
}
// The number is null for land that has only a street. Returns null for an unclear address.
function address(number, line, city, state, zip) {
  // A unit has a digit or is one or two letters. Other text stays in the name, which is then refused.
  // "KEY RD LOT 32" is lot 32 on KEY RD.
  const [, whole, lot] = /^(?!PO BOX)(.+?)(?: (LOT [A-Z]?\d\S*))?$/.exec(clean(line)) ?? [null, clean(line)]
  const [, base, unit = lot] = whole.match(
    /^(.*?)(?:(?: (?:APT|STE|UNIT|SUITE)(?![A-Z])| ?#)(?: ?(\d[A-Z0-9-]*|[A-Z]{1,2}(?:-?\d[A-Z0-9-]*)?))?)?$/,
  )
  const parts = street(base).split(' ')
  const direction = /^(N|S|E|W|NE|NW|SE|SW)$/
  const pre = parts.length > 2 && direction.test(parts[0]) ? parts.shift() : null
  const post = parts.length > 1 && direction.test(parts.at(-1)) ? parts.pop() : null
  const suffix =
    'St Ave Way Ln Ct Dr Rd Hwy Blvd Cir Ter Trl Pl Pt Path Run Loop Pkwy Sq Aly Xing Cv Rdg Pass Bnd Grv Ext Walk Gln Hts'
      .split(' ')
      .find((v) => v.toUpperCase() === parts.at(-1))
  if (suffix) parts.pop()
  const name = parts.join(' ')
  if (
    !/[A-Z]/.test(name) ||
    !/^[A-Z0-9 '\-]+$/.test(name) ||
    /\b(?:APT|STE|UNIT|SUITE)\b/.test(name) ||
    /^(?:N|S|E|W)\b|\b(?:N|S|E|W)$|\b(?:NE|NW|SE|SW)\b/.test(name) ||
    (number === null && /^(?:OFF|REAR|NEAR|END|CORNER|COR)\b|\b(?:LOT|TRACT|PARCEL|BLK|BLOCK|BOX) [A-Z]?\d/.test(name)) ||
    /^(?:LOT|TRACT|PARCEL|BLK|BLOCK|(?:PO )?BOX)(?: [A-Z]?\d\S*)?$/.test(name) ||
    (city !== null && !/^[A-Z][A-Z '\-]*$/.test(city)) ||
    (zip !== null && !/^\d{5}(-\d{4})?$/.test(zip))
  )
    return null
  return {
    country_code: 'US',
    state_code: state,
    city_name: city,
    street_number: number,
    street_name: name,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix ?? null,
    route_number: null,
    unit_identifier: unit ?? null,
    postal_code: zip?.slice(0, 5) ?? null,
    plus_four_postal_code: zip?.slice(6) || null,
  }
}

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const request = (name) => input.captures.captures.find((c) => c.name === name).request
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  async function source(name) {
    const key = 'source_http_request_' + name.replace(/-/g, '_')
    await writeJson(key, request(name))
    await link('source_http_request_has_source_document', key, input.capture_documents[name])
    return key
  }
  async function emit(type, key, entity, src) {
    await writeJson(key, entity)
    await link(type + '_has_source_http_request', key, src)
  }
  const page = await readCapture('parcel')
  const $ = load(page, { xmlMode: true })
  if ($('Parcel').length !== 1 || !/<\/Parcel>\s*$/.test(page)) throw invalidSourceRecord;
  const field = (k) => {
    // Different values leave the field unknown.
    const values = new Set($('Parcel > ' + k).toArray().map((el) => $(el).text().trim()))
    return values.size === 1 ? [...values][0] : ''
  }
  // Record which parcel tag fed each written field. A mapped field missing from its output fails the transform.
  const fromParcel = (keys, entity, value, ...fields) => {
    const tags = [].concat(keys).filter((k) => field(k) && field(k) !== 'NA')
    for (const f of fields)
      if (value[f] != null) for (const k of tags) map('parcel', 'parcel > ' + k.toLowerCase(), { entity, field: f })
  }
  // The legal description tags whose text holds `pattern`, or all of them when it spans several.
  const legalTags = ['Legal_Desc', 'Legal_De_1', 'Legal_De_2', 'Legal_De_3']
  const legalFrom = (pattern) => {
    const tags = legalTags.filter((k) => field(k) && field(k) !== 'NA')
    const hit = tags.filter((k) => pattern.test(clean(field(k))))
    return hit.length ? hit : tags
  }
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const id = field('TMS'),
    site = street(field('Address'))
  const req = request('parcel')
  if (
    !/^R\d{5}-\d\d-\d\d[A-Z]?$/.test(id) ||
    field('OptedOut') !== '0' ||
    req.method !== 'GET' ||
    req.url !== 'https://richlandmaps.com/apps/api/GetParcelData.php' ||
    req.multiValueQueryString.taxId.join() !== id
  )
    throw invalidSourceRecord;
  // GIS supplies the city/ZIP in its situs slug. Never borrow mailing locality.
  // Land without a house number has no number, 0, a side of the street ("E/S"), a block ("1000BK") or a neighbour:
  // "NX821" is next to 821 and "R5" is behind 5. A neighbour's number is not the number of this parcel.
  const number = clean(field('Address_Nu'))
  const line = [field('Address_Di'), field('Address_Na')].filter(Boolean).join(' ')
  const prefix = clean([number, field('Address_Di'), field('Address_Na'), ''].filter((v, i, all) => v || (i === 3 && all.some(Boolean))).join('-'))
  const slug = clean(field('Zillow_Addr'))
  const place = slug.startsWith(prefix) && slug.slice(prefix.length).match(/^([A-Z '\-]+)-SC-(\d{5})$/)
  const unknown =
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|NONE|NULL|TBD|VACANT|NO ADDRESS|N\/A|NOT AVAILABLE|NA|UNNAMED|NOT ASSIGNED|NO NAME|NO SITUS|REDACTED|WITHHELD)\b/
  const city = place && !unknown.test(place[1]) ? place[1] : null
  const zip = place && !/^(00000|99999)$/.test(place[2]) ? place[2] : null
  const house = /^(?:0*[1-9]\d*[A-Z]?|[1-9]\d*(?:-[A-Z0-9]+|\/\d+))$/.test(number) ? number : null
  // "N OF POLO RD" and "OFF MINGER RD" name a street where the parcel is not. The two spellings of the page must agree.
  const named = !unknown.test(site) && !/\b(?:OF|OFF|NEAR|LOT)\b/.test(number) && street(number + ' ' + line) === site
  // The schema takes the S of "SALLEY'S" at the end for a direction. A unit that cannot be read is left out.
  const simple = clean(line)
    .replace(/^(?:[NSEW]{1,2}|B)\/S /, '')
    .replace(/'S(?= [A-Z]+$|$)/, 'S')
    .replace(/ (?:APT|STE|UNIT|SUITE)\b.*$/, '')
  const parsed = (named && (address(house, line, city, 'SC', zip) ?? address(house, simple, city, 'SC', zip))) || {
    country_code: 'US',
    state_code: 'SC',
    city_name: city,
    street_number: house,
    street_name: null,
    street_pre_directional_text: null,
    street_post_directional_text: null,
    street_suffix_type: null,
    route_number: null,
    unit_identifier: null,
    postal_code: zip,
    plus_four_postal_code: null,
  }
  const legal =
    ['Legal_Desc', 'Legal_De_1', 'Legal_De_2', 'Legal_De_3']
      .map(field)
      .filter((x) => x && x !== 'NA')
      .join(' ') || null
  // "29 BATTERY WALK CT UNIT" lacks its unit. Take it from the legal description only if that names one.
  const doors = [...clean(legal ?? '').matchAll(/\b(?:APT|UNIT)(?: (\d+(?:-?[A-Z])?|[A-Z])(?= #|$))?/g)]
  const door = / UNIT$/.test(site) && doors.length === 1 && doors[0][1]
  const situs = { ...parsed, unit_identifier: door || parsed.unit_identifier, county_name: 'Richland' }
  const layerReq = request('layer')
  const rows = JSON.parse(await readCapture('layer')).data
  const row = rows?.[0]
  if (
    layerReq.method !== 'GET' ||
    layerReq.url !== 'https://richlandmaps.com/apps/api/layers/GetParcels.php' ||
    layerReq.multiValueQueryString.where.join() !== 'tms=' + id ||
    rows?.length !== 1 ||
    row.TMS !== id ||
    street((row.Situs ?? '').replace(/&#0*39;/g, "'").replace(/&amp;/g, '&')) !== site ||
    row.optedout !== 'false' ||
    !field('GID') ||
    row.gid !== field('GID')
  )
    throw invalidSourceRecord;
  const parcelSource = await source('parcel')
  fromParcel('Address_Nu', 'normalized_address', situs, 'street_number')
  fromParcel('Zillow_Addr', 'normalized_address', situs, 'city_name', 'postal_code')
  fromParcel(situs.street_pre_directional_text && field('Address_Di') ? 'Address_Di' : 'Address_Na', 'normalized_address', situs, 'street_pre_directional_text')
  fromParcel(['Address_Na', ...(situs.street_pre_directional_text ? [] : ['Address_Di'])], 'normalized_address', situs, 'street_name')
  fromParcel('Address_Na', 'normalized_address', situs, 'street_post_directional_text', 'street_suffix_type')
  fromParcel(door ? legalFrom(new RegExp('\\b(?:APT|UNIT) ' + escape(door) + '\\b')) : 'Address_Na', 'normalized_address', situs, 'unit_identifier')
  await emit('normalized_address', 'normalized_address', situs, parcelSource)
  const year = Number(field('Bldg1_YrBu'))
  const property = {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: legal,
  }
  if (Number.isInteger(year) && year >= 1000 && year < 9999) {
    property.property_structure_built_year = year
    property.build_status = 'Improved'
  }
  const sub = legal?.match(/#SU:?\s*([^#]+)(?:#|$)/)?.[1].trim()
  if (sub) property.subdivision = sub
  const zoning = [field('Zoning_Pri'), field('Zoning_Sec')].filter(Boolean).join(', ')
  if (zoning) property.zoning = zoning
  fromParcel('TMS', 'property', property, 'parcel_identifier')
  fromParcel(legalTags, 'property', property, 'property_legal_description_text')
  fromParcel('Bldg1_YrBu', 'property', property, 'property_structure_built_year', 'build_status')
  if (sub) fromParcel(legalFrom(new RegExp('#SU:?\\s*' + escape(sub))), 'property', property, 'subdivision')
  fromParcel(['Zoning_Pri', 'Zoning_Sec'], 'property', property, 'zoning')
  await emit('property', 'property', property, parcelSource)
  await link('property_has_address', 'property', 'normalized_address')
  const location = {
    lot: onlyOne(legal, '^LOT'),
    block: onlyOne(legal, '\\bBLOCK'),
    township: null,
    section: null,
    range: null,
  }
  if (location.lot) fromParcel(legalFrom(new RegExp('^LOT\\s+' + escape(location.lot) + '\\b')), 'location', location, 'lot')
  if (location.block) fromParcel(legalFrom(new RegExp('\\bBLOCK\\s+' + escape(location.block) + '\\b')), 'location', location, 'block')
  // A location without a lot or a block holds nothing read from the parcel: do not cite it.
  if (location.lot || location.block) await emit('location', 'location', location, parcelSource)
  else await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  await emit(
    'file',
    'file',
    { name: 'Richland GIS parcel transfer history', original_url: req.url + '?taxId=' + id },
    parcelSource,
  )
  await link('property_has_file', 'property', 'file')
  // MarkSeries is not chronological. Preserve each transfer, including
  // nominal amounts. A zero with no qualification supplies only a date.
  const series = field('MarkSeries')
  const sales = (series ? series.split('‡') : [])
    .map((text) => {
      const fields = text.split('†')
      const [date, price, code] = fields
      const parts = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
      // One unreadable transfer does not cost the parcel its others.
      if (fields.length !== 3 || !parts) return null
      const iso = [parts[3], parts[1].padStart(2, '0'), parts[2].padStart(2, '0')].join('-')
      if (Number.isNaN(Date.parse(iso)) || !new Date(iso).toISOString().startsWith(iso)) return null
      const item = { ownership_transfer_date: iso }
      if (Number(price) > 0) item.purchase_price_amount = Number(price)
      if (code === 'Q') item.sale_type = 'TypicallyMotivated'
      return item
    })
    .filter(Boolean)
    .sort((a, b) => b.ownership_transfer_date.localeCompare(a.ownership_transfer_date))
  // The history can lack the latest sale. Take it when the page and the map layer name the same one.
  const latest = new Set()
  const lastDate = Date.parse(field('Last_Sale_') + ' UTC')
  const lastPrice = Number(field('Last_Sale1').replace(/[$,]/g, ''))
  const last = lastDate ? new Date(lastDate).toISOString().slice(0, 10) : null
  if (last && last.replace(/-/g, '') === row.Sale_Date && lastPrice === Number(row.Sale_Price)) {
    const same = sales.filter((sale) => sale.ownership_transfer_date === last)
    if (!same.length) {
      sales.push({ ownership_transfer_date: last, ...(lastPrice > 0 && { purchase_price_amount: lastPrice }) })
      latest.add(sales.at(-1))
    }
    // The history and the latest sale state different prices for one day: none is certain.
    else if (!same.some((sale) => (sale.purchase_price_amount ?? 0) === lastPrice))
      for (const sale of same) delete sale.purchase_price_amount
    sales.sort((a, b) => b.ownership_transfer_date.localeCompare(a.ownership_transfer_date))
  }
  if (!sales.length) throw noPublishedTransfer;
  for (const [i, sale] of sales.entries()) {
    const key = 'sales_history_' + (i + 1)
    // MarkSeries holds the whole history in one tag: it is the smallest unit that fed a transfer.
    if (latest.has(sale)) {
      fromParcel('Last_Sale_', key, sale, 'ownership_transfer_date')
      fromParcel('Last_Sale1', key, sale, 'purchase_price_amount')
    } else fromParcel('MarkSeries', key, sale, 'ownership_transfer_date', 'purchase_price_amount', 'sale_type')
    await emit('sales_history', key, sale, parcelSource)
    if (i === 0) {
      await link('property_has_sales_history', 'property', key)
      await link('sales_history_has_file', key, 'file')
    }
  }
}

const invalidSourceRecord = Symbol("invalidSourceRecord")
const noPublishedTransfer = Symbol("noPublishedTransfer")

export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  if (!['parcel', 'layer'].every(name => archive.captures.some(c => c.name === name)))
    return context.reject('MISSING_REQUIRED_CAPTURE')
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
    if (error === noPublishedTransfer) return context.skip('NO_QUALIFYING_SALE')
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
