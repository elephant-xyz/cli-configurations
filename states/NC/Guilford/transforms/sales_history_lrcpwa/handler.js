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

async function context({ input, map, readCapture, writeJson, writeRelationship }) {
  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to })
  const captures = input.captures.captures
  const request = (name) => captures.find((c) => c.name === name).request
  const json = async (name) => JSON.parse(await readCapture(name))
  const key = (name) => 'source_http_request_' + name.replace(/-/g, '_')
  for (const { name, request } of captures) {
    await writeJson(key(name), request)
    await link('source_http_request_has_source_document', key(name), input.capture_documents[name])
  }
  // Write an entity, cite `source` unless it is null, and record which card keys fed its fields.
  async function entity(type, data, name = type, sources = {}, source = 'parcel') {
    await writeJson(name, data)
    if (source) await link(type + '_has_source_http_request', name, key(source))
    from(type, name, data, sources)
    return name
  }
  // Map each written field of `name` to the land card keys listed for it. Null fields and empty keys map nothing.
  function from(type, name, data, sources) {
    for (const [field, paths] of Object.entries(sources)) {
      if (data[field] == null) continue
      for (const path of paths) {
        const keys = [path].flat()
        const value = keys.reduce((o, k) => o?.[k], p)
        if (value != null && value !== '') map('parcel', keys, { entity: name, field, class: type })
      }
    }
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
    p.parcelId !== p.reid
  ) throw invalidSourceRecord
  // A part of the address that is missing, unclear or contradicted by the printed line stays null. `validate` decides.
  const locality =
    [p.physicalAddressCity, p.physicalAddressState, p.physicalAddressZip].filter(Boolean).join(' ') +
    (p.physicalAddressPlus ? '-' + p.physicalAddressPlus : '')
  const placed = clean(p.propertyAddress2) === clean(locality)
  const number = p.physicalAddressStreetNumber
  const name = clean(p.physicalAddressStreetName)
  // A unit, or a code such as ZZ or R1 that tells a lot without a house number
  // of its own from the parcel next to it. Keep either as printed. A word such
  // as OPEN (space) or NEAR is neither.
  const misc = p.physicalAddressStreetMisc
  const road = [
    p.physicalAddressDirectionPrefix,
    name,
    p.physicalAddressStreetType,
    p.physicalAddressDirectionSuffix,
  ]
  const joined = (...parts) => clean(parts.flat().filter(Boolean).join(' '))
  const baseStreet = joined(number, road)
  const street = joined(number, road, misc)
  const unknown =
    /^(UNKNOWN|NOT PROVIDED|UNASSIGNED ADDRESS|NOT ASSIGNED|UNNAMED|NO SITUS|NO STREET|NOT APPLICABLE|PENDING|TBA|UNASSIGNED|UNAVAILABLE|NONE|NULL|N\/?A|TBD|NO ADDRESS|NOT AVAILABLE|VACANT|GUILFORD)$/
  // NCPTS prints the unit last on the property line, but after the house number on the two location lines.
  const printed = street === clean(p.propertyAddress1) &&
    [p.locationAddress, p.formattedPhysicalAddress].every((v) => ['', street, joined(number, misc, road)].includes(clean(v)))
  // GUILFORD alone is the county, GUILFORD AVE is a street.
  const known = printed && /[A-Z]/.test(name) && !unknown.test(clean([name, p.physicalAddressStreetType].filter(Boolean).join(' ')))
  const city = clean(p.physicalAddressCity)
  const address = {
    street_number: printed && /^[1-9]/.test(number) ? String(number) : null,
    ...(known ? streetParts(name, p.physicalAddressDirectionPrefix) : { street_name: null, street_pre_directional_text: null }),
    street_post_directional_text: (known && p.physicalAddressDirectionSuffix) || null,
    street_suffix_type: known ? title(p.physicalAddressStreetType) : null,
    route_number: null,
    unit_identifier: (printed && !/^[A-Z]{4,}$/.test(misc || '') && misc?.replace(/^(UNIT |APT |#)/, '')) || null,
    // The county has no city or ZIP yet for some new streets.
    city_name: placed && /[A-Z]/.test(city) && !unknown.test(city) ? city : null,
    county_name: 'Guilford',
    state_code: 'NC',
    country_code: 'US',
    postal_code: placed && /^(?!00000)\d{5}$/.test(p.physicalAddressZip) ? p.physicalAddressZip : null,
    plus_four_postal_code: placed && /^\d{4}$/.test(p.physicalAddressPlus) ? p.physicalAddressPlus : null,
  }
  const situs = situsFrom(p)
  await entity('normalized_address', address, 'normalized_address', situs)
  if (legacy) await link('normalized_address_has_source_http_request', 'normalized_address', key('search'))
  return { p, id, address, situs, baseStreet, entity, link, request, captures, json, key }
}

// The land card keys each situs address field comes from.
const situsFrom = (p) => ({
  street_number: ['physicalAddressStreetNumber'],
  street_name: ['physicalAddressStreetName'],
  // A compass token split from the street name comes from the name.
  street_pre_directional_text: [p.physicalAddressDirectionPrefix ? 'physicalAddressDirectionPrefix' : 'physicalAddressStreetName'],
  street_post_directional_text: ['physicalAddressDirectionSuffix'],
  street_suffix_type: ['physicalAddressStreetType'],
  unit_identifier: ['physicalAddressStreetMisc'],
  city_name: ['physicalAddressCity'],
  postal_code: ['physicalAddressZip'],
  plus_four_postal_code: ['physicalAddressPlus'],
})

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
  const cards = p.buildings.length ? 'buildings' : 'sectionBuildings'
  await entity('property', data, 'property', {
    parcel_identifier: ['pin', 'pinExt'],
    property_legal_description_text: ['propertyDescription'],
    property_type: [[cards, 0, 'buildingCardNumber']],
    zoning: ['zoning'],
    property_usage_type: ['landClass'],
    number_of_units: [['buildings', 0, 'units']],
    property_structure_built_year: [['buildings', 0, 'yearBuilt']],
    property_effective_built_year: [['buildings', 0, 'effectiveYear']],
    build_status: [['buildings', 0, 'percentComplete']],
    structure_form: [['buildings', 0, 'description']],
  })
  await link('property_has_address', 'property', 'normalized_address')
  // NC civil townships and plat sections are not PLSS coordinates.
  const location = {
    township: null,
    range: null,
    section: null,
    block: /(?:^| )(?:BLK |BLOCK |B(?=\d))([A-Z0-9-]+)\b/.exec(p.propertyDescription)?.[1] ?? null,
    lot:
      /\b(?:LO:|LOT ) *([A-Z0-9-]+)/.exec(p.propertyDescription)?.[1] ??
      /^(\d+) (?:S\d|PB ?\d|B\d)/.exec(p.propertyDescription)?.[1] ??
      null,
  }
  // The group requires a location. Cite the card only when the location holds a value read from it.
  const legal = { block: ['propertyDescription'], lot: ['propertyDescription'] }
  await entity('location', location, 'location', legal, location.block || location.lot ? 'parcel' : null)
  await link('property_has_location', 'property', 'location')
  await entity('file', {
    name: 'Guilford NCPTS land record ' + id,
    original_url: request('parcel').method === 'POST'
      ? request('parcel').url
      : 'https://lrcpwa.ncptscloud.com/api/getParcelDetails?ParcelId=' + p.id,
  })
  await link('property_has_file', 'property', 'file')
}

// 1899-12-30 and 1900-01-01 are placeholders of the county's system, not dates.
const day = (stamp) => /^\d{4}-\d\d-\d\d/.test(stamp) && !/^(1899-12-3[01]|1900-01-01|0)/.test(stamp) ? stamp.slice(0, 10) : null
// Multiple owner history rows can refer to a single recorded deed.
function transfers(p) {
  const listed = new Map()
  for (const row of p.deeds.map((d, at) => ({ ...d, at, deedDate: day(d.deedDate) }))) {
    if (/DEATH CERT|ANNEXATION|^ERROR$|DEED OF TRUST|PLAT|CORRECTION|SATISFACTION/.test(row.deedType))
      continue
    if (!/DEED|QUITCLAIM|CONVEYANCE|TRANSFER/.test(row.deedType)) continue
    if (!row.deedDate && !(row.salePrice > 0)) continue
    const key = row.book && row.page ? row.book + '/' + row.page : String(row.deedPk)
    listed.set(key, [...(listed.get(key) ?? []), row])
  }
  const byDeed = new Map()
  for (const [key, all] of listed) {
    const datesOf = (rows) => new Set(rows.map((row) => row.deedDate).filter(Boolean))
    // Revenue stamps cost $1 per $500. A row whose stamps confirm its price is evidence of its own.
    // An entry of the same deed under another date does not contradict it, unless it has the same key.
    const sure = all.filter((row) => row.salePrice > 0 && Math.ceil(row.salePrice / 500) === row.revenueStamps)
    const rows = sure.length && datesOf(all).size > 1
      ? all.filter((row) => sure.some((s) => s.deedPk === row.deedPk || s.deedDate === row.deedDate)) : all
    const dates = datesOf(rows)
    const prices = new Set(all.map((row) => row.salePrice).filter((price) => price > 0))
    // A date or a price that differs between the rows is unknown. The sale stands.
    const t = { dates, date: dates.size === 1 ? [...dates][0] : null, price: prices.size === 1 ? [...prices][0] : undefined,
      repriced: prices.size > 1, mixed: rows.some((row) => row.deedType !== rows[0].deedType), owners: new Set(), row: rows[0], rows, all }
    for (const row of rows) for (const name of (row.ownerName || '').split('/')) if (name.trim()) t.owners.add(clean(name))
    byDeed.set(key, t)
  }
  const lines = [
    [day(p.packageSaleDate), p.packageSalePrice, 'package'],
    [day(p.landSaleDate), p.landSalePrice, 'land'],
  ].filter(([date, price]) => date && price > 0)
  for (const [date, price, line] of lines) {
    let same = [...byDeed.values()].filter((t) => t.dates?.has(date))
    // An undated deed belongs to the line of its price, if there is only one of each.
    const undated = [...byDeed.values()].filter((t) => t.dates?.size === 0 && t.price === price)
    if (!same.length && undated.length === 1 && lines.every((l) => l[1] !== price || l[0] === date)) same = undated
    // The sale line of the parcel says which of two dates is the sale's.
    if (same.length === 1) Object.assign(same[0], { date, dateLine: line })
    if (same.some((t) => t.price === price)) continue
    if (same.length === 1) {
      same[0].price = same[0].price || same[0].repriced ? undefined : price
      if (same[0].price !== undefined) same[0].priceLine = line
    } else byDeed.set(date + ':' + price, { date, price, row: {}, owners: new Set(), dateLine: line, priceLine: line })
  }
  return Array.from(byDeed.values()).sort((a, b) =>
    (b.date ?? '').localeCompare(a.date ?? '') || a.row.seq - b.row.seq,
  )
}
// The card keys a transfer's date and price come from: its deed rows, or the sale line of the parcel that settled them.
const saleFrom = (t) => ({
  ownership_transfer_date: [
    ...(t.rows ?? []).filter((row) => row.deedDate === t.date).map((row) => ['deeds', row.at, 'deedDate']),
    ...(t.dateLine ? [t.dateLine + 'SaleDate'] : []),
  ],
  purchase_price_amount: t.priceLine
    ? [t.priceLine + 'SalePrice']
    : (t.all ?? []).filter((row) => row.salePrice === t.price).map((row) => ['deeds', row.at, 'salePrice']),
})

async function mapPreparedRecord(helpers) {
  const ctx = await context(helpers)
  await property(ctx)
  const { p, entity, link } = ctx
  const rows = transfers(p)
  if (!rows.length) throw noPublishedTransfer
  for (const [i, t] of rows.entries()) {
    const name = await entity(
      'sales_history',
      { ownership_transfer_date: t.date, purchase_price_amount: t.price },
      'sales_history_' + i,
      saleFrom(t),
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
const noPublishedTransfer = Symbol("noPublishedTransfer")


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
      map: (...args) => { pending.push(['map', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    if (error === noPublishedTransfer) return context.skip('NO_QUALIFYING_SALE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
