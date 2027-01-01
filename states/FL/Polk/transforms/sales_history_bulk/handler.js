export async function handler({ input, readCapture, writeJson, writeRelationship, map, skip, reject }) {
  const request = input.captures.captures.find(c => c.name === 'parcel')?.request
  const assembly = input.captures.assembly
  const parcel = JSON.parse(await readCapture('parcel'))
  if (parcel?.error || parcel?.exceededTransferLimit || !Array.isArray(parcel?.features) || parcel.features.length !== 1)
    return reject('INVALID_PARCEL_RESULT')
  const row = parcel.features[0]?.attributes
  const id = row?.PARCELID
  const key = assembly?.record_key
  const retained = typeof key === 'string' && /^(\d{18}):retained:([1-6])$/.exec(key)
  if (typeof id !== 'string' || /^0+$/.test(id) || !/^\d{18}$/.test(id) ||
      assembly?.dataset !== 'parcel_history' || assembly.assembler !== 'group_parcels' ||
      (retained ? retained[1] : key) !== id || input.captures.request_identifier !== key ||
      request?.url !== 'https://map.polkflpa.gov/proxy.ashx' ||
      request.multiValueQueryString?.['https://gissrvr/arcgis/rest/services/WebSite/WebSiteQueryNew/MapServer/0/query?f']?.[0] !== 'json')
    return reject('PARCEL_IDENTIFIER_MISMATCH')
  if (retained && (Number(retained[2]) & 4)) return skip('ALREADY_PUBLISHED_OR_COMPLETED')
  if (typeof row.PROP_LOCATION !== 'string') return reject('MISSING_PROPERTY_ADDRESS')
  // Two blanks separate street and city, and one stands before a city without a street. With a second gap the border is not known.
  const site = /^(?:\s*(\S+(?: \S+)*)\s{2,}|\s+)((?!(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)\b|#)\S+(?: \S+)*?)?(?:\s+\d{5}(?:-\d{4})?)?\s*$/i.exec(
    row.PROP_LOCATION.replace(/\s{2,}((?:(?:(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)\b|#)\s*\S+(?:\s+|$))+)/i, ' $1  ')) // a unit after the gap belongs to the street
  const physical = address(site?.[1], site?.[2], row.PROP_LOCATION)
  if (!physical.street_name && !physical.city_name && !physical.postal_code) return reject('NO_LOCAL_ADDRESS')
  if ((row.SHORT_DESC != null && typeof row.SHORT_DESC !== 'string') ||
      (row.DOR_USECD != null && typeof row.DOR_USECD !== 'string')) return reject('INVALID_PARCEL_DETAILS')
  const legal = row.SHORT_DESC?.replace(/\s+/g, ' ').trim() || null
  const pages = input.captures.captures.filter(c => /^sales(?:_\d+)?$/.test(c.name))
  if (!pages.length) return reject('INVALID_SALES_RESULT')
  const deeds = []
  const untyped = []
  for (const { name, request } of pages) {
    const result = JSON.parse(await readCapture(name))
    if (request?.url !== 'https://map.polkflpa.gov/proxy.ashx' ||
        request.multiValueQueryString?.['https://gissrvr/arcgis/rest/services/WebSite/WebSiteQueryNew/MapServer/3/query?f']?.[0] !== 'json' ||
        result?.error || result?.exceededTransferLimit || !Array.isArray(result?.features))
      return reject('INVALID_SALES_RESULT')
    for (const [index, feature] of result.features.entries()) {
      const sale = feature?.attributes
      if (sale?.PARCEL_ID !== id) return reject('SALES_PARCEL_MISMATCH')
      if (typeof sale.TRNS_DSCR !== 'string' || !sale.TRNS_DSCR.trim()) {
        untyped.push(sale.SALEDT)
        continue
      }
      // A life estate, lien or miscellaneous instrument need not convey ownership.
      if (!/^(?:[A-Z ]*\bDEED|QUIT CLAIM)$/i.test(sale.TRNS_DSCR.trim())) continue
      if (!Number.isFinite(sale.PRICE) || sale.PRICE < 0) return reject('INVALID_SALE_PRICE')
      if (sale.PRICE === 0) continue
      if (!Number.isInteger(sale.SALEDT)) return reject('INVALID_SALE_DATE')
      const date = new Date(sale.SALEDT)
      if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1800 || date.getUTCFullYear() > 2100)
        return reject('INVALID_SALE_DATE')
      deeds.push({ ...sale, source: 'source_http_request_' + name, capture: name, index })
    }
  }
  const latest = Math.max(...deeds.map(d => d.SALEDT))
  deeds.sort((a,b) => b.SALEDT - a.SALEDT || (a.SALEDT === latest ? b.PRICE - a.PRICE : 0))
  // An old row without a type is left out. A row that could be the latest transfer is not.
  if (untyped.some(day => !Number.isInteger(day) || !(day < deeds[0]?.SALEDT))) return reject('MISSING_TRANSFER_TYPE')
  if (!deeds.length) return skip('NO_QUALIFYING_SALE')
  // Deeds of one day and price are one sale. A nominal price of up to 100 next to a real one is not the sale.
  if (deeds.some(d => d.SALEDT === latest && d.PRICE !== deeds[0].PRICE && d.PRICE > 100)) return reject('AMBIGUOUS_LATEST_DEED')
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await writeJson('source_http_request', request)
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.parcel)
  const use = /^(\d{4})\b/.exec(row.DOR_USECD?.trim())?.[1]
  const property = {
    property_type: kind(use, physical.unit_identifier),
    parcel_identifier: id,
    property_legal_description_text: legal,
    subdivision: /^(.+?)\s+PB\s+\d+\b/i.exec(legal)?.[1],
  }
  if (/^01/.test(use)) {
    property.property_usage_type = 'Residential'
  }
  await writeJson('property', property)
  await link('property_has_source_http_request', 'property', 'source_http_request')
  await writeJson('address', physical)
  const location = {
    range: id.slice(0, 2), township: id.slice(2, 4), section: id.slice(4, 6),
    lot: /\bLOT\s+([A-Z0-9-]+)\b/i.exec(legal)?.[1] || null,
    block: /\bBLK\s+([A-Z0-9]+)\b/i.exec(legal)?.[1] || null,
  }
  await writeJson('location', location)
  attribute(map, property, physical, location, use)
  await link('property_has_address', 'property', 'address')
  await link('property_has_location', 'property', 'location')
  const query = request.multiValueQueryString
  const url = request.url + '?https://gissrvr/arcgis/rest/services/WebSite/WebSiteQueryNew/MapServer/0/query?f=json' +
    '&where=' + encodeURIComponent(query.where[0]).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29') + '&returnGeometry=false&outFields=' +
    query.outFields[0] + '&orderByFields=OBJECTID%20ASC&resultRecordCount=5000'
  await writeJson('file', { name: 'Polk Property Appraiser GIS parcel', original_url: url })
  await link('property_has_file', 'property', 'file')
  await link('file_has_source_http_request', 'file', 'source_http_request')
  for (const { name, request } of pages) {
    const source = 'source_http_request_' + name
    await writeJson(source, request)
    await link('source_http_request_has_source_document', source, input.capture_documents[name])
  }
  const seen = new Set()
  for (const transfer of deeds) {
    const date = new Date(transfer.SALEDT).toISOString().slice(0, 10)
    // The group has no deed relationship. Different instruments with the
    // same date and consideration hash to one identical sales history.
    const key = date + ':' + transfer.PRICE
    if (seen.has(key)) continue
    const sale = seen.size ? 'sales_history_' + (seen.size + 1) : 'sales_history'
    seen.add(key)
    await writeJson(sale, { ownership_transfer_date: date, purchase_price_amount: transfer.PRICE })
    for (const [field, key] of [['ownership_transfer_date', 'SALEDT'], ['purchase_price_amount', 'PRICE']])
      map(transfer.capture, ['features', transfer.index, 'attributes', key], { entity: sale, field })
    await link('sales_history_has_source_http_request', sale, transfer.source)
    await link('property_has_sales_history', 'property', sale)
    await link('sales_history_has_file', sale, 'file')
  }
}

// DOR use code: 04xx condominium and 05xx co-op units are units (the lexicon needs the unit in the address),
// 02xx mobile homes assessed as real property are manufactured homes, anything else is a land parcel.
const unitUse = use => /^0[45]\d\d$/.test(use)
const kind = (use, unit) => unitUse(use) && unit ? 'Unit' : /^02\d\d$/.test(use) ? 'ManufacturedHome' : 'LandParcel'

// Record in the work ledger which parcel attribute fed each written property, address and location field.
function attribute(map, property, address, location, use) {
  // The output `address` holds the parts of a normalized address.
  const from = (key, entity, ...fields) => {
    for (const field of fields) map('parcel', ['features', 0, 'attributes', key],
      { entity, field, ...(entity === 'address' && { class: 'normalized_address' }) })
  }
  const written = (record, fields) => fields.filter(field => record[field] != null)
  from('PARCELID', 'property', 'parcel_identifier')
  from('SHORT_DESC', 'property', ...written(property, ['property_legal_description_text', 'subdivision']))
  from('DOR_USECD', 'property', ...written(property, ['property_usage_type']), ...(use ? ['property_type'] : []))
  if (unitUse(use)) from('PROP_LOCATION', 'property', 'property_type')
  from('PROP_LOCATION', 'address', ...written(address, Object.keys(address)
    .filter(field => !['county_name', 'state_code', 'country_code'].includes(field))))
  from('PARCELID', 'location', 'range', 'township', 'section')
  from('SHORT_DESC', 'location', ...written(location, ['lot', 'block']))
}

// Each handler is shipped alone. Preserve street directionals and explicit unit identifiers.
// What cannot be read stays null. Only `validate` decides whether the rest is enough.
function address(line = '', cityText = '', full) {
  const city = cityText.toUpperCase()
  const zip = /(?<!(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING|#)\s*#?\s*)(?<!\S)(3[2-4]\d{3})(?:-(\d{4}))?\s*$/i.exec(full)
  const local = {
    county_name: 'Polk', state_code: 'FL', country_code: 'US',
    city_name: /^[A-Z][A-Z .'-]*$/.test(city) && !/^(?:NULL|NONE|UNKNOWN|TBD|UNAVAILABLE)$/.test(city) ? city : null,
    postal_code: zip?.[1] ?? null, plus_four_postal_code: zip?.[2] ?? null,
    street_number: null, street_pre_directional_text: null, street_post_directional_text: null,
    street_name: null, street_suffix_type: null, unit_identifier: null, route_number: null,
  }
  // Wahneta is the community next to Winter Haven, not a part of the street.
  let street = line.toUpperCase().trim().replace(/\s+/g, ' ').replace(/\.(?= |$)/g, '').replace(/ WAHNETA$/, '')
  const unit = /[ ,]+(?:(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)(?:\s+#?\s*|#|(?=\d))|#\s*)([A-Z0-9]+(?:-[A-Z0-9]+)*)$/.exec(street) ??
    // "100 OAK RD 5", "100 OAK DR E J9": the unit follows the suffix without a sign. A numbered road is no unit.
    /(?<=^\d(?!.*\b(?:HWY|HIGHWAY|US|STATE|COUNTY|SR|CR|17\/92|(?:OLD|CO|ST) (?:RD|ROAD))\b).+ (?:ST|AVE|BLVD|CIR|CT|DR|LN|LOOP|PKWY|PL|RD|TER|TRL|WAY)(?: [NS]?[EW]| [NS])?) ([A-Z]?\d+[A-Z]?|[A-Z]-\d+|[A-Z\d]{1,4}(?:(?:,|\/| & )[A-Z\d]{1,4})+)$/.exec(street)
  if (unit) street = street.slice(0, unit.index)
  const numberless = !/^\d(?!\d*(?:ST|ND|RD|TH) )/.test(street)
  if (!(numberless ? /^(?!(?:.* )?(?:AND|AT|(?<!CUT )OFF?|NEAR) )[A-Z\d '-]+$/ : /^\d+[A-Z]?(?:-\d+| 1\/2)? (?:[A-Z\d '&-]|(?<=(?:HWY|HIGHWAY|US) )17\/92\b)+$/).test(street) ||
      /\b(?:UNKNOWN|NONE|UNASSIGNED|UNAVAILABLE|TBD|VACANT|UNNAMED|ADDRESS|APT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)\b/.test(street)) return local
  const parts = street.split(' ')
  const number = numberless ? null : parts.splice(0, parts[1] === '1/2' ? 2 : 1).join(' ')
  const directions = {N:'N',S:'S',E:'E',W:'W',NE:'NE',NW:'NW',SE:'SE',SW:'SW',NORTH:'N',SOUTH:'S',EAST:'E',WEST:'W'}
  const suffixes = {
    STREET:'St', AVENUE:'Ave', BOULEVARD:'Blvd', CIRCLE:'Cir', COURT:'Ct', DRIVE:'Dr', HIGHWAY:'Hwy',
    LANE:'Ln', PARKWAY:'Pkwy', PLACE:'Pl', ROAD:'Rd', TERRACE:'Ter', TRAIL:'Trl', WAY:'Way', LOOP:'Loop',
    CROSSING:'Xing', POINT:'Pt', RIDGE:'Rdg', SQUARE:'Sq', COVE:'Cv', PASS:'Pass', RUN:'Run', PATH:'Path',
    WALK:'Walk', BEND:'Bnd', TRACE:'Trce', EXPRESSWAY:'Expy', PLAZA:'Plz', GARDENS:'Gdns', GROVE:'Grv'
  }
  for (const code of Object.values(suffixes)) suffixes[code.toUpperCase()] = code
  const post = (parts.length > 2 || parts.length > 1 && !directions[parts[0]] && !suffixes[parts[0]] && parts[1].length < 3) && directions[parts.at(-1)] ? directions[parts.pop()] : null
  const suffix = parts.length > 1 && suffixes[parts.at(-1)] ? suffixes[parts.pop()] : null
  const pre = parts.length > 1 && directions[parts[0]] ? directions[parts.shift()] : null
  const name = parts.join(' ')
  const road = suffix && !/^(?:(?:US|STATE|COUNTY)$|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b))/.test(name) || /^(?:(?:STATE|COUNTY|U ?S|OLD) (?:RD|ROAD|HWY|HIGHWAY)|HWY|HIGHWAY|SR|CR|US|INTERSTATE|I)[ -]?(?:17 92|\d+(?:[ -]?A|[B-Z])?)$|^AVE(?:NUE)? [A-Z]$/.test(name)
  if (!(numberless ? road : parseInt(number,10)) || !/[A-Z]/.test(name) || !(suffix ? /^[NSEW]$/ : /^AVE(?:NUE)? [NSEW]$/).test(name) && (suffix && !name.includes('&') ? /^[NSEW]\b|\b[NSEW]$|\b[NS][EW]\b/ : /\b[NS]?[EW]\b|\b[NS]\b/).test(name.replace(/^U S |'S\b/g, '')) ||
      /\b(?:RD|ST|LN|DR|AVE|CT|BLVD|ROAD|DRIVE|STREET) \d+[A-Z]?$/.test(name) && !/^(?:STATE|COUNTY|US|OLD (?:STATE|COUNTY|US|ROAD)) /.test(name))
    return local
  return {
    ...local, street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix, unit_identifier: unit?.[1] || null,
  }
}
