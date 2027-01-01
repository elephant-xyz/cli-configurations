// Volusia Clerk recording details and public redacted PDF. Florida form and
// address vocabulary adapted from the Lake County mortgage transform.
import { load } from 'cheerio'

var MONTHS = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
]
var DATE = String.raw`([A-Za-z]{3,10}\.?\s*\d{1,2}\s*[,.]?\s*\d{4})`
function luhn(digits) {
  let total = 0
  ;[...digits].reverse().forEach((c, k) => {
    let d = Number(c)
    if (k % 2) {
      d *= 2
      if (d > 9) d -= 9
    }
    total += d
  })
  return total % 10 === 0
}

function parseDate(value) {
  const m = /^([a-z]+)\.?\s*(\d{1,2})\s*[,.]?\s*(\d{4})$/i.exec(value || '')
  if (!m) return null
  const month = MONTHS.findIndex(
    (name) => name === m[1].toUpperCase() || name.slice(0, 3) === m[1].toUpperCase(),
  )
  if (month < 0) return null
  const date = [m[3], String(month + 1).padStart(2, '0'), m[2].padStart(2, '0')].join('-')
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
    ? date
    : null
}

// Mailing cities of county parcels. OCR splits them or drops the comma before them.
var CITIES = ['DAYTONA BEACH SHORES', 'SOUTH DAYTONA', 'DAYTONA BEACH', 'NEW SMYRNA BEACH', 'ORMOND BEACH', 'PORT ORANGE',
  'PONCE INLET', 'HOLLY HILL', 'EDGEWATER', 'OAK HILL', 'DELTONA', 'DEBARY', 'DELAND', 'ORANGE CITY', 'LAKE HELEN',
  'DE LEON SPRINGS', 'PIERSON', 'SEVILLE', 'BARBERVILLE', 'OSTEEN', 'ENTERPRISE', 'CASSADAGA', 'GLENWOOD', 'ASTOR', 'MIMS',
  'FLAGLER BEACH', 'WILBUR-BY-THE-SEA', 'ORMOND-BY-THE-SEA', 'DAYTONA', 'NEW SMYRNA']
var CITY_END = new RegExp(String.raw`^(.*?)[\s,.]+(` +
  CITIES.map((c) => [...c.replace(/\W/g, '')].join(String.raw`[\s.-]*`)).join('|') + ')$', 'i');
