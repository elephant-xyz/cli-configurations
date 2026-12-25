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
function parseDate(s) {
  const m = /^([A-Za-z]{3,10})\.?\s*(\d{1,2})\s*[,.]?\s*(\d{4})/.exec(s.trim());
  if (!m) return null;
  const word = m[1].toUpperCase();
  // Fuzzy month matches can absorb part of a handwritten day into the month.
  const month = MONTHS.findIndex((name) => word === name || word === name.slice(0, 3) ||
    (word === 'SEPT' && name === 'SEPTEMBER'));
  const [day, year] = [Number(m[2]), Number(m[3])];
  if (month < 0 || day < 1 || day > 31 || year < 1900 || year > 2100) return null;
  if (day > new Date(Date.UTC(year, month + 1, 0)).getUTCDate()) return null;
  const pad = (n, w) => String(n).padStart(w, '0');
  return `${pad(year, 4)}-${pad(month + 1, 2)}-${pad(day, 2)}`;
}
var CHECKED = /^[[(|]?[xX×☒☑✓✔Ⓧ*][\])|IlJ1]?$/;
var EMPTY = /^(?:\[\s*\]|☐|□)$/;
function riderMark(window, name) {
  const words = name
    .replace(/\./g, String.raw`\.?`)
    .split(' ')
    .join(String.raw`\s*`);
  const m = new RegExp(String.raw`(\[\s*[^\]\s]?\s*\]|\S{0,4})\s*` + words, 'i').exec(window);
  if (!m) return null;
  const mark = m[1];
  if (CHECKED.test(mark)) return true;
  if (EMPTY.test(mark)) return false;
  if (mark === '' || /^(?:ider|der|er|r|s)$/i.test(mark)) return 'absent';
  return null;
}
function riderTicked(flat, name) {
  const list2 =
    /"?Riders"?\s*means/i.exec(flat) ??
    /following Riders are to be|check box(?:es)? as applicable/i.exec(flat);
  if (!list2) return null;
  const window = flat.slice(list2.index, list2.index + 900);
  const mark = riderMark(window, name);
  return mark === 'absent' ? null : mark;
}
var list = (v) => (Array.isArray(v) && v.length ? v : null);
function toLoan(record2, fips) {
  const names = list(record2.borrower_names);
  return {
    borrower_count: names ? names.length : null,
    condominium_rider_indicator: record2.condominium_rider ?? null,
    end_date: record2.end_date ?? null,
    interest_rate_type: record2.interest_rate_type ?? null,
    lender_name: record2.lender_name ?? null,
    lien_priority_type: record2.lien_priority ?? null,
    loan_amount: record2.loan_amount ?? null,
    loan_closing_date: null,
    // not stated separately on a recorded instrument
    loan_identifier: `${fips}:${record2.instrumentNumber}`,
    loan_purpose_type: record2.loan_purpose ?? null,
    loan_term_months: record2.term_months ?? null,
    mers_mortgage_identification_number: record2.mers_min ?? null,
    mortgage_type: record2.mortgage_type ?? null,
    note_amount: record2.note_amount ?? null,
    note_date: record2.note_date ?? null,
    note_rate_percent: null,
    // a recorded instrument does not state the note rate
    occupancy: record2.occupancy ?? null,
    planned_unit_development_rider_indicator: record2.pud_rider ?? null,
    prepayment_penalty_indicator: record2.prepayment_penalty_indicator ?? null,
    property_address_as_written: record2.property_address ?? null,
    recording_date: /^\d{4}-\d{2}-\d{2}/.exec(record2.recordDate ?? '')?.[0] ?? null,
    trustee_name: record2.trustee_name ?? null,
  };
}
// Each handler is shipped alone. Preserve street directionals and explicit unit identifiers.
function address(line, city, zip) {
  let street = line.toUpperCase().trim().replace(/\s+/g, ' ').replace(/\.(?= |$)/g, '')
  const unit = /[ ,]+(?:(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)(?:\s+#?\s*|#|(?=\d))|#\s*)([A-Z0-9]+(?:-[A-Z0-9]+)*)$/.exec(street)
  if (unit) street = street.slice(0, unit.index)
  if (!/^\d+[A-Z]?(?:-\d+)? [A-Z\d '&-]+$/.test(street) ||
      /\b(?:UNKNOWN|NONE|UNASSIGNED|UNAVAILABLE|TBD|VACANT|UNNAMED|ADDRESS|APT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)\b/.test(street)) return null
  const parts = street.split(' ')
  const number = parts.shift()
  const directions = {N:'N',S:'S',E:'E',W:'W',NE:'NE',NW:'NW',SE:'SE',SW:'SW',NORTH:'N',SOUTH:'S',EAST:'E',WEST:'W',
    NORTHEAST:'NE',NORTHWEST:'NW',SOUTHEAST:'SE',SOUTHWEST:'SW'}
  const suffixes = {
    STREET:'St', AVENUE:'Ave', BOULEVARD:'Blvd', CIRCLE:'Cir', COURT:'Ct', DRIVE:'Dr', HIGHWAY:'Hwy',
    LANE:'Ln', PARKWAY:'Pkwy', PLACE:'Pl', ROAD:'Rd', TERRACE:'Ter', TRAIL:'Trl', WAY:'Way', LOOP:'Loop',
    CROSSING:'Xing', POINT:'Pt', RIDGE:'Rdg', SQUARE:'Sq', COVE:'Cv', PASS:'Pass', RUN:'Run', PATH:'Path',
    WALK:'Walk', BEND:'Bnd', TRACE:'Trce', EXPRESSWAY:'Expy', PLAZA:'Plz', GARDENS:'Gdns', GROVE:'Grv'
  }
  for (const code of Object.values(suffixes)) suffixes[code.toUpperCase()] = code
  const post = parts.length > 2 && directions[parts.at(-1)] ? directions[parts.pop()] : null
  const suffix = parts.length > 1 && suffixes[parts.at(-1)] ? suffixes[parts.pop()] : null
  const pre = parts.length > 1 && directions[parts[0]] ? directions[parts.shift()] : null
  const name = parts.join(' ')
  if (!parseInt(number,10) || !/[A-Z]/.test(name) || /\b(?:N|S|E|W|NE|NW|SE|SW)\b/.test(name) ||
      /\b(?:RD|ST|LN|DR|AVE|CT|BLVD|ROAD|DRIVE|STREET) \d+[A-Z]?$/.test(name) && !/^(?:STATE|COUNTY|US) /.test(name))
    return null
  return {
    county_name: 'Polk', state_code: 'FL', country_code: 'US',
    city_name: city, postal_code: zip, plus_four_postal_code: null,
    street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix, unit_identifier: unit?.[1] || null, route_number: null,
  }
}

// The stamp's "BK 12345 PGS" as OCR prints it: "8K 12345 Pos".
var stampText = (text) => text.slice(0, 1200).replace(/[ \t]+/g, ' ')
  .replace(/(?<!\w)[8RHA#]K(?=\s*\d+\s+P[GO]S?\b)/gi, 'BK').replace(/(BK\s*\d+\s+P)O(?=S?\b)/gi, '$1G')

// One digit misread or missed.
function misread(read, value) {
  const without = (v, i) => v.slice(0, i) + v.slice(i + 1);
  return read !== value && [...value].some((_, i) => [read, without(read, i)].includes(without(value, i)));
}

// Tie the PDF's recording stamp to the same index instrument before extracting collateral.
// Match one coherent stamp in order while allowing short interleaved Prepared-By/Return-To lines.
function inspectStamp(text, doc, number, recorded) {
  const header = stampText(text)
  const stamp =
    /\bINSTR\s*(?:[#=:•.-]\s*)?(\d+)\b[\s\S]{0,180}?(?<!\bin\s+)\bBK\s*(\d+)\s+PGS?\s*(\d+)(?:\s*[-–]\s*(\d+))?\b[\s\S]{0,180}?(?:(?<!\b(?:mortgage|deed|instrument)\s+)\bRECORDED\s*[:#-]?\s*(\d\d?)\/(\d\d?)\/(\d{4})\b|\b(\d\d?)\/(\d\d?)\/(\d{4})\s+\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M\b)/i.exec(
      header,
    )
  const id = /\bINSTR\s*(?:[#=:•.-]\s*)?(\d+)\b[\s\S]{0,180}?\bBK\s*\d+\s+PGS?\s*(\d+)/i.exec(header)
  if (id && id[1] !== number && +id[2] !== doc.page) return 'conflict'
  if (!stamp) return 'unreadable'
  if (stamp[8]) {
    const matchEnd = stamp.index + stamp[0].length
    const lineStart = header.lastIndexOf('\n', matchEnd - 1) + 1
    const lineEnd = header.indexOf('\n', matchEnd)
    const fullLine = header.slice(lineStart, lineEnd === -1 ? header.length : lineEnd)
    if (
      /\b(?:PRINTED|FILED|DATED|CREATED|FAXED|SENT|RECEIVED|SIGNED|EXECUTED|PRIOR|MORTGAGE|DEED|INSTRUMENT)\b/i.test(
        fullLine,
      )
    )
      return 'unreadable'
  }
  const [mo, dy, yr] = stamp[5] ? [stamp[5], stamp[6], stamp[7]] : [stamp[8], stamp[9], stamp[10]]
  const date = [yr, mo.padStart(2, '0'), dy.padStart(2, '0')].join('-')
  const stampScope = header.slice(0, stamp.index + stamp[0].length + 120)
  const instrs = [...stampScope.matchAll(/\bINSTR\s*(?:[#=:•.-]\s*)?(\d+)\b/gi)]
  const bks = [...stampScope.matchAll(/(?<!\bin\s+)\bBK\s*(\d+)\s+PGS?\s*(\d+)(?:\s*[-–]\s*(\d+))?\b/gi)]
  const stampWindow = header.slice(stamp.index, stamp.index + stamp[0].length + 80)
  const recDates = [
    ...stampWindow.matchAll(/(?<!\b(?:mortgage|deed|instrument)\s+)\bRECORDED\s*[:#-]?\s*(\d\d?)\/(\d\d?)\/(\d{4})\b/gi),
  ]
  // An engine that misreads or misses one digit of this stamp proves nothing. Any other
  // difference is another stamp.
  if (misread([stamp[1], +stamp[2], +stamp[3], date].join(), [number, doc.book, doc.page, recorded].join())) return 'unreadable'
  if (
    stamp[1] !== number ||
    +stamp[2] !== doc.book ||
    +stamp[3] !== doc.page ||
    date !== recorded ||
    instrs.some((m) => m[1] !== number) ||
    bks.some((m) => +m[1] !== doc.book || +m[2] !== doc.page) ||
    recDates.some((m) => [m[3], m[1].padStart(2, '0'), m[2].padStart(2, '0')].join('-') !== recorded)
  )
    return 'conflict'
  const tail = header.slice(stamp.index, stamp.index + stamp[0].length + 220)
  return /\b[FP][O0IU]LK COUNTY?\b/i.test(tail) ? 'match' : 'unreadable'
}

// Until the INSTR stamps, the Clerk put the last six digits of the file number and the
// book and page in the margin of each page. OCR rarely reads all of them, so ask for two
// that agree with the index.
function marginStamp(pages, doc, number, recorded) {
  // The text can name the book, page and file number of an earlier record.
  const text = pages.map((p) => [p.vision, p.livetext, p.tesseract].filter(Boolean).join('\n')
    .replace(/\b(?:Book|Bk)\W+\d+\W+(?:(?:at|and) )?(?:Pages?|Pgs?)\W+\d+|\b(?:File|Instrument)\W+(?:N\w+\W+)?[\d-]+/gi, ''));
  if (recorded >= '2000' || /\bINSTR\s*#/i.test(text[0])) return false;
  const has = (t, value) => new RegExp(String.raw`(?<!\d)0*${value}(?!\d)`).test(t);
  return text.filter((t, i) => has(t, doc.book) && has(t, doc.page + i)).length + has(text[0], number.slice(-6)) > 1;
}

// Mailing cities of county parcels. OCR splits them or drops the comma before them.
var CITIES = ['LAKELAND', 'WINTER HAVEN', 'HAINES CITY', 'DAVENPORT', 'BARTOW', 'LAKE WALES', 'AUBURNDALE', 'MULBERRY',
  'POLK CITY', 'FORT MEADE', 'FT MEADE', 'FROSTPROOF', 'LAKE ALFRED', 'DUNDEE', 'EAGLE LAKE', 'KISSIMMEE', 'POINCIANA',
  'BABSON PARK', 'HIGHLAND CITY', 'HOMELAND', 'INDIAN LAKE ESTATES', 'KATHLEEN', 'LAKE HAMILTON', 'LOUGHMAN', 'WAVERLY',
  'ALTURAS', 'BRADLEY', 'RIVER RANCH', 'PLANT CITY', 'CLERMONT', 'EATON PARK',
  'BOWLING GREEN', 'AVON PARK', 'LITHIA'];
var CITY_END = new RegExp(String.raw`^(.*?)[\s,.]+(` +
  CITIES.map((c) => [...c.replace(/ /g, '')].join(String.raw`[\s.]*`)).join('|') + ')$', 'i');
var ZIP = /^(?:33[58]|347)/;
var STATE = String.raw`\b(?:[FP]\w{0,2}or\w?da|F[L1I])\b\??[\s,._]*`;
var SITUS = String.raw`[\s:;,.]*(?=(\d+))(?:(\d[^:;]{5,155}?(?:\s?:\s*)?` + STATE + String.raw`3\d{4}(?:-?\d{4})?)(?!\d))?`;
// A form names the property once in its own clause. Read the looser wordings only
// when that clause is absent.
var SITUS_CLAUSES = [
  String.raw`\b(?:which (?:currently )?has the (?:street )?a\w{2,4}[eo]ss of|commonly known and having an address of|Polk County, Florida\.\s*a\/k\/a:|property address\s*[:#]|address is commonly known as)`,
  String.raw`\b(?:(?:commonly|also) known(?: and addressed)? as|a\/?k\/?a|(?:property|premises)["”)]*(?: is)?,? (?:located|situated)(?: in Polk County)? at)`,
].map((label) => new RegExp(label + SITUS, 'gi'));
var CAPTIONS = /[[({|¡]\s*(?:S[a-zI]{3,6}|C[a-zI]{1,3}[yl]|Municipality|Address|Z[il1]p(?: C\w{2,4})?)\b(?:\s*(?:[,/&]|and)\s*(?:C[a-zI]{1,3}[yl]|State|Z[il1]p(?: C\w{2,4})?)\b)*\s*[\])}|!]*/g;
function situs(printed) {
  const tail = new RegExp(String.raw`\W+` + STATE + String.raw`(3\d{4})(?:-?\d{4})?$`, 'i').exec(printed);
  const left = printed.slice(0, tail?.index).replace(/[›»•„]/g, ',').replace(/\s+/g, ' ').trim()
    .replace(/ IN(?=\s*,)/gi, ' LN').replace(/ BIVD\b/gi, ' BLVD').replace(/[, _.:]*$/, '')
    .replace(/,?\s([NS])\.?\s?([EW])\.?(?=[ ,])/gi, ' $1$2');
  const known = CITY_END.exec(left);
  // Several properties, a stray number before the house number, or another city such as "WEST LAKELAND".
  if (!tail || !known || !ZIP.test(tail[1]) || /(?:\band|&)\s*\d|,\s*\d+\s+[A-Z]|^\d+(?: \d{4,} |\w?\s*,\s*\d)/i.test(left) ||
      /,(?! *(?:#|(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)\b))[^,\d]*[A-Z][^,\d]*$/i.test(known[1]) || /\b(?:NORTH|SOUTH|EAST|WEST) $/i.test(left.slice(0, -known[2].length))) return null;
  const letters = (v) => v.replace(/[^A-Z]/gi, '').toUpperCase();
  const city = CITIES.find((c) => letters(c) === letters(known[2]));
  const site = address(known[1].replace(/,/g, ' ').replace(/^(\d+) ?- ?(?=\d)/, '$1-').replace(/\b(NORTH|SOUTH) (EAST|WEST) *$/i, '$1$2'), city, tail[1]);
  // Tax stamps and other lines printed across the clause. "CI" can be a circle or a court.
  return site && (site.street_suffix_type || !/ ST [A-Z]/.test(site.street_name)) && !/ (?:STREET|AVE|AVENUE|BLVD|CIR|CIRCLE|CT|COURT|DR|DRIVE|LN|LANE|LOOP|PL|RD|ROAD|TER|TRL) [A-Z]| CI$/.test(site.street_name) ? site : null;
}
function collateral(texts) {
  const numbers = new Set();
  for (const clause of SITUS_CLAUSES) {
    const sites = [];
    for (const text of texts) {
      for (const match of text.matchAll(clause)) {
        // The address of a party, not of the property.
        const before = text.slice(Math.max(0, match.index - 120), match.index);
        const party = /^property/i.test(match[0]) ? 'office|notices?|mail(?:ed|ing)'
          : 'office|notices?|mail(?:ed|ing)|lender|mortgagee|nominee|beneficiary|bank|corporation|company|association|LLC|Inc';
        if (!/^(?:(?:property )?address|Polk)/i.test(match[0]) &&
            new RegExp(String.raw`\b(?:${party})\b(?:(?!property|jurisdiction)[^;]){0,100}$`, 'i').test(before)) continue;
        // One engine can misread the address the other read well, but not another house.
        numbers.add(+match[1]);
        const site = match[2] && situs(match[2]);
        if (site) sites.push({ site, printed: match[2].replace(/›/g, ' ').replace(/\s+/g, ' ').trim() });
      }
    }
    if (sites.length) {
      return numbers.size === 1 && new Set(sites.map(({ site }) => JSON.stringify(site).replace(/ /g, ''))).size === 1 ? sites[0] : null;
    }
  }
  return null;
}

function parcelNumbers(text) {
  const id = String.raw`\d{2}[ -]?\d{2}[ -]?\d{2}[ -]?\d{6}[ -]?\d{6}\b`;
  return [...text.matchAll(new RegExp(String.raw`\b(?:A\.?\s?P\.?\s?N\.?|(?:Tax\s*\/?\s*)?Parcel(?:\s+(?:ID|Identification))?|Tax ID|Folio)(?:\s+(?:No\.?|Numbers?))?\s*[:#]*\s*(${id}(?:[\s,;&/#]*(?:and )?${id})*)`, 'gi'))]
    .flatMap((m) => m[1].match(new RegExp(id, 'g')).map((v) => v.replace(/[ -]/g, '')));
}

// The first printed figure. Asterisks and dots fill the blank. OCR puts spaces inside the figure,
// "$237, 500. 00", and reads its commas as periods. Accept the spaces only up to the cents, and no
// figure that goes on after the match, "$237, 5O0.00", nor a long one without any separator.
var MONEY = String.raw`(?:\$|\bU[.,]?\s*S[.,]*\s*[$S]?|\bS(?=\*))[\s*.]*(\d{1,3}(?:\s?[,.]\s?\d{3})+(?:(?=\s?\))|\.\d\d|(?:\s?\.\s?|\s)00|(?:,|\s?\.\s?)\d\d(?=\s?\)))(?![A-Z,. ]?\d|[ODQSIL]{1,3}\b|\s[OQ]{1,3}\b|\s[ODQSIL]{1,3}[,.\d])|(?:\d{1,3}(?:,\d{3})+|\d{4,6}|\d+\.\d\d)(?=[,.;]?(?:$| ?\)| \(| (?:IS\b|(?![ODQSIL]{1,3}\b)[A-Z]{2,}\b))))`;
var FIGURE = new RegExp('^[^$\\x00]{0,270}?' + MONEY, 'i');
// A credit limit does not establish a draw or a note amount.
var NOT_PRINCIPAL = /\b(?:revolving (?:credit|line|loan)|open end(?:ed)? (?:(?:real estate )?mortgage|line|credit|plan)|reborrow|credit ?l(?:imit|ine)s?|line of credit|heloc|reverse mortgage|home equity conversion|maximum principal balance|undetermined sum)\b/i;
// Read the promise to pay. Fees, future advances and maximum liens are not the principal.
function principals(text, confirmed) {
  const amounts = new Set();
  for (const promise of text.matchAll(/\b(?:principal (?:sum|amount) of|(?:promises? to |to )pay (?:the )?lende\w?|owes (?:the )?lende\w?|original principal amount[: ]|promissory note dated.{0,90}?in the amount of|dollars\s*(?=\(U\.?\s?S))/gi)) {
    if (/\b(?:maximum|additional|up to|exceed|advances?|balance|install?ments?|(?:subject|subordinate|junior|inferior) to)\b[^;$]{0,200}$/i.test(text.slice(Math.max(0, promise.index - 220), promise.index))) continue;
    const clause = text.slice(promise.index + promise[0].length, promise.index + promise[0].length + 330);
    const figure = FIGURE.exec(clause);
    if (!figure || /\b(?:interest rate|maximum|fees?|tax(?:es)?|escrow|penalty|insurance|install?ments?|balance|charges?|advances?|up to|exceed|monthly|payments?)\b/i.test(clause.slice(0, figure[0].length)) ||
        /^\W*(?:(?:per|each|every|a) (?:month|year)|monthly|on the \w+ day of each)\b/i.test(clause.slice(figure[0].length))) continue;
    const amount = Number(figure[1].replace(/[ ,.]+(\d\d)$/, '#$1').replace(/[ ,.]/g, '').replace('#', '.'));
    // In "U.S. 580,000.00" the first digit can be a misread dollar sign, in "U.S. S2,000.00" the S a digit.
    if (amount >= 1000 && (/\$|S\*/.test(figure[0]) || !/^[358]/.test(figure[1]) && !/S\d[\d,. ]*$/.test(figure[0]) || confirmed(amount))) amounts.add(amount);
  }
  return amounts;
}

function terms(text, rows) {
  const fields = {}
  const note = new RegExp('(?:promissory )?note,? dated\\s+' + DATE, 'i').exec(text)
  if (note) fields.note_date = parseDate(note[1])
  if (/promissory note (?:dated )?of even date herewith/i.test(text)) {
    const date = /THIS MORTGAGE.{0,120}?is made on (\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/i.exec(text)
    if (date && MONTHS[+date[1]-1]) fields.note_date = parseDate(MONTHS[+date[1]-1] + ' ' + date[2] + ', ' + date[3])
  }
  const end = new RegExp('(?:pay (?:the |this )?debt in full (?:by )?(?:no |not )?later than|must be paid in full not later than|maturity date (?:is|of)|matures on)\\s+' + DATE,'i').exec(text)
  if (end) fields.end_date = parseDate(end[1])
  const term = /(?:Final Payment Date,?|term of (?:the |this )?(?:note|loan) (?:is|of)) (\d{2,3}) (years|months)\b/i.exec(text)
  const months = term ? +term[1] * (/years/i.test(term[2]) ? 12 : 1) : 0
  if (months > 0 && months <= 600) fields.term_months = months
  const min = /\bMIN\s*[:#]?\s*(\d(?:[ -]?\d){17})(?!\d)/i.exec(text)?.[1].replace(/[ -]/g,'')
  if (min && luhn(min)) fields.mers_min = min
  const lender = /(?:["'“]Lender["'”l]\s*is\s+|LENDER:\s*)(.{2,105}?)(?:\.?\s+Lender\s*is\b|\s+BORROWER:)/i.exec(text)?.[1]
  const normalize = v => v.toUpperCase().replace(/[^A-Z0-9]/g,'')
  const recipients = rows.filter(r => r.party_code === 'R' && r.party_name)
  if (lender && recipients.some(r => normalize(lender).startsWith(normalize(r.party_name)))) fields.lender_name = lender
  const mortgagee = /, and ([^,]{2,70},? LLC), as trustee of the ([^,]{2,80} Trust),[^;]{0,150}?as the Mortgagee\b/i.exec(text)
  if (mortgagee && recipients.some(r => normalize(r.party_name) === normalize(mortgagee[2]))) {
    fields.lender_name = mortgagee[1] + ', as Trustee of the ' + mortgagee[2]
    fields.trustee_name = mortgagee[1]
  }
  const cu = /as ["“]Borrower["”]\) to ([^,]{3,90}), a corporation/i.exec(text)
  if (cu && recipients.some(r => normalize(r.party_name) === normalize(cu[1]))) fields.lender_name = cu[1]
  const names = /(?:["“]Borrower["”']\s*is|by the Mortgagor,)\s*(.{1,230}?)(?:the party or parties|Borrower is|\(hereinafter|\(referred|\(whether|\(individually|\(jointly|property is|\(B\))/i.exec(text)?.[1]
  const grantors = rows.filter(r => r.party_code === 'D' && r.party_name)
  if (names && grantors.length && !/trust|LLC|Inc\b/i.test(names)) {
    const words = names.toUpperCase().split(/[^A-Z]+/)
    if (grantors.every(r => r.party_name.toUpperCase().split(/[^A-Z]+/).filter(Boolean).every(w => words.includes(w))))
      fields.borrower_names = grantors.map(r => r.party_name)
  }
  if (/FHA Case|Modified for FHA|FHA Mortgage/i.test(text)) fields.mortgage_type = 'Fha'
  else if (/VA Case|Modified for VA|VA Guaranteed/i.test(text)) fields.mortgage_type = 'Va'
  else if (/USDA Rural Development/i.test(text)) fields.mortgage_type = 'UsdaRuralDevelopment'
  if (/PURCHASE MONEY MORTGAGE/i.test(text)) fields.loan_purpose = 'Purchase'
  if (/this Mortgage as a first lien on the Property/i.test(text)) fields.lien_priority = 'FirstLien'
  fields.condominium_rider = riderTicked(text, 'Condominium Rider')
  fields.pud_rider = riderTicked(text, 'Planned Unit Development Rider')
  if (riderTicked(text, 'Adjustable Rate Rider') === true) fields.interest_rate_type = 'Adjustable'
  if (riderTicked(text, 'Second Home Rider') === true) fields.occupancy = 'SecondHome'
  return fields
}

const config = { timeoutMs: 300000 }
async function handler({ input, readCapture, readCaptureBytes, ocr, writeJson, writeRelationship, reject }) {
  const rows = JSON.parse(await readCapture('mortgage'))
  if (!Array.isArray(rows) || !rows[0]) return reject('MISSING_MORTGAGE_INDEX')
  const doc = rows[0]
  const instrumentNumber = String(doc?.file_num ?? '').trim()
  const recordDate = String(doc?.rec_date).slice(0, 10)
  if (!/^\d{1,16}$/.test(instrumentNumber) || !Number.isSafeInteger(doc.doc_id) ||
      !['MTG','MTGCU','MTG ETC','MTGNT'].includes(doc.doc_type) || rows.length !== +doc._total_rows ||
      !/^\d{4}-\d\d-\d\d$/.test(recordDate) || !Number.isFinite(Date.parse(recordDate)) ||
      new Date(recordDate).toISOString().slice(0,10) !== recordDate ||
      rows.some(r => r?.doc_status !== 'V' || ['file_num','doc_id','doc_type','rec_date','book','page'].some(k => r[k] !== doc[k])) ||
      (input.captures.request_identifier && input.captures.request_identifier !== instrumentNumber))
    return reject('INCONSISTENT_MORTGAGE_INDEX')
  const bytes = readCaptureBytes('document')
  const pages = ocr(bytes, { engines: true, pages: 4 })
  if (!pages.length || pages.length > 4) return reject('INVALID_INSTRUMENT_PAGES')
  const engineNames = ['vision', 'livetext', 'tesseract']
  const stampChecks = engineNames
    .filter((e) => pages[0][e])
    .map((e) => inspectStamp(pages[0][e], doc, instrumentNumber, recordDate))
  if (stampChecks.includes('conflict') ||
      !stampChecks.includes('match') && !marginStamp(pages, doc, instrumentNumber, recordDate))
    return reject('STAMP_INDEX_MISMATCH')
  const presentEngines = engineNames.filter((e) => pages.some((p) => p[e]))
  for (const e of presentEngines) {
    const h = stampText(pages[0][e] || '')
    for (const m of h.matchAll(/\bBK\s*(\d+)\s+PGS?\s*(\d+)\s*[-–]\s*(\d+)\b/gi)) {
      if (+m[1] !== doc.book || +m[2] !== doc.page && !misread(m[2], String(doc.page))) continue
      const linePrefix = h.slice(h.lastIndexOf('\n', m.index) + 1, m.index)
      if (/\b(?:prior|reference|ref|mortgage|deed|recorded|in)\b/i.test(linePrefix)) continue
      if ([+m[2], doc.page].every((first) => Math.min(4, +m[3] - first + 1) !== pages.length))
        return reject('INCOMPLETE_INSTRUMENT')
    }
  }
  // Close up spaced digits, "3 3 8 0 1".
  const clean = (text) => text.replace(/[ \t\r\n]+/g, ' ')
    .replace(/(?<![^\s$])\d{1,3}[,.]?(?: (?:\d[,.]?|[,.])){3,}(?!\d)/g, (digits) => digits.replace(/ /g, ''))
  const readable = [pages.map((p) => p.vision || p.livetext || p.tesseract), ...presentEngines.map((e) => pages.map((p) => p[e]))]
    .map((texts) => texts.map((t) => t || '\x00').join(' '))
  const allTexts = readable.map(clean)
  const evidence = collateral(readable.map((t) => clean(t.replace(CAPTIONS, ' '))))
  if (!evidence) return reject('INVALID_COLLATERAL_ADDRESS')
  const { site, printed } = evidence
  // A lien on several parcels, or engines that read one differently, support no single parcel.
  const parcels = new Set(allTexts.flatMap(parcelNumbers))
  const parcel = parcels.size === 1 ? [...parcels][0] : ''
  if (allTexts.some((t) => NOT_PRINCIPAL.test(t.replace(/[\s-]+/g, ' ')))) return reject('MISSING_PRINCIPAL')
  // The Clerk prints the documentary tax, 35 cents (32 until July 1992) per $100 or part of
  // it, and the 0.2% intangible tax. They tell which reading of the principal is right.
  // The margin stamps print them without a label, so ask for both there.
  const paid = (label) => new Set(allTexts.flatMap((t) => [...t.matchAll(new RegExp(label + String.raw`(\d{1,3}(?:,\d{3})+|\d+)\.\s?(\d\d)(?!\d)`, 'gi'))]
    .map((m) => +m[1].replace(/,/g, '') * 100 + +m[2])));
  const documentary = paid(String.raw`\b(?:(?:M[TI]G D\w{2}|Documentary Tax)(?: Pd)?|Tax required by law in the amount of)[ .]*[$S]?[ ._]*`);
  const intangible = paid(String.raw`\bINTAN\w*(?: TAX)?(?: Pd)?[ .]*[$S]?[ ._]*`);
  const unlabelled = recordDate < '2000' ? paid(String.raw`(?<![\d,.])`) : new Set();
  const confirmed = (amount) => {
    const stamps = Math.ceil(amount / 100) * (recordDate < '1992-08' ? 32 : 35), tax = Math.round(amount / 5);
    return documentary.has(stamps) || intangible.has(tax) || unlabelled.has(stamps) && unlabelled.has(tax);
  };
  const readings = allTexts.map((t) => principals(t, confirmed))
  const amounts = [...new Set(readings.flatMap((r) => [...r]))]
  if (!amounts.length) return reject('MISSING_PRINCIPAL')
  const proven = amounts.filter(confirmed)
  if (readings.some((r) => r.size > 1) || (amounts.length > 1 && proven.length !== 1)) return reject('CONFLICTING_PRINCIPAL')
  // The margin stamps come with poor scans. Ask for the tax or a second engine.
  if (recordDate < '2000' && !proven.length && readings.slice(1).filter((r) => r.size).length < 2)
    return reject('UNCONFIRMED_PRINCIPAL')
  const [principal] = proven.length ? proven : amounts
  const fields = {}
  for (const alt of allTexts.map((t) => terms(t, rows))) {
    for (const [k, v] of Object.entries(alt)) {
      if (v == null || fields[k] === null) continue
      // Engines that read a term differently support neither reading.
      fields[k] = fields[k] === undefined || JSON.stringify(fields[k]) === JSON.stringify(v) ? v : null
    }
  }
  if (fields.note_date > recordDate) fields.note_date = null
  if (fields.end_date <= recordDate) fields.end_date = null
  fields.loan_amount = fields.note_amount = principal
  const loan = toLoan({ ...fields, property_address: printed, instrumentNumber, recordDate }, '12105')
  await writeJson('loan', loan);
  const deed = { deed_type: 'Mortgage', instrument_number: instrumentNumber };
  for (const field of ['book', 'page']) {
    const value = String(doc[field] ?? '').trim();
    if (value && rows.every(row => row[field] === doc[field])) deed[field] = value;
  }
  await writeJson('deed', deed);
  await writeRelationship({ type: 'loan_has_deed', name: 'rel_loan_deed', from: 'loan', to: 'deed' });
  // The parcel roll uses ZIP5. Keep the full collateral address on the loan.
  await writeJson('normalized_address', site);
  await writeRelationship({
    type: 'loan_has_address',
    name: 'rel_loan_address',
    from: 'loan',
    to: 'normalized_address',
  });
  if (parcel) {
    await writeJson('parcel', { parcel_identifier: parcel });
    await writeRelationship({
      type: 'parcel_has_loan',
      name: 'rel_parcel_loan',
      from: 'parcel',
      to: 'loan',
    });
  }
  for (const capture of input.captures.captures) {
    const request = 'source_http_request_' + capture.name;
    await writeJson(request, capture.request);
    await writeRelationship({
      type: 'loan_has_source_http_request',
      name: 'rel_loan_' + capture.name,
      from: 'loan',
      to: request,
    });
    await writeRelationship({
      type: 'source_http_request_has_source_document',
      name: 'rel_source_' + capture.name,
      from: request,
      to: input.capture_documents[capture.name],
    });
  }
  await writeRelationship({
    type: 'deed_has_source_http_request', name: 'rel_deed_index', from: 'deed', to: 'source_http_request_mortgage',
  });
}
export { config, handler };
