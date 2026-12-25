// Lake clerk detail and mortgage PDF. Address vocabulary adapted from Osceola (406be7e).
import { load } from 'cheerio';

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
];
var DATE = String.raw`([A-Za-z]{3,10}\.?\s*\d{1,2}\s*[,.]?\s*\d{4})`;
function luhn(digits) {
  let total = 0;
  [...digits].reverse().forEach((c, k) => {
    let d = Number(c);
    if (k % 2) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    total += d;
  });
  return total % 10 === 0;
}

function parseDate(value) {
  const m = /^([a-z]+)\.?\s*(\d{1,2})\s*[,.]?\s*(\d{4})$/i.exec(value || '');
  if (!m) return null;
  const month = MONTHS.findIndex(
    (name) => name === m[1].toUpperCase() || name.slice(0, 3) === m[1].toUpperCase(),
  );
  if (month < 0) return null;
  const date = [m[3], String(month + 1).padStart(2, '0'), m[2].padStart(2, '0')].join('-');
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
    ? date
    : null;
}

// Mailing cities of county parcels. OCR splits them or drops the comma before them.
var CITIES = ['CLERMONT', 'LEESBURG', 'EUSTIS', 'GROVELAND', 'TAVARES', 'MOUNT DORA', 'MT DORA', 'LADY LAKE', 'MINNEOLA',
  'FRUITLAND PARK', 'FRUITLAND PK', 'THE VILLAGES', 'UMATILLA', 'SORRENTO', 'MASCOTTE', 'HOWEY IN THE HILLS', 'MONTVERDE', 'PAISLEY',
  'GRAND ISLAND', 'ASTOR', 'DELAND', 'ALTOONA', 'ASTATULA', 'MOUNT PLYMOUTH', 'MT PLYMOUTH', 'WINTER GARDEN', 'YALAHA',
  'OKAHUMPKA', 'WEIRSDALE', 'FERNDALE'];
var CITY_END = new RegExp(String.raw`^(.*?)[\s,.]+(` +
  CITIES.map((c) => [...c.replace(/\W/g, '')].join(String.raw`[\s.-]*`)).join('|') + ')$', 'i');
