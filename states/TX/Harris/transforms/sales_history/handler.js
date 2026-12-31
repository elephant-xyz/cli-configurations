// Every day on which a Harris County property changed hands, from the deeds the appraisal district lists for its account.
// Texas does not disclose prices, so none is given.
const source = 'https://download.hcad.org/data/CAMA/2026/Real_acct_owner.zip'

// HCAD state class: property type, usage, and whether it is a condominium. Classes not listed only say it is a parcel.
const classes = {
  A1: ['SingleFamily', 'Residential'], A2: ['MobileHome', 'Residential'], A3: ['MiscellaneousResidential', 'Residential'], A4: ['SingleFamily', 'Residential'],
  B1: ['MultipleFamily', 'Residential'], B2: ['Duplex', 'Residential'], B3: ['3Units', 'Residential'], B4: ['MultipleFamily', 'Residential'],
  C2: ['LandParcel', 'Commercial'], '1D': ['LandParcel', 'Agricultural'], '1D1': ['LandParcel', 'Agricultural'], TMBR: ['LandParcel', 'TimberLand'],
  D2: ['LandParcel', 'Agricultural'], E1: ['LandParcel', 'Agricultural'], F1: ['LandParcel', 'Commercial'], F2: ['LandParcel', 'Industrial'],
  J1: ['LandParcel', 'Utility'], J2: ['LandParcel', 'Utility'], J3: ['LandParcel', 'Utility'], J4: ['LandParcel', 'TelecommunicationsFacility'],
  J5: ['LandParcel', 'Railroad'], J6: ['LandParcel', 'Utility'], M3: ['MobileHome', 'Residential'], O1: ['LandParcel', 'Residential'], O2: ['LandParcel', 'Residential'],
  X1: ['LandParcel', 'GovernmentProperty'], X2: ['LandParcel', 'NonProfitCharity'], X3: ['LandParcel', 'Church'], X4: ['LandParcel', 'MortuaryCemetery'],
  XG: ['LandParcel', 'NonProfitCharity'], XJ: ['LandParcel', 'PrivateSchool'], XR: ['LandParcel', 'Utility'],
  Z0: ['Condominium', null, true], Z1: ['Condominium', 'Residential', true], Z2: ['Townhouse', 'Residential'], Z3: ['Townhouse', 'Residential', true],
  Z4: ['Condominium', 'Residential', true], Z5: ['Condominium', 'Residential', true],
}

