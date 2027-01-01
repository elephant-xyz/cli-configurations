// Mortgage form parsing adapted from the Osceola transform at cli-configurations 406be7e.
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
  const month = MONTHS.findIndex(name => name === word || name.slice(0, 3) === word);
  const year = Number(m[3]), day = Number(m[2]);
  if (month < 0 || year < 1900 || year > 2100 || day < 1 ||
      day > new Date(Date.UTC(year, month + 1, 0)).getUTCDate()) return null;
  return [year, String(month + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}
var deaccent = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '');
function namedBefore(flat, role) {
  const term = new RegExp(
    String.raw`\(([^()]{0,80}?)["“”']{1,2}` +
      role +
      String.raw`s?["“”']{0,2}(?:\s*(?:or|and)\s*["“”']{1,2}[A-Za-z]+s?["“”']{0,2})?\s*\)|,?\s*(?:herein(?:after)?\s+)?called\s+(?:the\s+)?["“”']?` +
      role +
      String.raw`\b`,
    'g',
  );
  for (const t of flat.matchAll(term)) {
    const prefix = t[1] ?? '';
    if (/\b(?:Bond|Owner|Borrower)\b/i.test(prefix)) continue;
    const window = flat.slice(Math.max(0, t.index - 320), t.index);
    const before = window.split(')').at(-1);
    if (
      /\bcollectively\b/i.test(prefix) &&
      (!/\bsingular or plural\b/i.test(prefix) || /undivided interest|\d\s*%/i.test(before))
    )
      continue;
    const whole = t.index <= 320 || before.length < window.length;
    const starts = [
      ...before.matchAll(
        // Word openers before "^", so a name at the very start is not read as "to NAME".
        /(?:\b(?:between|among|to|in favor of|for the benefit of|nominee for|by|and)\s+|(?<=\d)and\s+|(?<!\b[A-Z]|\b(?:Co|Inc|Corp|Ltd|St|Jr|Sr|Mr|Mrs|Ms|Dr|N\.A))\.\s+|[;:]\s+|^)(?=\S)/g,
      ),
    ]
      .filter((s) => s.index > 0 || s[0] !== '' || whole)
      .reverse();
    for (const s of starts) {
      if (
        /\band\s+$/.test(s[0]) &&
        !/(?:^|,|\d{5}|Borrower|Mortgagor|Grantor|Trustor|[;"”/])\s*$/.test(before.slice(0, s.index))
      )
        continue;
      const rest = before.slice(s.index + s[0].length);
      if (/["“”'](?:Owner|Borrower|Grantor|Mortgagor|Trustor)s?\b/i.test(rest)) break;
      const described =
        /,?\s+(?:an?|whose|its|which|organized|having|with|as|being|and its successors)\s/i.exec(rest);
      const name = (described ? rest.slice(0, described.index) : rest)
        .replace(/^[\s;:.,]*(?:the\s+)?/i, '')
        .replace(/^(?:Mortgagee|Beneficiary|Lender|Trustee)\b[\s,]*/i, '')
        .replace(/[\s,]+(?:and)?$/i, '');
      if (!/^[A-Z0-9]/.test(name) || name.length > 100) continue;
      if (
        /\b\d{5}(?:-\d{4})?$|\b(?:P\.?\s?O\.? Box|Street|St|Ave|Avenue|Road|Rd|Suite|Drive|Dr|Blvd|Lane|Way)\b/i.test(
          name,
        )
      )
        continue;
      if (/\b(?:Borrower|Mortgagor|Grantor|Trustor|address)\b/i.test(name)) break;
      return name;
    }
  }
  return null;
}
function tidyLender(value) {
  const name = value.split(/(?:\s+Lender\s+is\s+an?\b|\s+Lender'?s address|\.\s+Lender\b|,\s+an?\s|\s+as\s+lender\b|\s*\((?:herein\w*|the)?\s*["“”])/i)[0]
    .replace(/^[ .,;:]+|[ .,;:]+$/g, '');
  return /^[A-Za-z0-9][A-Za-z0-9 .,&'-]{3,99}$/.test(name) &&
    !/^(?:an? |the )|organized and existing|nominee|mortgage electronic registration|\bMERS\b/i.test(name) ? name : null;
}
// The first printed figure. OCR prints a zero of the cents as O, D or Q.
var MONEY = String.raw`(?:\$|U[.,]?\s*S[.,]*\s*\$?)\s*S?\s*(\d{1,4}(?:\s?[.,]\s?\d{3})+|\d{4,9}|\d{3}(?=\.\d\d\b))(?:\s?[.,/]\s?(\d{2}(?!\d)|[\dODQ]{2}\b|\d(?!\d)|[A-Z]\d\b))?(?!\d|\s?[.,]\s?\d{3})`;
function amountOf([printed, whole, decimals = '00'], indexed) {
  // "U.S. 5215,000.00" is a dollar sign that OCR read as a digit. In "U.S. 357,403.29"
  // that is only possible, so with 57403.29 indexed the figure says nothing.
  const unsigned = !printed.includes('$') && /^[358]/.test(whole);
  const misread = unsigned && /^\d{4}\s?[.,]/.test(whole);
  const dollars = Number(whole.replace(/\D/g, '').slice(misread ? 1 : 0));
  const cents = decimals.replace(/[ODQ]/gi, '0');
  // A figure with half-read cents is no principal, but it can contradict the indexed one.
  if (!/^\d\d$/.test(cents)) return indexed > 0 && dollars !== Math.trunc(indexed) ? dollars : null;
  const value = Number(dollars + '.' + cents);
  if (unsigned && endsLike(value, indexed)) return null;
  return value === indexed || (value >= 1e3 && !misread) ? value : null;
}
var endsLike = (value, indexed) => indexed > 0 && value !== indexed && String(value).endsWith(String(indexed));
// Clerk stamps and page breaks that interrupt a clause.
var STAMPS = /=== PAGE \d+ ===|^(?:Book\d+\/Page\d+\S{0,4}\s+)?CFN[^\s\d]?\s*\d+\S{0,4}(?:\s+(?:OFFICIAL RECORDS|[O0]|DOC_TYPE \w+|BK\s*\d+|PG\s*\d+|PAGE\s*\d+\s+[O0]F\s+\d+)\b)*/gim;
var NOT_PRINCIPAL = /\b(?:revolving (?:credit|line|loan)|open end(?:ed)? mortgage|reborrow|credit l(?:imit|ine)|line of credit|heloc|reverse mortgage)\b/i;
// The deed's own words for a revolving credit that it secures: its title, or the clause with the limit.
// A credit line that is only mentioned is not enough, and neither is a non-revolving one. A reverse mortgage is none.
var CREDIT_TITLE = /\b(?:HOME EQUITY LINE OF CREDIT (?:SHORT FORM )?MORTGAGE|MORTGAGE HOME EQUITY LINE OF CREDIT|MORTGAGE \((?:LINE OF CREDIT|Line of Credit)\)|REVOLVING CREDIT MORTGAGE|OPEN END MORTGAGE|FOR USE WITH SECURED REVOLVING CREDIT AGREEMENT)/;
var CREDIT_CLAUSE = /\b(?:up to a credit limit of|make advances to the borrower in a principal amount outstanding not to exceed|(?:mortgage|security instrument) secures (?:an open end,? revolving|a revolving (?:credit loan|line of credit)|the indebtedness including,? without limitation,? a revolving line of credit)|which is the credit limit under the revolving line of credit|agreement\W{1,3}means the home equity line of credit|line of credit\W{1,3}refers to this transaction)\b/i;
var REVERSE = /\b(?:reverse mortgage|home equity conversion)\b/i;
function isCreditLine(pages) {
  const plain = list => Object.values(textsOf(list)).map(t => deaccent(t).replace(STAMPS, ' ').replace(/[\s-]+/g, ' '));
  const texts = plain(pages);
  return !texts.some(t => REVERSE.test(t)) &&
    (plain(pages.slice(0, 1)).some(t => CREDIT_TITLE.test(t)) || texts.some(t => CREDIT_CLAUSE.test(t)));
}
// Both engines can misread the street in the property clause ("SAMPIE") and read it well where the deed repeats it.
function rereadStreet(site, texts) {
  const words = site.street_name.split(' ');
  const pattern = new RegExp(String.raw`(?<![\d-])${site.street_number}\s+(?:(?:N|S|E|W|NE|NW|SE|SW)\b\.?\s*)?(${words.map(w => String.raw`[A-Z\d]{${w.length}}`).join(String.raw`\s+`)})(?![A-Z\d])`, 'gi');
  return texts.some(text => [...deaccent(text).matchAll(pattern)].some(m => {
    const other = m[1].toUpperCase().replace(/\s+/g, ' ');
    const wrong = [...other].filter((c, i) => c !== site.street_name[i]).length;
    return wrong > 0 && wrong <= Math.min(2, other.length / 4);
  }));
}
// Credit line forms print "Sample Credit Union [a] corporation organized", and a long name can go on in the next line.
function creditLender(name, texts) {
  const lender = name.replace(/(?<=\bUnion) corporation$/i, '');
  for (const text of texts) {
    for (const after of deaccent(text).replace(/\s+/g, ' ').split(lender).slice(1)) {
      const rest = /^ ((?:[A-Z][\w.&'-]* ){1,3})\(["“”]Lender["“”]\)/.exec(after);
      if (rest) return lender + ' ' + rest[1].trim();
    }
  }
  return lender;
}
function extract(input, indexed, barred) {
  const text = deaccent(input);
  const flat = text.replace(/\s+/g, ' ');
  const mins = [];
  for (const m2 of flat.matchAll(/(?<![\d-])(\d[\d\- ]{16,26}\d)(?!\d)/g)) {
    const digits = m2[1].replace(/\D/g, '');
    if (digits.length !== 18 || !luhn(digits)) continue;
    const label = /MIN\b[^0-9]{0,30}$/.test(flat.slice(Math.max(0, m2.index - 40), m2.index));
    if (label) mins.push({ label, at: m2.index, digits });
  }
  mins.sort((x, y) => Number(y.label) - Number(x.label) || x.at - y.at);
  const mers_min = mins[0]?.digits ?? null;
  // Read the promise to pay. Fees, future advances and maximum liens are not the principal.
  const amounts = [];
  if (!barred) {
    const body = text.replace(STAMPS, ' ').replace(/\s+/g, ' ');
    const other = /\b(?:interest rate|maximum|fee|tax|escrow|penalty|insurance)\b/i;
    const commitment = /\b(?:principal (?:sum|amount) of|(?:promises? to |to )pay (?:the )?lende\w?|owes (?:the )?lende\w?|mortgagor in the sum of|original principal amount[: ])\b/gi;
    for (const match of body.matchAll(commitment)) {
      if (/\b(?:maximum|additional|up to)\s*$/i.test(body.slice(0, match.index))) continue;
      const clause = body.slice(match.index + match[0].length, match.index + 360);
      const principal = new RegExp('^[^$]{0,270}?' + MONEY, 'i').exec(clause);
      if (!principal || other.test(clause.slice(0, principal[0].length))) continue;
      // The cap of a down payment program and a yearly forgiven part are not the principal either.
      if (/\b(?:not to exceed|forgiven)\b/i.test(clause.slice(0, principal[0].length))) continue;
      const amount = amountOf(principal, indexed);
      if (amount) amounts.push(amount);
    }
    // Other forms state the note amount on the cover or in a recital, and OCR can
    // lose the opening words of the standard promise. Accept only the indexed figure,
    // and mark it 0 when its own words or another stated figure contradict it.
    if (!amounts.length && indexed > 0) {
      const values = [];
      for (const source of [String.raw`\bnote amount:\s*` + MONEY,
        String.raw`\bpromissory note\b[^$;]{0,200}?\b(?:in the|with a loan) amount of\s*` + MONEY,
        String.raw`\bpromissory note\b[^$;]{0,200}?\bin the principal amount(?! of)\b[^$;]{0,120}?` + MONEY,
        String.raw`\bpromises? to pay to the order of \w+ the sum of\b[^$;]{0,200}?` + MONEY,
        String.raw`\bin particular the sum of\b[^$;]{0,200}?` + MONEY + String.raw`\W{0,3}through the issuance of that certain\b`,
        String.raw`\bPrincipal Amount of the Note represents\s*(\d{4,6})(?:\.(\d\d))?(?=\s*\(\d)`,
        MONEY + String.raw`(?:\W{0,4}p?lus interest\W+(?:Each )?Borrower\b|\W{1,4}(?:[a-z]+\W+){0,4}?has promised to pay this debt\b)`]) {
        for (const stated of body.matchAll(new RegExp(source, 'gi'))) {
          const sentence = body.slice(Math.max(0, stated.index - 270), stated.index).split(/(?<!\bmax)\.\s/i).at(-1) + stated[0];
          const after = body.slice(stated.index + stated[0].length, stated.index + stated[0].length + 60).replace(/^\s*\)?\.\s.*/, '');
          const value = amountOf(stated, indexed);
          const other_debt = other.test(sentence) || /\b(?:max(?:imum)?|up to|balance|advances?)\b/i.test(sentence + after);
          values.push(value === indexed && other_debt ? 0 : value);
        }
      }
      if (values.some(v => v === 0 || v === indexed)) amounts.push(values.every(v => v === indexed) ? indexed : 0);
    }
  }
  const dated = flat.replace(
    /\b(\d{1,2})\s*(?:st|nd|rd|th)?\s+day\s+of\s+([A-Za-z]{3,10})\.?,?\s*(\d{4})/gi, '$2 $1, $3');
  const note = new RegExp(String.raw`\b(?:promissory )?note,?\s+dated\s+` + DATE, 'i').exec(dated);
  const maturity = new RegExp(String.raw`(?:pay(?:ment)?[^.]{0,110}later than|maturity date(?: is| of)?|matures on)\s+` + DATE, 'i').exec(dated);
  const note_date = note && parseDate(note[1]);
  const maturity_date = maturity && parseDate(maturity[1]);
  let lender = null;
  for (const l of text.matchAll(
    /(?:\([A-Z]\)\s*\W{0,2}(?:The\s+)?[LDBbl]?[eE]nder\W{0,3}\w?|Lender[»"”'’]\w?)\s*(?:is\b|Ys\b|1s\b|ls\b|[;:])\s*([^\n]+)/gi,
  )) {
    lender = tidyLender(l[1]);
    if (lender && !/^[Tt]he\s+[a-z]/.test(lender)) break;
    lender = null;
  }
  if (!lender) {
    const named = namedBefore(flat, 'Lender');
    if (named) lender = tidyLender(named);
  }
  const trustee = /\bTrustee["”]? is (.{3,100}?)(?:\. Trustee|, whose address|\. The term)/i.exec(flat);
  const term = /\b(?:loan term|term of (?:the|this) (?:loan|note))\s*(?:is|:|of)?\s*(\d+)\s+(months?|years?)\b/i.exec(flat);
  return {
    amounts, note_date, maturity_date, lender, mers_min,
    term_months: term ? Number(term[1]) * (/year/i.test(term[2]) ? 12 : 1) : null,
    trustee_name: trustee?.[1] || null,
    mortgage_type: /FHA Case (?:No|Number|#)|Modified for FHA/i.test(flat) ? 'Fha' :
      /VA Case (?:No|Number|#)|VA Guaranteed Loan/i.test(flat) ? 'Va' :
      /USDA Rural Development Loan/i.test(flat) ? 'UsdaRuralDevelopment' : null,
    loan_purpose: /\bPURCHASE MONEY MORTGAGE\b/i.test(flat) ? 'Purchase' : null,
    lien_priority: /\bthis (?:mortgage|security instrument) is a second lien\b/i.test(flat) ? 'SecondLien' :
      /\bthis (?:mortgage|security instrument) is a first lien\b/i.test(flat) ? 'FirstLien' : null,
    condominium_rider: riderTicked(flat, 'Condominium Rider') === true ? true : null,
    pud_rider: riderTicked(flat, 'Planned Unit Development Rider') === true ? true : null,
    interest_rate_type: riderTicked(flat, 'Adjustable Rate Rider') === true ? 'Adjustable' : null,
    occupancy: riderTicked(flat, 'Second Home Rider') === true ? 'SecondHome' : null,
  };
}
var CHECKED = /^[[(|]?[xX×☒☑✓✔Ⓧ*][\])|IlJ1]?$/;
var EMPTY = /^(?:\[\s*[\]J|]?|\[\]|\(\s*\)|[\]|IlJLCUD0Oo•·_—–☐□口▢-]|L\/|LJ|LI|_+)$/;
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
function toLoan(record2, fips) {
  return {
    borrower_count: record2.borrower_count ?? null,
    condominium_rider_indicator: record2.condominium_rider ?? null,
    end_date: record2.maturity_date,
    interest_rate_type: record2.interest_rate_type ?? null,
    lender_name: record2.lender ?? null,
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
    note_date: record2.note_date,
    note_rate_percent: null,
    occupancy: record2.occupancy ?? null,
    planned_unit_development_rider_indicator: record2.pud_rider ?? null,
    prepayment_penalty_indicator: record2.prepayment_penalty_indicator ?? null,
    property_address_as_written: record2.property_address ?? null,
    recording_date: /^\d{4}-\d{2}-\d{2}/.exec(record2.recordDate ?? '')?.[0] ?? null,
    trustee_name: record2.trustee_name ?? null,
  };
}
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
  BLV: 'Blvd',
  BIVD: 'Blvd',
  TERR: 'Ter',
  // OCR readings of PL and TRL.
  PI: 'Pl',
  PJ: 'Pl',
  TRI: 'Trl',
};
var suffixOf = (word) => {
  const w = word.replace(/\.$/, '').toUpperCase();
  const code = w.charAt(0) + w.slice(1).toLowerCase();
  return SUFFIX_WORDS[w] ?? (SUFFIX_CODES.has(code) ? code : null);
};
// Parse only situs/collateral fields. Keep directionals, units and ZIP+4 distinct.
function address(row) {
  if (typeof row.SitusStreet !== 'string' || typeof row.situsCity !== 'string') return null
  const street = row.SitusStreet?.trim().toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ') || ''
  const city = row.situsCity?.trim().toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ').replace(/^ST CLOUD$/, 'SAINT CLOUD')
  const zip = /^(3\d{4})(?:-?(\d{4}))?$/.exec(String(row.situsZip || '').trim())
  const parts = street.replace(/\s*#\s*/g, ' # ').trim().split(/\s+/)
  const number = parts.shift()
  if (!/^[1-9]\d*[A-Z]?$/.test(number) || !zip || !city || !/^(?!CITY$)[A-Z][A-Z '-]+$/.test(city) ||
      /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|TBD|NONE|NULL|UNADDRESSED)\b/.test(street + ' ' + city)) {
    return null
  }
  const dirs = { NORTH:'N', SOUTH:'S', EAST:'E', WEST:'W', NORTHEAST:'NE', NORTHWEST:'NW', SOUTHEAST:'SE', SOUTHWEST:'SW' }
  const dir = s => /^(?:N|S|E|W|NE|NW|SE|SW)$/.test(s) ? s : dirs[s]
  let unit = null
  const marker = parts.findIndex(s => /^(?:APT|APARTMENT|UNIT|STE|SUITE|#|LOT|BLDG|NO)$/.test(s))
  if (marker >= 0) {
    const tail = parts.splice(marker)
    tail.shift()
    if (tail[0] === '#') tail.shift()
    if (tail.length !== 1 || !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(tail[0])) return null
    unit = tail[0]
  } else if (parts.length > 2 && suffixOf(parts.at(-2)) && !dir(parts.at(-1)) &&
             /^(?:[A-Z]|[A-Z]?\d+[A-Z]?(?:-\w+)?)$/.test(parts.at(-1))) {
    unit = parts.pop()
  }
  const post = parts.length > 2 && dir(parts.at(-1)) ? dir(parts.pop()) : null
  const suffix = parts.length > 1 ? suffixOf(parts.at(-1)) : null
  if (suffix) parts.pop()
  const pre = parts.length > 1 && dir(parts[0]) ? dir(parts.shift()) : null
  const name = parts.join(' ')
  if (!/[A-Z]/.test(name) || !/^[A-Z0-9 '-]+$/.test(name) || parts.some(s => /^(?:N|S|E|W|NE|NW|SE|SW)$/.test(s)) ||
      /^(?:NA|N A|NO ADDRESS|NOT ASSIGNED|VACANT|UNNAMED)$/.test(name) ||
      (!suffix && parts.length > 1 && suffixOf(parts.at(-2)) && !/^(?:HWY|HIGHWAY|ROUTE|RTE|ROAD|RD)$/.test(parts.at(-2)))) {
    return null
  }
  return {
    street_number: number, street_name: name,
    street_pre_directional_text: pre, street_post_directional_text: post,
    street_suffix_type: suffix, unit_identifier: unit, route_number: null,
    city_name: city, postal_code: zip[1], plus_four_postal_code: zip[2] || null,
    county_name: 'Osceola', state_code: 'FL', country_code: 'US',
  }
}
function textsOf(pages) {
  const texts = {};
  for (const engine of ['vision', 'livetext']) {
    if (!pages.length || pages.some((p) => typeof p[engine] !== 'string')) continue;
    texts[engine] = pages
      .map(
        (p, i) =>
          `=== PAGE ${i + 1} ===
` + p[engine],
      )
      .join('\n');
  }
  return texts;
}
// Keep identity extraction on the original opening pages. Read through the
// signature and rider pages for clauses that can amend standard covenants.
// Join Clerk metadata to the actual stamped image before using its collateral.
function verifyDocument(captures, doc, pages) {
  const id = ' ' + doc.id;
  const instrument = String(doc.file_num).trim();
  const recorded = String(doc.rec_date).slice(0, 10);
  if (!/^\d+$/.test(String(doc.id)) || !/^\d+$/.test(instrument) || !/^MTG[123]?$/.test(doc.type) ||
      !Number.isSafeInteger(doc.doc_pages) || doc.doc_pages < 1 ||
      [doc.void_flag, doc.confid_flag, doc.no_img_on_web, doc.pv_no_img, doc.no_img_pv]
        .some(flag => /^(1|y|true)$/i.test(String(flag).trim())) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(recorded) || !Number.isFinite(Date.parse(recorded)) || new Date(recorded).toISOString().slice(0, 10) !== recorded ||
      (captures.request_identifier && captures.request_identifier !== instrument)) {
    return 'INVALID_MORTGAGE_INDEX';
  }
  for (const [name, path] of [['index-record', 'document'], ['document', 'pdf']]) {
    const matches = captures.captures.filter(c => c.name === name);
    const req = matches[0]?.request;
    if (matches.length !== 1 || req?.method !== 'POST' ||
        req.url !== 'https://officialrecords.osceolaclerk.org/BrowserView/api/' + path ||
        req.json?.ID !== id || (path === 'pdf' &&
          (req.json.StartPage !== ' 1' || req.json.Pages !== ' ' + Math.min(4, doc.doc_pages)))) {
      return 'MISMATCHED_CLERK_REQUEST';
    }
  }
  const [year, month, day] = recorded.split('-');
  const stamps = Object.values(textsOf([pages[0]]));
  const date = month + '/' + day + '/' + year;
  const own = (cfn, book, page, count) => [cfn, book, page, count].join() ===
    [instrument, doc.book, doc.page, doc.doc_pages].join();
  if (!stamps.some(text => {
    // A re-recorded mortgage carries its earlier stamp too. Pair each identity with its date.
    const dates = [...text.matchAll(/Recorded in Osceola County[^\n]*?(\d{2}\/\d{2}\/\d{4})/gi)].map(m => m[1]);
    if ([...text.matchAll(/\bCFN[^\s\d]?\s*(\d+)\s+BK\s*(\d+)\s+PG\s*(\d+)\s+PAGE\s*1\s+OF\s+(\d+)\b/gi)]
      .some((m, i) => own(m[1], m[2], m[3], m[4]) && dates[i] === date)) return true;
    // Recordings at the counter print the CFN, "Bk b Pgs p-q" and "DATE: d h:m:s", then a
    // "Book b/Page p CFN#n Page 1 of c" footer. Take the date that follows this CFN.
    const counter = new RegExp(String.raw`\b${instrument}\b(?:(?!\bDATE\b|\bPage\b|\b\d{10}\b)[\s\S]){0,250}(?<!PRINT\w*\s*)\bDATE\s*:\s*(\S+)\s+\d{1,2}:\d{2}:\d{2}`, 'i').exec(text);
    const footer = [...text.matchAll(/\bBook\s?(\d+)\/Page\s?(\d+)\S{0,4}\s+CFN[^\s\d]?\s?(\d+)\S{0,4}\s+Page 1 of (\d+)\b/gi)]
      .some(m => own(m[3], m[1], m[2], m[4]));
    if (!footer) return false;
    if (counter?.[1] === date) return true;
    // That footer also stands under a "Recorded in" line, under "OSCEOLA COUNTY, DATE d", and under a
    // counter stamp whose own CFN is misread. The Clerk's date must be printed, and no other one.
    const clerk = [...text.matchAll(/(?:Recorded in Osceola County[^\n]*?|\bOSCEOLA COUNTY,?\s*DATE\s*:?\s*|(?<!PRINT\w*\s*)\bDATE\s*:\s*)(\d{2}\/\d{2}\/\d{4})\s+\d{1,2}:\d{2}:\d{2}/gi)].map(m => m[1]);
    return clerk.length > 0 && clerk.every(d => d === date);
  })) return 'INVALID_RECORDING_STAMP';
  for (const page of pages.slice(1)) {
    const refs = Object.values(textsOf([page])).flatMap(text =>
      [...text.matchAll(/\bCFN[^\s\d]?\s*(\d+)\S{0,4}\s+(?:OFFICIAL RECORDS|Page \d+ of)\b/gi)].map(m => m[1]));
    if (refs.length && !refs.includes(instrument)) return 'UNRELATED_CLERK_PAGE';
  }
}

// Mailing cities of county parcels. OCR splits them ("KISSIM MEE") or drops the
// comma before them, so match on letters alone.
var CITIES = ['KISSIMMEE', 'SAINT CLOUD', 'ST CLOUD', 'DAVENPORT', 'CELEBRATION', 'KENANSVILLE',
  'INTERCESSION CITY', 'HARMONY', 'POINCIANA', 'REUNION'];
var CITY_END = new RegExp(String.raw`^(.*?)[\s,.]+(` +
  CITIES.map(c => [...c.replace(' ', '')].join(String.raw`[\s.]*`)).join('|') + ')$', 'i');
var ZIPS = /^(?:347(?:39|4[1-7]|5[89]|69|7[1-3])|338(?:48|9[67])|34972)/;
var SITUS = String.raw`[\s:;,.]*(\d[^:;]{5,155}?(?:\s:\s*)?\b(?:[FP]\w{0,2}or\w?da|FL)\b[\s,.:]*(?:Osceola\s*)?3\d{4}(?:-?\d{4})?)\b`;
// A form names the property once in its own clause. Read the looser wordings
// only when that clause is absent.
var SITUS_CLAUSES = [
  [
    String.raw`\b(?:wh\Sch\s+(?:curr\w{3,6}\s+)?[hbn]as the (?:a\w{2,4}[eo]ss o[f'’]|property address of)|State of Florida:\s*Address\s*:|commonly known and having an address of|(?:APN|parcel number):\s*\S+\s+which has the street address of|County, Florida\.\s*which has an address of|subject matter of this Mortgage has the following address(?:\(es\))?|property address\s*[:#]|(?:mortgaged property.{0,400}?|address is )commonly known as)` + SITUS,
    String.raw`(?:^|\n)\s*(\d[^\n:;]{5,130}?\b(?:Florida|FL\.?)\s+3\d{4}(?:-?\d{4})?)\s*\[Property Address\]`,
  ],
  [
    String.raw`\b(?:commonly known(?: and addressed)? as|a\/?k\/?a|(?:property|premises|improvements thereof)["”)]*(?: owned by the Mortgagor)?(?: is)? located(?: in [a-z]+(?: county)?\.?)? at|Osceola, State of Florida at|by this reference, with a physical location of|(?:planned unit development|condominium unit)[a-z()]{0,5}\s*:(?!\W*\d+\w?\W+(?:\w+\W+){0,3}?\d+ [A-Z]))` + SITUS,
    String.raw`\baddress(?: is)?` + SITUS + String.raw`(?=\W{1,3}this address is the property address)`,
  ],
].map(tier => tier.map(source => new RegExp(source, 'gi')));
function situs(printed) {
  const tail = /\W+(?:[FP]\w{0,2}or\w?da|FL)[\s,.:]*(?:Osceola\s*)?(3\d{4}(?:-?\d{4})?)$/i.exec(printed);
  if (!tail) return null;
  const left = printed.slice(0, tail.index).replace(/^(\d+)([NSEW])\.\s/i, '$1 $2 ').replace(/[›»•„]/g, ',').replace(/\s+/g, ' ').trim()
    .replace(/ IN(?=\s*,)/gi, ' LN').replace(/(?: [IL|])?[, _.]*$/i, '').replace(/[, ]+Osc\w{2}la(?: County)?$/i, '');
  // Several properties, or a stray number before the house number.
  if (/\b(?:and|&)\s*\d|^\d+(?: \d{4,} |\w?\s*,\s*\d)/i.test(left)) return null;
  const known = CITY_END.exec(left);
  // "WEST KISSIMMEE" is another city name. ", UNIT 5 KISSIMMEE" is not.
  if (known && !/,[^,\d]*[A-Z][^,\d]*$/i.test(known[1]) &&
      !/\b(?:NORTH|SOUTH|EAST|WEST) $/i.test(left.slice(0, -known[2].length))) {
    const letters = s => s.replace(/[^A-Z]/gi, '').toUpperCase();
    return address({ SitusStreet: known[1].replace(/,/g, ' '),
      situsCity: CITIES.find(c => letters(c) === letters(known[2])), situsZip: tail[1] });
  }
  let at = left.lastIndexOf(',');
  if (at < 0) {
    const words = left.split(' ');
    const end = words.findLastIndex((w, j) => j >= 2 && suffixOf(w) &&
      !(w.toUpperCase() === 'ST' && /^CLOUD$/i.test(words[j+1])));
    if (end < 2) return null;
    let split = end + 1;
    if (/^(?:N|S|E|W|NE|NW|SE|SW)$/i.test(words[split])) split++;
    if (/^(?:UNIT|APT|STE|SUITE|#|LOT|BLDG)$/i.test(words[split])) split += 2;
    else if (/^#?\d+[A-Z]?$/i.test(words[split])) split++;
    at = words.slice(0, split).join(' ').length;
  }
  return address({ SitusStreet: left.slice(0, at).replace(/,/g, ' '), situsCity: left.slice(at + 1), situsZip: tail[1] });
}
function collateral(pages) {
  const parcels = new Set();
  const tiers = SITUS_CLAUSES.map(() => new Map());
  for (const text of Object.values(textsOf(pages))) {
    // A state at the end of a page can be followed by the ZIP on the next.
    // Only bridge a stamped footer when that ZIP has the property label.
    const flat = text.replace(/(\b(?:FL|Florida))\s*\n[\s\S]{0,350}?\bCFN[^\s\d]?\s*\d+[^\n]*\n\s*=== PAGE \d+ ===\s*(?=3\d{4}(?:-\d{4})?\s*,?\s*\W{0,4}Property Address)/gi, '$1 ')
      // The credit union form ends its page after the street and prints the city on the next.
      .replace(/(\bhas the address of\s+\d[^\n([]{4,80}?)[\s._]*(?:[([][^\n]*)?\n(?:(?!=== PAGE)[\s\S]){0,700}=== PAGE \d+ ===\s*(?=[A-Z][A-Za-z. ]{3,25}[\s_,.]*Florida\s+3\d{4}(?:-?\d{4})?[\s_]*\(?herein\W{1,4}Property Address)/g, '$1 ')
      .replace(STAMPS, ' ')
      // Form captions under the blanks, however the OCR closed the brackets.
      .replace(/[[({|¡]\s*(?:S[tu]\w{0,2}e\w{1,2}|[CI]\w{1,2}y|Municipality|County|State|Address|Zip(?:\s*C\w{2,4})?)(?:l\b)?\s*[\])}|]*|\b(?:City|Zip Code)\s*[\])}!]/gi, ' ')
      .replace(/\s+/g, ' ');
    const parcel = /\b(?:A\.?P\.?N\.?(?:\s*\/\s*Tax ID)?|PIN|(?:Tax\s*)?Parcel(?:\s*(?:ID|Identification))?|Property ID|Folio|Tax ID)(?:\s*(?:No\.?|Number))?\s*[#:. ]*R?(\d{2}-?\d{2}-?\d{2}-?[A-Z0-9]{4}-?[A-Z0-9]{4}-?[A-Z0-9]{4})\b/gi;
    for (const match of flat.matchAll(parcel)) {
      const id = match[1].replace(/-/g, '').toUpperCase();
      if (!/^0+$/.test(id)) parcels.add(id);
    }
    for (const [tier, patterns] of SITUS_CLAUSES.entries()) {
      for (const [i, pattern] of patterns.entries()) {
        for (const match of (!tier && i ? text : flat).matchAll(pattern)) {
          const printed = match[1];
          // The address of a party, not of the property.
          if (/^which/i.test(match[0]) && /\b(?:lender|mortgagee|nominee|beneficiary|bank|corporation|company|association|LLC|Inc)\b(?:(?!property|jurisdiction)[^;:]){0,100}$/i
            .test(flat.slice(Math.max(0, match.index - 120), match.index))) continue;
          // One engine can misread the address the other read well. Skip a
          // reading that is not a valid address when another reading is valid.
          const site = situs(printed);
          if (!site) continue;
          tiers[tier].set(JSON.stringify(site), { site, printed });
        }
      }
    }
  }
  const read = [...tiers.find(t => t.size)?.values() ?? []];
  // "SAMPLE 100P" is "SAMPLE LOOP" with its street type misread.
  let sites = read.filter(({ site: a }) => a.street_suffix_type || !read.some(({ site: b }) =>
    b.street_suffix_type && a.street_name.replace(/ \S+$/, '') === b.street_name && ['street_number', 'unit_identifier',
      'street_pre_directional_text', 'street_post_directional_text'].every(key => a[key] === b[key])));
  // Readings must agree on the street and unit, apart from word spacing. A county
  // ZIP or mailing city then settles a misread ZIP or city, unless they favor different readings.
  const same = pick => new Set(sites.map(({ site }) => JSON.stringify(pick(site)).replace(/ /g, ''))).size === 1;
  // "SAMPLECT" and "100S SAMPLE" lack a space that the other reading has. Keep the one that has it.
  const parts = a => [a.street_number, a.street_pre_directional_text, a.street_name, a.street_suffix_type,
    a.street_post_directional_text, a.unit_identifier].filter(Boolean);
  const most = Math.max(...sites.map(({ site }) => parts(site).length));
  if (new Set(sites.map(({ site }) => parts(site).join('').replace(/ /g, '').toUpperCase())).size === 1) {
    sites = sites.filter(({ site }) => parts(site).length === most);
  }
  if (!same(({ city_name, postal_code, plus_four_postal_code, ...street }) => street)) return null;
  for (const good of [site => ZIPS.test(site.postal_code), site => CITIES.includes(site.city_name)]) {
    if (read.some(({ site }) => good(site))) sites = sites.filter(({ site }) => good(site));
  }
  // One clause can print the ZIP+4 and another only the ZIP.
  if (same(({ plus_four_postal_code, ...site }) => site) && sites.some(({ site }) => site.plus_four_postal_code)) {
    sites = sites.filter(({ site }) => site.plus_four_postal_code);
  }
  if (!same(site => site)) return null;
  // Readings that disagree on the parcel, or a lien on several, support no single parcel.
  return { ...sites[0], parcel_id: parcels.size === 1 ? [...parcels][0] : undefined };
}
// Some commercial forms define the secured note after the collateral clauses.
// Limit rate matching to the initial rate, excluding margins, adjustments and caps.
function securedNote(pages, loan) {
  for (const text of Object.values(textsOf(pages))) {
    const flat = text.replace(/=== PAGE \d+ ===/g, ' ').replace(/\s+/g, ' ');
    const note = /The Secured Note payable by Borrower to the order of Lender\b/i.exec(flat);
    if (!note) continue;
    const clause = flat.slice(note.index, note.index + 1400);
    const maturity = new RegExp(String.raw`\bwhich matures on\s+` + DATE, 'i').exec(clause);
    const date = maturity && parseDate(maturity[1]);
    if (date && date > loan.recording_date && !loan.end_date) {
      loan.end_date = date;
    }
    if (/\bVariable Interest Rate\b/i.test(clause)) {
      loan.interest_rate_type = 'Adjustable';
      const rate = /\((\d{1,2}(?:\.\d{1,3})?)\s*%\)\s*\(["“]?Initial Interest Rate\b/i.exec(clause);
      if (rate) loan.note_rate_percent = Number(rate[1]);
    }
  }
}

// The appraiser and Clerk index surname first. Avoid splitting unmarked
// compound surnames, trusts, or joint names into speculative individuals.
function indexedParty(value) {
  const name = value.trim().replace(/\s+/g, ' ')
  if (/\b(?:LLC|INC|CORPORATION|CORP|LTD|LLP|LP|BANK|ASSOCIATION)\.?$/i.test(name)) {
    return ['company', { name, sunbiz_document_number: null }]
  }
  if (/\b(?:TRUST|TRUSTEE|ESTATE|ET AL|AND|COMPANY|PARTNERS|HOLDINGS|INVESTMENTS)\b/i.test(name)) return null
  const parts = name.toUpperCase().split(' ')
  const suffix = { JR: 'Jr.', SR: 'Sr.', II: 'II', III: 'III', IV: 'IV' }[parts.at(-1)]
  if (suffix) parts.pop()
  if (parts.length < 2 || parts.length > 3 || !parts.every(p => /^[A-Z]+$/.test(p))) return null
  const [last, first, middle] = parts.map(p => p[0] + p.slice(1).toLowerCase())
  return ['person', {
    first_name: first, last_name: last, middle_name: middle || null, suffix_name: suffix || null,
    prefix_name: null, birth_date: null, veteran_status: null, us_citizenship_status: null,
  }]
}

// Osceola Clerk document and image captures.
var config = { timeoutMs: 3e5 };
function parseCapture(text) {
  try {
    return JSON.parse(text)
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

async function handler({ input, readCapture, readCaptureBytes, ocr, writeJson, writeRelationship, reject }) {
  const doc = parseCapture(await readCapture('index-record'));
  if (!doc || !Number.isSafeInteger(doc.doc_pages) || doc.doc_pages < 1 ||
      [doc.direct_parties, doc.reverse_parties].some(list => Array.isArray(list) && list.some(p => typeof p !== 'string'))) {
    return reject('INVALID_MORTGAGE_INDEX');
  }
  const instrumentNumber = String(doc.file_num ?? '').trim();
  const recordDate = String(doc.rec_date).slice(0, 10);
  const pages = ocr(readCaptureBytes('document'), { engines: true, pages: 4 });
  const texts = pages.map(p => p.tesseract ? { vision: p.tesseract } : p);
  if (!texts.length || texts.length !== Math.min(4, doc.doc_pages)) return reject('INCOMPLETE_MORTGAGE_PDF');
  const issue = verifyDocument(input.captures, doc, texts);
  if (issue) return reject(issue);
  const opening = texts.slice(0, 4);
  const evidence = collateral(texts);
  if (!evidence) return reject('MISSING_OR_AMBIGUOUS_COLLATERAL');
  const { site, printed, parcel_id } = evidence;
  const indexed = Number(doc.consid_1);
  const spoken = Object.values(textsOf(opening));
  const creditLine = isCreditLine(opening);
  // Refuse a credit line whose address is misread: a city outside the list that one reading lacks, or a street spelled two ways.
  if (creditLine && (rereadStreet(site, spoken) || (!CITIES.includes(site.city_name) &&
      !spoken.every(text => deaccent(text).toUpperCase().replace(/\s+/g, ' ').includes(site.city_name))))) {
    return reject('MISSING_OR_AMBIGUOUS_COLLATERAL');
  }
  const barred = creditLine || spoken.some(text => NOT_PRINCIPAL.test(deaccent(text).replace(STAMPS, ' ').replace(/[\s-]+/g, ' ')));
  const readings = spoken.map(text => extract(text, indexed, barred));
  const fields = {};
  for (const key of Object.keys(readings[0])) {
    const values = new Set(readings.map(r => r[key]).filter(v => v != null));
    if (key !== 'amounts' && values.size === 1) fields[key] = [...values][0];
  }
  if (!fields.note_date || fields.note_date > recordDate) fields.note_date = null;
  if (!fields.maturity_date || fields.maturity_date <= recordDate) fields.maturity_date = null;
  if (creditLine && fields.lender) fields.lender = creditLender(fields.lender, spoken);
  const principals = new Set(readings.flatMap(r => r.amounts));
  // A credit line has a limit and no principal. Its amounts stay empty: the limit, which the Clerk may index, is never written instead.
  if (!principals.size && !creditLine) return reject('MISSING_PRINCIPAL');
  // When the engines differ, the Clerk's amount tells which one misread it. One
  // reading with two amounts is a conflict in the instrument itself.
  const principal = creditLine ? null : principals.has(indexed) ? indexed : [...principals][0];
  // "$1,215,000.00" in one reading outweighs an indexed 215000.
  const longer = [...principals].some(v => endsLike(v, indexed));
  if (!creditLine && (principals.has(0) || longer || (indexed > 0 && principal !== indexed) || (principals.size > 1 && !(indexed > 0)) ||
      readings.some(r => new Set(r.amounts).size > 1))) {
    return reject('CONFLICTING_PRINCIPAL');
  }
  fields.loan_amount = principal;
  fields.note_amount = principal;
  // Count only when every indexed mortgagor appears in the borrower definition.
  if (doc.direct_label === 'MORTGAGOR' && Array.isArray(doc.direct_parties) && doc.direct_parties.length) {
    const names = new Set(doc.direct_parties.map(s => s.trim().toUpperCase()));
    const defined = spoken.some(text => {
      const clause = /\(A\)\s*\W*Borrower\W+is\s+(.{2,250}?)\s*(?:currently resid|Borrower is|\(B\))/i
        .exec(text.replace(/\s+/g, ' '))?.[1];
      if (!clause) return false;
      const tokens = clause.toUpperCase().match(/[A-Z]+/g) || [];
      return [...names].every(name => {
        const parts = name.split(/\s+/);
        return parts.length >= 2 && parts.every(p => tokens.includes(p));
      }) && clause.split(/\band\b/i).length === names.size;
    });
    if (defined) fields.borrower_count = names.size;
  }
  const loan = toLoan({ ...fields, property_address: printed, instrumentNumber, recordDate }, '12097');
  securedNote(texts, loan);
  const riders = Object.values(textsOf(texts.slice(4))).join(' ').replace(/\s+/g, ' ');
  if (/\bthis (?:planned unit development|PUD) rider\b/i.test(riders)) {
    loan.planned_unit_development_rider_indicator = true;
  }
  if (/\bthis condominium rider\b/i.test(riders)) loan.condominium_rider_indicator = true;
  if (/\bthis adjustable rate rider\b/i.test(riders)) loan.interest_rate_type = 'Adjustable';
  if (/\bthis second home rider\b/i.test(riders)) loan.occupancy = 'SecondHome';
  if (/\bthis prepayment (?:penalty|fee) rider\b/i.test(riders)) loan.prepayment_penalty_indicator = true;
  // Exclude the nominee. A sole indexed mortgagee must also be named in
  // the instrument as mortgagee before using it as the missing lender.
  const mortgagees = doc.indir_label === 'MORTGAGEE' && Array.isArray(doc.reverse_parties)
    ? doc.reverse_parties.map((v) => v.trim()).filter((v) => v && !/^(?:MERS\b|MORTGAGE ELECTRONIC REGISTRATION SYSTEMS\b)/i.test(v))
    : [];
  if (!loan.lender_name && mortgagees.length === 1) {
    const key = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const lender = key(mortgagees[0]);
    if (lender && spoken.some((s) => key(s).includes(lender + 'ASMORTGAGEE'))) {
      loan.lender_name = mortgagees[0];
    }
  }
  await writeJson('loan', loan);
  const deed = { deed_type: 'Mortgage', instrument_number: instrumentNumber };
  for (const field of ['book', 'page']) {
    const value = String(doc[field] ?? '').trim();
    if (/^\d+$/.test(value) && Number(value) > 0) deed[field] = value;
  }
  await writeJson('deed', deed);
  await writeRelationship({ type: 'loan_has_deed', name: 'rel_deed', from: 'loan', to: 'deed' });
  const parties = doc.direct_label === 'MORTGAGOR' && Array.isArray(doc.direct_parties)
    ? doc.direct_parties.map(indexedParty).filter(Boolean)
    : [];
  const mortgagorCount = parties.length;
  if (loan.lender_name && /\b(?:LLC|INC|CORPORATION|CORP|LTD|BANK|ASSOCIATION|CREDIT UNION)\.?$/i.test(loan.lender_name)) {
    parties.push(['company', { name: loan.lender_name, sunbiz_document_number: null }]);
  }
  const entities = [];
  for (const [index, [type, data]] of parties.entries()) {
    const from = type + '_' + (index + 1);
    await writeJson(from, data);
    await writeRelationship({ type: type + '_has_loan', name: 'rel_' + from, from, to: 'loan' });
    entities.push({ type, from, indexed: index < mortgagorCount });
  }
  await writeJson('normalized_address', site);
  await writeRelationship({
    type: 'loan_has_address',
    name: 'loan_has_address',
    from: 'loan',
    to: 'normalized_address',
  });
  const strap = parcel_id;
  if (strap) {
    await writeJson('parcel', { parcel_identifier: strap });
    await writeRelationship({
      type: 'parcel_has_loan',
      name: 'parcel_has_loan',
      from: 'parcel',
      to: 'loan',
    });
  }
  for (const capture of input.captures.captures) {
    if (!['index-record', 'document'].includes(capture.name)) continue;
    const index = capture.name === 'index-record';
    const to = index ? 'source_http_request_index' : 'source_http_request_pdf';
    await writeJson(to, capture.request);
    const refs = index ? [['deed', 'deed']] : [['normalized_address', 'normalized_address']];
    for (const party of entities) {
      if (party.indexed === index) refs.push([party.type, party.from]);
    }
    if (!index && strap) refs.push(['parcel', 'parcel']);
    for (const [type, from] of [['loan', 'loan'], ...refs]) {
      await writeRelationship({ type: type + '_has_source_http_request', name: 'rel_' + from + '_' + to, from, to });
    }
    if (input.capture_documents) {
      await writeRelationship({
        type: 'source_http_request_has_source_document', name: 'rel_document_' + to,
        from: to, to: input.capture_documents[capture.name],
      });
    }
  }
}
export { config, handler };
