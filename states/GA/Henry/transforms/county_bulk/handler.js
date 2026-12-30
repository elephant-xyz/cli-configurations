const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim()
const suffixes = 'Aly Anx Arc Ave Bch Bg Bgs Blf Blfs Blvd Bnd Br Brg Brk Brks Btm Byp Byu Cir Cirs Clb Clf Clfs Cmn Cmns Cor Cors Cp Cpe Cres Crk Crse Crst Cswy Ct Ctr Ctrs Cts Curv Cv Cvs Cyn Dl Dm Dr Drs Dv Est Ests Expy Ext Exts Fall Fld Flds Fls Flt Flts Frd Frds Frg Frgs Frk Frks Frst Fry Ft Fwy Gdn Gdns Gln Glns Grn Grns Grv Grvs Gtwy Hbr Hbrs Hl Hls Holw Hts Hvn Hwy Inlt Is Isle Iss Jct Jcts Knl Knls Ky Kys Land Lck Lcks Ldg Lf Lgt Lgts Lk Lks Ln Lndg Loop Mall Mdw Mdws Mews Ml Mls Mnr Mnrs Msn Mt Mtn Mtns Mtwy Nck Opas Orch Oval Park Pass Path Pike Pkwy Pl Pln Plns Plz Pne Pnes Pr Prt Prts Psge Pt Pts Radl Ramp Rd Rdg Rdgs Rds Riv Rnch Row Rpd Rpds Rst Rte Rue Run Shl Shls Shr Shrs Skwy Smt Spg Spgs Spur Sq Sqs St Sta Stra Strm Sts Ter Tpke Trak Trce Trfy Trl Trlr Trwy Tunl Un Uns Upas Via Vis Vl Vlg Vlgs Vly Vlys Vw Vws Walk Wall Way Ways Wl Wls Xing Xrd Xrds'.split(' ')
// Postal variants. CR stays in the name: it can be a circle or a crescent.
const variants = { AV: 'AVE', STR: 'ST', WY: 'WAY' }

// The words before a number that is the road's own, not a unit: HIGHWAY 81, STATE RTE 20, COUNTY ROAD 5.
const numberedRoad = /\b(?:HIGHWAY|HWY|ROUTE|RTE|RT|SR|CR|US|I|(?:COUNTY|STATE|FARM|FOREST|US|GA)(?: \S+)?)$/