export async function handler({ input, readCapture, writeJson, writeRelationship, map, reject }) {
  const assembly = input.captures.assembly
  const requests = input.captures.captures.map(c => c.request)
  const account = JSON.parse(await readCapture('account'))
  const { deeds } = JSON.parse(await readCapture('deeds'))
  const id = account.acct
  if (requests.length !== 2 || requests.some(r => r?.method !== 'GET' || r.url !== source) || !/^\d{13}$/.test(id) || !Array.isArray(deeds) ||
      assembly?.dataset !== 'account_deeds' || assembly.assembler !== 'deeds_by_account' || !deeds.length ||
      assembly.record_key !== id || deeds.some(d => d.acct !== id)) return reject('ACCOUNT_MISMATCH')

  // Deeds of one day are one transfer here: the group has no place for the clerk's number that tells them apart.
  const sales = new Map()
  for (const [row, { dos }] of deeds.entries()) {
    const date = dos.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$1-$2')
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) return reject('DEED_DATE_MISMATCH')
    if (!sales.has(date)) sales.set(date, row)
  }

  const [type, usage, condominium] = classes[account.state_class] ?? ['LandParcel', null]
  const improved = Number(account.bld_val) > 0 || Number(account.bld_ar) > 0
  const site = siteAddress(account, type === 'LandParcel' && !improved)
  if (!site) return reject('INCOMPLETE_PROPERTY_ADDRESS')
  const property = { property_type: type === 'LandParcel' && improved ? 'Building' : type, parcel_identifier: id }
  // The legal description fills up to four cells, broken at the width of the cell.
  const legal = ['lgl_1', 'lgl_2', 'lgl_3', 'lgl_4'].filter(key => account[key])
  property.property_legal_description_text = legal.map(key => account[key]).join(' ').replace(/\s+/g, ' ') || null
  if (usage) property.property_usage_type = usage
  // The lexicon ties a condominium estate to a unit. HCAD gives some condominium accounts no unit in the site address.
  if (condominium && site.unit_identifier) property.ownership_estate_type = 'Condominium'

  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const from = (key, entity, ...fields) => {
    for (const field of fields) map('account', [key], { entity, field, ...(entity === 'address' && { class: 'normalized_address' }) })
  }
  await writeJson('source_http_request', requests[0])
  for (const name of ['account', 'deeds']) await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents[name])
  await writeJson('file', { name: 'HCAD real property accounts, owners and deeds 2026', original_url: source })
  await link('file_has_source_http_request', 'file', 'source_http_request')

  await writeJson('property', property)
  from('acct', 'property', 'parcel_identifier')
  if (classes[account.state_class]) from('state_class', 'property', ...Object.keys(property).filter(field => !['parcel_identifier', 'property_legal_description_text'].includes(field)))
  for (const key of legal) from(key, 'property', 'property_legal_description_text')
  await link('property_has_source_http_request', 'property', 'source_http_request')
  await link('property_has_file', 'property', 'file')

  const city = /^[A-Z][A-Z '-]*$/.test(account.site_addr_2) ? account.site_addr_2 : null
  const zip = /^7\d{4}$/.test(account.site_addr_3) ? account.site_addr_3 : null
  await writeJson('address', {
    county_name: 'Harris', state_code: 'TX', country_code: 'US', city_name: city, postal_code: zip, plus_four_postal_code: null,
    route_number: null, ...site,
  })
  from('site_addr_1', 'address', ...Object.keys(site).filter(field => site[field] && !(field === 'unit_identifier' && account.str_unit)))
  if (account.str_unit && site.unit_identifier) from('str_unit', 'address', 'unit_identifier')
  if (city) from('site_addr_2', 'address', 'city_name')
  if (zip) from('site_addr_3', 'address', 'postal_code')
  await link('property_has_address', 'property', 'address')
  await link('normalized_address_has_source_http_request', 'address', 'source_http_request')

  // The account file gives no location inside the county.
  await writeJson('location', { township: null, range: null, section: null, block: null, lot: null })
  await link('property_has_location', 'property', 'location')
  await link('location_has_source_http_request', 'location', 'source_http_request')

  for (const [date, row] of sales) {
    const sale = 'sales_history_' + date.replaceAll('-', '_')
    await writeJson(sale, { ownership_transfer_date: date })
    map('deeds', ['deeds', row, 'dos'], { entity: sale, class: 'sales_history', field: 'ownership_transfer_date' })
    await link('property_has_sales_history', 'property', sale)
    await link('sales_history_has_file', sale, 'file')
    await link('sales_history_has_source_http_request', sale, 'source_http_request')
  }
}

// site_addr_1 is the street line with the unit of str_unit as its last word: "1410 FOUNTAIN VIEW DR 116". Land without a
// house number has 0 in its place ("0 ABBYVILLE") and keeps its street only.
function siteAddress({ site_addr_1, str_unit }, vacant) {
  let line = site_addr_1.replace(/\s+/g, ' ')
  const tail = str_unit.replace(/\s+/g, ' ')
  // "4/801" is building 4, unit 801, which the parser does not read. It is kept as written. "1/2" is part of a house number.
  const pair = /^[A-Z0-9]{1,6}\/[A-Z0-9]{1,6}$/.test(tail) && !/^(\d+)\/([2-9])$/.test(tail)
  if (tail && line.endsWith(' ' + tail)) line = line.slice(0, -tail.length - 1) + ' UNIT ' + (pair ? 'Z1' : tail.replace(/^#\s*/, ''))
  const numberless = vacant && /^0+ (?!\d+(?: |$))/.test(line)
  const { status, fields } = parseAddress(numberless ? line.replace(/^0+/, '1') : line)
  if (status !== 'parsed') return null
  if (pair && fields.unit_identifier === 'Z1') fields.unit_identifier = tail
  return numberless ? { ...fields, street_number: null } : fields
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