var ZIP = /^(?:321|327)/;
var STATE = String.raw`\b(?:[FP]\w{0,2}or\w?da|F[L1I])\b\??[\s,._]*`;
var SITUS = String.raw`[\s:;,.]*(?=(\d+)(?![\dilo]))(?:(\d[^:;]{5,155}?(?:\s?:\s*)?` + STATE + String.raw`3\d{4}(?:(?:\s?-\s?)?\d{4})?)(?!\d))?`;
var CLAUSE = new RegExp(String.raw`\b(?:which (?:currently )?has (?:the|an) (?:street )?a\w{2,4}[eo]ss of|known and having an address of|property address\s*[:#]|(?:(?:commonly|also) known(?: and addressed)? as|a\/?k\/?a):?|(?:property|premises)["”)]*(?: is)?,? (?:located|situated)(?: in Volusia County)? at)` + SITUS, 'gi');
var CAPTIONS = /[[({|¡]\s*(?:S[a-np-tv-z][a-z]{2,5}|C[a-z]{1,3}[yl]|Municipality|County|Address|Z[il1]p(?: C\w{2,4})?)\b(?:\s*(?:[,/&]|and)\s*(?:C[a-z]{1,3}[yl]|State|Z[il1]p(?: C\w{2,4})?)\b)*\s*[\])}|!]*/gi;
function situs(printed, unit) {
  const tail = new RegExp(String.raw`\W+` + STATE + String.raw`(3\d{4})(?:(?:\s?-\s?)?(\d{4}))?$`, 'i').exec(printed);
  const left = printed.slice(0, tail?.index).replace(/[›»•„]/g, ',').replace(/\s+/g, ' ').trim()
    .replace(/[, ]*\bVolusia(?: County)?[ ,.]*$/i, '')
    .replace(/ Tr1\b/gi, ' TRL').replace(/ Hi11\b/gi, ' HILL')
    .replace(/ IN(?=\s*,)/gi, ' LN').replace(/ PI(?=\s*,| UNIT)/gi, ' PL').replace(/ B[I1]VD\b/gi, ' BLVD').replace(/([a-z])(?=(?:Ter|Dr|Ln|Ave|St|Rd|Ct|Cir|Blvd|Trl|Way|Pl|Loop)\.?,)/g, '$1 ').replace(/[, _.:]*$/, '')
    .replace(/,?\s([NS])\.?\s?([EW])\.?(?=[ ,])/gi, ' $1$2');
  const known = CITY_END.exec(left);
  // Several properties, a stray number before the house number, or another city such as "WEST DELAND".
  if (!tail || !known || !ZIP.test(tail[1]) || /\b(?:(?:COUNTY|STATE) (?:ROAD|RD)|HIGHWAY|HWY|ROUTE|[CS]R) #|(?:\band|&)\s*\d|,\s*\d+\s+[A-Z]|^\d+(?: \d{4,} |\w?\s*,\s*\d)/i.test(left) ||
      /,(?! *(?:#|(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)\b))[^,\d]*[A-Z][^,\d]*$/i.test(known[1]) ||
      /\b(?:NORTH|SOUTH|EAST|WEST) $/i.test(left.slice(0, -known[2].length))) return null;
  const letters = (v) => v.replace(/[^A-Z]/gi, '').toUpperCase();
  const city = CITIES.find((c) => letters(c) === letters(known[2]));
  let street = known[1].trim().toUpperCase().replace(/^(\d+) ?- ?(?=\d)/, '$1-').replace(/^(\d+)([NSEW]) (?=[A-Z]|\d+(?:ST|ND|RD|TH)\b)/, '$1 $2 ').replace(/\.(?= |,|$)/g, '');
  // The unit of the legal description, printed without a marker.
  if (unit && street.endsWith(' ' + unit) && !UNIT.test(street.split(/\s+/).at(-2)) && !/\b(?:(?:COUNTY|STATE) (?:ROAD|RD)|HIGHWAY|HWY|ROUTE|U\.?S|[CS]R) \S+$/.test(street)) street = street.slice(0, -unit.length) + 'UNIT ' + unit;
  const address = toAddress(street, city, tail[1], tail[2] ?? null);
  return address && /^[1-9]/.test(address.street_number) && /^(?=.*[A-Z])[A-Z0-9][A-Z0-9 .'-]*$/.test(address.street_name) &&
    // Tax stamps and other lines printed across the clause.
    (address.street_suffix_type || !/ ST [A-Z]|[A-Z]{3}(?:TER|DR|LN|AVE|ST|RD|CT|CIR|BLVD|TRL|WAY|PL|LOOP)$/.test(address.street_name)) &&
    !/[A-Z]\d/.test(address.street_name) &&
    !/ (?:STREET|AVE|AVENUE|BLVD|CIR|CIRCLE|CT|COURT|DR|DRIVE|LN|LANE|LOOP|PL|RD|ROAD|TER|TRL) [A-Z]| CI$| (?:\d+-\w+|[A-Z]-\d+)$/.test(address.street_name) &&
    !/\b(?:UNKNOWN|UNASSIGNED|TBD|REDACTED|PO BOX|NO ADDRESS)\b/.test(address.street_name) &&
    (!address.unit_identifier || !UNIT.test(address.unit_identifier) && /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(address.unit_identifier)) ? address : null;
}
// The address of a party, not of the property.
var NOTICE = /\b(?:notices?|mail(?:ed|ing))\b(?:(?!property|jurisdiction)[^;]){0,100}$/i;
var PARTY = /\b(?:lender|mortgagee|nominee|beneficiary|bank|corporation|company|association|LLC|Inc|(?:borrower|mortgagor)\S{0,2} address|(?:its|whose|principal) office)\b(?:(?!property|jurisdiction)[^;]){0,100}$/i;
var OFFICE = /\b(?:offices?|place of business)\b[^;]{0,60}$/i;
function collateral(texts, unit) {
  // Florida Housing prints the property as the address of the borrower.
  texts = texts.map((t) => t.replace(/whose address is(?=[^(;]{10,120}\(this address is the Property Address)/gi, 'Property Address:'));
  const numbers = new Set();
  const sites = texts.flatMap((text, engine) => [...text.matchAll(CLAUSE)].flatMap((match) => {
    const before = text.slice(Math.max(0, match.index - 120), match.index);
    if (!/^property address/i.test(match[0]) && !/property or its address is $/i.test(before) &&
        (NOTICE.test(before) || (/^(?:prop|prem|which currently has the)/i.test(match[0]) ? OFFICE : PARTY).test(before))) return [];
    // One engine can misread the address the other read well, but not another house.
    numbers.add(+match[1]);
    const site = match[2] && situs(match[2], unit);
    return site ? [{ site, engine, printed: match[2].replace(/[›»•„]/g, ',').replace(/\s+/g, ' ').replace(/ ,/g, ',').trim() }] : [];
  }));
  const plus = new Set(sites.map(({ site }) => site.plus_four_postal_code).filter(Boolean));
  for (const { site } of sites) site.plus_four_postal_code = plus.size === 1 ? [...plus][0] : null;
  if (numbers.size !== 1 || new Set(sites.map(({ site }) => JSON.stringify(site).replace(/ /g, ''))).size !== 1) return null;
  return { ...sites[0], agreed: new Set(sites.map((s) => s.engine)).size > 1 };
}

// A servicer's claim form breaks the page inside the address. Close up what its print shop and the
// recorder add there: the codes at the foot of a page and the instrument line on top of the next.
function joined(pages) {
  return pages.map((t, i) => {
    const text = t.replace(/(?:Partial\s+Claim\s+)?\bP[A-Z]{4,6}E_FMC_\d[\s\S]{0,400}$/i, ' ')
    return i ? text.replace(/^\s*Instrument\s*#\s*\d{10}\s*#\s*\d+\s+Book:\s*\d+\s+Page:\s*\d+/i, ' ') : text
  }).join(' ')
}

var PARCEL_LABELS = [
  String.raw`A\.?\s?P\.?\s?N\.?\s*\/\s*Tax\s*I\.?D\.?`,
  String.raw`A\.?\s?P\.?\s?N\.?`,
  String.raw`Assessor'?s?\s+Parcel\s*(?:No\.?|Number|#|I\.?D\.?)`,
  String.raw`Tax\s*\/?\s*Parcel\s*(?:I\.?D\.?)?\s*(?:No\.?|Number\(?s?\)?|#)?`,
  String.raw`Parcel\s*(?:I\.?D\.?|Identification)\s*(?:No\.?|Number\s*\(?s?\)?|#)?`,
  String.raw`Tax\s+Account\s+Number\(?s?\)?(?:\s+of\s+Real\s+Property)?`,
  String.raw`Tax\s+I\.?D\.?\s+or\s+PIN\s*#?`,
  String.raw`Folio`,
  String.raw`(?:Property|Folio)\s*(?:I\.?D\.?|No\.?|Number)`,
  String.raw`(?:Real Property\s+)?tax identification number is`,
  String.raw`\bRE\s?#`,
  String.raw`\bPIN\b`,
].map(
  (label) =>
    new RegExp(
      String.raw`(?:^|[^A-Za-z])(?:` + label + String.raw`)\s*[#;:.]?\s*[#:]?\s*(.*)`,
      'i',
    ),
)
function parcelIds(text) {
  // OCR sometimes renders a single group separator as two dash glyphs.
  // Keep every alphanumeric character and validate separator positions below.
  text = text.replace(/[-‐‑‒–—−]+/g, '-')
  const ids = new Set()
  for (const label of PARCEL_LABELS) {
    for (const line of text.split('\n')) {
      const match = label.exec(line)
      if (!match) continue
      const folio = /^(\d{4}-?[A-Z0-9]{2}-?[A-Z0-9]{2}-?[A-Z0-9]{4})(?![A-Z0-9-])/i.exec(match[1])
      if (folio) ids.add(folio[1].replace(/-/g, '').toUpperCase())
    }
  }
  return ids
}
var DIRECTIONS = {
  N: 'N',
  S: 'S',
  E: 'E',
  W: 'W',
  NE: 'NE',
  NW: 'NW',
  SE: 'SE',
  SW: 'SW',
  NORTH: 'N',
  SOUTH: 'S',
  EAST: 'E',
  WEST: 'W',
  NORTHEAST: 'NE',
  NORTHWEST: 'NW',
  SOUTHEAST: 'SE',
  SOUTHWEST: 'SW',
}
var SUFFIX_CODES = new Set(
  'Aly Anx Arc Ave Bch Bg Bgs Blf Blfs Blvd Bnd Br Brg Brk Brks Btm Byp Byu Cir Cirs Clb Clf Clfs Cmn Cmns Cor Cors Cp Cpe Cres Crk Crse Crst Cswy Ct Ctr Ctrs Cts Curv Cv Cvs Cyn Dl Dm Dr Drs Dv Est Ests Expy Ext Exts Fall Fld Flds Fls Flt Flts Frd Frds Frg Frgs Frk Frks Frst Fry Ft Fwy Gdn Gdns Gln Glns Grn Grns Grv Grvs Gtwy Hbr Hbrs Hl Hls Holw Hts Hvn Hwy Inlt Is Isle Iss Jct Jcts Knl Knls Ky Kys Land Lck Lcks Ldg Lf Lgt Lgts Lk Lks Ln Lndg Loop Mall Mdw Mdws Mews Ml Mls Mnr Mnrs Msn Mt Mtn Mtns Mtwy Nck Opas Orch Oval Park Pass Path Pike Pkwy Pl Pln Plns Plz Pne Pnes Pr Prt Prts Psge Pt Pts Radl Ramp Rd Rdg Rdgs Rds Riv Rnch Row Rpd Rpds Rst Rte Rue Run Shl Shls Shr Shrs Skwy Smt Spg Spgs Spur Sq Sqs St Sta Stra Strm Sts Ter Tpke Trak Trce Trfy Trl Trlr Trwy Tunl Un Uns Upas Via Vis Vl Vlg Vlgs Vly Vlys Vw Vws Walk Wall Way Ways Wl Wls Xing Xrd Xrds'.split(
    ' ',
  ),
)
var SUFFIX_WORDS = {
  ALLEY: 'Aly',
  AV: 'Ave',
  AVE: 'Ave',
  AVENUE: 'Ave',
  BEND: 'Bnd',
  BLUFF: 'Blf',
  BOULEVARD: 'Blvd',
  BRANCH: 'Br',
  BRIDGE: 'Brg',
  BROOK: 'Brk',
  BYPASS: 'Byp',
  CANYON: 'Cyn',
  CAUSEWAY: 'Cswy',
  CENTER: 'Ctr',
  CIRCLE: 'Cir',
  CLIFF: 'Clf',
  CLUB: 'Clb',
  COMMON: 'Cmn',
  CORNER: 'Cor',
  COURSE: 'Crse',
  COURT: 'Ct',
  COURTS: 'Cts',
  COVE: 'Cv',
  CREEK: 'Crk',
  CRESCENT: 'Cres',
  CREST: 'Crst',
  CROSSING: 'Xing',
  CROSSROAD: 'Xrd',
  CURVE: 'Curv',
  DALE: 'Dl',
  DRIVE: 'Dr',
  ESTATE: 'Est',
  ESTATES: 'Ests',
  EXPRESSWAY: 'Expy',
  EXTENSION: 'Ext',
  FALLS: 'Fls',
  FERRY: 'Fry',
  FIELD: 'Fld',
  FIELDS: 'Flds',
  FLAT: 'Flt',
  FLATS: 'Flts',
  FOREST: 'Frst',
  FORGE: 'Frg',
  FORK: 'Frk',
  FORT: 'Ft',
  FREEWAY: 'Fwy',
  GARDEN: 'Gdn',
  GARDENS: 'Gdns',
  GATEWAY: 'Gtwy',
  GLEN: 'Gln',
  GREEN: 'Grn',
  GROVE: 'Grv',
  HARBOR: 'Hbr',
  HAVEN: 'Hvn',
  HEIGHTS: 'Hts',
  HIGHWAY: 'Hwy',
  HILL: 'Hl',
  HILLS: 'Hls',
  HOLLOW: 'Holw',
  INLET: 'Inlt',
  ISLAND: 'Is',
  JUNCTION: 'Jct',
  KEY: 'Ky',
  KNOLL: 'Knl',
  LAKE: 'Lk',
  LAKES: 'Lks',
  LANDING: 'Lndg',
  LANE: 'Ln',
  LODGE: 'Ldg',
  MANOR: 'Mnr',
  MEADOW: 'Mdw',
  MEADOWS: 'Mdws',
  MILL: 'Ml',
  MOUNT: 'Mt',
  MOUNTAIN: 'Mtn',
  ORCHARD: 'Orch',
  PARKWAY: 'Pkwy',
  PASSAGE: 'Psge',
  PINES: 'Pnes',
  PLACE: 'Pl',
  PLAIN: 'Pln',
  PLAINS: 'Plns',
  PLAZA: 'Plz',
  POINT: 'Pt',
  POINTE: 'Pt',
  PORT: 'Prt',
  PRAIRIE: 'Pr',
  RANCH: 'Rnch',
  RAPIDS: 'Rpds',
  REST: 'Rst',
  RIDGE: 'Rdg',
  RIVER: 'Riv',
  ROAD: 'Rd',
  ROUTE: 'Rte',
  SHOAL: 'Shl',
  SHORE: 'Shr',
  SHORES: 'Shrs',
  SKYWAY: 'Skwy',
  SPRING: 'Spg',
  SPRINGS: 'Spgs',
  SQUARE: 'Sq',
  STATION: 'Sta',
  STREAM: 'Strm',
  STREET: 'St',
  SUMMIT: 'Smt',
  TERRACE: 'Ter',
  TRACE: 'Trce',
  TRAIL: 'Trl',
  TRAILER: 'Trlr',
  TUNNEL: 'Tunl',
  TURNPIKE: 'Tpke',
  VALLEY: 'Vly',
  VIEW: 'Vw',
  VILLAGE: 'Vlg',
  VILLE: 'Vl',
  VISTA: 'Vis',
  WY: 'Way',
}
var suffixOf = (word) => {
  const w = word.replace(/\.$/, '').toUpperCase()
  const code = w.charAt(0) + w.slice(1).toLowerCase()
  return SUFFIX_WORDS[w] ?? (SUFFIX_CODES.has(code) ? code : null)
}
var UNIT = /^(?:APT|APARTMENT|UNIT|STE|SUITE|#|LOT|BLDG|CONDO|NO)\.?$/i
function toAddress(printed, city, postal, plus) {
  const street = printed.replace(/(\b(?:APT|APARTMENT|UNIT|STE|SUITE)\.?)? ?#/g, (_, marker) => ' ' + (marker || '#') + ' ').split(/[\s,]+/).filter(Boolean)
  const number = /^\d+[A-Z]?(?:-\d+)?$/.test(street[0] ?? '') ? street.shift() : null
  let unit = null
  const marker = street.findIndex((t, i) => i > 0 && UNIT.test(t))
  if (marker > 0) {
    if (!street[marker + 1]) return null
    unit = street.slice(marker + 1).join(' ')
    street.length = marker
  }
  let post = null
  if (street.length > 2 && DIRECTIONS[street.at(-1)] && suffixOf(street.at(-2)))
    post = DIRECTIONS[street.pop()]
  let suffix = null
  if (street.length > 1 && suffixOf(street.at(-1))) suffix = suffixOf(street.pop())
  let pre = null
  if (street.length > 1 && DIRECTIONS[street[0]]) pre = DIRECTIONS[street.shift()]
  if (
    !unit &&
    street.length > 2 &&
    suffixOf(street.at(-2)) &&
    /^\d+[A-Z]?$/.test(street.at(-1)) &&
    !/^(?:STATE|COUNTY|US) (?:ROAD|RD|HIGHWAY|HWY) /.test(street.join(' '))
  )
    return null
  const name = street.join(' ')
  return {
    street_number: number,
    street_pre_directional_text: pre,
    street_name: name || null,
    street_suffix_type: suffix,
    street_post_directional_text: post,
    unit_identifier: unit,
    route_number: null,
    city_name: city,
    state_code: 'FL',
    postal_code: postal,
    plus_four_postal_code: plus,
    country_code: 'US',
    county_name: 'Volusia',
  }
}
// The first printed figure. Asterisks and dots fill the blank. OCR puts spaces inside the figure,
// "$237, 500. 00", and reads its commas as periods. Accept the spaces only up to the cents, and no
// figure that goes on after the match, "$237, 5O0.00", nor a long one without any separator.
var MONEY = String.raw`(?:\$|\bU[.,]?\s*S[.,]*\s*[$S]?|\bS(?=\*))[\s*.]*(\d{1,3}(?:\s?[,.]\s?\d{3})+(?:(?=\s?\))|\.\d\d|(?:\s?[.-]\s?|\s)00|(?:,|\s?\.\s?)\d\d(?=\s?\)))(?![A-Z,. ]?\d|[ODQSIL]{1,3}\b|\s[OQ]{1,3}\b|\s[ODQSIL]{1,3}[,.\d])|(?:\d{1,3}(?:,\d{3})+|\d{4,6}|\d+\.\s?\d\d)(?=[,.;]?(?:$| ?\)| \(| ?[+&]| (?:IS\b|A\b|(?![ODQSIL]{1,3}\b)[A-Z]{2,}\b))))`;
var FIGURE = new RegExp('^[^$\\x00]{0,270}?' + MONEY, 'i');
// A credit limit does not establish a draw or a note amount.
var NOT_PRINCIPAL = /\b(?:credit agreement|up to (?:the |a )?principal (?:sum|amount)|revolving (?:credit|line|loan)|open ?end(?:ed)? (?:(?:real estate )?mortgage|line|credit|plan)|reborrow|credit ?l(?:imit|ine)s?|line of credit|heloc|reverse mortgage|home equity conversion|maximum principal balance|undetermined sum|or so much|or such lesser)\b/i;
// "Eight thousand two and 66/100 Dollars" or "... DOLLARS AND 22 CENTS". Null unless every word is part of the amount.
var UNITS = 'ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN'.split(' ');
var TENS = 'TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY'.split(' ');
function spelled(words) {
  const m = /^\W*([A-Z][A-Z\s-]*?)\s+(?:AND\s+(\d\d|NO)\s?\/\s?100(?:THS)?\s+DOLLARS|DOLLARS\s+AND\s+(\d{1,2}|NO)\s+CENTS)\W*$/i.exec(words);
  if (!m) return null;
  let total = 0, group = 0, room = 1000, scale = 1e9;
  for (const word of m[1].toUpperCase().split(/[\s-]+/).filter((w) => w && w !== 'AND')) {
    const unit = UNITS.indexOf(word), ten = (TENS.indexOf(word) + 2) * 10;
    // Each word must be smaller than the one before, as in "one hundred ninety seven".
    if (unit > 0 && unit < room) { group += unit; room = group < 10 ? 1 : 0; }
    else if (ten > 10 && room > 10) { group += ten; room = 10; }
    else if (word === 'HUNDRED' && group > 0 && group < 10) { group *= 100; room = 100; }
    else if ((word === 'THOUSAND' || word === 'MILLION') && group) {
      const size = word === 'MILLION' ? 1e6 : 1e3;
      if (size >= scale) return null;
      total += group * size; scale = size; group = 0; room = 1000;
    } else return null;
  }
  return Number((total + group + (Number((m[2] ?? m[3]).replace(/NO/i, '0')) / 100)).toFixed(2)) || null;
}
// Read the promise to pay. Fees, future advances and maximum liens are not the principal.
// Returns each amount and whether its first digit is certain. Words such as "Dollars (U.S. $"
// alone do not say what an amount is: accept only one that is known already.
// An amount whose words say the same is added to `worded`.
function principals(text, stated, known, worded) {
  const amounts = new Map();
  for (const promise of text.matchAll(/\b(?:principal (?:sum|amount) of|(?:promises? to |to )pay (?:to )?(?:the order of )?(?:the )?lende\w?|owes (?:the )?lende\w?|original principal amount[: ]|(?:with a loan|note) amount\b|promissory note dated.{0,90}?in the amount of|dollars\s*(?=\(U\.?\s?S))|(?=\(U\.?\s?S[^)]{5,25}\) plus interest)/gi)) {
    if (/\b(?:maximum|additional|up to|lesser of|exceed|advances?|balance|unpaid|outstanding|install?ments?|(?:subject|subordinate|junior|inferior) to|(?<!\bthis (?:(?:mortgage )?is an? )?)(?:first|prior|senior|superior|existing) (?:mortgage|lien))\b(?:(?!\. (?:borrower|mortgagor|the|this)\b)[^;$]){0,200}$/i.test(text.slice(Math.max(0, promise.index - 220), promise.index)) ||
        /^(?:dollars|$)/i.test(promise[0]) && /\b(?:monthly|payments?|price|tax(?:es)?|apprais\w+|value)\b[^;$]{0,160}$/i.test(text.slice(Math.max(0, promise.index - 180), promise.index))) continue;
    const clause = text.slice(promise.index + promise[0].length, promise.index + promise[0].length + 330);
    const figure = FIGURE.exec(clause);
    if (!figure || /\b(?:interest rate|maximum|fees?|tax(?:es)?|escrow|penalty|insurance|install?ments?|balance|charges?|advances?|up to|lesser of|exceed|monthly|(?:each|every) month|payments?|(?:first|prior|senior|superior|existing) (?:mortgage|lien))\b/i.test(clause.slice(0, figure[0].length)) ||
        /^\W*(?:(?:per|each|every|a) (?:month|year)|monthly|on (?:or before )?the \w+(?: day)? of (?:each|every)|(?:in|for|as|of) (?:interest|(?:[\w'’]+ ){0,3}(?:fees?|penalty|costs|charges|insurance|taxes)))\b/i.test(clause.slice(figure[0].length))) continue;
    const amount = Number(figure[1].replace(/[ ,.-]+(\d\d)$/, '#$1').replace(/[ ,.]/g, '').replace('#', '.'));
    // In "U.S. 580,000.00" the first digit can be a misread dollar sign, in "U.S. S2,000.00" the S a digit.
    const clear = /\$|S\*/.test(figure[0]) || !/^[358]/.test(figure[1]) && !/S\d[\d,. ]*$/.test(figure[0]);
    const confirmed = amount === stated;
    if (/^principal/i.test(promise[0]) && spelled(clause.slice(0, clause.indexOf('('))) === amount) worded?.add(amount);
    if (amount && (confirmed || amount >= 1000 && (/^(?!dollars)./i.test(promise[0]) || known?.has(amount)))) amounts.set(amount, amounts.get(amount) || clear);
  }
  return amounts;
}

var TITLE = /^\s*(?:(?:FLORIDA|PARTIAL CLAIMS?|SUBORDINATE|SECOND|FIRST|JUNIOR|EQUITY SHARING|REAL ESTATE|PURCHASE MONEY|CONSTRUCTION|BALLOON|SHORT FORM|PAYMENT SUPPLEMENT|FHA CASE NO\W+[\d-]+)\s+)*MORTGAGE(?:\s+DEED)?(?:\s+\(\w+\)|\s+WITH FUTURE ADVANCE CLAUSE|\s+MIN\b.*|\s+\d[\d-]*|\s+CASE\s*#\W*\d[\d-]*)?\s*$/im
// Mortgages of investors also assign the rents or cover fixtures, and say so in the title.
var LONG_TITLE = /^[^\S\n]*(?:(?:COMMERCIAL|REAL[^\S\n]+ESTATE)[^\S\n]+)?MORTGAGE(?:[^\S\n]+DEED)?(?:,|[^\S\n]+AND)[^\S\n]+(?:ASSIGNMENT[^\S\n]+OF[^\S\n]+(?:LEASES[^\S\n]+AND[^\S\n]+)?RENTS|SECURITY[^\S\n]+AGREEMENT|FIXTURE[^\S\n]+FILING)\b[A-Z, ]*$/m
// A title company's name or logo can stand on the line of the title. The opening words of the standard form show
// that it is the mortgage itself.
var FORM_TITLE = /^(?!.*\b(?:ASSIGNMENT|MODIFICATION|AMEND\w*|RELEASE|SATISFACTION)\b).*\bMORTGAGE\s*$/m
var FORM = /\bWords\s+used\s+in\s+multiple\s+sections\s+of\s+this\s+document\s+are\s+defined\s+below\b/i
function titled(readings, oneProperty) {
  if (TITLE.test(readings.join('\n')) || /\bTHIS (?:SUBORDINATE )?MORTGAGE\s*(?:[(,]|(?:is|IS|made|MADE|dated|DATED)\b)/.test(readings.join('\n'))) return true
  if (readings.some((t) => FORM.test(t) && FORM_TITLE.test(t))) return true
  // An investor's loan can cover several properties, each with its own address.
  if (!oneProperty || readings.some((t) => /\bPropert(?:y|ies) Addresses\b|\bPROPERTY (?:2|TWO)\b/i.test(t))) return false
  return readings.some((t) => {
    const title = LONG_TITLE.exec(t)
    // "AMENDED AND RESTATED" or "ASSIGNMENT OF" on the line before.
    return title && !/\b(?:AMENDED|RESTATED|MODIF\w+|CONSOLIDATED|ASSUMPTION|SPREADER|ASSIGNMENT|RELEASE)\b[^a-z]{0,40}$/.test(t.slice(0, title.index))
  })
}
var config = { timeoutMs: 3e5 }
async function handler({
  input,
  reject,
  readCapture,
  readCaptureBytes,
  ocr,
  writeJson,
  writeRelationship,
}) {
  const captures = input.captures?.captures
  if (
    !Array.isArray(captures) ||
    captures.length !== 2 ||
    !input.capture_documents?.mortgage ||
    !input.capture_documents?.document
  )
    return reject('MISSING_MORTGAGE_CAPTURES')
  const detailRequest = captures.find((c) => c?.name === 'mortgage')?.request
  const pdfRequest = captures.find((c) => c?.name === 'document')?.request
  if (!detailRequest || !pdfRequest) return reject('MISSING_SOURCE_REQUEST')
  const $ = load(await readCapture('mortgage'))
  const fields = [
    'instr', 'Date', 'Book', 'ORPage', 'lbl_numPages', 'DocType', 'DocStatus',
    'legal', 'parcel', 'finance',
  ]
  for (const id of fields) {
    if ($('[id="' + id + '"]').length !== 1) return reject('INVALID_CLERK_FIELD')
  }
  const field = (id) => $('[id="' + id + '"]').text().trim()
  const instrumentNumber = field('instr')
  const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(field('Date'))
  const book = field('Book'),
    firstPage = field('ORPage')
  const count = field('lbl_numPages')
  const token = detailRequest?.multiValueQueryString?.ID
  if (
    !/^\d{10}$/.test(instrumentNumber) ||
    input.captures.request_identifier !== instrumentNumber ||
    field('DocType') !== 'MORTGAGE' ||
    field('DocStatus') !== 'VERIFIED' ||
    !date ||
    !/^\d+$/.test(book) ||
    !/^\d+$/.test(firstPage) ||
    !/^[1-9]\d?$/.test(count) ||
    detailRequest?.method !== 'GET' ||
    detailRequest.url !== 'https://app02.clerk.org/or_m/view_details.aspx' ||
    !Array.isArray(token) ||
    token.length !== 1 ||
    !/^[a-f0-9]+$/i.test(token[0]) ||
    $('#form1').attr('action') !== './view_details.aspx?ID=' + token[0] ||
    pdfRequest?.method !== 'GET' ||
    pdfRequest.url !== 'https://app02.clerk.org/or_m/load_Redact.aspx' ||
    pdfRequest.multiValueQueryString
  )
    return reject('INVALID_MORTGAGE_IDENTITY')
  const recordDate = date[3] + '-' + date[1] + '-' + date[2]
  if (
    !Number.isFinite(Date.parse(recordDate)) ||
    new Date(recordDate).toISOString().slice(0, 10) !== recordDate
  )
    return reject('INVALID_RECORDING_DATE')
  const bytes = readCaptureBytes('document')
  if (bytes.subarray(0, 5).toString() !== '%PDF-') return reject('INVALID_MORTGAGE_PDF')
  const pages = ocr(bytes, { engines: true, pages: 4 })
  if (pages.length !== Math.min(4, Number(count)))
    return reject('PDF_PAGE_COUNT_MISMATCH')
  const texts = pages.map((p) => p.vision || p.tesseract || p.livetext || '')
  const stamp =
    /\b(\d{1,2})\/(\d{1,2})\/(\d{4})[\s.]+\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M\s+Instrument\s*#\s*(\d+)\s+#\s*1\s+Book:\s*(\d+)\s+Page:\s*(\d+)\b/i.exec(
      texts[0].slice(0, 400),
    )
  if (
    !stamp ||
    stamp[4] !== instrumentNumber ||
    stamp[5] !== book ||
    stamp[6] !== firstPage ||
    [stamp[3], stamp[1].padStart(2, '0'), stamp[2].padStart(2, '0')].join('-') !== recordDate
  )
    return reject('RECORDING_STAMP_MISMATCH')
  for (const text of texts.slice(1)) {
    const pageId = /^\s*Instrument\s*#\s*(\d{10})\b/i.exec(text)?.[1]
    if (pageId && pageId !== instrumentNumber) return reject('CONFLICTING_INSTRUMENT')
  }
  const engines = ['vision', 'livetext', 'tesseract'].filter((e) => pages.some((p) => p[e]))
  const readings = engines.map((e) => pages.map((p) => p[e] || '\x00').join(' '))
  const oneProperty = field('parcel').split(/\s+/).length === 1 && !/\bPROPERTY (?:1|ONE)\b/i.test(field('legal'))
  if (!titled(engines.map((e) => pages[0][e] || ''), oneProperty))
    return reject('MISSING_MORTGAGE_TITLE')
  const opening = texts.join('\n')
  const flat = opening.replace(/\s+/g, ' ')
  const riders = (texts[3] || '').replace(/\s+/g, ' ')
  const unit = /^\s*(?:UNIT|APT|APARTMENT)\s+(?:NO\.?\s*)?#?([A-Z0-9-]+)\b/i.exec(
    field('legal'),
  )?.[1]
  // Close up spaced digits, "3 3 8 0 1".
  const clean = (text) => text.replace(/\s+/g, ' ')
    .replace(/(?<![^\s$])\d{1,3}[,.]?(?: (?:\d[,.]?|[,.])){3,}(?!\d)/g, (digits) => digits.replace(/ /g, ''))
  const property = collateral(readings.map((t) => clean(t.replace(CAPTIONS, ' '))), unit) ??
    collateral(engines.map((e) => clean(joined(pages.map((p) => p[e] || '\x00')).replace(CAPTIONS, ' '))), unit)
  if (!property) return reject('UNREADABLE_SITUS')
  const { site: address, printed: value, agreed } = property
  // The declaration can number a unit differently, "UNIT B407" for "#407". Then two engines must
  // read the printed one.
  if (unit && unit !== address.unit_identifier && !(address.unit_identifier && agreed))
    return reject('UNIT_MISMATCH')
  const parcels = parcelIds(opening)
  if (parcels.size > 1) return reject('CONFLICTING_PARCEL_IDS')
  // Either side can have a typing error. The index names several parcels of one loan in one field.
  const indexed = field('parcel').toUpperCase().replace(/-/g, '')
  const parcel = [...parcels].find((id) => !indexed || indexed.split(/\s+/).includes(id))
  const note = new RegExp(String.raw`\b(?:promissory )?note,?\s+(?:is )?dated\s+` + DATE, 'i').exec(
    flat,
  )
  const sameDay = /note dated the same date as this Security Instrument/i.test(flat)
  const instrumentDate =
    sameDay &&
    new RegExp(
      String.raw`\bTHIS SUBORDINATE MORTGAGE\s*\(.{1,35}?\) is given on\s+` + DATE,
      'i',
    ).exec(flat)
  const noteDate = parseDate(note?.[1] || instrumentDate?.[1])
  const maturity = new RegExp(
    String.raw`(?:in full (?:not )?later than|maturity date (?:is|shall be)|matures on|due and payable on)\s+` +
      DATE,
    'i',
  ).exec(flat)
  const end = parseDate(maturity?.[1])
  if ((noteDate && noteDate > recordDate) || (end && end <= (noteDate || recordDate)))
    return reject('INCONSISTENT_MORTGAGE_DATES')
  if (readings.some((t) => NOT_PRINCIPAL.test(t.replace(/[\s-]+/g, ' ')))) return reject('CREDIT_LIMIT_NOT_PRINCIPAL')
  // Read the principal from the note clause, never from stamps or index data. The index
  // confirms a reading. It states no amount for a loan without tax.
  const finance = field('finance')
  if (finance && !/^\$[\d,]+\.\d{2}$/.test(finance)) return reject('PRINCIPAL_MISMATCH')
  const stated = Number(finance.replace(/[$,]/g, ''))
  const cleaned = readings.map(clean)
  const found = new Set(cleaned.flatMap((t) => [...principals(t, stated).keys()]))
  if (!found.size) return reject('UNREADABLE_PRINCIPAL')
  if (stated && !found.has(stated)) return reject('PRINCIPAL_MISMATCH')
  const worded = new Set()
  const figures = cleaned.map((t) => principals(t, stated, found, worded))
  // One reading must not state two amounts. Without an indexed one, two engines must read the same,
  // or the amount in words must agree.
  if (figures.some((f) => f.size > 1) || !stated && (found.size > 1 ||
      figures.filter((f) => [...f.values()].includes(true)).length < 2 && !worded.has([...found][0])))
    return reject('CONFLICTING_PRINCIPAL')
  const amount = stated || [...found][0]
  const min = /\bMIN\s*[:#]?\s*(\d[\d -]{16,25}\d)\b/i.exec(flat)?.[1].replace(/\D/g, '')
  const term =
    /\b(?:term of (?:the |this )?(?:loan|note) (?:is |shall be )?|loan term:\s*)(\d{1,3}) (months?|years?)\b/i.exec(
      flat,
    )
  const loan = {
    loan_identifier: '12127:' + instrumentNumber,
    recording_date: recordDate,
    loan_amount: amount,
    note_amount: note || sameDay ? amount : null,
    note_date: noteDate,
    end_date: end,
    loan_closing_date: null,
    loan_term_months:
      term && Number(term[1]) ? Number(term[1]) * (/year/i.test(term[2]) ? 12 : 1) : null,
    property_address_as_written: value,
    mers_mortgage_identification_number: min?.length === 18 && luhn(min) ? min : null,
    mortgage_type: /\bFHA Case (?:No|Number|#)\.?\s*:?\s*\d/i.test(flat)
      ? 'Fha'
      : /\bVA Case (?:No|Number|#)\.?\s*:?\s*\d/i.test(flat)
        ? 'Va'
        : /\bUSDA (?:guaranteed|rural development) loan\b/i.test(flat)
          ? 'UsdaRuralDevelopment'
          : null,
    loan_purpose_type: /\bthis is a purchase money mortgage\b/i.test(flat) ? 'Purchase' : null,
    lien_priority_type: /\bthis mortgage is a first lien\b/i.test(flat)
      ? 'FirstLien'
      : /\bthis mortgage is a second lien\b/i.test(flat)
        ? 'SecondLien'
        : null,
    borrower_count: null,
    lender_name: null,
    trustee_name: null,
    occupancy: null,
    prepayment_penalty_indicator: null,
    note_rate_percent: null,
    condominium_rider_indicator: null,
    planned_unit_development_rider_indicator: null,
    interest_rate_type: /\bthis is a fixed rate loan\b/i.test(flat) ? 'Fixed' : null,
  }
  function parties(label) {
    return $(label === 'Grantee:' ? '#revNames' : '#dirName')
      .contents()
      .toArray()
      .filter((el) => el.type === 'text')
      .map((el) => $(el).text().trim())
      .filter(Boolean)
  }
  const grantees = parties('Grantee:').filter(
    (s) => s && !/\bMERS\b|MORTGAGE ELECTRONIC REGISTRATION/i.test(s),
  )
  const wordsOf = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const lender = /\bLender["”]?\s+is\s+(.{3,110}?)(?:\.?\s+Lender is|,?\s+(?:an?|whose)\s+)/i.exec(
    flat,
  )
  if (lender && grantees.length === 1 && wordsOf(lender[1]) === wordsOf(grantees[0]))
    loan.lender_name = grantees[0]
  const governmentLender =
    /This Security Instrument is given to the (Secretary of Housing and Urban Development),/i.exec(
      flat,
    )?.[1]
  if (
    governmentLender &&
    grantees.length === 1 &&
    wordsOf(governmentLender) === wordsOf(grantees[0])
  )
    loan.lender_name = grantees[0]
  const borrower =
    /\bBorrower["”]?\s+is\s+(.{2,250}?)(?:,?\s+currently residing|\.?\s+Borrower is the mortgagor)/i.exec(
      flat,
    )?.[1]
  const grantors = [...new Set(parties('Grantor:'))]
  if (
    borrower &&
    grantors.length &&
    grantors.every((name) => {
      const [last, first, middle, extra] = name.split(' ')
      return (
        first &&
        !extra &&
        wordsOf(borrower).includes(wordsOf([first, middle, last].filter(Boolean).join(' ')))
      )
    }) &&
    borrower.split(/\s+and\s+/i).length === grantors.length
  )
    loan.borrower_count = grantors.length
  if (
    /\badjustable rate rider (?:is|to)|\bthis (?:fixed\s*\/\s*)?adjustable rate rider\b/i.test(
      riders,
    )
  ) {
    loan.interest_rate_type = 'Adjustable'
  }
  const initial = flat.match(
    /\binitial (?:fixed )?interest rate of\s*(\d{1,2})\s*\.\s*(\d{1,5})\s*%/i,
  )
  if (initial) loan.note_rate_percent = Number(initial[1] + '.' + initial[2])
  if (
    /\b(?:planned unit development|PUD) rider (?:is|to)|\bthis (?:planned unit development|PUD) rider\b/i.test(
      riders,
    )
  )
    loan.planned_unit_development_rider_indicator = true
  if (/\b(?:this condominium rider|condominium rider is made)\b/i.test(riders))
    loan.condominium_rider_indicator = true
  if (/\bthis second home rider\b/i.test(riders)) loan.occupancy = 'SecondHome'
  await writeJson('loan', loan)
  await writeJson('normalized_address', address)
  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  }
  async function source(name, request) {
    const stem = 'source_http_request_' + name
    await writeJson(stem, request)
    await link('source_http_request_has_source_document', stem, input.capture_documents[name])
    return stem
  }
  const detail = await source('mortgage', detailRequest)
  const pdf = await source('document', pdfRequest)
  if (
    loan.lender_name &&
    /\b(?:BANK|CREDIT UNION|MORTGAGE|LENDING|INC|LLC|CORP|CORPORATION)\b/i.test(loan.lender_name)
  ) {
    await writeJson('company', { name: loan.lender_name, sunbiz_document_number: null })
    await link('company_has_loan', 'company', 'loan')
    await link('company_has_source_http_request', 'company', pdf)
  }
  await writeJson('deed', {
    deed_type: 'Mortgage',
    instrument_number: instrumentNumber,
    book,
    page: firstPage,
  })
  await link('deed_has_source_http_request', 'deed', pdf)
  await link('loan_has_deed', 'loan', 'deed')
  await link('deed_has_source_http_request', 'deed', detail)
  await link('loan_has_address', 'loan', 'normalized_address')
  await link('loan_has_source_http_request', 'loan', detail)
  await link('loan_has_source_http_request', 'loan', pdf)
  await link('normalized_address_has_source_http_request', 'normalized_address', pdf)
  if (parcel) {
    await writeJson('parcel', { parcel_identifier: parcel })
    await link('parcel_has_loan', 'parcel', 'loan')
    await link('parcel_has_source_http_request', 'parcel', pdf)
  }
}
export { config, handler }
