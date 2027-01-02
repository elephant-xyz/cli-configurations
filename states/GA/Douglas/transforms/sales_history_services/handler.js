const url = 'https://services.arcgis.com/S5A11uZvQ48OH97O/arcgis/rest/services/Parcels_County/FeatureServer/0/query'
const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ')
// Eleven digits; a letter can stand for the eighth, follow the last, or both: 0123456A001, 01234560001A.
const validId = id => typeof id === 'string' && /^\d{7}[A-Z\d]\d{3}[A-Z]?$/.test(id) && !/^0+$/.test(id)

function parcel(data, id) {
  const row = data.features?.[0]
  const a = row?.attributes
  if (!validId(id) || data.error || data.exceededTransferLimit || data.features?.length !== 1 ||
      a?.PIN !== id || clean(a.STATUS) !== 'ACTIVE' ||
      (clean(a.PIN_WG) && clean(a.PIN_WG) !== id) ||
      clean(a.LL_DIST_SE) !== id.slice(0, 7) || clean(a.PARCEL) !== id.slice(7))
    throw invalidSourceRecord;
  return row
}

const suffixes = 'Aly Anx Arc Ave Bch Bg Bgs Blf Blfs Blvd Bnd Br Brg Brk Brks Btm Byp Byu Cir Cirs Clb Clf Clfs Cmn Cmns Cor Cors Cp Cpe Cres Crk Crse Crst Cswy Ct Ctr Ctrs Cts Curv Cv Cvs Cyn Dl Dm Dr Drs Dv Est Ests Expy Ext Exts Fall Fld Flds Fls Flt Flts Frd Frds Frg Frgs Frk Frks Frst Fry Ft Fwy Gdn Gdns Gln Glns Grn Grns Grv Grvs Gtwy Hbr Hbrs Hl Hls Holw Hts Hvn Hwy Inlt Is Isle Iss Jct Jcts Knl Knls Ky Kys Land Lck Lcks Ldg Lf Lgt Lgts Lk Lks Ln Lndg Loop Mall Mdw Mdws Mews Ml Mls Mnr Mnrs Msn Mt Mtn Mtns Mtwy Nck Opas Orch Oval Park Pass Path Pike Pkwy Pl Pln Plns Plz Pne Pnes Pr Prt Prts Psge Pt Pts Radl Ramp Rd Rdg Rdgs Rds Riv Rnch Row Rpd Rpds Rst Rte Rue Run Shl Shls Shr Shrs Skwy Smt Spg Spgs Spur Sq Sqs St Sta Stra Strm Sts Ter Tpke Trak Trce Trfy Trl Trlr Trwy Tunl Un Uns Upas Via Vis Vl Vlg Vlgs Vly Vlys Vw Vws Walk Wall Way Ways Wl Wls Xing Xrd Xrds'.split(' ')
const expanded = {
  OVERPASS: 'Opas', TERRACE: 'Ter', ROAD: 'Rd', DRIVE: 'Dr', WAY: 'Way', TRAIL: 'Trl',
  STREET: 'St', COURT: 'Ct', LANE: 'Ln', AVENUE: 'Ave', CIRCLE: 'Cir', PARKWAY: 'Pkwy',
  BOULEVARD: 'Blvd', PLACE: 'Pl', HIGHWAY: 'Hwy', CROSSING: 'Xing', RIDGE: 'Rdg',
}
const suffix = s => expanded[s] || suffixes.find(x => x.toUpperCase() === s)
const placeholder = /\b(UNKNOWN|UNK|UNKN|TBD|TBA|NULL|NONE|N A|NA|UNNAMED|NO NAME|NONAME|NO STREET|NO ADDRESS|NOT AVAILABLE|NOT ASSIGNED|VACANT|UNASSIGNED|PENDING|UNAVAILABLE|UNADDRESSED|UNDEFINED|UNDETERMINED|X+|T\.B\.D|N\.A|UNLISTED|NOT APPLICABLE|NOT KNOWN|NOT PROVIDED|UNKNOWN STREET|UNDEVELOPED|ADDRESS PENDING)\b/