var ZIP = /^(?:321|327|347)/;
var STATE = String.raw`\b(?:[FP]\w{0,2}or\w?da|F[L1I])\b\??[\s,._]*`;
var SITUS = String.raw`[\s:;,.]*(?=(\d+)(?![\dilo]))(?:(\d[^:;]{5,155}?(?:\s?:\s*)?` + STATE + String.raw`3\d{4}(?:(?:\s?-\s?)?\d{4})?)(?!\d))?`;
var CLAUSE = new RegExp(String.raw`\b(?:which (?:currently )?has (?:the|an) (?:street )?a\w{2,4}[eo]ss of|known and having an address of|property address\s*[:#]|State of Florida:\s*address:|(?:(?:commonly|also) known(?: and addressed)? as|a\/?k\/?a):?|(?:property|premises)["”)]*(?: is)?,? (?:located|situated)(?: in Lake County)? at)` + SITUS, 'gi');
var CAPTIONS = /[[({|¡]\s*(?:S[a-np-tv-z][a-z]{2,5}|C[a-z]{1,3}[yl]|Municipality|County|Address|Z[il1]p(?: C\w{2,4})?)\b(?:\s*(?:[,/&]|and)\s*(?:C[a-z]{1,3}[yl]|State|Z[il1]p(?: C\w{2,4})?)\b)*\s*[\])}|!]*/gi;
function situs(printed, unit) {
  const tail = new RegExp(String.raw`\W+` + STATE + String.raw`(3\d{4})(?:(?:\s?-\s?)?(\d{4}))?$`, 'i').exec(printed);
  const left = printed.slice(0, tail?.index).replace(/[›»•„]/g, ',').replace(/\s+/g, ' ').trim()
    .replace(/[, ]*(?:\bLake County|, ?Lake)[ ,.]*$/i, '')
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
  const sites = texts.flatMap((text) => [...text.matchAll(CLAUSE)].flatMap((match) => {
    const before = text.slice(Math.max(0, match.index - 120), match.index);
    if (!/^property address/i.test(match[0]) && !/property or its address is $/i.test(before) &&
        (NOTICE.test(before) || (/^(?:prop|prem|which currently has the)/i.test(match[0]) ? OFFICE : PARTY).test(before))) return [];
    // One engine can misread the address the other read well, but not another house.
    numbers.add(+match[1]);
    const site = match[2] && situs(match[2], unit);
    return site ? [{ site, printed: match[2].replace(/[›»•„]/g, ',').replace(/\s+/g, ' ').replace(/ ,/g, ',').trim() }] : [];
  }));
  const plus = new Set(sites.map(({ site }) => site.plus_four_postal_code).filter(Boolean));
  for (const { site } of sites) site.plus_four_postal_code = plus.size === 1 ? [...plus][0] : null;
  if (numbers.size !== 1 || new Set(sites.map(({ site }) => JSON.stringify(site).replace(/ /g, '').replace('city_name":"MT', 'city_name":"MOUNT'))).size !== 1) return null;
  return sites[0];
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
  (label) => new RegExp(String.raw`(?:^|[^A-Za-z])(?:` + label + String.raw`)\s*[#;:.]?\s*[#:]?\s*(.*)`, 'i'),
);
function parcelId(text) {
  // OCR sometimes renders a single group separator as two dash glyphs.
  // Keep every alphanumeric character and validate separator positions below.
  text = text.replace(/[-‐‑‒–—−]+/g, '-');
  const ids = new Set();
  const lines = text.split(/\n|[;,]\s*(?=[A-Z])/i);
  for (const label of PARCEL_LABELS) {
    for (const line of lines) {
      const match = label.exec(line);
      if (!match) continue;
      const folio = /^(\d{2}-?\d{2}-?\d{2}-?[A-Z0-9]{4}-?[A-Z0-9]{3}-?[A-Z0-9]{5})(?![A-Z0-9-])/i.exec(
        match[1],
      );
      if (folio) ids.add(folio[1].replace(/-/g, '').toUpperCase());
    }
  }
  if (ids.size > 1) return null;
  return [...ids][0];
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
};
var SUFFIX_CODES = new Set(
  'Aly Anx Arc Ave Bch Bg Bgs Blf Blfs Blvd Bnd Br Brg Brk Brks Btm Byp Byu Cir Cirs Clb Clf Clfs Cmn Cmns Cor Cors Cp Cpe Cres Crk Crse Crst Cswy Ct Ctr Ctrs Cts Curv Cv Cvs Cyn Dl Dm Dr Drs Dv Est Ests Expy Ext Exts Fall Fld Flds Fls Flt Flts Frd Frds Frg Frgs Frk Frks Frst Fry Ft Fwy Gdn Gdns Gln Glns Grn Grns Grv Grvs Gtwy Hbr Hbrs Hl Hls Holw Hts Hvn Hwy Inlt Is Isle Iss Jct Jcts Knl Knls Ky Kys Land Lck Lcks Ldg Lf Lgt Lgts Lk Lks Ln Lndg Loop Mall Mdw Mdws Mews Ml Mls Mnr Mnrs Msn Mt Mtn Mtns Mtwy Nck Opas Orch Oval Park Pass Path Pike Pkwy Pl Pln Plns Plz Pne Pnes Pr Prt Prts Psge Pt Pts Radl Ramp Rd Rdg Rdgs Rds Riv Rnch Row Rpd Rpds Rst Rte Rue Run Shl Shls Shr Shrs Skwy Smt Spg Spgs Spur Sq Sqs St Sta Stra Strm Sts Ter Tpke Trak Trce Trfy Trl Trlr Trwy Tunl Un Uns Upas Via Vis Vl Vlg Vlgs Vly Vlys Vw Vws Walk Wall Way Ways Wl Wls Xing Xrd Xrds'.split(
    ' ',
  ),
);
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
};
var suffixOf = (word) => {
  const w = word.replace(/\.$/, '').toUpperCase();
  const code = w.charAt(0) + w.slice(1).toLowerCase();
  return SUFFIX_WORDS[w] ?? (SUFFIX_CODES.has(code) ? code : null);
};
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
    county_name: 'Lake',
  }
}
// The first printed figure. Asterisks and dots fill the blank. OCR puts spaces inside the figure,
// "$237, 500. 00", and reads its commas as periods. Accept the spaces only up to the cents, and no
// figure that goes on after the match, "$237, 5O0.00", nor a long one without any separator.
var MONEY = String.raw`(?:\$|\bU[.,]?\s*S[.,]*\s*[$S]?|\bS(?=\*))[\s*.]*(\d{1,3}(?:\s?[,.]\s?\d{3})+(?:(?=\s?\))|\.\d\d|(?:\s?[.-]\s?|\s)00|(?:,|\s?\.\s?)\d\d(?=\s?\)))(?![A-Z,. ]?\d|[ODQSIL]{1,3}\b|\s[OQ]{1,3}\b|\s[ODQSIL]{1,3}[,.\d])|(?:\d{1,3}(?:,\d{3})+|\d{4,6}|\d+\.\s?\d\d)(?=[,.;]?(?:$| ?\)| \(| ?[+&]| (?:IS\b|A\b|(?![ODQSIL]{1,3}\b)[A-Z]{2,}\b))))`;
var FIGURE = new RegExp('^[^$\\x00]{0,270}?' + MONEY, 'i');
// A credit limit does not establish a draw or a note amount.
var NOT_PRINCIPAL = /\b(?:credit agreement|up to (?:the |a )?principal (?:sum|amount)|revolving (?:credit|line|loan)|open ?end(?:ed)? (?:(?:real estate )?mortgage|line|credit|plan)|reborrow|credit ?l(?:imit|ine)s?|line of credit|heloc|reverse mortgage|home equity conversion|maximum principal balance|undetermined sum|or so much|or such lesser)\b/i;
// Read the promise to pay. Fees, future advances and maximum liens are not the principal.
// Returns each amount and whether its first digit is certain. Words such as "Dollars (U.S. $"
// alone do not say what an amount is: accept only one that is known already.
function principals(text, stated, known) {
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
    if (amount && (confirmed || amount >= 1000 && (/^(?!dollars)./i.test(promise[0]) || known?.has(amount)))) amounts.set(amount, amounts.get(amount) || clear);
  }
  return amounts;
}

