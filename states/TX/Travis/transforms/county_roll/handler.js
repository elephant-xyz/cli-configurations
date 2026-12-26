const url = 'https://traviscad.org/wp-content/largefiles/2026%20Certified%20Appraisal%20Export%20Supp%200_07182026.zip'
const clean = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
const street = (value) =>
  clean(value).replace(
    /\b(DRIVE|LANE|STREET|ROAD|COURT|AVENUE|BOULEVARD|TRAIL)$/,
    (word) =>
      ({
        DRIVE: 'DR',
        LANE: 'LN',
        STREET: 'ST',
        ROAD: 'RD',
        COURT: 'CT',
        AVENUE: 'AVE',
        BOULEVARD: 'BLVD',
        TRAIL: 'TRL',
      })[word]
  )

function address(number, line, city, zip, county, unit = null) {
  if (unit && /^(?:0+|UNKNOWN|NONE|NULL|NA|TBD|-+)$/i.test(unit)) throw invalidSourceRecord
  const words = street(line).split(' ')
  const suffix = 'Dr St Ln Blvd Pl Way Trl Ave Ct Ter Loop Cir Rd Pkwy Cv Path Hwy Pass Run Sq Bnd Xing'
    .split(' ')
    .find((x) => x.toUpperCase() === words.at(-1))
  if (suffix) words.pop()
  const pre = words.length > 1 && /^(?:N|S|E|W|NE|NW|SE|SW)$/.test(words[0]) ? words.shift() : null
  // TCAD prints "E 38 ST" for East 38th Street.
  const numbered = suffix && /^\d+(?: 1\/2)?$/.test(words.join(' '))
  if (numbered && words.length === 1) words[0] += /1\d$/.test(words[0]) ? 'TH' : ({ 1: 'ST', 2: 'ND', 3: 'RD' }[words[0].at(-1)] ?? 'TH')
  if (
    !/^[1-9]\d*(?: ?[A-Z])?(?: 1\/2)?$/.test(number ?? '1') ||
    !words.length ||
    (!numbered && !/[A-Z]/.test(words.join(' '))) ||
    /\b(?:UNKNOWN|UNK|UNASSIGNED|NOT ASSIGNED|NONE|TBD|UNADDRESSED|NO SITUS|N\/?A|NULL|NO ADDRESS|NOT AVAILABLE|UNAVAILABLE|UNNAMED|UNDETERMINED)\b/.test(
      clean(line + ' ' + (city ?? ''))
    ) ||
    (city != null && !/^[A-Z][A-Z '-]*$/.test(clean(city))) ||
    (zip != null && !/^(?!00000|99999)\d{5}(-\d{4})?$/.test(zip)) ||
    /#|\b(?:APT|UNIT|STE|SUITE|BLDG|BUILDING|LOT|SPACE|PO BOX)\b/i.test(line)
  )
    throw invalidSourceRecord
  return {
    street_number: number,
    street_pre_directional_text: pre,
    street_name: words.join(' '),
    street_suffix_type: suffix ?? null,
    street_post_directional_text: null,
    route_number: null,
    unit_identifier: unit,
    city_name: clean(city) || null,
    state_code: 'TX',
    country_code: 'US',
    postal_code: zip?.slice(0, 5) ?? null,
    plus_four_postal_code: zip?.slice(6) || null,
    ...(county ? { county_name: county } : {}),
  }
}

// Only the allowlisted projection emitted by by_pid may be embedded.
const fields = [
  'prop_id', 'prop_type_cd', 'prop_val_yr', 'sup_num',
  'situs_num', 'situs_street_prefx', 'situs_street', 'situs_street_suffix', 'situs_unit', 'situs_city', 'situs_zip',
  'legal_desc', 'legal_desc2', 'legal_acreage', 'block', 'tract_or_lot',
  'land_hstd_val', 'land_non_hstd_val', 'imprv_hstd_val', 'imprv_non_hstd_val', 'appraised_val', 'market_value',
]

// The county's lot field can name several lots, or a part of one ("11-12", "5; 2&3"). Publish only one whole lot or
// block. The legal description keeps the rest.
function single(value) {
  const text = clean(value)
  const range = /^(\d+)-(\d+)$/.exec(text)
  return /^(?:RES(?:ERVE)? )?(?:[A-Z]{1,2}|(?=[A-Z-]*\d)[A-Z0-9-]+)$/.test(text) && !/\dPT$/.test(text) && !(range && +range[1] < +range[2])
    ? text
    : null
}

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  const query = captures[0]?.request
  if (captures.length !== 1 || captures[0].name !== 'certified' ||
      query?.method !== 'GET' || query.url !== url || query.multiValueQueryString)
    throw invalidSourceRecord
  let row
  const raw = await readCapture('certified')
  try { row = JSON.parse(raw) } catch { throw invalidSourceRecord }
  if (!row || Object.keys(row).length !== fields.length ||
      fields.some(k => typeof row[k] !== 'string' || /[\x00-\x1f@]/.test(row[k])) ||
      !/^\d{12}$/.test(row.prop_id) || row.prop_type_cd !== 'R' || row.prop_val_yr !== '02026' ||
      row.sup_num !== '000000000000' || !/^\d{16}$/.test(row.legal_acreage))
    throw invalidSourceRecord
  const id = row.prop_id.replace(/^0+/, '')
  const provenance = captures[0].provenance
  if (!id || id !== input.parcel?.parcel_identifier || input.captures.request_identifier !== id ||
      provenance?.source_id !== 'certified_2026' || provenance?.member !== 'PROP.TXT' ||
      provenance.selector !== 'prop_id=' + id ||
      provenance.lines?.length !== 1 || !Number.isSafeInteger(provenance.lines[0]) ||
      provenance.lines[0] < 1 || provenance.lines[0] > 493324)
    throw invalidSourceRecord
  const legal = [row.legal_desc, row.legal_desc2].filter(Boolean).join(' ')
  const line = [row.situs_street_prefx, row.situs_street, row.situs_street_suffix].filter(Boolean).join(' ')
  // The export cuts the unit to five characters. Only the legal description says what such a unit is: "3-330" is
  // "UNT 3-3304" and "Q-293" is "UNT 293 BLD Q", but "BLDGD" is a building.
  let unit = clean(row.situs_unit).replace(/^# ?/, '').replace(' ', '-') || null
  // Complete it only from one unit, and with the same building when the legal description names one.
  const named = (word) => [...clean(legal).matchAll(word)].map((m) => m[1])
  const plain = (text) => text.replace(/-/g, '')
  const units = named(/\bUNI?TS? ([A-Z0-9-]+)(?= |$)/g)
  const buildings = named(/\bBLDG?S? ([A-Z0-9-]+)(?= |$)/g)
  const whole = units.length !== 1 || buildings.length > 1 ? null
    : !buildings.length || units[0].startsWith(buildings[0] + '-') ? units[0] : buildings[0] + '-' + units[0]
  if (/^(?:BL?DG?|BUIL|APT|UNI?T|STE|SUIT)/.test(unit)) unit = null
  else if (row.situs_unit.length === 5 && plain(unit) !== plain(units.join())) unit = whole?.startsWith(unit) ? whole : null
  const number = /^0*$/.test(row.situs_num) ? null : clean(row.situs_num)
  if (!row.situs_street || (unit && !/^[A-Z0-9-]+$/.test(unit)) ||
      // The lexicon accepts a missing number for a LandParcel only. Without number and suffix the name can be a subdivision,
      // unless it is a highway ("F M RD 973", "STATE HY 71").
      (number == null && (unit || !(row.situs_street_suffix || /\b(?:HY|(?:HY|RD) \d+)$/.test(clean(row.situs_street))))))
    throw invalidSourceRecord
  const situs = address(number, line, row.situs_city || null, row.situs_zip || null, 'Travis', unit)
  function amount(value) {
    if (!/^\d{15}$/.test(value)) throw invalidSourceRecord
    return Number(value)
  }
  const building = amount(row.imprv_hstd_val) + amount(row.imprv_non_hstd_val)
  if (!/^\d{14}$/.test(row.market_value)) throw invalidSourceRecord
  const market = Number(row.market_value)
  // Land under a farm or timber valuation is in the market value only, not in the two land columns.
  const land = market - building
  if (land < amount(row.land_hstd_val) + amount(row.land_non_hstd_val) || !Number.isSafeInteger(Number(row.legal_acreage))) throw invalidSourceRecord
  const property = {
    parcel_identifier: id,
    property_type: situs.unit_identifier ? 'Unit' : 'LandParcel',
    property_legal_description_text: legal || null,
    zoning: null,
    subdivision: legal.match(/^LOT \S+ (?:BLK \S+ )?(?:OLT \S+ DIV \S+ )?(.+)$/)?.[1] ?? null,
  }
  const ref = 'source_http_request_certified'
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  async function emit(type, value, key = type) {
    await writeJson(key, value)
    await link(type + '_has_source_http_request', key, ref)
  }
  await writeJson(ref, query)
  await link('source_http_request_has_source_document', ref, input.capture_documents.certified)
  await emit('normalized_address', situs)
  await emit('property', property)
  await link('property_has_address', 'property', 'normalized_address')
  await emit('location', { block: single(row.block), lot: single(row.tract_or_lot), township: null, range: null, section: null })
  await link('property_has_location', 'property', 'location')
  await emit('parcel', { parcel_identifier: id })
  await link('property_has_parcel', 'property', 'parcel')
  // The layout specifies four implied decimals.
  const acres = Number(row.legal_acreage) / 10000
  if (acres > 0) {
    await emit('lot', {
      lot_size_acre: acres,
      lot_area_sqft: Math.round(acres * 43560),
      driveway_condition: null,
      driveway_material: null,
      fence_height: null,
      fence_length: null,
      fencing_type: null,
      landscaping_features: null,
      lot_condition_issues: null,
      lot_length_feet: null,
      lot_type: null,
      lot_width_feet: null,
      view: null,
    })
    await link('property_has_lot', 'property', 'lot')
  }
  // Use the same pre-cap appraisal measure as the direct TCAD transform.
  await emit('tax', {
    tax_year: 2026,
    property_land_amount: land,
    property_building_amount: building,
    property_market_value_amount: market,
    property_assessed_value_amount: amount(row.appraised_val),
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  }, 'tax_2026')
  await link('property_has_tax', 'property', 'tax_2026')
}

const invalidSourceRecord = Symbol('invalidSourceRecord')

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
