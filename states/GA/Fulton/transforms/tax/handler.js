// One tax record per parcel and year from Fulton's own assessments: 2026 from the digest, 2000-2025 from the history.
const base = 'https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/'
const paths = {
  digest: 'Tax_Parcels_2026/FeatureServer/1/query',
  points: 'Address_Points/FeatureServer/0/query',
  history: 'Sync_GlobalSearch_view/FeatureServer/2/query',
}
const titles = { digest: 'Fulton County 2026 tax digest', points: 'Fulton County address points', history: 'Fulton County tax history' }
const amounts = {
  digest: { property_market_value_amount: 'TotAppr', property_land_amount: 'LandAppr', property_building_amount: 'ImprAppr', property_assessed_value_amount: 'TotAssess' },
  history: { property_market_value_amount: 'ApprValue', property_land_amount: 'ApprLand', property_building_amount: 'ApprImpr', property_assessed_value_amount: 'Assessed' },
}
const kindOf = name => name.replace(/_\d+$/, '')

export async function handler({ input, readCapture, writeJson, writeRelationship, map, reject }) {
  const assembly = input.captures.assembly
  const captures = []
  for (const { name, request } of input.captures.captures) {
    const { features } = JSON.parse(await readCapture(name))
    if (request?.method !== 'GET' || request.url !== base + paths[kindOf(name)] || !features?.length)
      return reject('INVALID_LAYER_RESULT')
    captures.push({ name, kind: kindOf(name), request, rows: features.map(f => f.attributes) })
  }
  const digest = captures.filter(c => c.kind === 'digest')
  const row = digest[0]?.rows[0]
  const id = row?.ParcelID
  if (digest.length !== 1 || digest[0].rows.length !== 1 || typeof id !== 'string' || !id.trim() ||
      assembly?.dataset !== 'tax_histories' || assembly.assembler !== 'by_parcel' || assembly.record_key !== id ||
      captures.some(c => c.rows.some(r => r.ParcelID !== id))) return reject('PARCEL_IDENTIFIER_MISMATCH')

  // The latest row of a year stands: the history repeats 2,146 parcel years. A few amounts are blank or negative.
  const years = new Map()
  for (const capture of captures) {
    if (!amounts[capture.kind]) continue
    for (const [index, r] of capture.rows.entries()) {
      if (!Number.isInteger(r.TaxYear) || r.TaxYear < 1900 || (capture.kind === 'digest' ? r.TaxYear !== 2026 : r.TaxYear > 2025))
        return reject('INVALID_TAX_YEAR')
      const order = capture.kind === 'digest' ? Infinity : r.ID
      if (!(years.get(r.TaxYear)?.order > order)) years.set(r.TaxYear, { order, capture, index, r })
    }
  }

  // Land has no building value. Without a value for the building nothing is said about it.
  const type = row.ImprAppr > 0 ? 'Building' : row.ImprAppr === 0 ? 'LandParcel' : null
  if (!type) return reject('MISSING_IMPROVEMENT_VALUE')
  const site = siteAddress(row, type === 'LandParcel')
  if (!site) return reject('INCOMPLETE_PROPERTY_ADDRESS')
  const point = captures.find(c => c.kind === 'points')?.rows[0]
  const city = /^[A-Z][A-Z '-]*$/.test(point?.PrefCity?.trim().toUpperCase()) ? point.PrefCity.trim().toUpperCase() : null
  const zip = /^3\d{4}$/.test(point?.Zip) ? point.Zip : null
  const municipality = typeof point?.City === 'string' && point.City.trim() ? point.City.trim() : null

  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await writeJson('property', { property_type: type, parcel_identifier: id, property_legal_description_text: null })
  for (const { name, kind, request } of captures) {
    const source = 'source_http_request_' + name
    await writeJson(source, request)
    await link('source_http_request_has_source_document', source, input.capture_documents[name])
    const query = Object.entries(request.multiValueQueryString)
      .map(([key, [value]]) => key + '=' + encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('&')
    await writeJson('file_' + name, { name: titles[kind], original_url: request.url + '?' + query })
    await link('file_has_source_http_request', 'file_' + name, source)
    await link('property_has_file', 'property', 'file_' + name)
  }

  const from = (capture, index, key, entity, ...fields) => {
    for (const field of fields) map(capture, ['features', index, 'attributes', key], { entity, field, ...(entity === 'address' && { class: 'normalized_address' }) })
  }
  from('digest', 0, 'ParcelID', 'property', 'parcel_identifier')
  from('digest', 0, 'ImprAppr', 'property', 'property_type')
  await link('property_has_source_http_request', 'property', 'source_http_request_digest')

  await writeJson('address', {
    county_name: 'Fulton', state_code: 'GA', country_code: 'US', city_name: city, postal_code: zip, plus_four_postal_code: null,
    route_number: null, ...(municipality && { municipality_name: municipality }), ...site.fields,
  })
  for (const [field, keys] of Object.entries(site.from)) if (site.fields[field]) for (const key of keys) from('digest', 0, key, 'address', field)
  if (city) from('points', 0, 'PrefCity', 'address', 'city_name')
  if (municipality) from('points', 0, 'City', 'address', 'municipality_name')
  if (zip) from('points', 0, 'Zip', 'address', 'postal_code')
  await link('property_has_address', 'property', 'address')
  await link('normalized_address_has_source_http_request', 'address', 'source_http_request_digest')
  if (city || zip || municipality) await link('normalized_address_has_source_http_request', 'address', 'source_http_request_points')

  // No Fulton layer read here gives a location inside the county.
  await writeJson('location', { township: null, range: null, section: null, block: null, lot: null })
  await link('property_has_location', 'property', 'location')
  await link('location_has_source_http_request', 'location', 'source_http_request_digest')

  for (const [year, { capture, index, r }] of [...years].sort((a, b) => a[0] - b[0])) {
    const entity = 'tax_' + year
    const tax = { tax_year: year, property_building_amount: null, monthly_tax_amount: null, period_start_date: null, period_end_date: null }
    from(capture.name, index, 'TaxYear', entity, 'tax_year')
    for (const [field, key] of Object.entries(amounts[capture.kind])) {
      if (!Number.isFinite(r[key]) || r[key] < 0) continue
      tax[field] = r[key]
      from(capture.name, index, key, entity, field)
    }
    await writeJson(entity, tax)
    await link('property_has_tax', 'property', entity)
    await link('tax_has_file', entity, 'file_' + capture.name)
    await link('tax_has_source_http_request', entity, 'source_http_request_' + capture.name)
  }
}

// The county splits its own site address: number, street, suffix, directions and unit. Its split says where a street ends
// and a unit begins, which the joined text cannot ("3694 PEACHTREE RD NE B 3"). parseAddress normalizes the parts.
const parts = ['AddrNumber', 'AddrPreDir', 'AddrStreet', 'AddrSuffix', 'AddrPosDir', 'AddrUntTyp', 'AddrUnit']
function siteAddress(row, land) {
  const v = Object.fromEntries(parts.map(k => [k, typeof row[k] === 'string' ? row[k].replace(/\s+/g, ' ').trim().toUpperCase() : '']))
  const text = typeof row.Address === 'string' ? row.Address.replace(/\s+/g, ' ').trim().toUpperCase() : ''
  const split = number => parts.map(k => v[k]).filter(Boolean).join(' ') === text && v.AddrNumber && v.AddrStreet
    ? splitAddress({ ...v, AddrNumber: number }) : null
  const read = line => {
    const { status, fields } = parseAddress(line)
    return status === 'parsed' ? { fields, from: Object.fromEntries(Object.keys(fields).map(field => [field, ['Address']])) } : null
  }
  // Vacant land has house number 0 or none. It keeps its street, read behind a number that is dropped again.
  if (land && /^(?:0+ |(?!\d))/.test(text)) {
    const site = read('1 ' + text.replace(/^0+ /, '')) ?? split('1')
    return site && { ...site, fields: { ...site.fields, street_number: null } }
  }
  return split(v.AddrNumber) ?? read(text)
}

function splitAddress(v) {
  if (!/^[A-Z0-9]+(?:[ -][A-Z0-9]+)*$/.test(v.AddrStreet)) return null
  // "52/22" and "A - 1" are units the parser does not read. They are kept as the county writes them, without the blanks.
  const pair = /^([A-Z0-9]{1,6})(?:\/| - )([A-Z0-9]{1,6})$/.exec(v.AddrUnit)
  const written = !pair ? null
    : v.AddrUnit.includes('/') ? (/^\d+$/.test(pair[1]) && /^\d$/.test(pair[2]) && +pair[1] < +pair[2] ? null : v.AddrUnit)
      : /^[A-Z]+$/.test(pair[1]) || /^[A-Z]+$/.test(pair[2]) ? pair[1] + '-' + pair[2] : null
  const unit = written ? 'Z1' : v.AddrUnit.replace(/^#\s*/, '')
  // A unit that holds its own label ("1 UNIT 101") is not one unit value.
  if (unit.split(' ').some(word => /^(?:#|(?:APT|APARTMENT|UNIT|STE|SUITE|LOT|LT|TRLR|BLDG|RM|ROOM|SPC|SPACE|FL|FLOOR|PH|DEPT)$)/.test(word))) return null
  const street = [v.AddrPreDir, v.AddrStreet, v.AddrSuffix, v.AddrPosDir]
  const read = name => parseAddress([v.AddrNumber, v.AddrPreDir, name, v.AddrSuffix, v.AddrPosDir].filter(Boolean).join(' ') + (unit ? ' UNIT ' + unit : ''))
  const same = f => f.street_number === v.AddrNumber && (f.unit_identifier ?? '') === unit
  const done = (fields, from) => ({ fields: { ...fields, unit_identifier: written ?? fields.unit_identifier }, from: { street_number: ['AddrNumber'], unit_identifier: ['AddrUnit'], ...from } })
  const whole = read(v.AddrStreet)
  if (whole.status === 'parsed' && same(whole.fields)) {
    const keys = ['AddrPreDir', 'AddrStreet', 'AddrSuffix', 'AddrPosDir'].filter((_, i) => street[i])
    return done(whole.fields, { street_name: keys, street_suffix_type: keys, street_pre_directional_text: keys, street_post_directional_text: keys })
  }
  // A street the parser cannot read ("CAULEY CREEK OVERLOOK") is taken at the county's borders.
  const marked = read('STANDINNAME')
  if (marked.status !== 'parsed' || !same(marked.fields)) return null
  const f = marked.fields
  const loose = v.AddrSuffix && !f.street_suffix_type ? ' ' + v.AddrSuffix : ''
  if (f.street_name !== 'STANDINNAME' + loose || (!v.AddrSuffix && f.street_suffix_type) ||
      !v.AddrPreDir !== !f.street_pre_directional_text || !v.AddrPosDir !== !f.street_post_directional_text) return null
  const fields = { ...f, street_name: v.AddrStreet + loose }
  return schemaProblem(fields) ? null : done(fields, {
    street_name: loose ? ['AddrStreet', 'AddrSuffix'] : ['AddrStreet'], street_suffix_type: ['AddrSuffix'],
    street_pre_directional_text: ['AddrPreDir'], street_post_directional_text: ['AddrPosDir'],
  })
}

// The site address rules shared by the bulk county scripts. Each handler is shipped alone.
const ALLOWED_SUFFIX = new Set(('Rds Blvd Lk Pike Ky Vw Curv Psge Ldg Mt Un Mdw Via Cor Kys Vl Pr Cv Isle Lgt Hbr Btm Hl Mews Hls Pnes Lgts Strm Hwy Trwy Skwy Is Est Vws Ave Exts Cvs Row Rte Fall Gtwy Wls Clb Frk Cpe Fwy Knls Rdg Jct Rst Spgs Cir Crst Expy Smt Trfy Cors Land Uns Jcts Ways Trl Way Trlr Aly Spg Pkwy Cmn Dr Grns Oval Cirs Pt Shls Vly Hts Clf Flt Mall Frds Cyn Lndg Mdws Rd Xrds Ter Prt Radl Grvs Rdgs Inlt Trak Byu Vlgs Ctr Ml Cts Arc Bnd Riv Flds ' +
  'Mtwy Msn Shrs Rue Crse Cres Anx Drs Sts Holw Vlg Prts Sta Fld Xrd Wall Tpke Ft Bg Knl Plz St Cswy Bgs Rnch Frks Ln Mtn Ctrs Orch Iss Brks Br Fls Trce Park Gdns Rpds Shl Lf Rpd Lcks Gln Pl Path Vis Lks Run Frg Brg Sqs Xing Pln Glns Blfs Plns Dl Clfs Ext Pass Gdn Brk Grn Mnr Cp Pne Spur Opas Upas Tunl Sq Lck Ests Shr Dm Mls Wl Mnrs Stra Frgs Frst Flts Ct Mtns Frd Nck Ramp Vlys Pts Bch Loop Byp Cmns Fry Walk Hbrs Dv Hvn Blf Grv Crk').split(' '))
const DIRS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW'])
const STATE_CODES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC'
const STATE_SET = new Set(STATE_CODES.split('|'))
const DIR_WORDS = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW' }

// USPS Publication 28 street suffixes: common spelling -> standard abbreviation (lexicon casing).
const SUFFIX_FORMS = {
  Aly: ['ALLEY', 'ALLY', 'ALY'], Ave: ['AVENUE', 'AVE', 'AV', 'AVEN', 'AVENU', 'AVN', 'AVNUE'],
  Blvd: ['BOULEVARD', 'BLVD', 'BOUL', 'BOULV'], Bnd: ['BEND', 'BND'], Cir: ['CIRCLE', 'CIR', 'CIRC', 'CIRCL', 'CRCL', 'CRCLE'],
  Cirs: ['CIRCLES', 'CIRS'], Ct: ['COURT', 'CT', 'CRT'], Cts: ['COURTS', 'CTS'], Cv: ['COVE', 'CV'], Cres: ['CRESCENT', 'CRES', 'CRSENT', 'CRSNT'],
  Crk: ['CREEK', 'CRK'], Xing: ['CROSSING', 'XING', 'CRSSNG'], Dr: ['DRIVE', 'DR', 'DRIV', 'DRV'], Drs: ['DRIVES', 'DRS'],
  Expy: ['EXPRESSWAY', 'EXPY', 'EXP', 'EXPR', 'EXPRESS', 'EXPW'], Fwy: ['FREEWAY', 'FWY', 'FREEWY', 'FRWAY', 'FRWY'],
  Gln: ['GLEN', 'GLN'], Grn: ['GREEN', 'GRN'], Grv: ['GROVE', 'GRV', 'GROV'], Hbr: ['HARBOR', 'HBR', 'HARB', 'HARBR', 'HRBOR'],
  Hts: ['HEIGHTS', 'HTS', 'HT'], Hwy: ['HIGHWAY', 'HWY', 'HIGHWY', 'HIWAY', 'HIWY', 'HWAY'], Hl: ['HILL', 'HL'], Hls: ['HILLS', 'HLS'],
  Holw: ['HOLLOW', 'HOLW', 'HLLW', 'HOLLOWS', 'HOLWS'], Is: ['ISLAND', 'IS', 'ISLND'], Jct: ['JUNCTION', 'JCT', 'JCTION', 'JCTN', 'JUNCTN', 'JUNCTON'],
  Knl: ['KNOLL', 'KNL', 'KNOL'], Lk: ['LAKE', 'LK'], Lks: ['LAKES', 'LKS'], Lndg: ['LANDING', 'LNDG', 'LNDNG'], Ln: ['LANE', 'LN'],
  Loop: ['LOOP', 'LOOPS'], Mall: ['MALL'], Mdw: ['MEADOW', 'MDW'], Mdws: ['MEADOWS', 'MDWS', 'MEDOWS'], Mews: ['MEWS'], Ml: ['MILL', 'ML'],
  Mnr: ['MANOR', 'MNR'], Oval: ['OVAL', 'OVL'], Park: ['PARK', 'PRK'], Pkwy: ['PARKWAY', 'PKWY', 'PARKWY', 'PKWAY', 'PKY'],
  Pass: ['PASS'], Path: ['PATH', 'PATHS'], Pike: ['PIKE', 'PIKES'], Pl: ['PLACE', 'PL'], Plz: ['PLAZA', 'PLZ', 'PLZA'], Pt: ['POINT', 'PT'],
  Pnes: ['PINES', 'PNES'], Prt: ['PORT', 'PRT'], Rd: ['ROAD', 'RD'], Rds: ['ROADS', 'RDS'], Rdg: ['RIDGE', 'RDG', 'RDGE'], Riv: ['RIVER', 'RIV', 'RVR', 'RIVR'],
  Row: ['ROW'], Rue: ['RUE'], Run: ['RUN'], Shr: ['SHORE', 'SHR', 'SHOAR'], Shrs: ['SHORES', 'SHRS', 'SHOARS'], Spg: ['SPRING', 'SPG', 'SPNG', 'SPRNG'],
  Spgs: ['SPRINGS', 'SPGS', 'SPNGS', 'SPRNGS'], Sq: ['SQUARE', 'SQ', 'SQR', 'SQRE', 'SQU'], St: ['STREET', 'ST', 'STRT', 'STR'], Sts: ['STREETS', 'STS'],
  Ter: ['TERRACE', 'TER', 'TERR'], Trce: ['TRACE', 'TRCE', 'TRACES'], Trl: ['TRAIL', 'TRL', 'TRAILS', 'TRLS'], Tpke: ['TURNPIKE', 'TPKE', 'TRNPK', 'TURNPK'],
  Vw: ['VIEW', 'VW'], Vis: ['VISTA', 'VIS', 'VIST', 'VST', 'VSTA'], Vlg: ['VILLAGE', 'VLG', 'VILL', 'VILLAG', 'VILLG', 'VILLIAGE'], Vly: ['VALLEY', 'VLY', 'VALLY', 'VLLY'],
  Walk: ['WALK', 'WALKS'], Way: ['WAY', 'WY'], Ways: ['WAYS'], Xrd: ['CROSSROAD', 'XRD'], Cswy: ['CAUSEWAY', 'CSWY', 'CAUSWA'], Ctr: ['CENTER', 'CTR', 'CEN', 'CENT', 'CENTR', 'CNTER', 'CNTR'],
  Est: ['ESTATE', 'EST'], Ests: ['ESTATES', 'ESTS'], Fls: ['FALLS', 'FLS'], Frst: ['FOREST', 'FRST', 'FORESTS'], Gdns: ['GARDENS', 'GDNS', 'GARDNS'], Gdn: ['GARDEN', 'GDN', 'GARDN', 'GRDEN', 'GRDN'],
  Isle: ['ISLE', 'ISLES'], Cyn: ['CANYON', 'CYN', 'CANYN', 'CNYN'], Br: ['BRANCH', 'BR', 'BRNCH'], Brg: ['BRIDGE', 'BRG', 'BRDGE'], Bch: ['BEACH', 'BCH'],
  Cmn: ['COMMON', 'CMN'], Crse: ['COURSE', 'CRSE'], Cor: ['CORNER', 'COR'], Frk: ['FORK', 'FRK'], Byp: ['BYPASS', 'BYP', 'BYPA', 'BYPAS', 'BYPS'], Trak: ['TRACK', 'TRAK', 'TRACKS', 'TRK', 'TRKS'],
}
const SUFFIX = new Map()
for (const [abbr, forms] of Object.entries(SUFFIX_FORMS)) {
  if (!ALLOWED_SUFFIX.has(abbr)) continue; // only values the lexicon accepts
  for (const f of forms) SUFFIX.set(f, abbr)
}
// Two-letter county forms (Mecklenburg NC writes "TORRENCE CHAPEL ESTATES CR", "RIVER CROSSING BV", "WYNFIELD CREEK PY").
// They are tried only for a text the rules above cannot parse, so no address that parses today changes ("MOCK CR"
// stays the name MOCK CR), and only as the street's last word, not right after a number, so a county road ("CR 23D",
// "SMITH CR 12", "OAK ST 140 CR") never reads as one, nor one that repeats the suffix before it ("RIFLEMAN TRL TL").
// AL (Alley) and RW (Row) are Mecklenburg's codes too ("JAMES WALK AL", "DILWORTH CRESCENT RW").
const TWO_LETTER_SUFFIX = new Map([['CR', 'Cir'], ['BV', 'Blvd'], ['PY', 'Pkwy'], ['TL', 'Trl'], ['AL', 'Aly'], ['RW', 'Row']].filter(([, a]) => ALLOWED_SUFFIX.has(a)))
const suffixAt = (toks, i, twoLetter, more = false) => SUFFIX.has(toks[i]) || (more && MORE_SUFFIX.has(toks[i]))
  || (twoLetter && TWO_LETTER_SUFFIX.has(toks[i]) && i === toks.length - 1 && !/^\d+$/.test(toks[i - 1])
    && SUFFIX.get(toks[i - 1]) !== TWO_LETTER_SUFFIX.get(toks[i]))
const suffixOf = (t) => SUFFIX.get(t) ?? MORE_SUFFIX.get(t) ?? TWO_LETTER_SUFFIX.get(t)

const UNIT_DESIGNATOR = /^(APT|APARTMENT|UNIT|STE|SUITE|#|LOT|LT|TRLR|BLDG|RM|ROOM|SPC|SPACE|FL|FLOOR|PH|DEPT)$/
// USPS Publication 28 secondary unit designators that take no number (C2): the word itself is the secondary
// identifier ("0 VILLANOVA DR REAR": unit REAR). Used only for a text the rules above cannot parse.
const NO_RANGE_DESIGNATOR = /^(REAR|FRONT|FRNT|SIDE|UPPER|UPPR|LOWER|LOWR|BASEMENT|BSMT|LOBBY|LBBY|OFFICE|OFC)$/
// County street-type words that are not USPS Publication 28 suffixes and have no lexicon street_suffix_type
// (TR, TRC, PNT, PTE, OVLK/OVRLK/OVERLOOK, POINTE, CRSG, PVT). After a suffix word they stay in the street name with
// it, as a text with no suffix keeps them ("8960 HUNTCLIFF TRC"): "5150 FOREST RUN TRC" is street FOREST RUN TRC,
// suffix none. Never mapped to a suffix, never dropped. Used only for a text the rules above cannot parse.
const NAME_WORDS = new Set(['TR', 'TRC', 'PNT', 'PTE', 'OVLK', 'OVRLK', 'OVERLOOK', 'POINTE', 'CRSG', 'PVT'])
// Last fallback (lexicon #240 rerun): forms the rules above cannot read, tried only for a text still unparseable after
// every other mode, so an address that parses today never changes.
// - USPS Publication 28 standard suffixes the table above lacks: BLUFF/BLF, BLUFFS/BLFS, HAVEN/HVN, STATION/STA.
const MORE_SUFFIX_FORMS = { Blf: ['BLUFF', 'BLF', 'BLUF'], Blfs: ['BLUFFS', 'BLFS'], Hvn: ['HAVEN', 'HVN'], Sta: ['STATION', 'STA', 'STATN', 'STN'] }
const MORE_SUFFIX = new Map()
for (const [abbr, forms] of Object.entries(MORE_SUFFIX_FORMS)) if (ALLOWED_SUFFIX.has(abbr)) for (const f of forms) MORE_SUFFIX.set(f, abbr)
// - County street-type words that are not Publication 28 suffixes (Gwinnett CHS, CLS, COV, PKW, BLV; Fulton CRS; Duval
//   OKWY; WYND): after a suffix word they stay in the street name, as NAME_WORDS do ("BACK CREEK CHS"). Never mapped.
const MORE_NAME_WORDS = new Set([...NAME_WORDS, 'CHS', 'CLS', 'COV', 'PKW', 'BLV', 'CRS', 'OKWY', 'WYND'])
// - Unit designators counties write that Publication 28 spells otherwise: BLD/BLG (building), SU/SUIT (suite). Not UN:
//   Publication 28 reads UN as the suffix Union, so Gwinnett's "UN 2841" stays refused (ambiguous).
const MORE_UNIT_DESIGNATOR = /^(BLD|BLG|SU|SUIT)$/
// - A trailing bracketed Publication 28 designator that takes no number ("4845 CAMPBELLTON RD SW (REAR)").
const BRACKET_NO_RANGE = /\s*\((REAR|FRONT|SIDE|UPPER|LOWER|BASEMENT|LOBBY|OFFICE)\)\s*$/
// Words a two-part unit with no designator may not contain: route words, state codes, directions, suffixes, designators.
const ROUTE_WORDS = new Set(['US', 'SR', 'CR', 'FM', 'RM', 'RR', 'HWY', 'STATE', 'COUNTY', 'ROUTE', 'RTE'])
const SUFFIX_WORDS = new Set([...ALLOWED_SUFFIX].map((x) => x.toUpperCase()))
const bareUnitPart = (t) => /^[A-Z0-9]{1,4}$/.test(t) && !DIRS.has(DIR_WORDS[t] ?? t) && !SUFFIX.has(t) && !SUFFIX_WORDS.has(t) && !TWO_LETTER_SUFFIX.has(t)
  && !UNIT_DESIGNATOR.test(t) && !NO_RANGE_DESIGNATOR.test(t) && !ROUTE_WORDS.has(t) && !NAME_WORDS.has(t) && !STATE_SET.has(t)
// A unit value: one or more letter/digit groups joined by '-' or ' ' ("3B", "K-204", "F-100"). No '&', no lists.
const UNIT_VALUE = /^[A-Z0-9]+(?:[- ][A-Z0-9]+)*$/
// A unit with no designator, trailing the street: one token with a digit, or a single letter ("1", "202C", "A").
const TRAILING_UNIT = /^(?=[A-Z0-9-]*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*$|^[A-Z]$/
const STATE_ZIP = /^([A-Z]{2})(?:\s+(\d{5})(?:-?(\d{4}))?)?$/
const HOUSE = /^(\d+[A-Z]?|\d+-\d+[A-Z]?|[A-Z]?\d+)$/

const clean = (s) => s.toUpperCase().replace(/[.]/g, '').replace(/\s+/g, ' ').trim()

function parseAddress(text) {
  const r = parseOne(text, {})
  if (r.status !== 'reason' || r.reason !== 'UNPARSEABLE') return r
  // Fallbacks, tried in order only for a text the rules cannot parse, so an address that parses today never changes.
  for (const mode of [{ twoLetter: true }, { ext: true }, { twoLetter: true, ext: true }, { twoLetter: true, ext: true, more: true }]) {
    const again = parseOne(text, mode)
    if (again.status === 'parsed') return again
  }
  return r
}

function parseOne(text, { twoLetter = false, ext = false, more = false }) {
  if (!text || !String(text).trim()) return { status: 'reason', reason: 'NO_ADDRESS_TEXT' }
  // Last fallback: a trailing bracketed designator that takes no number is that designator ("RD SW (REAR)": unit REAR).
  if (more) text = String(text).toUpperCase().replace(BRACKET_NO_RANGE, ' $1')
  // Brackets and commas mean a list of addresses ("472 CANARY LN(472,474,482,484"): not one address.
  if (/[(),]/.test(String(text))) return { status: 'reason', reason: 'UNPARSEABLE' }
  // USPS Pub 28 drops apostrophes ("HARRY'S PL" -> "HARRYS PL"); a kept "'S" reads as a directional to the lexicon pattern.
  // A backtick is a mistyped apostrophe and is dropped the same way (Denton TX writes suffix "BLVD`"), so it cannot hide a suffix.
  // Last fallback: a doubled number sign is one ("WALKER ST SW # # A": unit A).
  const street = more ? clean(String(text)).replace(/#(\s*#)+/g, '#') : clean(String(text))
  let toks = street.replace(/['`]/g, '').replace(/\bU S\b/g, 'US').split(' ').filter(Boolean)
  if (!toks.length) return { status: 'reason', reason: 'NO_ADDRESS_TEXT' }

  // House number (keep "1/2" with it).
  if (!HOUSE.test(toks[0]) || /^0+$/.test(toks[0])) return { status: 'reason', reason: 'NO_HOUSE_NUMBER' }
  let number = toks.shift()
  if (toks[0] && /^\d\/\d$/.test(toks[0])) number += ' ' + toks.shift()

  // Explicit unit: designator + value, or "#K-204", at the end.
  let unit = null, unitSource = null
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (t.startsWith('#') && t.length > 1) { unit = t.slice(1); toks = toks.slice(0, i); unitSource = 'designator'; break; }
    // A designator word followed only by a street suffix, with no suffix before it, is part of the street name
    // ("TACK ROOM RD" is street TACK ROOM, suffix Rd; not street TACK, unit RD).
    if (UNIT_DESIGNATOR.test(t) && i + 2 === toks.length && i > 0 && SUFFIX.has(toks[i + 1]) && !toks.slice(0, i).some((x) => SUFFIX.has(x))) continue
    if ((UNIT_DESIGNATOR.test(t) || (more && MORE_UNIT_DESIGNATOR.test(t))) && i + 1 < toks.length && i > 0) {
      unit = toks.slice(i + 1).join(' ').replace(/^#/, ''); toks = toks.slice(0, i); unitSource = 'designator'; break
    }
  }

  // Pre-directional (only if a name still follows). A spelled-out direction followed directly by the only
  // suffix is the street name itself ("NORTH BLVD W" = name NORTH, suffix Blvd, post W).
  let pre = null
  const d0 = DIR_WORDS[toks[0]] ?? toks[0]
  const dirIsName = toks[0] in DIR_WORDS && suffixAt(toks, 1, twoLetter, more) && !toks.slice(2).some((_, j) => suffixAt(toks, j + 2, twoLetter, more))
  if (DIRS.has(d0) && toks.length >= 2 && !dirIsName) { pre = d0; toks.shift(); }

  // Numbered routes ("US HIGHWAY 27", "STATE ROAD 50", "FM 1826"): the whole thing is the name.
  // A state's own route ("NC HWY 210", "SC HIGHWAY 72") is a numbered route too, not street NC + unit 210.
  const ROUTE = new RegExp('^((US|STATE|COUNTY|SR|CR|FM|RM|RR|I|INTERSTATE|OLD|' + STATE_CODES + ') )*(HIGHWAY|HWY|ROAD|RD|ROUTE|RTE|FM|SR|CR)\\s+\\d+[A-Z]?$')
  const lastTok = DIR_WORDS[toks[toks.length - 1]] ?? toks[toks.length - 1]
  const routeToks = toks.length >= 2 && DIRS.has(lastTok) ? toks.slice(0, -1) : toks
  const isRoute = ROUTE.test(routeToks.join(' '))

  // Rightmost suffix with a name before it.
  let sIdx = -1
  if (!isRoute) for (let i = toks.length - 1; i >= 1; i--) if (suffixAt(toks, i, twoLetter, more)) { sIdx = i; break; }
  let suffix = null, post = null, nameToks = toks
  if (sIdx >= 1) {
    suffix = suffixOf(toks[sIdx])
    nameToks = toks.slice(0, sIdx)
    let rest = toks.slice(sIdx + 1)
    // Fallback: county street-type words after the suffix word are part of the street name ("FOREST RUN TRC").
    if (ext) {
      let j = 0
      const nameWords = more ? MORE_NAME_WORDS : NAME_WORDS
      while (j < rest.length && nameWords.has(rest[j])) j++
      if (j) { nameToks = toks.slice(0, sIdx + 1 + j); suffix = null; rest = rest.slice(j); }
    }
    const r0 = DIR_WORDS[rest[0]] ?? rest[0]
    if (rest.length && DIRS.has(r0)) { post = r0; rest = rest.slice(1); }
    // A designator with no value ("APT") is dropped.
    if (rest.length === 1 && UNIT_DESIGNATOR.test(rest[0])) rest = []
    if (rest.length && !unit) {
      // Anything else after the street must look like a unit; "& 41 MCIVER W", "CR 23D", "- CR 23A N" do not.
      if (rest.length === 1 && TRAILING_UNIT.test(rest[0])) { unit = rest[0]; unitSource = 'trailing'; }
      // Fallback: a USPS designator that takes no number ("REAR"), or a two-part unit with no designator that has a
      // digit, a number or letter then a number, letter or both ("PEACHTREE RD NE B 3", "PHARR RD NW 302 F",
      // "FOURTEENTH ST T S4"): the unit as the text writes it. Words ("PMB 3070", "BOX 9", "2ND FLR") and a repeated
      // part ("38A6 38A6") are not read as a unit.
      else if (ext && rest.length === 1 && NO_RANGE_DESIGNATOR.test(rest[0])) { unit = rest[0]; unitSource = 'designator'; }
      else if (ext && rest.length === 2 && rest.every(bareUnitPart) && rest.some((t) => /\d/.test(t)) && rest[0] !== rest[1]
        && /^(\d{1,4}|[A-Z])$/.test(rest[0]) && /^(\d{1,4}|[A-Z]|[A-Z]\d{1,3}|\d{1,3}[A-Z])$/.test(rest[1])) { unit = rest.join(' '); unitSource = 'trailing'; }
      else return { status: 'reason', reason: 'UNPARSEABLE' }
    }
    else if (rest.length && rest.join(' ') !== unit) return { status: 'reason', reason: 'UNPARSEABLE' }
  } else {
    // No suffix: "BROADWAY", "US HIGHWAY 27 N". A trailing directional is post-directional.
    const last = DIR_WORDS[toks[toks.length - 1]] ?? toks[toks.length - 1]
    if (toks.length >= 2 && DIRS.has(last)) { post = last; nameToks = toks.slice(0, -1); }
  }
  if (!nameToks.length) return { status: 'reason', reason: 'UNPARSEABLE' }
  // "2211 THE CIRCLE" (Wake; the roll's street name is THE CIRCLE): an article alone is not a street name, so the
  // suffix word is part of the name and there is no suffix.
  if (suffix && nameToks.length === 1 && nameToks[0] === 'THE') { nameToks = ['THE', toks[sIdx]]; suffix = null; }
  // Two units or a unit list ("APT 109 & 111", "LOT 2&3") is not one address.
  if (unit != null && !UNIT_VALUE.test(unit)) return { status: 'reason', reason: 'UNPARSEABLE' }
  const name = nameToks.join(' ')

  const fields = {
    street_number: number,
    street_pre_directional_text: pre,
    street_name: name,
    street_suffix_type: suffix,
    street_post_directional_text: post,
    unit_identifier: unit,
  }
  const bad = schemaProblem(fields)
  if (bad) return { status: 'reason', reason: 'SCHEMA_PATTERN_FAIL', detail: bad }
  return { status: 'parsed', fields, unitSource }
}

function schemaProblem(f) {
  // lexicon #240 normalized_address.street_name: a lone N/S/E/W only as an initial inside the name
  if (f.street_name && !/^(?!.*\b(?:NE|NW|SE|SW)\b)(?!(?:E|N|S|W)\b(?! [A-Z]\b))(?!(?:N|S) (?:E|W)\b)(?!.*\b(?:E|N|S|W)$).*$/.test(f.street_name)) return 'street_name'
  // A direction joined to the next token by a hyphen (KENNEDY W-1H) is a unit or designator, not part of the name.
  if (f.street_name && /\b(?:E|N|S|W)-/.test(f.street_name)) return 'street_name'
  return null
}