function addressFor(number, name, type) {
  const suffix = suffixes.find(x => x.toUpperCase() === (variants[type] ?? type)) ?? null
  if (type && !suffix) name += ' ' + type
  // The schema reads the S of GINGER'S as a direction.
  name = name.replace(/, JR\b/, ' JR').replace(/'S$/, 'S')
  // Land without a number needs a street type or a highway number to be a street: CONYERS RD HWY 20.
  if ((number ? !/^[1-9]\d*[A-Z]?$/.test(number) : !/^[A-Z]/.test(name) || (!suffix && !/^(?:(?!.*\b(?:OFF|NEAR|OF|AT|ON|CORNER)\b)[A-Z .]+ )?(?:HIGHWAY|HWY) \d+(?:\/\d+)?$/.test(name))) ||
      !/^[A-Z0-9][A-Z0-9 '.\/-]*$/.test(name) ||
      /\b(?:UNK|UNKNOWN|UNKN|NO NAME|NONAME|NO STREET|UNASSIGNED|UNNAMED|UNAVAILABLE|VACANT|PENDING|TBD|NONE|NULL|NO ADDRESS|NOT ASSIGNED|NOT AVAILABLE|N A|NA|TBA|UNDETERMINED|UNADDRESSED|UNDEFINED|P\.?O\.? BOX|LOT|UNIT|APT|SUITE|STE)\b/.test(name) ||
      !/[A-Z]/.test(name) || /^(?:X+|T\.?B\.?D\.?|N\.?A\.?)$/.test(name) ||
      (!suffix && (suffixes.some(x => x.toUpperCase() === name) ||
        (/ \S*\d\S*$/.test(name) && !numberedRoad.test(name.replace(/ \S+$/, ''))))))
    throw invalidSourceRecord;
  return {
    street_number: number || null, street_name: name, street_suffix_type: suffix,
    street_pre_directional_text: null, street_post_directional_text: null, unit_identifier: null,
    city_name: null, postal_code: null, plus_four_postal_code: null, route_number: null,
    county_name: 'Henry', state_code: 'GA', country_code: 'US',
  }
}

async function evidence({ input, writeJson, writeRelationship }, capture) {
  const link = (type, from, to) => writeRelationship({ type, name: type + '_' + from + '_' + to, from, to })
  const cite = async (name, type = name) => link(type + '_has_source_http_request', name, 'source_http_request')
  await writeJson('source_http_request', capture.request)
  if (input.capture_documents)
    await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents[capture.name])
  return { link, cite }
}

// Words that no person's name has here. A missing person is better than a false one.
const notPerson =
  /\d|\b(?:AND|OR|AS|OF|IN|THE|AT|FOR|BY|C\/O|ET ?AL|ET ?UX|TRUS|TRUST|TRUSTEES?|LIVING|FAMILY|REVOCABLE|IRREVOCABLE|ESTATES?|LIFE|HEIRS|COUNTY|CITY|TOWN|STATES?|UNITED|GEORGIA|GA|USA?|MCDONOUGH|STOCKBRIDGE|LOCUST GROVE|AUTHORITY|DEPARTMENT|DEPT|DIVISION|DISTRICT|COMMISSION|COMMISSIONERS|BOARD|SCHOOLS?|HOUSING|HOUSE|WATER|SEWER(?:AGE)?|POWER|ELECTRIC|GAS|FEDERAL|NATIONAL|INTERNATIONAL|AMERICAN?|SOUTHERN|ASSOC|ASSN|ASSOCIATES?|ASSOCIATIONS?|HOA|OWNERS?|HOMEOWNERS?|BORROWER|COMMUNITY|CONDOMINIUMS?|MORTGAGE|MTG|SAVINGS|LOAN|CREDIT|FUND|FUNDING|CAPITAL|FINANCIAL|ACQUISITIONS?|PROPCO|SPE|SFR|CORPORATION|CORP|CO|COMPANY|LLL?P|LLC?|LC|LP|LIMITED|[A-Z]*BANK|FSB|LTD|INC|LEAS(?:E|ING)|HOMES?|PROPERT(?:Y|IES)|REAL|REALTY|RENTALS?|LAND|INVEST(?:MENTS?|ORS)?|HOLDINGS?|PARTNERS(?:HIP)?|GROUP|VENTURES?|ENTERPRISES?|DEVELOP(?:MENTS?|ERS)|BUILDERS|CONSTRUCTION|CONTRACT(?:ING|ORS?)|MANAGEMENT|SERVICES?|SOLUTIONS|SYSTEMS?|INDUSTR(?:IAL|IES)|COMMERCIAL|CENTER|CENTRE|STATION|PLAZA|CHURCH|BAPTIST|METHODIST|PRESBYTERIAN|LUTHERAN|CATHOLIC|EPISCOPAL|CHRIST|TEMPLE|CHAPEL|MINISTR(?:Y|IES)|CEMETERY|LODGE|CLUB|SOCIETY|FOUNDATION|UNIVERSITY|COLLEGE|ACADEMY|HOSPITAL|MEDICAL|FARMS?|STORES?|FOODS?|AUTO|RAILROAD|RAILWAY|MASTER|PARK|LAKE|CREEK|OAKS|GROVE|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN)\b/i

// A name that goes on after its legal form, "A LLC & B LLC", is a list of owners, not one company.
const severalOwners = /\b(?:LLC|INC|CORP|CORPORATION|LP|LLP|LLLP|LTD|TRUST)\b\.?\s*(?:&|,\s*\S+ .*\b(?:LLC|INC|CORP|CORPORATION|LP|LLP|LLLP|LTD|TRUST)\b)/i

async function parties(writeJson, link, cite, owner, from) {
  if (severalOwners.test(owner)) return
  const isOrg = /\b(LLC|INC|CORP|LP|LLP|LLLP|LTD|TRUST|BANK|COMPANY|CHURCH|AUTHORITY)\b/i
  // A list that is cut off, or a person ("SMITH JOHN A") together with a company.
  const [first] = owner.split('&')
  if (isOrg.test(owner) && (/&\s*$/.test(owner) || (/^[A-Z]{2,} [A-Z]{2,} [A-Z] $/i.test(first) && !notPerson.test(first)))) return
  const names = isOrg.test(owner) || notPerson.test(owner) ? [owner] : owner.split(/\s*&(?:\s+|$)/)
  const surnames = names.map(n => clean(n).split(' ')[0].toUpperCase())
  for (let i = 0; i < names.length; i++) {
    const raw = clean(names[i])
    const org = isOrg.test(raw)
    const type = org ? 'company' : 'person'
    const name = type + '_' + (i + 1)
    if (org) {
      from('OWNER_NAME', name, 'name')
      await writeJson(name, { name: raw, sunbiz_document_number: null })
    }
    // The surname comes first. "SMITH JOHN & MARY ANN" does not say that MARY is a surname.
    else if (notPerson.test(owner) || surnames[i] !== surnames[0]) continue
    else {
      const parts = raw.toUpperCase().replace(/[.,]/g, '').split(' ')
      // Omit only the uncertain owner. Its original spelling remains in the capture.
      if (parts.some(p => !/^[A-Z]+(?:['-][A-Z]+)*$/.test(p))) continue
      const title = p => p.toLowerCase().replace(/(^|[-'])[a-z]/g, m => m.toUpperCase())
      const suffix = /^(JR|SR|II|III|IV)$/.test(parts.at(-1)) ? parts.pop() : null
      // A list of people, a surname of two words or initials only do not say which word is which.
      if (parts.length < 2 || parts.length > 4 || /,/.test(raw) || /^(?:[A-Z]|DE|DEL|LA|VAN|VON|ST)$/.test(parts[0])) continue
      const surname = parts.shift()
      from('OWNER_NAME', name, 'first_name', 'last_name', ...(parts.length > 1 ? ['middle_name'] : []), ...(suffix ? ['suffix_name'] : []))
      await writeJson(name, {
        first_name: title(parts.shift()), middle_name: parts.map(title).join(' ') || null, last_name: title(surname),
        suffix_name: ({ JR: 'Jr.', SR: 'Sr.' })[suffix] || suffix, prefix_name: null, birth_date: null,
        us_citizenship_status: null, veteran_status: null,
      })
    }
    await link(type + '_has_property', name, 'property')
    await cite(name, type)
  }
}

// Record that attribute `key` of the parcel feature fed `entity.field` in the work ledger. Call it only for fields
// that are written: a mapped field missing from its output fails the transform.
const attribution = map => (key, entity, ...fields) => {
  const selector = key === 'rings' ? ['features', 0, 'geometry', 'rings'] : ['features', 0, 'attributes', key]
  for (const field of fields) map('county', selector, { entity, field })
}

async function mapPreparedRecord(helpers) {
  const { input, writeJson, readCapture } = helpers
  const from = attribution(helpers.map)
  const [capture, extra] = input.captures.captures
  const gis = JSON.parse(await readCapture('county'))
  const feature = gis.features?.[0]
  const a = feature?.attributes
  const id = a?.PARCEL_ID
  const query = capture?.request?.multiValueQueryString
  const where = query?.where?.[0]
  const lower = typeof where === 'string' && /^OBJECTID > ([1-9]\d*)$/.exec(where)
  const expected = {
    f: 'json', where, outFields: '*', orderByFields: 'OBJECTID ASC', resultType: 'standard',
    resultRecordCount: '2000', returnGeometry: 'true', geometryPrecision: '7', outSR: '4326',
  }
  if (extra || capture?.name !== 'county' || capture.request.url !== 'https://services1.arcgis.com/W8nsWsU3ZKxVPuk7/arcgis/rest/services/HenryCountyParcels/FeatureServer/0/query' ||
      gis.error || gis.exceededTransferLimit || gis.features?.length !== 1 ||
      typeof id !== 'string' || !/^[A-Z0-9]{3}[A-Z0-9-][0-9]{8}$/.test(id) ||
      capture.request.method !== 'GET' || gis.spatialReference?.wkid !== 4326 ||
      !Number.isSafeInteger(a.OBJECTID) || a.OBJECTID < 1 ||
      !(where === '1=1' || (lower && a.OBJECTID > Number(lower[1]))) ||
      Object.keys(query).length !== Object.keys(expected).length ||
      !Object.entries(expected).every(([k, v]) => Array.isArray(query[k]) && query[k].length === 1 && query[k][0] === v) ||
      input.captures.request_identifier !== id || input.parcel?.parcel_identifier !== id)
    throw invalidSourceRecord;
  const number = clean(a.STREET_NUM), name = clean(a.STREET_NAME), type = clean(a.STREET_TYPE)
  if (clean(a.UNIT) || clean(a.STREET_ADDRESS) !== [number, name, type].filter(Boolean).join(' '))
    throw invalidSourceRecord;
  const address = addressFor(number.replace(/^0$/, ''), name, type.toUpperCase())
  const property = {
    parcel_identifier: id, property_type: 'LandParcel', subdivision: clean(a.SUBDIVISION_NAME) || null,
    property_legal_description_text: [
      clean(a.LOT_NUM) && 'Lot ' + clean(a.LOT_NUM), clean(a.PHASE) && 'Phase ' + clean(a.PHASE),
      clean(a.LANDLOT) && 'Land Lot ' + clean(a.LANDLOT), clean(a.DISTRICT) && 'District ' + clean(a.DISTRICT),
      clean(a.SUBDIVISION_NAME),
    ].filter(Boolean).join(', ') || null,
  }
  for (const [field, key] of [['BldgActualYearBuilt', 'property_structure_built_year'], ['BldgEYB', 'property_effective_built_year']]) {
    if (Number.isFinite(a[field]) && a[field] !== 0) property[key] = new Date(a[field]).getUTCFullYear()
  }
  if (/^R[0-9]/.test(a.LAND_USE_CODE)) property.property_usage_type = 'Residential'
  from('PARCEL_ID', 'property', 'parcel_identifier')
  if (property.subdivision) from('SUBDIVISION_NAME', 'property', 'subdivision')
  if (property.property_legal_description_text)
    for (const key of ['LOT_NUM', 'PHASE', 'LANDLOT', 'DISTRICT', 'SUBDIVISION_NAME'])
      if (clean(a[key])) from(key, 'property', 'property_legal_description_text')
  if ('property_structure_built_year' in property) from('BldgActualYearBuilt', 'property', 'property_structure_built_year')
  if ('property_effective_built_year' in property) from('BldgEYB', 'property', 'property_effective_built_year')
  if (property.property_usage_type) from('LAND_USE_CODE', 'property', 'property_usage_type')
  if (address.street_number) from('STREET_NUM', 'normalized_address', 'street_number')
  from('STREET_NAME', 'normalized_address', 'street_name')
  if (type) from('STREET_TYPE', 'normalized_address', address.street_suffix_type ? 'street_suffix_type' : 'street_name')
  from('PARCEL_ID', 'parcel', 'parcel_identifier')
  const { link, cite } = await evidence(helpers, capture)
  await writeJson('normalized_address', address)
  await writeJson('property', property)
  await link('property_has_address', 'property', 'normalized_address')
  await cite('property')
  await writeJson('parcel', { parcel_identifier: id })
  await link('property_has_parcel', 'property', 'parcel')
  await cite('parcel')
  await cite('normalized_address')
  const location = { lot: clean(a.LOT_NUM) || null, township: null, section: null, block: null, range: null }
  const rings = feature.geometry?.rings
  if (rings?.length === 1 && gis.spatialReference?.wkid === 4326) {
    // The area centroid uses the projected-to-WGS84 parcel polygon.
    let weight = 0, x = 0, y = 0
    const ring = rings[0]
    const [lon, lat] = ring[0]
    for (let i = 1; i < ring.length; i++) {
      const ax = ring[i - 1][0] - lon, ay = ring[i - 1][1] - lat
      const bx = ring[i][0] - lon, by = ring[i][1] - lat
      const w = ax * by - bx * ay
      weight += w
      x += (ax + bx) * w
      y += (ay + by) * w
    }
    if (weight) {
      location.longitude = Number((lon + x / (3 * weight)).toFixed(7))
      location.latitude = Number((lat + y / (3 * weight)).toFixed(7))
    }
    from('rings', 'geometry', 'polygon')
    if ('longitude' in location) from('rings', 'location', 'longitude', 'latitude')
    await writeJson('geometry', { polygon: ring.map(([longitude, latitude]) => ({ longitude, latitude })) })
    await link('parcel_has_geometry', 'parcel', 'geometry')
    await cite('geometry')
  }
  if (location.lot) from('LOT_NUM', 'location', 'lot')
  await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  // The group requires a location. Cite the page only when the location holds a value read from it.
  if (location.lot || 'longitude' in location) await cite('location')
  // The layer stores Shape__Area in square feet (native EPSG:2240).
  // ACRES is truncated to whole acres, including zero for smaller lots.
  const acres = a.Shape__Area > 0 ? a.Shape__Area / 43560 : null
  if (Number.isFinite(acres) && acres > 0) {
    from('Shape__Area', 'lot', 'lot_size_acre', 'lot_area_sqft', 'lot_type')
    await writeJson('lot', {
      lot_size_acre: acres, lot_area_sqft: Math.round(acres * 43560),
      lot_type: acres > 0.25 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
      lot_length_feet: null, lot_width_feet: null, landscaping_features: null, view: null, fencing_type: null,
      fence_height: null, fence_length: null, driveway_material: null, driveway_condition: null, lot_condition_issues: null,
    })
    await link('property_has_lot', 'property', 'lot')
    await cite('lot')
  }
  const owner = clean(a.OWNER_NAME)
  if (owner && !/^(?:UNKNOWN|NONE|N\/A|REDACTED|NOT AVAILABLE)$/i.test(owner)) await parties(writeJson, link, cite, owner, from)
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