// One spelling for a comparison: "100 Sample Trail" and "100* SAMPLE TRL" are the same. The roll seems to
// mark parcels that have more addresses with an asterisk.
const short = {
  HILL: 'HL', COVE: 'CV', TRACE: 'TRCE', VALLEY: 'VLY', POINTE: 'PTE', HOLLOW: 'HOLW', VISTA: 'VIS',
  INDUSTRIAL: 'IND', HAVEN: 'HAVN',
}
const plain = s => clean(s).toUpperCase().replace(/[.',*#]/g, '').split(' ').filter(Boolean)
  .map(w => (short[w] || expanded[w] || w).toUpperCase()).join(' ')
const matches = (roll, ...addresses) => addresses.some(parts => plain(parts.join(' ')) === plain(roll))
// Street types the county spells out. Only for the type column: mailing addresses are read as before.
const spelled = { BRANCH: 'Br', COMMONS: 'Cmns', VIEW: 'Vw', HAVN: 'Hvn' }
const streetType = s => spelled[s] || suffix(s)

function address(a) {
  const [number, pre, prefix, street, printed, post, unitType, unit, city, zip] =
    ['HOUSENUM','PREDIR','PRETYPE','NAME','SUFTYPE','SUFDIR','UNIT','UNITNUM','CITY','ZIPCODE'].map(k => clean(a[k]))
  const road = [pre, prefix, street, printed, post].filter(Boolean).join(' ')
  const line = [number, road, unitType, unit].filter(Boolean).join(' ')
  // Some streets have their direction in the type column: "S" + "SAMPLE" + "DR".
  const early = !pre && /^[NSEW]$/.test(prefix)
  // A word that is no street type, such as TURN, belongs to the name. Without a type the name can end with it.
  const words = [early ? null : prefix, street, streetType(printed) ? null : printed].filter(Boolean).join(' ').split(' ')
  const type = printed ? streetType(printed) : words.length > 1 ? suffix(words.at(-1)) : undefined
  const name = (type && !printed ? words.slice(0, -1) : words).join(' ')
  // The tax roll can leave out the unit's mark, or have the number 0. Without the unit it means the whole
  // building, and the unit here is only one of many.
  const roll = clean(a.ADDRESS_WG)
  const whole = roll && matches(roll, [number, road], ['0', road])
  if (clean(a.ADDRESS) !== line || clean(a.OTHER) ||
      (roll && !whole && !matches(roll, [number, road, unitType, unit], [number, road, unit])) ||
      !/^[1-9]\d*[A-Z]?$/.test(number) || !/^[A-Z0-9][A-Z0-9 '.-]*$/.test(street.replace(/^(\d+) & (?=\d+$)/, '$1 ')) ||
      !/[A-Z]/.test(name) || placeholder.test([prefix, street, printed].join(' ').trim()) || /\b(LOT|UNIT|APT|SUITE|STE|BLDG)\b/.test(name) ||
      !/^[A-Z]*$/.test(printed) || ![pre,post].every(v => !v || /^(?:N|S|W|E|NE|NW|SE|SW)$/.test(v)) ||
      (unitType && !/^(?:APT|UNIT|SUITE|STE|BLDG|#)$/.test(unitType)) || (unitType && !unit) ||
      (unit && (!/^[A-Z0-9][A-Z0-9-]*$/.test(unit) || placeholder.test(unit) || /^0+$/.test(unit))) ||
      clean(a.STATE) !== 'GA' || !/^[A-Z][A-Z '-]+$/.test(city) || placeholder.test(city) || !/^3\d{4}$/.test(zip))
    throw invalidSourceRecord;
  return {
    // A possessive reads as the direction S. The Postal Service leaves the apostrophe out.
    street_number: number, street_name: name.replace(/'S\b/g, 'S'), street_suffix_type: type || null,
    street_pre_directional_text: pre || (early ? prefix : null), street_post_directional_text: post || null,
    unit_identifier: whole ? null : unitType === 'BLDG' ? 'BLDG ' + unit : unit || null, city_name: city, postal_code: zip, plus_four_postal_code: null,
    county_name: 'Douglas', state_code: 'GA', country_code: 'US', route_number: null,
  }
}

function centroid(ring) {
  const [lon, lat] = ring[0]
  let x = 0, y = 0, area = 0
  for (let i = 1; i < ring.length; i++) {
    const ax = ring[i-1][0] - lon, ay = ring[i-1][1] - lat
    const bx = ring[i][0] - lon, by = ring[i][1] - lat
    const w = ax * by - bx * ay
    area += w
    x += (ax + bx) * w
    y += (ay + by) * w
  }
  if (!area) throw invalidSourceRecord;
  return { longitude: +(lon + x / (3 * area)).toFixed(7), latitude: +(lat + y / (3 * area)).toFixed(7) }
}

function transfer(a) {
  const date = clean(a.DEED_DATE)
  const price = a.SALEPRICE
  if (price != null && (!Number.isFinite(price) || price < 0)) throw invalidSourceRecord;
  if (!date && !price) return null
  const sale = { ownership_transfer_date: null }
  if (date) {
    const m = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2}) ([12]\d{3})$/.exec(date)
    if (!m) throw Error('Unrecognized deed date')
    const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(m[1]) + 1
    const iso = m[3] + '-' + String(month).padStart(2, '0') + '-' + m[2].padStart(2, '0')
    if (new Date(iso).toISOString().slice(0,10) !== iso) throw invalidSourceRecord;
    sale.ownership_transfer_date = iso
  }
  if (price != null) sale.purchase_price_amount = price
  return sale
}

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const [capture, extra] = input.captures.captures
  const where = capture?.request?.multiValueQueryString?.where
  if (extra || capture?.name !== 'parcel' || capture.request.url !== url || where?.length !== 1)
    throw invalidSourceRecord;
  const data = JSON.parse(await readCapture('parcel'))
  const row = parcel(data, /^PIN='(\w+)'$/.exec(where[0])?.[1])
  const a = row.attributes
  const site = address(a)
  const rings = row.geometry?.rings
  if (data.spatialReference?.wkid !== 4326 || rings?.length !== 1 || rings[0].length < 4 ||
      rings[0].some(([x,y]) => !Number.isFinite(x) || !Number.isFinite(y) || x < -86 || x > -83 || y < 32 || y > 35) ||
      rings[0][0].join() !== rings[0].at(-1).join()) throw invalidSourceRecord;
  const ring = rings[0]
  const location = { lot: clean(a.LOT) || null, township: null, range: null, section: null, block: null, ...centroid(ring) }
  const zoningParts = [['ZONING_COD','Parcel'],['ZONING_GIS','County GIS'],['DV_ZONING_','Douglasville'],['DV_ZONING1','Douglasville description']]
    .filter(([k]) => clean(a[k]) && !/^city$/i.test(clean(a[k])))
  const zoningKeys = zoningParts.map(([k]) => k)
  const zoning = zoningParts.map(([k,label]) => label + ': ' + clean(a[k])).join(' / ')
  const property = {
    parcel_identifier: a.PIN, property_type: 'LandParcel',
    property_legal_description_text: clean(a.LEGAL_DESC) || null,
    subdivision: clean(a.SUBDIVISIO) || null, zoning: zoning || null,
  }
  const sale = transfer(a)
  const link = (type, from, to) => writeRelationship({ name: [type,from,to].join('_'), type, from, to })
  async function entity(name, fields, type = name) {
    await writeJson(name, fields)
    await link(type + '_has_source_http_request', name, 'source_http_request')
  }
  await writeJson('source_http_request', capture.request)
  if (input.capture_documents)
    await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents[capture.name])
  // Record which attribute or ring fed each written field. Map only written fields.
  const trace = (key, data, entity, ...fields) => {
    const selector = ['features', 0, ...(key === 0 ? ['geometry', 'rings', 0] : ['attributes', key])]
    const cls = entity === 'normalized_address_mail' ? { class: 'normalized_address' } : {}
    for (const field of fields)
      if (data[field] != null) map('parcel', selector, { entity, field, ...cls })
  }
  trace('PIN', property, 'property', 'parcel_identifier')
  trace('LEGAL_DESC', property, 'property', 'property_legal_description_text')
  trace('SUBDIVISIO', property, 'property', 'subdivision')
  for (const key of zoningKeys) trace(key, property, 'property', 'zoning')
  trace('HOUSENUM', site, 'normalized_address', 'street_number')
  if (clean(a.PRETYPE))
    trace('PRETYPE', site, 'normalized_address', !clean(a.PREDIR) && site.street_pre_directional_text === clean(a.PRETYPE) ? 'street_pre_directional_text' : 'street_name')
  // "LAKE" + "DR" without a type: the name column holds only the type.
  if (clean(a.SUFTYPE) || !suffix(clean(a.NAME)) || !clean(a.PRETYPE)) trace('NAME', site, 'normalized_address', 'street_name')
  // The type column feeds the name when it holds no street type; the name feeds the type when that column is blank.
  trace(clean(a.SUFTYPE) ? 'SUFTYPE' : 'NAME', site, 'normalized_address',
    clean(a.SUFTYPE) && !streetType(clean(a.SUFTYPE)) ? 'street_name' : 'street_suffix_type')
  if (clean(a.PREDIR)) trace('PREDIR', site, 'normalized_address', 'street_pre_directional_text')
  trace('SUFDIR', site, 'normalized_address', 'street_post_directional_text')
  if (clean(a.UNIT) === 'BLDG') trace('UNIT', site, 'normalized_address', 'unit_identifier')
  trace('UNITNUM', site, 'normalized_address', 'unit_identifier')
  trace('CITY', site, 'normalized_address', 'city_name')
  trace('ZIPCODE', site, 'normalized_address', 'postal_code')
  trace('LOT', location, 'location', 'lot')
  trace(0, location, 'location', 'latitude', 'longitude')
  if (sale) {
    trace('DEED_DATE', sale, 'sales_history', 'ownership_transfer_date')
    trace('SALEPRICE', sale, 'sales_history', 'purchase_price_amount')
  }
  await entity('property', property)
  await entity('normalized_address', site)
  await link('property_has_address', 'property', 'normalized_address')
  await entity('location', location)
  await link('property_has_location', 'property', 'location')
  if (!sale) throw noPublishedTransfer;
  await entity('sales_history', sale)
  await link('property_has_sales_history', 'property', 'sales_history')
  const query = Object.entries(capture.request.multiValueQueryString)
    .map(([k, v]) => k + '=' + encodeURIComponent(v[0]).replace(/'/g,'%27').replace(/\*/g,'%2A')).join('&')
  await entity('file', { name: 'Douglas parcel ' + a.PIN, original_url: url + '?' + query, file_format: null })
  await link('property_has_file', 'property', 'file')
  await link('sales_history_has_file', 'sales_history', 'file')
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
    if (error === noPublishedTransfer) return context.skip('NO_QUALIFYING_SALE')
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
