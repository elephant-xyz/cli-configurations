// Guilford County Register of Deeds deeds of trust. Writes what the deed states and leaves out what cannot be read or
// contradicts itself. Only `validate` decides whether a record is complete enough. The reading of the
// deed is the same as in Travis, TX. Borrowers are left out: both OCR engines join "JANE C SAMPLE"
// to "JANE CSAMPLE", and the first four pages usually state a name
// only once, so nothing in the deed confirms it.
export const config = { timeoutMs: 300000 }

const plain = (v) => String(v ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
const text = (v) => plain(v).trim().replace(/\s+/g, ' ')
const upper = (v) => text(v).toUpperCase()
const key = (v) => upper(v).replace(/[^A-Z0-9]/g, '')
// A fact needs two readings that agree, by two engines or at two places of the deed, and none that
// differs. One engine alone also reads handwriting, and reads it wrong.
const same = (values) => (new Set(values).size === 1 ? values[0] : null)
const matches = (readings, re) => readings.flatMap((t) => [...t.matchAll(re)].map((m) => text(m.slice(1).findLast(Boolean))))

function oneOff(a, b) {
  let start = 0, end = 0
  while (start < a.length && a[start] === b[start]) start++
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++
  return Math.max(a.length, b.length) - start - end <= 1
}

const DIRECTIONS = {
  N: 'N', S: 'S', E: 'E', W: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W',
  NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW',
}
const ABBREVIATED = new Set(Object.values(DIRECTIONS))
// USPS Publication 28 street suffixes: common spelling -> standard abbreviation in lexicon casing.
const SUFFIX_FORMS = {
  Aly: 'ALLEY ALLY ALY', Ave: 'AVENUE AVE AV AVEN AVENU AVN AVNUE', Blvd: 'BOULEVARD BLVD BOUL BOULV',
  Bnd: 'BEND BND', Cir: 'CIRCLE CIR CIRC CIRCL CRCL CRCLE', Ct: 'COURT CT CRT', Cts: 'COURTS CTS',
  Cv: 'COVE CV', Cres: 'CRESCENT CRES CRSENT CRSNT', Crk: 'CREEK CRK', Xing: 'CROSSING XING CRSSNG',
  Dr: 'DRIVE DR DRIV DRV', Expy: 'EXPRESSWAY EXPY EXP EXPR EXPRESS EXPW', Fwy: 'FREEWAY FWY FREEWY FRWAY FRWY',
  Gln: 'GLEN GLN', Grn: 'GREEN GRN', Grv: 'GROVE GRV GROV', Hbr: 'HARBOR HBR HARB HARBR HRBOR',
  Hts: 'HEIGHTS HTS HT', Hwy: 'HIGHWAY HWY HIGHWY HIWAY HIWY HWAY', Hl: 'HILL HL', Hls: 'HILLS HLS',
  Holw: 'HOLLOW HOLW HLLW HOLLOWS HOLWS', Is: 'ISLAND IS ISLND', Jct: 'JUNCTION JCT JCTION JCTN JUNCTN JUNCTON',
  Knl: 'KNOLL KNL KNOL', Lk: 'LAKE LK', Lks: 'LAKES LKS', Lndg: 'LANDING LNDG LNDNG', Ln: 'LANE LN',
  Loop: 'LOOP LOOPS', Mdw: 'MEADOW MDW', Mdws: 'MEADOWS MDWS MEDOWS', Mews: 'MEWS', Ml: 'MILL ML',
  Mnr: 'MANOR MNR', Oval: 'OVAL OVL', Park: 'PARK PRK', Pkwy: 'PARKWAY PKWY PARKWY PKWAY PKY', Pass: 'PASS',
  Path: 'PATH PATHS', Pike: 'PIKE PIKES', Pl: 'PLACE PL', Plz: 'PLAZA PLZ PLZA', Pt: 'POINT PT',
  Rd: 'ROAD RD', Rdg: 'RIDGE RDG RDGE', Riv: 'RIVER RIV RVR RIVR', Row: 'ROW', Run: 'RUN',
  Shr: 'SHORE SHR SHOAR', Shrs: 'SHORES SHRS SHOARS', Spg: 'SPRING SPG SPNG SPRNG', Spur: 'SPUR',
  Spgs: 'SPRINGS SPGS SPNGS SPRNGS', Sq: 'SQUARE SQ SQR SQRE SQU', St: 'STREET ST STRT STR',
  Ter: 'TERRACE TER TERR', Trce: 'TRACE TRCE TRACES', Trl: 'TRAIL TRL TRAILS TRLS',
  Vw: 'VIEW VW', Vis: 'VISTA VIS VIST VST VSTA', Vlg: 'VILLAGE VLG VILL VILLAG VILLG VILLIAGE',
  Vly: 'VALLEY VLY VALLY VLLY', Walk: 'WALK WALKS', Way: 'WAY WY', Xrd: 'CROSSROAD XRD',
  Cswy: 'CAUSEWAY CSWY CAUSWA', Ctr: 'CENTER CTR CEN CENT CENTR CNTER CNTR', Est: 'ESTATE EST',
  Ests: 'ESTATES ESTS', Fls: 'FALLS FLS', Frst: 'FOREST FRST FORESTS', Gdns: 'GARDENS GDNS GARDNS',
  Gdn: 'GARDEN GDN GARDN GRDEN GRDN', Isle: 'ISLE ISLES', Cyn: 'CANYON CYN CANYN CNYN',
  Br: 'BRANCH BR BRNCH', Brg: 'BRIDGE BRG BRDGE', Cmn: 'COMMON CMN', Crse: 'COURSE CRSE',
  Cor: 'CORNER COR', Frk: 'FORK FRK', Byp: 'BYPASS BYP BYPA BYPAS BYPS',
};
const SUFFIXES = Object.fromEntries(Object.entries(SUFFIX_FORMS).flatMap(([code, words]) => words.split(' ').map((w) => [w, code])))
Object.assign(SUFFIXES, { IN: 'Ln', PI: 'Pl', P1: 'Pl', BIVD: 'Blvd', TR: 'Trl' }) // OCR reads "Ln", "Pl", "Blvd" and "Trl" so.
const CODES = new Set(Object.values(SUFFIXES))
const suffixOf = (word) => {
  const code = word.charAt(0) + word.slice(1).toLowerCase()
  return Object.hasOwn(SUFFIXES, word) ? SUFFIXES[word] : CODES.has(code) ? code : null
}
// "NC HIGHWAY 61", "US HWY 220": the whole text is the street name, as in the County group.
const ROUTE = /^(?:(?:US|NC|STATE|COUNTY|SR|I|INTERSTATE|OLD) )*(?:HIGHWAY|HWY|ROAD|RD|ROUTE|SR|NC|US) \d+[A-Z]?$/
// Mailing cities of the county. Forms and OCR drop the comma before them and mix up I, l and 1.
const CITIES = ['GREENSBORO', 'HIGH POINT', 'JAMESTOWN', 'OAK RIDGE', 'STOKESDALE', 'SUMMERFIELD', 'PLEASANT GARDEN',
  'MCLEANSVILLE', 'MC LEANSVILLE', 'GIBSONVILLE', 'WHITSETT', 'SEDALIA', 'JULIAN', 'CLIMAX', 'BROWNS SUMMIT', 'KERNERSVILLE', 'COLFAX',
  'LIBERTY', 'BURLINGTON', 'ELON', 'ARCHDALE', 'TRINITY', 'THOMASVILLE', 'REIDSVILLE', 'RANDLEMAN']
const CITY_END = new RegExp('^(.*?)[\\s,.*-]+(' + CITIES.join('|').replace(/ /g, '\\s*').replace(/[IL]/g, '[IL1|]') + ')$', 'i')
const fold = (v) => upper(v).replace(/ /g, '').replace(/[I1|]/g, 'L')
// The clauses that state the property's own address. "Has the address of" may follow a party as well, so the
// deed must then call it ("Property Address"), or go on with "together with all the improvements".
const ADDRESS = '[\\s:;,.]*(\\d[^:;$]{5,150}?)\\b(North\\s*Carolina|N\\.?\\s?C\\b\\.?)[\\s,./]*(2[78]\\d{3})(?:(?:\\s?-\\s?)?(\\d{4}))?(?!\\d)'
const NAMED = new RegExp(
  '\\b(?:(?:which )?(?:currently )?has (?:the|an) address\\s?of|(?:premises|Property) located at)' + ADDRESS +
    '(?=([^\\w.;]{0,4}[("]\\W{0,2}(?:herein |the )?\\W{0,2}(?:Property\\W{0,2}Addres|(?<=(?:premises|Property) located at.{0,250})(?:Property|Premises)\\b)|(?:(?!Addres\\w*\\W{0,3}:(?! ?TO HAVE\\b))[^.\\d]){0,45}?\\b(?:TOGETHER W[^.]{0,12}\\bimpro|TO HAVE AND TO HOLD this property unto))?)',
  'gi',
)
// "Commonly known as 100 Sample Rd, Greensboro, NC 27401 ("Real Property")".
const REAL = new RegExp('\\bcommonly known as' + ADDRESS + '(?=[^\\w.;]{0,3}\\(\\W{0,2}Real Property\\b)', 'gi')
const FIXED = new RegExp('\\b(?:Property Address\\s?:|Real Property or its address.{0,8}commonly known as|County, (?:North Carolina|NC)[;.,]* (?:and )?(?:more )?commonly known as|(?:property is|Homestead) located in Guilford County at|County of Guilford[\\s_,]*State of (?:North Carolina|NC)[\\s:]*(?:Address\\s?:|commonly known and addressed as)|(?:Tax Parcel No\\. \\d+|APN\\W{0,3}\\d+|\\d{4}-\\d\\d-\\d{4}) Street Address\\s?:)' + ADDRESS, 'gi')
// Printed captions such as [Street] [City] stand between or after the parts.
const CAPTIONS = /\/?\s*[\\[({|¡]+\s*(?:S\w{4,5}|C\w{1,3}y|Municipality|County|State|Z[il1]p(?: C\w{2,4})?)\s*[\])}|!]+|\[S\w{4,6}\[\w{4}\]|\S*(?:\$treet|treet|eet|et)\s?\]|[[({|Il]\s?(?:Street|Ci[tl]y|[ZR]ip Code)\s?[\])}|!lI]/gi
const STREETS = /\b(?:STREET|AVE|AVENUE|BLVD|CIR|CIRCLE|CT|COURT|DR|DRIVE|LN|LANE|PL|PLACE|RD|ROAD|TER|TRL|TRAIL|WAY) [A-Z]/

// "GREENSBORE" is GREENSBORO: a last word that is one letter off exactly one city, and is none itself.
function city(line) {
  const end = line.replace(/[\s,.]+$/, '')
  for (const [words] of [/[A-Z]+ [A-Z]+$/i, /[A-Z]+$/i].map((re) => re.exec(end)).filter(Boolean)) {
    const near = CITIES.filter((c) => c.length > 6 && c.length === words.length && oneOff(c, upper(words)))
    if (near.length === 1) return end.slice(0, -words.length) + near[0]
  }
  return line
}
function site(printed, state, zip, plus) {
  const read = text(printed).replace(/[,\s]+Guilford(?: County)?[,\s]*$/i, '')
    // A form that prints the state and the start of the ZIP code before "North Carolina 27284".
    .replace(/, NC 27[\s.,]*$/, '')
    .replace(/\/(?=\s)/g, '')
    // "Windmi11" is "Windmill".
    .replace(/\b[A-Z][a-z]+1+[a-z]*\b/g, (w) => w.replace(/1/g, 'l'))
    .replace(/-(?=(?:Avenue|Ave|Court|Ct|Drive|Dr|Lane|Ln|Road|Rd|Street|St|Trail|Trl|Way)\b)/gi, ' ')
  const line = CITY_END.test(read.replace(/[\s,.:/(]+$/, '')) ? read : city(read)
  const known = CITY_END.exec(line.replace(/[›»•„]/g, ',').replace(/[, .:/(]*$/, ''))
  if (!known) return null
  let [marked, unit] = upper(known[1]).replace(/\./g, '').split(/(?:[\s,]+(?:APT|APARTMENT|UNIT|STE|SUITE)\b|[\s,]*#)[\s#,]*(?=[A-Z0-9-]+$)/)
  const parts = marked.replace(/[\s,]+$/, '').replace(/,(?= \d+[A-Z]?$)/, '').split(' ')
  const number = parts.shift()
  const route = ROUTE.test(parts.filter((w, i) => i || !DIRECTIONS[w]).join(' '))
  // "1955 Sample Dr 4801": a number after the street is the unit.
  if (!route && !unit && parts.length > 2 && /^\d+[A-Z]?$/.test(parts.at(-1)) && suffixOf(parts.at(-2))) unit = parts.pop()
  const post = !route && parts.length > 2 && DIRECTIONS[parts.at(-1)] && suffixOf(parts.at(-2)) ? DIRECTIONS[parts.pop()] : null
  const suffix = !route && parts.length > 1 ? suffixOf(parts.at(-1)) : null
  if (suffix) parts.pop()
  // "NORTH SAMPLE RD" keeps its first word in the name, as in the records published before.
  const pre = parts.length > 1 && ABBREVIATED.has(parts[0]) ? parts.shift() : null
  const name = parts.join(' ')
  if (
    !/^[1-9]\d*[A-Z]?$/.test(number) ||
    !/^(?=.*[A-Z]{2})[A-Z0-9][A-Z0-9 '-]*$/.test(name) ||
    // "FLAT5HOALS" is a misread word, "10TH" is not.
    parts.some((w) => /\d/.test(w) && /[A-Z]/.test(w) && !/^\d+(?:ST|ND|RD|TH)$/.test(w)) ||
    // Another address, or a line of the page printed across the clause.
    /^\d+(?:ST|ND|RD|TH) \d/.test(name) || // "45th 1/2 St"
    (!route && STREETS.test(name + ' ') && !suffix) ||
    / [CD][IL]$/.test(name) || // CT, CIR or DR misread
    /\b(?:UNKNOWN|UNASSIGNED|NOT ASSIGNED|TBD|UNNAMED|REDACTED|PLACEHOLDER|PO BOX|NO ADDRESS|NONE|NULL|VACANT|UNAVAILABLE|UNDETERMINED|LOT|TRACT|PARCEL)\b/.test(name) ||
    /(?:^| )[NSEW]{1,2}$/.test(name) ||
    (!suffix && parts.length > 3)
  )
    return null
  const town = CITIES.find((c) => fold(c) === fold(known[2]))
  return {
    // The deed's text without OCR's marks between the parts, and with a misread city corrected.
    written: line.replace(/[\s,_›»•„*(]*[,_›»•„*][\s,_›»•„*(]*/g, ', ').replace(upper(known[2]) === town ? '' : known[2], (was) => was && town)
      .replace(/ P[I1](?=[ ,])/, ' Pl').replace(/ In(?=, )/i, ' Ln').replace(/ B[I1]vd(?=[ ,])/i, ' Blvd').replace(/(?<! )$/, ' ') + text(state).replace(/^N\W*C\W*$/i, 'NC') + ' ' + zip,
    site: {
      street_number: number,
      street_name: name,
      street_suffix_type: suffix,
      street_pre_directional_text: pre,
      street_post_directional_text: post,
      unit_identifier: unit ?? null,
      route_number: null,
      city_name: town,
      state_code: 'NC',
      country_code: 'US',
      postal_code: zip,
      plus_four_postal_code: plus ?? null,
      county_name: 'Guilford',
    },
  }
}
function situs(readings) {
  const found = [], unread = [], loose = []
  for (const reading of readings) {
    const t = text(reading.replace(CAPTIONS, ' , '))
    for (const m of [...t.matchAll(NAMED), ...t.matchAll(FIXED), ...t.matchAll(REAL)]) {
      const s = site(...m.slice(1, 5))
      const trusted = m.length < 6 || m[5]
      if (s) (trusted ? found : loose).push(s)
      else if (trusted) unread.push(m)
    }
  }
  const plus = new Set(found.map((f) => f.site.plus_four_postal_code).filter(Boolean))
  for (const f of found) f.site.plus_four_postal_code = plus.size === 1 ? [...plus][0] : null
  if (!same(found.map((f) => JSON.stringify(f.site)))) return null
  // One engine may misread the name after the clause. Its address must agree nevertheless.
  const { site: own } = found[0]
  if (loose.some(({ site: s }) => (s.postal_code === own.postal_code || s.street_number === own.street_number) &&
    ['street_number', 'street_name', 'street_suffix_type', 'unit_identifier', 'city_name', 'postal_code'].some((k) => s[k] !== own[k]))) return null
  // LiveText often skips the filled-in line. Then a complete street line must do.
  if (found.length + loose.length === 1 && !found[0].site.street_suffix_type && !ROUTE.test(found[0].site.street_name)) return null
  // A clause that cannot be read in full must still name the same house and ZIP code, and no other word.
  const { street_number, postal_code } = found[0].site
  const said = key(found[0].written)
  if (!unread.every((m) => m[1].match(/^\d+/)[0] === street_number && m[3] === postal_code &&
    (upper(m[1]).match(/[A-Z]{4,}/g) ?? []).every((w) => said.includes(w) || oneOff(w, 'GUILFORD')))) return null
  // The register also records deeds of land that lies elsewhere. Any other county named by either reading speaks against ours.
  const counties = [
    /\b(?:in|of|at) (?:the )?([A-Z]{3,}?) ?County\b(?!\W{0,3}of\b)/gi,
    /\b([A-Z]{3,}?) ?County\b,? (?:State of )?(?:North Carolina|NC)\b/gi,
    /\b(?:County (?:\[[^\]]*\] )?|property located in (?:the )?)of ([A-Z]{3,})/gi,
  ].flatMap((re) => matches(readings, re)).map((v) => upper(v).replace(/^OF/, '')).filter((v) => !/^(?:THE|ANY|AND|ALL|OUR|ITS|ONE|SAID|THIS|SUCH|EACH|THAT|WHICH|OTHER|EVERY|ANOTHER|SAME|CAROLINA)$/.test(v))
  if (counties.some((v) => !oneOff(v, 'GUILFORD'))) delete found[0].site.county_name
  return { ...found[0], written: found[0].written + (plus.size === 1 ? '-' + [...plus][0] : '') }
}

const MONTHS = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')
const DATE = '((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]* ?\\d{1,2}(?:st|nd|rd|th)?[.,;]? ?\\d{4}|\\d\\d?/\\d\\d?/\\d{4})(?!\\d)'
function date(raw) {
  const digits = raw.match(/\d+/g)
  if (digits.length < 2) return null // "December 142026"
  const year = digits.at(-1)
  const month = raw.includes('/') ? digits[0] : String(MONTHS.indexOf(upper(raw).slice(0, 3)) + 1)
  const iso = [year, month.padStart(2, '0'), digits.at(-2).padStart(2, '0')].join('-')
  return Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso) ? iso : null
}
const dates = (readings, lead, tail = '') => matches(readings, new RegExp(lead + DATE + tail, 'gi')).map(date)

// OCR puts spaces inside a figure, "$750, 000. 00". A figure must not go on after the match.
const DIGITS = '(?<whole>\\d{1,3}(?:\\s?[,.;]\\s?\\d{3}){1,3}|\\d{4,8})(?:\\s?[.:,]\\s?(?<cents>\\d\\d))?(?![\\d]|\\s?[,.]\\s?\\d|[ODQSIL]\\b)'
// The sentence that states what this deed's own note owes, in the two forms that the deeds use.
const LEAD = '(?:\\bN[oa]te\\W{0,2}(?:to|1[o0])[ -]pay Lender|\\bThe Note \\w{5,6} that Borrower owes Lender(?: ?the principal sum of)?|\\bBorrower owes Lender ?the principal sum of|\\bin the original principal amount of)'
const OWED = new RegExp(
  LEAD +
    '(?<words>[^$:;]{0,300}?)(?:\\(?U\\.?L?S[.:]?|\\()[\\s$*_]*' + DIGITS + '[^\\w;]{0,5}(?:I )?(?:plus interest|This debt is |Lender is the Beneficiary|evidenced by that certain Note \\(as defined in this Security Instrument\\))',
  'gi',
)
// The second lien form states it once, in figures. Two engines must read it alike.
const ALONE = new RegExp('\\band renewals thereof\\W{1,4}(?:herein |the )?\\W{0,3}Note\\W{1,4}in the principal sum of U\\.?S\\.?[\\s$]*' + DIGITS + ',? with interest thereon,? providing for', 'gi')
const SECOND = (owed, alone) => alone.length > 1
// A limit is not an amount lent. It counts when either reading speaks of one, anywhere or around the figure.
const CREDIT_LINE = /\b(?:lines?\W{0,3}of\W{0,3}credit|credit\W{0,3}(?:line|limit|agreement)|equity\W{0,3}line|maximum\W{0,3}principal|open.{0,3}end|revolving)\b/i
const LIMIT_WORD = '\\b(?:up\\W{0,3}to|(?:not?|never)\\W{0,3}(?:to\\W{0,3})?(?:exceed(?:ing)?|in\\W{0,3}excess|(?:more|greater|higher)\\W{0,3}than)|maximum|limited\\W{0,3}to)\\b'
// "Late charges not to exceed 5%" and "the maximum lawful rate" are no limits of the principal.
const NO_CHARGE = '(?:(?!\\b(?:rates?|interest|charges?|fees?|percent|payments?)\\b|[%;]).)'
const LIMIT_AFTER = new RegExp(
  '\\bmaximum\\W+(?:\\w+\\W+){0,3}?(?:principal|amount|sum|balance|credit|loan|indebtedness)\\b(?:\\W+\\w+){0,8}?\\W+(?:advanced|drawn|borrow(?:ed)?|outstanding)\\b|' +
    '\\b(?:may|can)\\b(?:\\W+\\w+){0,6}?\\W+(?:advanced|drawn|borrowed)\\b|' +
    '\\b(?:maximum|up\\W{0,3}to)\\W+(?:(?:the|an?|of|aggregate|total|available|full|original|amount|sum)\\W+){0,4}(?:principal|credit|indebtedness|advances?)\\b',
  'i',
)
const UNITS = 'ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN'.split(' ')
const TENS = 'ZERO TEN TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY'.split(' ')
const TO_99 = '(?:(?:' + TENS.slice(2).join('|') + ')(?:' + UNITS.slice(1, 10).join('|') + ')?|' + UNITS.slice(1).join('|') + ')'
const TO_999 = '(?:' + TO_99 + 'HUNDRED(?:AND)?)?' + TO_99 + '?'
const SPELLED = new RegExp('^(?=[A-Z])(?!AND$)(?:(?!MILLION)' + TO_999 + 'MILLION(?:AND)?)?(?:(?!THOUSAND)' + TO_999 + 'THOUSAND(?:AND)?)?' + TO_999 + '(?:AND)?$')
const WORDS = [...new Set([...UNITS, ...TENS, 'HUNDRED', 'THOUSAND', 'MILLION'])].sort((a, b) => b.length - a.length).join('|')
function count(letters) {
  let amount = 0, part = 0
  for (const word of letters.match(new RegExp(WORDS, 'g')) ?? []) {
    if (UNITS.includes(word)) part += UNITS.indexOf(word)
    else if (TENS.includes(word)) part += TENS.indexOf(word) * 10
    else if (word === 'HUNDRED') part *= 100
    else {
      amount += part * (word === 'THOUSAND' ? 1000 : 1000000)
      part = 0
    }
  }
  return amount + part
}
// The numbers that written words may mean. OCR joins words, "SIXTHOUSAND". Words that are no number may have one letter
// misread, missing or added: "THIKTY" is only THIRTY, but "EIGHTI" is EIGHT or EIGHTY. A digit among them means nothing.
function spelled(raw) {
  const letters = upper(raw).replace(/[^A-Z]/g, '')
  if (/\d/.test(raw)) return []
  if (SPELLED.test(letters)) return [count(letters)]
  const found = new Set()
  for (let i = 0; i <= letters.length; i++)
    for (const letter of ['', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'])
      for (const rest of [letters.slice(i), letters.slice(i + 1)])
        if (SPELLED.test(letters.slice(0, i) + letter + rest)) found.add(count(letters.slice(0, i) + letter + rest))
  return [...found]
}
// Every pattern below reads the text in one form: no break behind a hyphen, no letters O, I, l or Q for digits, "50/100".
const digits = (v) => v.replace(/[OQ]/gi, '0').replace(/[Il]/g, '1')
const normal = (t) =>
  text(t).replace(/(?<=\w)- (?=\w)/g, '-').replace(/(?<![A-Z\d])\d[\dOQIl]*(?:[.,][\dOQIl]+|[.,] [\dOQ]{2,3})*(?![A-Z])/gi, digits)
    .replace(/(?<![A-Z\d])(N[O0]|[\dOQIl]{1,2}|[A-Z]{3,}) ?\/ ?([1Il] ?[0OQ] ?[0OQ])(?![\d/])(?: ?THS?\b)?/gi, (_, c) => (/^N[O0]$/i.test(c) ? 'NO' : /[A-Z]{3}/i.test(c) ? c : digits(c)) + '/100')
    .replace(/(?<=\d)(?=CENTS\b)/gi, ' ')
const CENTS = '(NO|\\d{1,2})(?:/100| CENTS)|((?:(?:' + WORDS + ')\\W?)+)(?:/100|CENTS)'
const centsOf = (v) => (/^(?:NO|\d+)$/i.test(v) ? Number(v.replace(/NO/i, '0')) : count(upper(v).replace(/[^A-Z]/g, '')))
// What the words of a note clause say. A fraction that is not of 100, "49/10", leaves them unread, but its cents still speak.
function wording(raw) {
  const said = raw.replace(/\W*(?:DOLLARS|\bLawful money.*)\W*$/i, '')
  const [tail, ...cents] = new RegExp('\\W*(?:(?<!\\d)(NO|\\d{1,2}) ?/ ?\\d{0,3}|(?:' + CENTS + '))\\W*$', 'i').exec(said) ?? ['']
  const value = cents.filter(Boolean).map(centsOf)
  const whole = said.slice(0, said.length - tail.length).replace(/\W*DOLLARS(?:\W*AND)?\W*$/i, '')
  return { cents: value, numbers: /\//.test(tail) && !/\/100\b/.test(tail) ? [] : spelled(whole) }
}
// The figure needs a second statement, and none may differ. The same goes for cents that are not zero.
function principal(raw) {
  const readings = raw.map(normal)
  if (readings.some((t) => CREDIT_LINE.test(t))) return null
  const owed = readings.flatMap((t) => [...t.matchAll(OWED)])
  const alone = readings.flatMap((t) => [...t.matchAll(ALONE)])
  const figureOf = ({ groups: g }) => Number(g.whole.replace(/\D/g, '') + '.' + (g.cents ?? '00'))
  const amount = same([...owed, ...alone].map(figureOf))
  if (!amount || alone.some((m) => m.groups.limit)) return null
  const whole = Math.floor(amount), rest = Math.round((amount - whole) * 100)
  const said = owed.map((m) => wording(m.groups.words))
  // Against it speaks what any reading says in this note's clause, up to its figure, also if it misreads the rest or breaks off.
  const clause = LEAD + '(?<words>(?:(?!\\b(?:Note|lien)\\b)[^$:;(]){0,300}?(?:/100(?!\\d)|\\bCENTS|DOLLARS(?!\\W*AND\\b)|(?=[$(])))(?:[^\\w$(]{0,20}(?:DOLLARS\\W{0,3})?(?:U\\.?S\\.?\\W{0,3})?[($][\\s(USL.:$*_•]*' + DIGITS + ')?'
  const heard = readings.flatMap((t) => [...t.matchAll(new RegExp(clause, 'gi'))])
  const stated = [...said, ...heard.map((m) => wording(m.groups.words))]
  // So does a limit around the figure.
  const figure = String(whole).replace(/\B(?=(\d{3})+$)/g, '\\D{0,3}')
  const limited = new RegExp(LIMIT_WORD + NO_CHARGE + '{0,200}?' + figure + '|' + LEAD + NO_CHARGE + '{0,60}?' + LIMIT_WORD, 'i')
  const around = readings.flatMap((t) => [
    ...[...t.matchAll(new RegExp(LEAD + '.{0,400}', 'gi'))].map((m) => m[0]),
    ...[...t.matchAll(new RegExp(figure, 'g'))].map((m) => t.slice(Math.max(0, m.index - 250), m.index + 250)),
  ])
  if (
    around.some((t) => LIMIT_AFTER.test(t) || limited.test(t)) || heard.some((m) => m.groups.whole && figureOf(m) !== amount) ||
    stated.some((v) => v.cents.some((c) => c !== rest) || (v.numbers.length && !v.numbers.includes(whole)))
  )
    return null
  const confirmed = said.some((v) => v.numbers.length === 1)
  return (confirmed || SECOND(owed, alone)) && (!rest || said.some((v) => v.cents.length) || alone.length || !confirmed) ? amount : null
}

function minNumber(readings) {
  const valid = matches(readings, /\bMIN[: #]+([0-9-]{18,20})\b/gi)
    .map((v) => v.replace(/-/g, ''))
    .filter((min) => {
      const check = [...min].reverse().reduce((sum, n, i) => {
        const v = Number(n) * (i % 2 ? 2 : 1)
        return sum + (v > 9 ? v - 9 : v)
      }, 0)
      return min.length === 18 && check % 10 === 0
    })
  return same(valid)
}
// OCR reads LLC as LIC or ILC.
const company = (v) => v.replace(/\b[LI1]{2}C\b/, 'LLC').replace(/,? (?:and )?(?:its|their) successors and\/?(?: or)? assigns\b.*$/i, '').replace(/\. COM\b/, '.COM').replace(/[.,] [a-z]{1,6}$/, '').replace(/[\s.,;]+$/, '')
// "Ltd." and "Inc. dba ..." may be missing at one place.
function named(readings, re) {
  const names = matches(readings, re).map(company)
  const longest = names.reduce((a, b) => (key(b).length > key(a).length ? b : a), '')
  return names.length > 1 && names.every((v) => key(longest).startsWith(key(v))) ? longest : null
}
// MERS is a nominee, never the lender. The deed may also be given to the trustee, so it must say ("Lender") right after the address.
const LENDER = /\bLender\W{1,4}is ((?!an? |M\.? ?E\.? ?R\.? ?S\b|Mortgage Electronic )[^"]{2,110}?)(?: ?\. (?:[A-Z]\.){2,4}|\.* [A-Z]{1,3}(?= Initials))?[.,; ]* (?:Initials\W* )?(?:Lender is an?\b|NORTH CAROLINA ?-)|\bSecurity Instrument is given to (?:the )?((?!M\.? ?E\.? ?R\.? ?S\b|Mortgage Electronic )(?:(?!\b(?:trustee|nominee|beneficiary)\b)[^"]){2,110}?),?(?: and)? whose address is (?:(?!\b(?:trustee|nominee|beneficiary|benefit|behalf|favor|for|to)\b)[^(]){5,150}\d{5}(?:-\d{4})?[^\w(]{0,3}\(\W{0,2}Lender\b|\bThe beneficiary is ([^"(]{2,110}?),?[ -]+which is organized and existing under [^(]{5,220}\(\W{0,2}Lender\b/gi
// "The Trustee is hereby authorized" goes on with no name.
const TRUSTEE = /\bTrustee\W{1,4}is ((?!(?:hereby|herein|further|empowered|authorized|named|appointed|not)\b)(?!an? )[^"\d]{2,110}?)[.,; ]* (?:\W{0,3}\S{4,10} address is|with an address of|NORTH CAROLINA ?-|The )|\bThe trustee is ((?!(?:hereby|herein|further|empowered|authorized|named|appointed|not)\b)[^"(\d]{2,110}?),? \(\W{0,2}Trustee\b|; ([^;"(\d]{2,90}?), as trustee \(\W{0,2}Trustee\b/gi

// The earliest title phrase decides, on page one or else, after a cover sheet, on page two. Without any it is
// a loan, as the register listed it. "Deed of Trust Recording/Recorded" labels a line or a cover sheet.
const DEED = '(?:DEED\\W?[O0]F ?TRUST|SECURITY INSTRUMENT)'
const CHANGE = '(?:RENEWAL|EXTENSION|MODIFICATION)(?:(?:,? (?:AND|&)|,) (?:RENEWAL|EXTENSION|MODIFICATION))*'
const EARLIER = '(?:' + CHANGE + '|ASSIGNMENT|TRANSFER|AMENDMENT|RELEASE|CANCELLATION|SATISFACTION|SUBORDINATION|SUPPLEMENT)'
const TITLE = new RegExp(
  '\\b(?:((?<!\\bFOR )' + EARLIER + " (?:(?:OF|TO) (?:(?!RENTS|LEASES)[A-Z&'’]+ ){0,6}?" + DEED + "|OF (?:[A-Z&'’]+ ){0,4}?LIENS?)|" + DEED + ' (?:MODIFICATION|AMENDMENT)|(?:' + CHANGE +
    '|SUBORDINATION) AGREEMENT|(?:SUBSTITUTION|APPOINTMENT) OF (?:THE |A )?(?:SUBSTITUTE |SUCCESSOR )?TRUSTEE|MASTER DEED)' +
    '|((?:WARRANTY|QUIT ?CLAIM|GIFT|EXECUTOR.?S|ADMINISTRATOR.?S|TRUSTEE.?S|FORECLOSURE) DEED)|(?:PURCHASE MONEY )?' + DEED + '(?! REC[O0]RD(?:ING|ED)\\b))\\b',
  'i',
)
const ENGINES = ['vision', 'livetext', 'tesseract']
// The two readings of a page are not aligned, so a change that one of them finds first is a change.
function titles(pages) {
  const found = ENGINES.map((engine) => pages.slice(0, 2).map((p, i) => (!i || heads(p, HEAD).length) && TITLE.exec(text(p[engine]))).find(Boolean)).filter(Boolean)
  return {
    kind: found.some((m) => m[1]) ? 'change' : found.some((m) => m[2]) ? 'other' : null,
// The words are a title at the top, or below the stamp or the line for the recording data.
    purchase: Object.values(pages[0]).some((t) => /^PURCHASE/.test(TITLE.exec(text(t))?.[0]) && /(?:^|Recording Dat\w*)\W*?(?:^|\n)\W*PURCHASE MONEY\s+DEED OF TRUST\s*(?:\n|$)/i.test(plain(t))),
  }
}
// The register prints book and page at the top of every page.
const HEAD = /^\W{0,3}Book (\d+) Page (\d+)\b/gi
const heads = (page, re) => Object.values(page).map((t) => new Set([...text(t).matchAll(re)].map((m) => m.slice(1).map((v) => v.replace(/\W/g, '')).join('/')))).filter((s) => s.size)
const oneDigitOff = (a, b) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length < 2
// One engine may misread a digit of it, the other may not.
const differs = (read, listed) => read.some((s) => s.size > 1) || (read.length && !(read.some((s) => s.has(listed)) && read.every((s) => oneDigitOff([...s][0], listed))))
// The stamp on page one: book, pages, fee, instrument number, date and time. LiveText may read them in another order.
function stamped(pages, { number, date, book, page }) {
  if (!heads(pages[0], HEAD).length || pages.some((p, i) => differs(heads(p, HEAD), [book, +page + i].join('/')))) return false
  // What follows the county's name is the deed itself, with numbers of its own.
  const tops = Object.values(pages[0]).map((t) => /^.{20,300}?(?=GUILFORD CO)/i.exec(text(t))?.[0]).filter(Boolean)
  const [year, month, day] = date.split('-')
  const numbers = tops.map((t) => new Set(t.match(/\b20\d{8}\b/g))).filter((s) => s.size)
  return tops.some((t) => t.replace(/(\d)-(?=\d)/g, '$1/').includes([month, day, year].join('/'))) && numbers.length > 0 && !differs(numbers, number)
}
// "PG: 2810 - 2821" tells how many pages the scan must have.
const complete = (pages, page) => {
  const ends = matches(Object.values(pages[0]).map((t) => text(t).slice(0, 450)), new RegExp('\\bPG: ?' + page + ' ?[-–] ?(\\d+)\\b', 'gi'))
  return !ends.length || ends.some((v) => Math.min(4, v - page + 1) === pages.length)
}
// One text per engine, without the page headers. A page without a header may belong to another deed.
const read = (pages) => ENGINES
  .filter((engine) => pages.some((p) => text(p[engine])))
  .map((engine) => text(pages.map((p, i) => (i && !heads(p, HEAD).length ? '' : text(p[engine]).replace(HEAD, ''))).join(' ')).replace(/[“”]/g, '"').replace(/[*+•＊:_\s]{4,}/g, ' ').replace(/[_\s]+/g, ' '))
// "This Note is given in renewal and extension of Borrower's note dated ..." states the earlier note's terms.
const RENEWS = /\b(?:in|is|are|being|given|made) (?:\w+ ){0,4}?(?:renewal|extension|modification|consolidation)s?\b(?! of credit)|\b(?:renews|extends|modifies|amends|rearranges|consolidates|to (?:renew|rearrange|consolidate)|(?:given|made|executed) to (?:\w+ ){0,3}?(?:extend|modify|amend))\b/i
function terms(readings, recorded) {
  if (readings.some((t) => RENEWS.test(t))) return { loan_amount: null, note_amount: null, note_date: null, end_date: null }
  const amount = principal(readings)
  // The same date must stand once more: read by the other engine, or at another place of the deed.
  const twice = (value) => (value && dates(readings, '').filter((d) => d === value).length > 1 ? value : null)
  const noted = twice(same([
    ...dates(readings, '(?<![a-z] )\\b\\w?Note\\S{0,3} ?mea\\S{0,9} (?:the )?promiss\\w+ \\S{3,5} (?:signed by (?:each )?Borrower (?:and )?)?dated\\.? '),
    ...dates(readings, '\\bBorrower.s note dated ', ',? and extensions and renewals thereof'),
    ...dates(readings, '\\bevidenced by that certain Note \\(as defined in this Security Instrument\\) dated as of '),
  ]))
  const due = twice(same(dates(readings, '\\b(?:pay the debt in full not later than|if not (?:sooner paid|paid earlier), due and payable on|which matures on)[ -]')))
  return { loan_amount: amount, note_amount: amount, note_date: noted <= recorded ? noted : null, end_date: due > recorded ? due : null }
}

// The GIS image service prefixes the PDF with a PHP diagnostic. GraphicsMagick
// uses pixel dimensions for MediaBox but points for CropBox. Render the scan at
// CropBox size while retaining byte offsets and the untouched source capture.
function scan(bytes) {
  const start = bytes.subarray(0, 512).toString().indexOf('%PDF-')
  if (start < 0 || !bytes.toString().includes('%%EOF')) return null
  const pdf = bytes.subarray(start)
  for (let i = 0; i < pdf.length; i++) {
    if (pdf[i] !== 47 || pdf[i + 1] !== 77 || pdf[i + 2] !== 101) continue
    const match = /^\/MediaBox \[0 0 (\d+ \d+)\]\s*\/CropBox \[0 0 (\d+ \d+)\]/.exec(
      pdf.subarray(i, i + 100).toString(),
    )
    if (!match || match[2].length > match[1].length) continue
    const points = match[2].padEnd(match[1].length)
    for (let j = 0; j < points.length; j++) pdf[i + '/MediaBox [0 0 '.length + j] = points.charCodeAt(j)
  }
  return pdf
}

const IMAGE = 'https://rdlxweb.guilfordcountync.gov/gis/gis_viewimage.php'
export async function handler({ input, readCaptureBytes, ocr, writeJson, writeRelationship, reject, skip }) {
  const archive = input.captures
  const cap = archive.captures?.[0]
  const date = /^instrument-(\d{4}-\d\d-\d\d)$/.exec(cap?.name)?.[1]
  const query = cap?.request?.multiValueQueryString ?? {}
  const [book, page] = [query.booknum?.[0], query.bookpage?.[0]]
  const number = archive.request_identifier
  if (
    !date || archive.captures.length !== 1 || cap.type !== 'pdf' || !/^20\d{8}$/.test(number) ||
    cap.request.method !== 'GET' || cap.request.url !== IMAGE ||
    Object.keys(query).sort().join() !== 'bookcode,booknum,bookpage' || Object.values(query).some((v) => !Array.isArray(v) || v.length !== 1) ||
    query.bookcode[0] !== 'r' || ![book, page].every((v) => /^[1-9]\d{0,5}$/.test(v)) ||
    archive.sourceUrl !== IMAGE + '?bookcode=r&booknum=' + book + '&bookpage=' + page
  )
    return reject('INVALID_CAPTURE_METADATA')
  const pdf = scan(readCaptureBytes(cap.name))
  if (!pdf) return reject('INVALID_PDF')
  const pages = ocr(pdf, { engines: true, pages: 4 })
  // The register's stamp ties the scan to the listed deed.
  if (!pages.length || !stamped(pages, { number, date, book, page })) return reject('RECORDING_STAMP_MISMATCH')
  if (!complete(pages, +page)) return reject('INCOMPLETE_SCAN')
  const readings = read(pages)
  // The register may file changes of earlier deeds under the same kind.
  const { kind, purchase } = titles(pages)
  if (kind) return kind === 'change' ? skip('NOT_A_NEW_LOAN') : reject('NOT_A_MORTGAGE')
  const property = situs(readings)
  // The number must stand once more. A label that lists several numbers gives none.
  const labelled = matches(readings, /\b(?:(?:Parcel|Property) ID(?: Number| No\.?)?|Tax Parcel No\.?|A\.?P\.?N\.?|PIN) ?#? ?:? ?#?(\d[\d-]{4,15})(?![\w-]| ?[,;&/] ?\d{4})/gi)
  const parcel = labelled.length > 1 ? same(labelled) : null
  const rider = (label) => {
    const mark = same(matches(readings, new RegExp('(?:^| )([*☑☒✓✔•□☐-]|\\[X\\]) ' + label + ' Rider', 'gi')).map((m) => /[•□☐-]/.test(m) ? 'empty' : 'checked'))
    return mark ? mark === 'checked' : null
  }

  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  const source = 'source_http_request_' + cap.name.replace(/-/g, '_')
  async function emit(type, value) {
    await writeJson(type, value)
    await link(type + '_has_source_http_request', type, source)
  }
  await writeJson(source, cap.request)
  if (input.capture_documents?.[cap.name]) await link('source_http_request_has_source_document', source, input.capture_documents[cap.name])
  await emit('loan', {
    loan_identifier: '37081:' + number,
    recording_date: date,
    ...terms(readings, date),
    lender_name: named(readings, LENDER),
    trustee_name: named(readings, TRUSTEE),
    property_address_as_written: property?.written ?? null,
    mers_mortgage_identification_number: minNumber(readings),
    mortgage_type: readings.some((t) => /\bFHA Case (?:No\b|#)/i.test(t)) ? 'Fha' : null,
    loan_purpose_type: purchase ? 'Purchase' : null,
    planned_unit_development_rider_indicator: rider('Planned Unit Development'),
    condominium_rider_indicator: rider('Condominium'),
    interest_rate_type: rider('Adjustable Rate') ? 'Adjustable' : null,
    occupancy: rider('Second Home') ? 'SecondHome' : null,
    borrower_count: null,
    lien_priority_type: null,
    loan_closing_date: null,
    loan_term_months: null,
    note_rate_percent: null,
    prepayment_penalty_indicator: null,
  })
  await emit('deed', { instrument_number: number, book, page, deed_type: 'Deed of Trust' })
  await link('loan_has_deed', 'loan', 'deed')
  if (property) {
    await emit('normalized_address', property.site)
    await link('loan_has_address', 'loan', 'normalized_address')
  }
  if (parcel) {
    await emit('parcel', { parcel_identifier: parcel })
    await link('parcel_has_loan', 'parcel', 'loan')
  }
}
