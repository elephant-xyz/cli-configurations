// Forsyth Clerk security deeds. A fact comes only from the few clauses named here, which speak of this
// deed's own note, property and parcel. Anything else is left out, and `validate` alone decides
// whether a record is complete enough. The reading of the deed is the same as in DeKalb, GA.

const plain = (v) => String(v ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
const text = (v) => plain(v).trim().replace(/\s+/g, ' ')
const upper = (v) => text(v).toUpperCase()
// A fact needs two readings that agree, by two engines or at two places of the deed, and none that
// differs. One engine alone also reads handwriting, and reads it wrong.
const same = (values) => (new Set(values).size === 1 ? values[0] : null)
const only = (values) => (values.length > 1 ? same(values) : null)
const matches = (readings, re) => readings.flatMap((t) => [...t.matchAll(re)].map((m) => m.slice(1).findLast(Boolean)))
// At most one letter or digit misread, missing or added.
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
const SUFFIXES = {
  ALLEY: 'Aly', AVENUE: 'Ave', BEND: 'Bnd', BOULEVARD: 'Blvd', CIRCLE: 'Cir', COMMONS: 'Cmns', COURT: 'Ct',
  COVE: 'Cv', CREEK: 'Crk', CREST: 'Crst', CROSSING: 'Xing', DRIVE: 'Dr', GLEN: 'Gln', GREEN: 'Grn', GROVE: 'Grv',
  HIGHWAY: 'Hwy', HILL: 'Hl', HOLLOW: 'Holw', KNOLL: 'Knl', LANDING: 'Lndg', LANE: 'Ln', LOOP: 'Loop', MANOR: 'Mnr',
  PARKWAY: 'Pkwy', PASS: 'Pass', PATH: 'Path', PLACE: 'Pl', POINT: 'Pt', POINTE: 'Pt', RIDGE: 'Rdg',
  ROAD: 'Rd', ROW: 'Row', RUN: 'Run', SQUARE: 'Sq', STREET: 'St', TERRACE: 'Ter', TRACE: 'Trce', TRAIL: 'Trl', VIEW: 'Vw',
  VISTA: 'Vis', WALK: 'Walk', WAY: 'Way', WY: 'Way',
  IN: 'Ln', PI: 'Pl', P1: 'Pl', BIVD: 'Blvd', // OCR reads "Ln", "Pl" and "Blvd" so. No street ends in IN or PI.
}
const CODES = new Set(Object.values(SUFFIXES))
const suffixOf = (word) => {
  const code = word.charAt(0) + word.slice(1).toLowerCase()
  return SUFFIXES[word] ?? (CODES.has(code) ? code : null)
}

// Mailing cities of county parcels. OCR drops the comma before them.
const CITIES = ['CUMMING', 'ALPHARETTA', 'SUWANEE', 'GAINESVILLE', 'DAWSONVILLE', 'BALL GROUND', 'DULUTH', 'JOHNS CREEK',
  'MILTON', 'CANTON', 'BUFORD', 'FLOWERY BRANCH', 'SUGAR HILL']
const CITY_END = new RegExp('^(.*?)[\\s,.]+(' + CITIES.join('|').replace(/ /g, '\\s*') + ')$', 'i')
// The clauses that state the property's own address. "Has the address of" may follow a party as well, so the
// deed must then call it ("Property Address"), or go on with "to have and to hold".
const ADDRESS = '[\\s:;,.]*(\\d[^:;$]{5,150}?)\\bG(?:eorgia|\\.?A)(?![A-Za-z])[\\s,._]*(3[01]\\d{3})(?:(?:\\s?-\\s?)(\\d{4}))?(?!\\d)'
const NAMED = new RegExp(
  '\\b(?:which )?(?:cur\\w{3,5}ly )?has the address of' + ADDRESS +
    '(?=([^\\w.;]{0,4}\\(\\W{0,2}(?:herein |the )?\\W{0,2}Prop\\w{2,4}(?:\\W{1,3}Addres| Rocket Mortgage, LLC)|[^.\\d]{0,45}?\\bTO HAVE AND TO HOLD\\b)?)',
  'gi',
)
const FIXED = new RegExp('\\b(?:Property Address\\s?:|The property is located in Forsyth County at|following described Property located at|Real Property or its address is commonly known as)' + ADDRESS, 'gi')
// Printed captions such as [Street] [City] stand between or after the parts.
const CAPTIONS = /(?:[[({|]\s*(?:S\w{4,5}|C\w{1,3}y|County|State|Z[il1]p(?: C\w{2,4})?)\s*[\])}|]+|\[(?:Ste\w{2,4}|City)\b!?)/gi
function site(printed, zip, plus) {
  const left = text(printed).replace(/[›»•„→]/g, ',').replace(/\bT[Rr][1Ii](?=,| |$)/, 'Trl').replace(/[, ]*\bFORSYTH(?: COUNTY)?[ ,.]*$/i, '').replace(/[, _.:(]*$/, '')
  const known = CITY_END.exec(left)
  if (!known) return null
  const [marked, unit] = upper(known[1]).replace(/\./g, '').split(/[\s,]+(?:APT|APARTMENT|UNIT|STE|SUITE|#)[\s#]*(?=[A-Z0-9-]+$)/)
  const parts = marked.replace(/[\s,]+$/, '').split(' ')
  const number = parts.shift()
  const post = parts.length > 2 && DIRECTIONS[parts.at(-1)] && suffixOf(parts.at(-2)) ? DIRECTIONS[parts.pop()] : null
  const suffix = parts.length > 1 ? suffixOf(parts.at(-1)) : null
  if (suffix) parts.pop()
  const pre = parts.length > 1 && DIRECTIONS[parts[0]] ? DIRECTIONS[parts.shift()] : null
  const name = parts.join(' ')
  if (
    !/^[1-9]\d*[A-Z]?$/.test(number) ||
    !/^(?=.*[A-Z]{2})[A-Z0-9][A-Z0-9 '-]*$/.test(name) ||
    // "5975 A PARKWAY NORTH BLVD": the letter may belong to the number.
    /^[A-D] [A-Z]{2}/.test(name) ||
    // "FLAT5HOALS" is a misread word, "10TH" is not.
    parts.some((w) => /\d/.test(w) && /[A-Z]/.test(w) && !/^\d+(?:ST|ND|RD|TH|[NSEW])$/.test(w)) ||
    // Another address, or a line of the page printed across the clause.
    / (?:STREET|AVE|AVENUE|BLVD|CIR|CIRCLE|CT|COURT|DR|DRIVE|LN|LANE|PL|PLACE|RD|ROAD|TER|TRL|TRAIL|WAY) [A-Z]/.test(name + ' ') && !suffix ||
    /\b(?:UNKNOWN|UNASSIGNED|NOT ASSIGNED|TBD|REDACTED|PO BOX|NO ADDRESS|VACANT|MULTIPLE|LOT|TRACT|PARCEL)\b/.test(name) ||
    (!suffix && !/^(?:GA |GEORGIA )?(?:HWY|HIGHWAY) \d+$/.test(name) && parts.length > 3)
  )
    return null
  return {
    written: known[1].replace(/[, ]*$/, '').replace(/ In$/, ' Ln').replace(/ IN$/, ' LN').replace(/ P[I1]$/, ' Pl') + ', ' + known[2] + ', Georgia ' + zip,
    site: {
      street_number: number,
      street_name: name,
      street_suffix_type: suffix,
      street_pre_directional_text: pre,
      street_post_directional_text: post,
      unit_identifier: unit ?? null,
      route_number: null,
      city_name: CITIES.find((c) => c.replace(/ /g, '') === upper(known[2]).replace(/ /g, '')),
      state_code: 'GA',
      country_code: 'US',
      postal_code: zip,
      plus_four_postal_code: plus ?? null,
      county_name: 'Forsyth',
    },
  }
}
function situs(readings) {
  const found = [], unread = [], loose = []
  for (const reading of readings) {
    const t = text(reading.replace(CAPTIONS, ' '))
    for (const m of [...t.matchAll(NAMED), ...t.matchAll(FIXED)]) {
      const s = site(...m.slice(1, 4))
      const trusted = m.length < 5 || m[4]
      if (s) (trusted ? found : loose).push(s)
      else if (trusted) unread.push(m)
    }
  }
  const plus = new Set(found.map((f) => f.site.plus_four_postal_code).filter(Boolean))
  for (const f of found) f.site.plus_four_postal_code = plus.size === 1 ? [...plus][0] : null
  if (!same(found.map((f) => JSON.stringify(f.site)))) return null
  // One engine may misread the name after the clause. Its address must agree nevertheless.
  const own = found[0].site
  if (loose.some(({ site: s }) => (s.postal_code === own.postal_code || s.street_number === own.street_number) &&
    ['street_number', 'street_name', 'street_suffix_type', 'unit_identifier', 'city_name', 'postal_code'].some((k) => s[k] !== own[k]))) return null
  // A clause that cannot be read in full must still name the same house and ZIP code.
  if (!unread.every((m) => upper(m[1]).split(/[ ,]/)[0] === own.street_number && m[2] === own.postal_code)) return null
  // The Clerk also records deeds of land that lies elsewhere. Any other county named by either reading speaks against ours.
  const ours = readings.map((t) => t.replace(/ ?\[[^\]:]{0,50}\]/g, '').replace(/\bFOR ?[A-Z]{1,2} ?TH\b/gi, 'Forsyth')) // "[Type of Recording Jurisdiction]", "For sy th"
  const counties = [
    /\b(?:in|of|at) (?:the )?([A-Z]{3,}?) ?County\b(?!\W{0,3}of\b)/gi,
    /\b([A-Z]{3,}?) ?County\b,? (?:State of )?Georgia\b/gi,
    /\bCounty of\W{1,3}([A-Z]{3,})/gi,
  ].flatMap((re) => matches(ours, re)).map(upper).filter((v) => !/^(?:THE|ANY|AND|ALL|OUR|ITS|ONE|SAID|THIS|SUCH|EACH|THAT|WHICH|OTHER|EVERY|ANOTHER|SAME|DEED|GEORGIA)$/.test(v))
  if (counties.some((v) => !oneOff(v, 'FORSYTH'))) delete own.county_name
  return { site: own, written: found[0].written + (plus.size === 1 ? '-' + [...plus][0] : '') }
}

const MONTHS = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')
const DATE = '((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]* ?\\d{1,2}(?:st|nd|rd|th)?[.,]? ?\\d{4}|\\d\\d?/\\d\\d?/\\d{4})\\b'
function date(raw) {
  const digits = raw.match(/\d+/g)
  if (digits.length < 2) return null // "December 142026"
  const year = digits.at(-1)
  const month = raw.includes('/') ? digits[0] : String(MONTHS.indexOf(upper(raw).slice(0, 3)) + 1)
  const iso = [year, month.padStart(2, '0'), digits.at(-2).padStart(2, '0')].join('-')
  return Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso) ? iso : null
}
const dates = (readings, lead) => matches(readings, new RegExp(lead + DATE, 'gi')).map(date)

// OCR puts spaces inside a figure, "$750, 000. 00". A figure must not go on after the match.
const DIGITS = '(\\d{1,3}(?:\\s?[,.;]\\s?\\d{3}){1,3}|\\d{4,8})(?:\\s?[.:,]\\s?(\\d\\d))?(?![\\d]|\\s?[,.]\\s?\\d|[ODQSIL]\\b)'
// The sentence that states what this deed's own note owes, in the forms that the deeds use.
const LEAD = '(?:\\bNote to pay Lender|\\bstates that Borrower owes Lender|\\bBorrower (?:owes Lender|is indebted to Lender in) ?the principal sum of|\\bUNDER THE NOTE IN THE ORIGINAL PRINCIPAL AMOUNT OF|' +
  '\\bevidenced by a certain promissory note in the principal sum of|\\bcommercial loan transaction \\(\\W{0,2}the \\W{0,2}Loan\\W{0,3}\\) in the principal sum of)'
const OWED = new RegExp(
  LEAD +
    '([^$:;]{0,300}?)(?:\\(?U\\.?S\\.{0,2}|\\(|(?<=AMOUNT OF ))[\\s$S*_•]*' + DIGITS +
    '[^\\w;]{0,5}(?:plus interest|(?:This debt |which |indebtedness |as |is ){0,3}evidenced by Borrower.s note|WHICH HAS THE MATURITY DATE OF|executed by Borrower|together with interest thereon)',
  'gi',
)
const COVER = new RegExp('\\b(maximum )?(?:loan|mortgage) amount(?: \\(or [^)$]{0,120}\\))?\\s?:[\\s$_]*' + DIGITS, 'gi')
// A limit is not an amount lent. It counts when either reading speaks of one, anywhere or around the figure.
const CREDIT_LINE = /\b(?:lines?\W{0,3}of\W{0,3}credit|credit\W{0,3}(?:line|limit|agreement)|maximum\W{0,3}principal|open.{0,3}end|revolving)\b/i
const LIMIT_WORD = '\\b(?:up\\W{0,3}to|(?:not?|never)\\W{0,3}(?:to\\W{0,3})?(?:exceed(?:ing)?|in\\W{0,3}excess|more\\W{0,3}than)|maximum|limited\\W{0,3}to)\\b'
// "Late charges not to exceed 5%" and "the maximum lawful rate" are no limits of the principal.
const NO_CHARGE = '(?:(?!\\b(?:rates?|interest|charges?|fees?|percent|payments?)\\b|[%;]).)'
const LIMIT_AFTER = new RegExp(
  '\\bmaximum\\W+(?:\\w+\\W+){0,3}?(?:principal|amount|sum|balance|credit|loan|indebtedness)\\b(?:\\W+\\w+){0,8}?\\W+(?:advanced|drawn|borrowed|outstanding)\\b|' +
    '\\b(?:may|can)\\b(?:\\W+\\w+){0,6}?\\W+(?:advanced|drawn|borrowed)\\b|' +
    '\\b(?:maximum|up\\W{0,3}to)\\W+(?:(?:the|an?|of|aggregate|total|available|full|original|amount|sum)\\W+){0,4}(?:principal|credit|indebtedness|advances?)\\b',
  'i',
)
const UNITS = 'ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN'.split(' ')
const TENS = 'ZERO TEN TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY'.split(' ')
const WORDS = [...new Set([...UNITS, ...TENS, 'HUNDRED', 'THOUSAND', 'MILLION', 'AND'])].sort((a, b) => b.length - a.length)
const SPELLED = new RegExp('^(?:' + WORDS.join('|') + ')+$')
// OCR joins words, "SIXTHOUSAND", and reads specks as marks between them.
function spelled(raw) {
  const letters = upper(raw).replace(/[^A-Z]/g, '')
  if (!SPELLED.test(letters)) return null
  let amount = 0, part = 0
  for (const word of letters.match(new RegExp(WORDS.join('|'), 'g'))) {
    if (UNITS.includes(word)) part += UNITS.indexOf(word)
    else if (TENS.includes(word)) part += TENS.indexOf(word) * 10
    else if (word === 'HUNDRED') part *= 100
    else if (word !== 'AND') {
      amount += part * (word === 'THOUSAND' ? 1000 : 1000000)
      part = 0
    }
  }
  return amount + part
}
const spell = (n) => {
  if (n < 20) return n ? UNITS[n] : ''
  if (n < 100) return TENS[Math.floor(n / 10)] + spell(n % 10)
  const [scale, word] = n >= 1000000 ? [1000000, 'MILLION'] : n >= 1000 ? [1000, 'THOUSAND'] : [100, 'HUNDRED']
  return spell(Math.floor(n / scale)) + word + spell(n % scale)
}
// One misread letter, "THIKTY", does not turn a written number into another one.
const near = (raw, amount) => oneOff(upper(raw).replace(/\bAND\b/g, '').replace(/[^A-Z]/g, ''), spell(amount))
// The figure needs a second statement: its own words, the loan amount on the cover, or the other engine. None may differ.
function principal(readings) {
  if (readings.some((t) => CREDIT_LINE.test(t))) return null
  const figure = (m) => Number(m[2].replace(/\D/g, '') + '.' + (m[3] ?? '00'))
  const owed = readings.flatMap((t) => [...t.matchAll(OWED)])
  const cover = readings.flatMap((t) => [...t.matchAll(COVER)])
  const amount = same([...owed, ...cover].map(figure))
  if (!owed.length || !amount || owed.length + cover.length < 2 && !owed[0][1].trim() || cover.some((m) => m[1])) return null
  const whole = Math.floor(amount)
  const said = owed.map((m) => m[1].replace(/\W*(?:DOLLARS|\bLawful money.*)\W*$/i, ''))
  const CENTS = /\W*(?:AND|&)?\W*(NO|[\dO]\d?)(?: ?\/ ?[\dOQ]+(?:THS?)?| CENTS)\W*$/i
  const words = said.map((v) => v.replace(CENTS, '').replace(/\W*DOLLARS$/i, '')).map((raw) => (near(raw, whole) ? whole : spelled(raw))).filter(Boolean)
  // What stands around the figure or after the clause's first words speaks against it, also where a reading misses the rest.
  const figure_ = String(whole).replace(/\B(?=(\d{3})+$)/g, '\\D{0,3}')
  const limited = new RegExp(LIMIT_WORD + NO_CHARGE + '{0,200}?' + figure_ + '|' + LEAD + NO_CHARGE + '{0,60}?' + LIMIT_WORD, 'i')
  const around = readings.flatMap((t) => [
    ...[...t.matchAll(new RegExp(figure_, 'g'))].map((m) => t.slice(Math.max(0, m.index - 250), m.index + 250)),
    ...[...t.matchAll(new RegExp(LEAD + '.{0,400}', 'gi'))].map((m) => m[0]),
  ])
  const cents = [...said.map((v) => CENTS.exec(v)?.[1]).filter(Boolean), ...matches(around, /(?<![\dO])(NO|[\dO]{2})(?: ?\/ ?[1IL][0OQ]{2}| CENTS)/gi)]
    .map((v) => Number(upper(v).replace('NO', '0').replace(/O/g, '0')))
  if (around.some((t) => LIMIT_AFTER.test(t) || limited.test(t)) || cents.some((c) => c !== Math.round((amount - whole) * 100))) return null
  return words.every((w) => w === whole) && (words.length || owed.length + cover.length > 1) ? amount : null
}

// One borrower, "FIRST M LAST", that the deed itself calls a man, a woman or an
// individual. Anything else, such as a partnership, stays without a person.
function person(readings) {
  const name = only(
    matches(
      readings,
      /\([AB]\) ["'*]*Borrower["'*]*\s*is ([A-Z' -]{3,80}?),? (?:AN? )?(?:(?:SINGLE|UNMARRIED|MARRIED|DIVORCED|WIDOWED) ?(?:MAN|WOMAN|PERSON|INDIVIDUAL)|WIDOW(?:ER)?|INDIVIDUAL)(?:,? currently residing at (?:(?! AND |MARRIED|SINGLE)[^.]){1,110})?[.,]* ?Borrower is the grantor/gi,
    ).map(upper),
  )
  const names = name?.split(' ') ?? []
  if (names.length < 2 || names.length > 3 || names.at(-1).length < 2 || /\b(LLC|INC|LP|LTD|PARTNERSHIP|PARTNERS|FAMILY|ESTATE|AND|OR|TRUST|ET AL|AKA|JR|SR|I{2,3}|IV|CORP|COMPANY|TRUSTEE|AS)\b/.test(name))
    return null
  const title = (s) => s.toLowerCase().replace(/(^|[ '-])([a-z])/g, (v) => v.toUpperCase())
  return {
    first_name: title(names[0]),
    last_name: title(names.at(-1)),
    middle_name: names[2] ? title(names[1]) : null,
    birth_date: null,
    suffix_name: null,
    prefix_name: null,
    us_citizenship_status: null,
    veteran_status: null,
  }
}
function minNumber(readings) {
  const valid = matches(readings, /\bMIN[: #]+([0-9-]{18,20})(?!\d)/gi)
    .map((v) => v.replace(/-/g, ''))
    .filter((min) => {
      const check = [...min].reverse().reduce((sum, n, i) => {
        const v = Number(n) * (i % 2 ? 2 : 1)
        return sum + (v > 9 ? v - 9 : v)
      }, 0)
      return min.length === 18 && check % 10 === 0
    })
  return same(valid) // The check digit confirms a single reading.
}
// OCR reads LLC as LIC. "Inc. dba ..." may be missing at one place.
function lender(readings) {
  const names = matches(readings, /\bLender\w?\W{1,4}is ((?!an? )[^"]{2,110}?[.,•* ]*)(?:Lender ?is ?an?|organized and existing)/gi).map((v) => upper(v).replace(/[ ,•*]+$/, '').replace(/\.(\.*)$/, (_, more) => more && '.').replace(/\bLIC\b/, 'LLC').replace(/\. COM\b/, '.COM'))
  const key = (v) => v.replace(/\W/g, '')
  const longest = names.reduce((a, b) => (key(b).length > key(a).length ? b : a), '')
  return names.length > 1 && names.every((v) => key(longest).startsWith(key(v))) ? longest : null
}
// The number directly after its own label, unless a second one follows. "177-000-407" is the Clerk's "177   407".
const PARCEL = /(?:\bPARCEL(?: ID| IDENTIFICATION)?(?: NUMBER| NO| INFORMATION(?: \(IF APPLICABLE\))?)?(?:\(S\))?|\bTAX ID|\bA\.?P\.?N\.?|\bPIN|\btax identification number is)[\s.:#_]*([A-Z]\d\d|\d{3})[ -]*(?:000[ -]*)?(\d{3})(?![\d-]|\s?(?:[;,&/]|and)\s?[A-Z]?\d{2,3}[ -]*\d{3}\b)/gi
const parcel = (readings) => only(readings.flatMap((t) => [...t.matchAll(PARCEL)].map((m) => upper(m[1]) + '   ' + m[2])))

// The earliest title phrase decides, on page one or else, after a cover sheet, on page two. Without any it is
// a loan, as the Clerk listed it. "Security Deed Recording/Recorded" labels a line or a cover sheet.
const DEED = '(?:SECURITY DEED|DEED TO SECURE DEBT|SECURITY INSTRUMENT)'
const CHANGE = '(?:RENEWAL|EXTENSION|MODIFICATION)(?:(?:,? (?:AND|&)|,) (?:RENEWAL|EXTENSION|MODIFICATION))*'
const EARLIER = '(?:' + CHANGE + '|ASSIGNMENT|TRANSFER|AMENDMENT|RELEASE|CANCELLATION|SATISFACTION|SUBORDINATION|SUPPLEMENT)'
const TITLE = new RegExp(
  '\\b(?:((?<!\\bFOR )' + EARLIER + " (?:(?:OF|TO) (?:(?!RENTS|LEASES)[A-Z&'’]+ ){0,6}?" + DEED + "|OF (?:[A-Z&'’]+ ){0,4}?LIENS?)|" + DEED + ' (?:MODIFICATION|AMENDMENT)|(?:' + CHANGE +
    '|SUBORDINATION) AGREEMENT|(?:SUBSTITUTION|APPOINTMENT) OF (?:THE |A )?(?:SUBSTITUTE |SUCCESSOR )?TRUSTEE)' +
    '|((?:WARRANTY|QUIT ?CLAIM|GIFT|EXECUTOR.?S|ADMINISTRATOR.?S|TRUSTEE.?S|FORECLOSURE) DEED)|' + DEED + '(?! REC[O0]RD(?:ING|ED)\\b))\\b',
  'i',
)
function title(pages, engine) {
  const [found, change, other] = pages.slice(0, 2).map((p) => TITLE.exec(text(p[engine]))).find(Boolean) ?? []
  return found && (change ? 'change' : other ? 'other' : 'loan')
}

// After a cover sheet that says "Security Deed", a printed title of a change still counts, not the running text of a deed.
const CHANGE_TITLE =
  /\b(?:(?:LOAN )?MODIFICATION AGREEMENT|(?:MODIFICATION|AMENDMENT|ASSIGNMENT|CANCELLATION|SATISFACTION|RELEASE|SUBORDINATION|EXTENSION) (?:OF|TO) (?:THE |A )?(?:SECURITY DEED|DEED TO SECURE DEBT|SECURITY INSTRUMENT))\b|^.{0,300}\b(?:ASSIGNMENT\b(?! OF (?:THE )?(?:RENTS|LEASES))|(?:Loan )?Modification Agreement|(?:Modification|Amendment|Assignment|Cancellation|Satisfaction|Release|Subordination|Extension) (?:of|to) (?:the |a )?(?:Security Deed|Deed to Secure Debt|Security Instrument))\b/
const RENEWS = /\b(?:in (?:\w+ )?|(?:is|are|being|given|made) (?:\w+ ){0,4}?)(?:renewal|extension|modification|consolidation)s?\b(?! of credit)|\b(?:renews|extends|modifies|amends|rearranges|consolidates|to (?:renew|rearrange|consolidate)|(?:given|made|executed) to (?:\w+ ){0,3}?(?:extend|modify|amend))\b/i

// The first book and page on page one is the Clerk's stamp, unless words that lead to another deed stand before it.
const STAMP = /\b(?:BK\s*)?(\d{5})\s*P[GA]\s*(\d+)\s*-\s*(\d+)/i
const REFERENCE = /\b(?:refi\w*|refer\w*|cross|see|re|book|deed|debt|instrument|modif\w*|amend\w*|assign\w*|correct\w*|releas\w*|cancel\w*|recorded|re-?record\w*)(?:\W+(?:of|in|at|to|by|the|from|reference))*\W*$/i
const oneDigitOff = (a, b) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length < 2
// One engine may misread a digit, the other may not.
const confirmed = (read, listed) => read.includes(listed) && read.every((v) => oneDigitOff(v, listed))

export async function handler(ctx) {
  const { input, readCaptureBytes, ocr, writeJson, writeRelationship, reject, skip } = ctx
  const docs = input?.captures?.captures
  if (!Array.isArray(docs)) return ctx.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!docs.length) return reject('MISSING_CAPTURE')
  const { name, request } = docs[0] ?? {}
  const ref = /^sd-(\d+)-(\d+)-(\d+)-(\d{4})(\d\d)(\d\d)$/.exec(name)
  if (
    docs.length !== 1 ||
    !ref ||
    +ref[3] < 1 ||
    request?.url !== 'https://resolution.forsythco.com/External/HTML5Viewer/wscottfilexfer.asmx/RetrieveCachedPDF'
  )
    return reject('INVALID_CAPTURE_METADATA')
  const [, book, page, count, year, month, day] = ref
  const recording_date = [year, month, day].join('-')
  const pages = ocr(readCaptureBytes(name), { engines: true, pages: Math.min(4, +count) })
  if (pages.length !== Math.min(4, +count)) return reject('PDF_PAGE_COUNT_MISMATCH')
  const readings = ['vision', 'livetext', 'tesseract']
    .filter((engine) => pages.some((p) => text(p[engine])))
    .map((engine) => text(pages.map((p) => p[engine]).join(' ')).replace(/[“”]/g, '"').replace(/[*_]{2,}/g, ' ').replace(/\s+/g, ' '))

  // The Clerk hides some deeds by law and shows a notice in place of the page.
  if (readings.some((t) => /INFORMATION RESTRICTED IN COMPLIANCE/i.test(t))) return reject('RESTRICTED_BY_CLERK')

  // The Clerk's stamp ties the scan to the listed book, page, length and day.
  const fronts = Object.values(pages[0]).map(text).filter(Boolean)
  const stamps = fronts.map((t) => STAMP.exec(t)).filter(Boolean)
  const days = fronts.map((t) => /\bRecorded:\s*(?:\$[0-9.,]+ )?(\d{1,2}\/\d{1,2}\/\d{4})\b/i.exec(t)?.[1]).filter(Boolean).map(date)
  if (
    !confirmed(stamps.map((m) => m.slice(1, 4).map(Number).join('/')), [+book, +page, +page + +count - 1].join('/')) ||
    stamps.some((m) => REFERENCE.test(m.input.slice(0, m.index))) ||
    (days.length && !confirmed(days.map(String), recording_date))
  )
    return reject('RECORDING_STAMP_MISMATCH')

  // The Clerk files changes of earlier deeds under the same kind.
  const kinds = ['vision', 'livetext', 'tesseract'].map((engine) => title(pages, engine)).filter(Boolean)
  if (kinds.includes('change') || pages.some((p) => Object.values(p).some((t) => CHANGE_TITLE.test(text(t)))))
    return skip('NOT_A_NEW_LOAN')
  if (kinds.includes('other')) return reject('NOT_A_MORTGAGE')
  const property = situs(readings)
  // "This Note is given in renewal and extension of Borrower's note dated ..." states the earlier note's terms.
  const owing = readings.some((t) => RENEWS.test(t)) ? [] : readings
  const amount = principal(owing)
  // The same date must stand once more: read by the other engine, or on the cover or the deed itself.
  const twice = (value) => (value && dates(owing, '').filter((d) => d === value).length > 1 ? value : null)
  const noted = twice(same([
    ...dates(owing, '\\bpromissory note (?:signed by (?:each )?Borrower (?:and )?)?dated\\.? '),
    ...dates(owing, '\\bBorrower.s note dated '),
  ]))
  const due = twice(same([
    ...dates(owing, '\\bin full (?:not|no) later than '),
    ...dates(owing, '\\bmaturity date(?: for such debt)?\\s?:? ?(?:OF )?'),
  ]))
  const parcel_identifier = parcel(readings)
  const borrower = person(readings)
  const link = (type, from, to) => writeRelationship({ name: 'rel_' + from + '_' + to, type, from, to })
  await writeJson('source_http_request', request)
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents[name])
  async function emit(type, value) {
    await writeJson(type, value)
    await link(type + '_has_source_http_request', type, 'source_http_request')
  }
  const box = (rider) => (new RegExp('\\bXX ' + rider + ' Rider', 'i').test(readings[0]) ? true : null)
  await emit('deed', { book, page, deed_type: 'Security Deed' })
  await emit('loan', {
    loan_identifier: '13117:' + book + '/' + page,
    loan_amount: amount,
    note_amount: amount,
    note_date: noted <= recording_date ? noted : null,
    recording_date,
    // A loan that ends in the year it began is a misread year.
    end_date: due?.slice(0, 4) > year ? due : null,
    lender_name: lender(readings),
    borrower_count: borrower ? 1 : null,
    property_address_as_written: property?.written ?? null,
    mers_mortgage_identification_number: minNumber(readings),
    planned_unit_development_rider_indicator: box('Planned Unit Development'),
    condominium_rider_indicator: box('Condominium'),
    loan_closing_date: null,
    interest_rate_type: null,
    lien_priority_type: null,
    loan_purpose_type: null,
    loan_term_months: null,
    mortgage_type: null,
    note_rate_percent: null,
    prepayment_penalty_indicator: null,
    trustee_name: null,
    occupancy: null,
  })
  await link('loan_has_deed', 'loan', 'deed')
  if (property) {
    await emit('normalized_address', property.site)
    await link('loan_has_address', 'loan', 'normalized_address')
  }
  if (parcel_identifier) {
    await emit('parcel', { parcel_identifier })
    await link('parcel_has_loan', 'parcel', 'loan')
  }
  if (borrower) {
    await emit('person', borrower)
    await link('person_has_loan', 'person', 'loan')
  }
}
