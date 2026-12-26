// NCPTS omits .000 and prints the other PIN extensions after a dot.
function matchesPin(formattedPin, id) {
  const base = id.slice(0, 4) + '-' + id.slice(4, 6) + '-' + id.slice(6, 10)
  return formattedPin === base + '.' + id.slice(11) ||
    (id.endsWith('-000') && formattedPin === base)
}

// Split one leading compass token only when the source has no separate prefix.
function streetParts(value, prefix) {
  const street = clean(value)
  const match = /^(N|S|E|W|NE|NW|SE|SW) (.+)$/.exec(street)
  if (!prefix && match) return { street_name: match[2], street_pre_directional_text: match[1] }
  return { street_name: street, street_pre_directional_text: prefix || null }
}

const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
const title = (s) => (s ? s.toLowerCase().replace(/(^|[ '-])[a-z]/g, (c) => c.toUpperCase()) : null)

async function context({ input, readCapture, writeJson, writeRelationship }) {
  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to })
  const captures = input.captures.captures
  const request = (name) => captures.find((c) => c.name === name).request
  const json = async (name) => JSON.parse(await readCapture(name))
  const key = (name) => 'source_http_request_' + name.replace(/-/g, '_')
  for (const { name, request } of captures) {
    await writeJson(key(name), request)
    await link('source_http_request_has_source_document', key(name), input.capture_documents[name])
  }
  async function entity(type, data, name = type, source = 'parcel') {
    await writeJson(name, data)
    await link(type + '_has_source_http_request', name, key(source))
    return name
  }

  if (!captures.some(c => c.name === 'parcel')) throw invalidSourceRecord
  const p = await json('parcel')
  const id = p.pin + '-' + p.pinExt
  const land = 'https://lrcpwa.ncptscloud.com/api/'
  const detail = request('parcel')
  const selector = input.captures.request_identifier
  const legacy = captures.some(c => c.name === 'search')
  if (legacy) {
    // Retain the original two-response consistency checks for queued archives.
    const search = await json('search')
    const rows = search.results.filter(r => matchesPin(r.formattedPin, id))
    if (
      captures.length !== 2 || (selector != null && selector !== id) ||
      request('search').method !== 'GET' || detail.method !== 'GET' ||
      request('search').url !== land + 'SimpleParcelSearch' ||
      request('search').multiValueQueryString?.query?.[0] !== id ||
      detail.url !== land + 'getParcelDetails' ||
      detail.multiValueQueryString?.ParcelId?.[0] !== p.id ||
      rows.length !== 1 ||
      p.formattedPin !== rows[0].formattedPin ||
      rows[0].isPending ||
      rows[0].hasNonMappedParcels ||
      p.reid !== rows[0].reid ||
      rows[0].id !== p.id ||
      search.totalCount !== search.results.length ||
      rows[0].propertyDescription !== p.propertyDescription ||
      rows[0].totalPropertyValue !== p.totalPropertyValue ||
      rows[0].propertyAddress1 !== p.propertyAddress1 ||
      rows[0].propertyAddress2 !== p.propertyAddress2
    ) throw invalidSourceRecord
  } else if (
    captures.length !== 1 || selector !== id + ':' + p.reid ||
    detail.method !== 'POST' ||
    detail.url !== land + 'GetParcelDetailsByQueryParam' ||
    detail.json?.searchKey !== 'reid' ||
    detail.json.searchValue !== p.reid ||
    Object.keys(detail.json).length !== 2
  ) throw invalidSourceRecord
  if (
    !/^\d{10}-\d{3}$/.test(id) || !matchesPin(p.formattedPin, id) ||
    typeof p.id !== 'string' || !/^\d+$/.test(p.id) ||
    typeof p.reid !== 'string' || !/^\d+$/.test(p.reid) ||
    p.parcelId !== p.reid ||
    p.physicalAddressState !== 'NC' ||
    !/^[1-9]\d*[A-Z]?$/.test(p.physicalAddressStreetNumber) ||
    !/[A-Z]/.test(clean(p.physicalAddressStreetName)) ||
    [p.physicalAddressStreetName, p.physicalAddressCity].some(
      (v) =>
        /^(UNKNOWN|NOT PROVIDED|UNASSIGNED ADDRESS|NOT ASSIGNED|UNNAMED|NO SITUS|NO STREET|NOT APPLICABLE|PENDING|TBA|UNASSIGNED|UNAVAILABLE|NONE|NULL|N\/?A|TBD|NO ADDRESS|NOT AVAILABLE|VACANT|GUILFORD)$/.test(
          clean(v),
        ),
    ) ||
    // The county has no city or ZIP yet for some new streets.
    (p.physicalAddressCity && !/[A-Z]/.test(clean(p.physicalAddressCity))) ||
    p.physicalAddressZip === '00000' ||
    (p.physicalAddressPlus && !/^\d{4}$/.test(p.physicalAddressPlus)) ||
    (p.physicalAddressZip && !/^\d{5}$/.test(p.physicalAddressZip)) ||
    p.isPending ||
    p.nonMappedParcels?.length
  )
    throw invalidSourceRecord;
  const locality =
    [p.physicalAddressCity, p.physicalAddressState, p.physicalAddressZip].filter(Boolean).join(' ') +
    (p.physicalAddressPlus ? '-' + p.physicalAddressPlus : '')
  if (clean(p.propertyAddress2) !== clean(locality)) throw invalidSourceRecord
  const number = p.physicalAddressStreetNumber
  const road = [
    p.physicalAddressDirectionPrefix,
    p.physicalAddressStreetName,
    p.physicalAddressStreetType,
    p.physicalAddressDirectionSuffix,
  ].filter(Boolean).join(' ')
  const misc = p.physicalAddressStreetMisc
  // NCPTS prints a bare designator last on the property line but immediately
  // after the house number on both location lines. Require all three to agree.
  // It is a unit, or a code such as ZZ or R1 that tells a lot without a house
  // number of its own from the parcel next to it. Keep either as printed. A word
  // such as OPEN (space) or NEAR is neither.
  const bare = /^[A-Z0-9-]+$/.test(misc || '')
  const baseStreet = clean(number + ' ' + road)
  const street = clean([baseStreet, misc].filter(Boolean).join(' '))
  const location = bare ? clean(number + ' ' + misc + ' ' + road) : street
  if (
    street !== clean(p.propertyAddress1) ||
    location !== clean(p.locationAddress) ||
    location !== clean(p.formattedPhysicalAddress) ||
    // A parcel can hold several buildings with addresses of their own.
    (p.buildings.some(b => b.address) &&
      !p.buildings.some(b => [street, baseStreet].includes(clean(b.address)))) ||
    (misc && !bare && !/^(?:UNIT |APT |#)[A-Z0-9-]+$/.test(misc))
  )
    throw invalidSourceRecord
  const address = {
    street_number: String(p.physicalAddressStreetNumber),
    ...streetParts(p.physicalAddressStreetName, p.physicalAddressDirectionPrefix),
    street_post_directional_text: p.physicalAddressDirectionSuffix || null,
    street_suffix_type: title(p.physicalAddressStreetType),
    route_number: null,
    unit_identifier: (!/^[A-Z]{4,}$/.test(misc || '') && misc?.replace(/^(UNIT |APT |#)/, '')) || null,
    city_name: clean(p.physicalAddressCity) || null,
    county_name: 'Guilford',
    state_code: 'NC',
    country_code: 'US',
    postal_code: p.physicalAddressZip || null,
    plus_four_postal_code: p.physicalAddressPlus || null,
  }
  await entity('normalized_address', address)
  if (legacy) await link('normalized_address_has_source_http_request', 'normalized_address', key('search'))
  return { p, id, address, baseStreet, entity, link, request, captures, json, key }
}

async function property({ p, id, entity, link, request }) {
  const b = p.buildings.length === 1 ? p.buildings[0] : null
  const data = {
    parcel_identifier: id,
    property_legal_description_text: p.propertyDescription || null,
    property_type: p.buildings.length || p.sectionBuildings.length ? 'Building' : 'LandParcel',
    zoning: p.zoning || null,
  }
  if (/^(RESIDENTIAL|TOWNHOUSE|MULTI-FAMILY)/.test(p.landClass)) data.property_usage_type = 'Residential'
  if (b) {
    if (b.units > 0 && !/DUPLEX|TRIPLEX/.test(b.description)) data.number_of_units = b.units
    if (/^[12]\d{3}$/.test(b.yearBuilt)) data.property_structure_built_year = Number(b.yearBuilt)
    if (/^[12]\d{3}$/.test(b.effectiveYear)) data.property_effective_built_year = Number(b.effectiveYear)
    if (Number(b.percentComplete) === 100) data.build_status = 'Improved'
    if (/TOWNHOME/.test(b.description)) data.structure_form = 'TownhouseRowhouse'
  }
  await entity('property', data)
  await link('property_has_address', 'property', 'normalized_address')
  // NC civil townships and plat sections are not PLSS coordinates.
  await entity('location', {
    township: null,
    range: null,
    section: null,
    block: /(?:^| )(?:BLK |BLOCK |B(?=\d))([A-Z0-9-]+)\b/.exec(p.propertyDescription)?.[1] ?? null,
    lot:
      /\b(?:LO:|LOT ) *([A-Z0-9-]+)/.exec(p.propertyDescription)?.[1] ??
      /^(\d+) (?:S\d|PB ?\d|B\d)/.exec(p.propertyDescription)?.[1] ??
      null,
  })
  await link('property_has_location', 'property', 'location')
  await entity('file', {
    name: 'Guilford NCPTS land record ' + id,
    original_url: request('parcel').method === 'POST'
      ? request('parcel').url
      : 'https://lrcpwa.ncptscloud.com/api/getParcelDetails?ParcelId=' + p.id,
  })
  await link('property_has_file', 'property', 'file')
}

// Multiple owner history rows can refer to a single recorded deed.
function transfers(p) {
  const byDeed = new Map()
  for (const row of p.deeds) {
    if (/DEATH CERT|ANNEXATION|^ERROR$|DEED OF TRUST|PLAT|CORRECTION|SATISFACTION/.test(row.deedType))
      continue
    if (!/DEED|QUITCLAIM|CONVEYANCE|TRANSFER/.test(row.deedType)) continue
    const date = row.deedDate?.slice(0, 10)
    if (!date || date <= '1900-01-01') continue
    const key = row.book && row.page ? row.book + '/' + row.page : String(row.deedPk)
    if (!byDeed.has(key)) byDeed.set(key, { date, owners: new Set(), row })
    const t = byDeed.get(key)
    if (t.date !== date) t.redated = true
    if (row.deedType !== t.row.deedType) t.mixed = true
    if (row.salePrice > 0) {
      if (t.price && t.price !== row.salePrice) t.repriced = true
      t.price = row.salePrice
    }
    for (const name of (row.ownerName || '').split('/')) if (name.trim()) t.owners.add(clean(name))
  }
  // The date of a deed that is listed under two dates is unknown, so is a
  // price that differs between two rows. The other sales of the parcel stand.
  for (const [key, t] of byDeed) {
    if (t.redated) byDeed.delete(key)
    if (t.repriced) t.price = undefined
  }
  for (const [stamp, price] of [
    [p.packageSaleDate, p.packageSalePrice],
    [p.landSaleDate, p.landSalePrice],
  ]) {
    const date = stamp?.slice(0, 10)
    if (!date || date <= '1900-01-01' || !(price > 0)) continue
    const same = [...byDeed.values()].filter((t) => t.date === date)
    if (same.some((t) => t.price === price)) continue
    if (same.length === 1) same[0].price = same[0].price || same[0].repriced ? undefined : price
    else byDeed.set(date + ':' + price, { date, price, row: {}, owners: new Set() })
  }
  return Array.from(byDeed.values()).sort((a, b) =>
    a.date < b.date ? 1 : a.date > b.date ? -1 : a.row.seq - b.row.seq,
  )
}

async function mapPreparedRecord(helpers) {
  const ctx = await context(helpers)
  await property(ctx)
  const { p, entity, link } = ctx
  const rows = transfers(p)
  if (!rows.length) throw invalidSourceRecord;
  for (const [i, t] of rows.entries()) {
    const name = await entity(
      'sales_history',
      { ownership_transfer_date: t.date, purchase_price_amount: t.price },
      'sales_history_' + i,
    )
    // This group permits a single property and file edge. Each older
    // transfer remains independently linked to the same assessor response.
    if (i === 0) {
      await link('property_has_sales_history', 'property', name)
      await link('sales_history_has_file', name, 'file')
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
  const input = context.input

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