var config = { timeoutMs: 3e5 };
async function handler({ input, readCapture, readCaptureBytes, ocr, writeJson, writeRelationship, reject }) {
  const html = await readCapture('mortgage');
  if (typeof html !== 'string' || !html.trim()) throw Error('Expected Lake clerk HTML');
  const $ = load(html);
  const field = (label) =>
    $('.detailLabel')
      .filter((_, el) => $(el).text().trim() === label)
      .next('.formInput, .listDocDetails')
      .text()
      .trim();
  const instrumentNumber = $('#hdnInstrumentNumber').val();
  const date = field('Record Date:').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (
    !/^\d+$/.test(instrumentNumber) ||
    field('Instrument #:') !== instrumentNumber ||
    (input.captures.request_identifier && input.captures.request_identifier !== instrumentNumber) ||
    !/^MTG(?:E[DI]?|C)?\s*-\s*MORTGAGE\b/.test(field('Doc Type:')) ||
    !date
  ) {
    return reject('INVALID_MORTGAGE_DETAIL');
  }
  const recordDate = [date[3], date[1].padStart(2, '0'), date[2].padStart(2, '0')].join('-');
  const transaction = $('#hdnTransactionItemId').val();
  const pdfRequest = input.captures.captures.find((c) => c.name === 'document')?.request;
  if (
    !/^\d+$/.test(transaction) ||
    !/^O\s*-\s*OFFICIAL RECORDS$/i.test(field('Book Type:')) ||
    !Number.isFinite(Date.parse(recordDate)) ||
    new Date(recordDate).toISOString().slice(0, 10) !== recordDate ||
    input.captures.captures.length !== 2 ||
    !input.captures.captures.some(
      (c) =>
        c.name === 'mortgage' &&
        c.request?.method === 'GET' &&
        c.request.url ===
          'https://officialrecords.lakecountyclerk.org/details/JumpToInstrumentNumber/1/' + instrumentNumber,
    ) ||
    pdfRequest?.method !== 'GET' ||
    pdfRequest.url !== 'https://officialrecords.lakecountyclerk.org/Image/DocumentPdfAllPages/' + transaction
  ) {
    throw Error('Mortgage document does not match the Lake clerk transaction');
  }
  const pages = ocr(readCaptureBytes('document'), { engines: true, pages: 4 });
  const texts = pages.map((p) => p.vision || p.tesseract || p.livetext || '');
  if (!texts[0]?.trim()) throw Error('Lake mortgage OCR returned no first page text');
  const first = texts[0].slice(0, 500);
  const stamp =
    /INSTRUMENT\s*#?\s*:?\s*(\d+)\s+OR\s+(?:BK|BOOK)\s*(\d+)\s*\/?\s*(?:PG|PAGE)\s*(\d+)\s+PAGES?:?\s*(\d+)\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\b/i.exec(
      first,
    );
  if (!stamp) return reject('MISSING_RECORDING_STAMP');
  if (
    stamp[1] !== instrumentNumber ||
    field('Book / Page:').replace(/\s/g, '') !== stamp[2] + '/' + stamp[3] ||
    field('Number of Pages:') !== stamp[4] || texts.length !== Math.min(4, Number(stamp[4])) ||
    [stamp[7], stamp[5].padStart(2, '0'), stamp[6].padStart(2, '0')].join('-') !== recordDate
  )
    return reject('CONFLICTING_RECORDING_STAMP');
  for (const page of texts.slice(1)) {
    const stampId = /^\s*INSTRUMENT\s*#?\s*:?\s*(\d+)\s+OR\s+(?:BK|BOOK)\b/i.exec(page)?.[1];
    if (stampId && stampId !== instrumentNumber) return reject('CONFLICTING_PAGE_INSTRUMENT');
  }
  const opening = texts.join('\n');
  const flat = opening.replace(/\s+/g, ' ');
  const riders = texts.slice(3).join(' ').replace(/\s+/g, ' ');
  const engines = ['vision', 'livetext', 'tesseract'].filter((e) => pages.some((p) => p[e]))
  const readings = engines.map((e) => pages.map((p) => p[e] || '\x00').join(' '))
  const legal = field('Doc Legal:').toUpperCase();
  const units = [...legal.matchAll(/\b(?:APT(?: UN)?|UNIT)\s+(?:NO\.?\s+|#\s*)?([A-Z0-9-]*\d[A-Z0-9-]*)\b/g)];
  // Close up spaced digits, "3 3 8 0 1".
  const clean = (text) => text.replace(/\s+/g, ' ')
    .replace(/(?<![^\s$])\d{1,3}[,.]?(?: (?:\d[,.]?|[,.])){3,}(?!\d)/g, (digits) => digits.replace(/ /g, ''))
  const property = collateral(readings.map((t) => clean(t.replace(CAPTIONS, ' '))), units[0]?.[1])
  if (!property) return reject('MISSING_MORTGAGE_SITUS')
  const { site: address, printed: value } = property
  let parcel = parcelId(opening);
  if (parcel === null) return reject('CONFLICTING_PARCEL_IDENTIFIERS');
  // Leave out a parcel that another engine reads differently.
  if (parcel && engines.some((e) => ![parcel, undefined].includes(parcelId(pages.map((p) => p[e] || '').join('\n'))))) parcel = undefined;
  const section = /^(\d{2})-(\d{2})-(\d{2})\b/.exec(legal);
  if (section && parcel && parcel.slice(0, 6) !== section.slice(1).join(''))
    return reject('CONFLICTING_PARCEL_LOCATION');
  // For a simple indexed lot, require that the numeric lot can be read
  // in the parcel's five-character lot segment with only zero padding.
  // A conflict can be OCR damage. Omit the link, never reconstruct the ID.
  const lot = /^(?:LT|LOT)\s+0*([1-9]\d{0,4})(?:\s|$)/.exec(legal)?.[1];
  if (lot && parcel && !new RegExp('^0*' + lot + '0*$').test(parcel.slice(-5))) parcel = null;
  if (units.some((unit) => unit[1] !== address.unit_identifier))
    return reject('CONFLICTING_PROPERTY_UNIT');
  const note = new RegExp(String.raw`\b(?:promissory )?note,?\s+(?:is )?dated\s+` + DATE, 'i').exec(flat);
  const noteDate = parseDate(note?.[1]);
  const maturity = new RegExp(
    String.raw`(?:in full (?:not )?later than|maturity date (?:is|shall be)|matures on)\s+` + DATE,
    'i',
  ).exec(flat);
  const end = parseDate(maturity?.[1]);
  if ((noteDate && noteDate > recordDate) || (end && end <= (noteDate || recordDate)))
    return reject('INCONSISTENT_MORTGAGE_DATES');
  if (engines.some((e) => /\bmodification\s+(?:(?:and\s+\w+\s+)?agreement|of\s+mortgage)\b/i.test((pages[0][e] || '').slice(0, 1000)))) return reject('MODIFICATION_NOT_MORTGAGE')
  if (readings.some((t) => NOT_PRINCIPAL.test(t.replace(/[\s-]+/g, ' ')))) return reject('UNVERIFIED_CREDIT_PRINCIPAL')
  // Read the principal from the note clause, never from stamps or index data. The index
  // confirms a reading. It states no amount for a loan without tax.
  const finance = field('Consideration:')
  if (finance && !/^\$[\d,]+\.\d{2}$/.test(finance)) return reject('CONFLICTING_LOAN_PRINCIPAL')
  const stated = Number(finance.replace(/[$,]/g, ''))
  const cleaned = readings.map(clean)
  const found = new Set(cleaned.flatMap((t) => [...principals(t, stated).keys()]))
  if (!found.size) return reject('MISSING_LOAN_PRINCIPAL')
  if (stated && !found.has(stated)) return reject('CONFLICTING_LOAN_PRINCIPAL')
  const figures = cleaned.map((t) => principals(t, stated, found))
  // One reading must not state two amounts. Without an indexed one, two engines must read the same.
  if (figures.some((f) => f.size > 1) || !stated && (found.size > 1 || figures.filter((f) => [...f.values()].includes(true)).length < 2))
    return reject('CONFLICTING_LOAN_PRINCIPAL')
  const amount = stated || [...found][0]
  const min = /\bMIN\s*[:#]?\s*(\d[\d -]{16,25}\d)\b/i.exec(flat)?.[1].replace(/\D/g, '');
  const term =
    /\b(?:term of (?:the |this )?(?:loan|note) (?:is |shall be )?|loan term:\s*)(\d{1,3}) (months?|years?)\b/i.exec(
      flat,
    );
  const loan = {
    loan_identifier: '12069:' + instrumentNumber,
    recording_date: recordDate,
    loan_amount: amount,
    note_amount: note && amount ? amount : null,
    note_date: noteDate,
    end_date: end,
    loan_closing_date: null,
    loan_term_months: term && Number(term[1]) ? Number(term[1]) * (/year/i.test(term[2]) ? 12 : 1) : null,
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
  };
  const parties = (label) =>
    $('.detailLabel')
      .filter((_, el) => $(el).text().trim() === label)
      .next()
      .children('span')
      .toArray()
      .map((el) => $(el).text().trim())
      .filter(Boolean);
  const grantees = parties('Grantee:').filter(
    (s) => s && !/\bMERS\b|MORTGAGE ELECTRONIC REGISTRATION/i.test(s),
  );
  const wordsOf = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const lender = /\bLender["”]?\s+is\s+(.{3,110}?)(?:\.?\s+Lender is|,?\s+(?:an?|whose)\s+)/i.exec(flat);
  if (lender && grantees.length === 1 && wordsOf(lender[1]) === wordsOf(grantees[0]))
    loan.lender_name = grantees[0];
  const borrower =
    /\bBorrower["”]?\s+is\s+(.{2,250}?)(?:,?\s+currently residing|\.?\s+Borrower is the mortgagor)/i.exec(
      flat,
    )?.[1];
  const grantors = [...new Set(parties('Grantor:'))];
  if (
    borrower &&
    grantors.length &&
    grantors.every((name) => {
      const [last, first, middle, extra] = name.split(' ');
      return (
        first &&
        !extra &&
        wordsOf(borrower).includes(wordsOf([first, middle, last].filter(Boolean).join(' ')))
      );
    }) &&
    borrower.split(/\s+and\s+/i).length === grantors.length
  )
    loan.borrower_count = grantors.length;
  if (/\badjustable rate rider (?:is|to)|\bthis (?:fixed\s*\/\s*)?adjustable rate rider\b/i.test(riders)) {
    loan.interest_rate_type = 'Adjustable';
  }
  const initial = flat.match(/\binitial (?:fixed )?interest rate of\s*(\d{1,2})\s*\.\s*(\d{1,5})\s*%/i);
  if (initial) loan.note_rate_percent = Number(initial[1] + '.' + initial[2]);
  if (
    /\b(?:planned unit development|PUD) rider (?:is|to)|\bthis (?:planned unit development|PUD) rider\b/i.test(
      riders,
    )
  )
    loan.planned_unit_development_rider_indicator = true;
  if (/\b(?:this condominium rider|condominium rider is made)\b/i.test(riders))
    loan.condominium_rider_indicator = true;
  if (/\bthis second home rider\b/i.test(riders)) loan.occupancy = 'SecondHome';
  await writeJson('loan', loan);
  await writeJson('normalized_address', address);
  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to });
  }
  async function source(name) {
    const request = input.captures.captures.find((c) => c.name === name)?.request;
    if (!request) throw Error('Missing source request for ' + name);
    const stem = 'source_http_request_' + name;
    await writeJson(stem, request);
    const document = input.capture_documents?.[name];
    if (document) await link('source_http_request_has_source_document', stem, document);
    return stem;
  }
  const detail = await source('mortgage');
  const pdf = await source('document');
  // The clerk indexes surnames first and may include aliases. Only split
  // names independently present in given-name order in the instrument.
  let companyIndex = 0;
  for (const name of new Set(parties('Grantee:'))) {
    if (!/\b(?:BANK|CREDIT UNION|MORTGAGE|LENDING|INC|LLC|CORP|CORPORATION)\b/i.test(name)) continue;
    const key = 'company_' + ++companyIndex;
    await writeJson(key, { name, sunbiz_document_number: null });
    await link('company_has_loan', key, 'loan');
    await link('company_has_source_http_request', key, detail);
  }
  if (grantors.length === loan.borrower_count) {
    const words = ' ' + flat.toUpperCase().replace(/[^A-Z]+/g, ' ') + ' ';
    const title = (s) => s[0] + s.slice(1).toLowerCase();
    for (const [index, name] of grantors.entries()) {
      if (
        !/^[A-Z]+ [A-Z]+(?: [A-Z]+)?$/.test(name) ||
        /\b(?:LLC|INC|TRUST|CORP|BANK|JR|SR|III|II)\b/.test(name)
      )
        continue;
      const [last, first, middle] = name.split(' ');
      if (!words.includes(' ' + [first, middle, last].filter(Boolean).join(' ') + ' ')) continue;
      const key = 'person_' + (index + 1);
      await writeJson(key, {
        first_name: title(first),
        last_name: title(last),
        middle_name: middle ? title(middle) : null,
        prefix_name: null,
        suffix_name: null,
        birth_date: null,
        us_citizenship_status: null,
        veteran_status: null,
      });
      await link('person_has_loan', key, 'loan');
      await link('person_has_source_http_request', key, detail);
      await link('person_has_source_http_request', key, pdf);
    }
  }
  const bookPage = field('Book / Page:').match(/^(\d+)\s*\/\s*(\d+)$/);
  await writeJson('deed', {
    deed_type: 'Mortgage',
    instrument_number: instrumentNumber,
    ...(bookPage ? { book: bookPage[1], page: bookPage[2] } : {}),
  });
  await link('loan_has_deed', 'loan', 'deed');
  await link('deed_has_source_http_request', 'deed', detail);
  await link('loan_has_address', 'loan', 'normalized_address');
  await link('loan_has_source_http_request', 'loan', detail);
  await link('loan_has_source_http_request', 'loan', pdf);
  await link('normalized_address_has_source_http_request', 'normalized_address', pdf);
  if (parcel) {
    await writeJson('parcel', { parcel_identifier: parcel });
    await link('parcel_has_loan', 'parcel', 'loan');
    await link('parcel_has_source_http_request', 'parcel', pdf);
  }
}
export { config, handler };
