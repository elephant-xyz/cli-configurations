// DeKalb Clerk security deeds. A fact comes only from the few clauses named here, which speak of this
// deed's own note, property and parcel. Anything else is left out, and `validate` alone decides
// whether a record is complete enough.
const text = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (v) => text(v).toUpperCase()
// A fact needs two readings that agree, by two engines or at two places of the deed, and none that
// differs. One engine alone also reads handwriting, and reads it wrong.
const same = (values) => (new Set(values).size === 1 ? values[0] : null)
const only = (values) => (values.length > 1 ? same(values) : null)
const matches = (readings, re) => readings.flatMap((t) => [...t.matchAll(re)].map((m) => text(m.slice(1).findLast(Boolean))))

const DIRECTIONS = {
  N: 'N', S: 'S', E: 'E', W: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W',
  NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW',
}
const CODES_OF_DIRECTION = new Set(Object.values(DIRECTIONS))
const SUFFIXES = {
  ALLEY: 'Aly', AVENUE: 'Ave', BEND: 'Bnd', BOULEVARD: 'Blvd', CIRCLE: 'Cir', COMMON: 'Cmn', COMMONS: 'Cmns', COURT: 'Ct',
  COVE: 'Cv', CREEK: 'Crk', CRESCENT: 'Cres', CREST: 'Crst', CROSSING: 'Xing', DRIVE: 'Dr', EXPRESSWAY: 'Expy', FREEWAY: 'Fwy', GLEN: 'Gln', GREEN: 'Grn',
  GROVE: 'Grv', HIGHWAY: 'Hwy', HILL: 'Hl', HOLLOW: 'Holw', KNOLL: 'Knl', KNOLLS: 'Knls', LANDING: 'Lndg', LANE: 'Ln',
  LOOP: 'Loop', MANOR: 'Mnr', MOUNTAIN: 'Mtn', PARKWAY: 'Pkwy', PASS: 'Pass', PATH: 'Path', PLACE: 'Pl', PLAZA: 'Plz', POINT: 'Pt', POINTE: 'Pt',
  RIDGE: 'Rdg', ROAD: 'Rd', ROW: 'Row', RUN: 'Run', SQUARE: 'Sq', STREET: 'St', TERRACE: 'Ter', TRACE: 'Trce',
  TRAIL: 'Trl', VIEW: 'Vw', VISTA: 'Vis', WALK: 'Walk', WAY: 'Way', WY: 'Way',
  PI: 'Pl', P1: 'Pl', // OCR reads "Pl" so. No street ends in PI.
}
const CODES = new Set(Object.values(SUFFIXES))
const suffixOf = (word) => {
  const code = word.charAt(0) + word.slice(1).toLowerCase()
  return SUFFIXES[word] ?? (CODES.has(code) ? code : null)
}
// Mailing cities of county parcels. Forms and OCR drop the comma before them.
const CITIES = ['ATLANTA', 'DECATUR', 'STONE MOUNTAIN', 'LITHONIA', 'TUCKER', 'CHAMBLEE', 'DORAVILLE', 'DUNWOODY', 'BROOKHAVEN',
  'CLARKSTON', 'AVONDALE ESTATES', 'SCOTTDALE', 'PINE LAKE', 'ELLENWOOD', 'CONLEY', 'STONECREST', 'REDAN', 'NORCROSS',
  'SNELLVILLE', 'SANDY SPRINGS', 'NORTH DECATUR', 'NORTH DRUID HILLS', 'DRUID HILLS', 'BELVEDERE PARK', 'PANTHERSVILLE', 'GRESHAM PARK']
const CITY_END = new RegExp('^(.*?)[\\s,.]+(' + CITIES.join('|').replace(/ /g, '\\s*') + ')$', 'i')
// The clauses that state the property's own address. A footer cuts through the definition in some deeds of one lender.
const ADDRESS = '[\\s:;,.]*(\\d[^:;$]{5,150}?)\\b(G(?:eorgia|\\.?A))\\b[\\s,.]*(3[01]\\d{3})(?:(?:\\s?-\\s?)(\\d{4}))?(?!\\d)'
const CLAUSE = new RegExp(
  '\\bwhich (?:currently )?has the address of' + ADDRESS + '(?=[^\\w.;]{0,4}\\(\\W{0,2}(?:herein |the )?\\W{0,2}Property(?:\\W{0,3}Addres|\\W{0,2}\\)| Rocket Mortgage, LLC))|' +
    '\\b(?:Property Address\\s?:|The property is located in DeKalb County at|improved land located at|Real Property or its address is commonly known as)' + ADDRESS,
  'gi',
)
// Printed captions such as [Street] [City] stand between or after the parts.
const CAPTIONS = /[[({|]\s*(?:S\w{4,5}|C\w{1,3}y|County|State|Z[il1]p(?: C\w{2,4})?)\s*[\])}|]+/gi
function site(printed, state, zip, plus) {
  // Typewriter letters: "Windmi11" is "Windmill".
  const line = text(printed).replace(/\b[A-Z][a-z]+1+[a-z]*\b/g, (w) => w.replace(/1/g, 'l'))
  const known = CITY_END.exec(line.replace(/,(?= [NS][EW],)/i, '').replace(/[›»•„]/g, ',').replace(/[, .:(]*$/, ''))
  if (!known) return null
  const [marked, unit] = upper(known[1]).replace(/\./g, '').split(/[\s,]+(?:APT|APARTMENT|UNIT|STE|SUITE|#)[\s#]*(?=[A-Z0-9-]+$)/)
  const parts = marked.replace(/[\s,]+$/, '').split(' ')
  const number = parts.shift()
  const post = parts.length > 2 && DIRECTIONS[parts.at(-1)] && suffixOf(parts.at(-2)) ? DIRECTIONS[parts.pop()] : null
  const suffix = parts.length > 1 ? suffixOf(parts.at(-1)) : null
  if (suffix) parts.pop()
  // "NORTH SAMPLE RD" keeps its first word in the name, as in the records published before.
  const pre = parts.length > 1 && CODES_OF_DIRECTION.has(parts[0]) ? parts.shift() : null
  const name = parts.join(' ')
  if (
    !/^[1-9]\d*[A-Z]?$/.test(number) ||
    !suffix || !/^(?=.*[A-Z])[A-Z0-9][A-Z0-9 '-]*$/.test(name) ||
    // "FLAT5HOALS" is a misread word, "10TH" is not.
    parts.some((w) => /\d/.test(w) && /[A-Z]/.test(w) && !/^\d+(?:ST|ND|RD|TH)$/.test(w)) ||
    /\b(?:UNKNOWN|UNASSIGNED|NOT ASSIGNED|TBD|UNNAMED|REDACTED|PO BOX|NO ADDRESS|NONE|NULL|VACANT|UNAVAILABLE|UNDETERMINED|MULTIPLE|LOT|TRACT|PARCEL)\b/.test(name)
  )
    return null
  return {
    written: line.replace(/[\s,_›»•„(]*[,_›»•„][\s,_›»•„(]*/g, ', ').replace(/ P[I1](?=[ ,])/, ' Pl').replace(/(?<! )$/, ' ') + state + ' ' + zip,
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
      county_name: 'DeKalb',
    },
  }
}
function situs(readings) {
  const found = [], unread = []
  for (const reading of readings) {
    const t = text(reading.replace(CAPTIONS, ' , '))
    for (const m of t.matchAll(CLAUSE)) {
      const s = site(...m.slice(1).filter((_, i) => (m[1] ? i < 4 : i > 3)))
      if (s) found.push(s)
      else unread.push(m[1] ? m.slice(1) : m.slice(5))
    }
  }
  const plus = new Set(found.map((f) => f.site.plus_four_postal_code).filter(Boolean))
  for (const f of found) f.site.plus_four_postal_code = plus.size === 1 ? [...plus][0] : null
  if (!same(found.map((f) => JSON.stringify(f.site)))) return null
  // The Clerk also records deeds of land that lies elsewhere. Any other county named by either reading speaks against
  // ours. OCR also reads "DERALB".
  const counties = [
    /\b(?:in|of|at) (?:the )?([A-Z]{4,}?) ?County\b/gi,
    /\b([A-Z]{4,}?) ?County\b,? (?:State of )?Georgia\b/gi,
    /\bCounty (?:\[[^\]]*\] )?of ([A-Z]{4,})/gi,
  ].flatMap((re) => matches(readings, re)).map(upper).filter((v) => !/^(?:SAID|THIS|SUCH|EACH|THAT|WHICH|OTHER|EVERY|ANOTHER|SAME|KALB|DEED|GEORGIA)$/.test(v))
  if (counties.some((v) => !oneDigitOff(v, 'DEKALB'))) delete found[0].site.county_name
  // A clause that cannot be read in full must still name the same house and ZIP code.
  const { street_number, postal_code } = found[0].site
  if (!unread.every((m) => upper(m[0]).split(/[ ,]/)[0] === street_number && m[2] === postal_code)) return null
  return { ...found[0], written: found[0].written + (plus.size === 1 ? '-' + [...plus][0] : '') }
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
const DIGITS = '(?<whole>\\d{1,3}(?:\\s?[,.;]\\s?\\d{3}){1,3}|\\d{4,8})(?:\\s?[.:,]\\s?(?<cents>\\d\\d))?(?![\\d]|\\s?[,.]\\s?\\d|[ODQSIL]\\b)'
// The sentence that states what this deed's own note owes, in the three forms that the deeds use.
const LEAD = '(?:\\bthe Note to pay Lender|\\bThe Note states that Borrower owes Lender|\\bBorrower (?:owes Lender|is indebted to Lender in) ?the principal sum of)'
const OWED = new RegExp(
  LEAD +
    '(?<words>[^$:;]{0,300}?)(?:\\(?U\\.?S\\.?|\\()[\\s$*_]*' + DIGITS +
    '[^\\w;]{0,5}(?:plus interest|(?:This debt |which |indebtedness |as |is ){0,3}evidenced by (?:Borrower.s note|that certain|a Promissory Note))',
  'gi',
)
// The cover may repeat it.
const ALONE = new RegExp('\\b(?<limit>maximum )?(?:loan|mortgage) amount(?: \\(or [^)$]{0,120}\\))?\\s?:[\\s$]*' + DIGITS, 'gi')
const SECOND = (owed, alone) => owed.length && alone.length
// A limit is not an amount lent. It counts when either reading speaks of one, anywhere or around the figure.
const CREDIT_LINE = /\b(?:lines?\W{0,3}of\W{0,3}credit|credit\W{0,3}(?:line|limit|agreement)|equity\W{0,3}line|maximum\W{0,3}principal|open.{0,3}end|revolving)\b/i
const LIMIT_WORD = '\\b(?:up\\W{0,3}to|(?:not?|never)\\W{0,3}(?:to\\W{0,3})?(?:exceed(?:ing)?|in\\W{0,3}excess|(?:more|greater|higher)\\W{0,3}than)|maximum|limited\\W{0,3}to)\\b'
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
  // A clause that a reading begins or ends wrongly or breaks off confirms nothing, but its words, cents and figure still speak against it.
  const head = '(?:' + LEAD + '|\\b(?:Lender|principal sum of)(?=\\W+(?:' + WORDS + ')))'
  const clauses = readings.flatMap((t) => [...t.matchAll(new RegExp(head + '.{0,400}', 'gi'))].map((m) => m[0]))
  const heard = clauses.map((t) => wording(new RegExp(head + '([^$:;(]{0,300})', 'i').exec(t)[1].replace(/\W*\bU\.?L?S\W*$/i, '')))
  const figures = clauses.map((t) => new RegExp(head + '[^$:;]{0,300}?[($][\\s(USL.:$*_•]*' + DIGITS, 'i').exec(t)).filter(Boolean).map(figureOf)
  // So does what stands around the figure.
  const figure = String(whole).replace(/\B(?=(\d{3})+$)/g, '\\D{0,3}')
  const limited = new RegExp(LIMIT_WORD + NO_CHARGE + '{0,200}?' + figure + '|' + LEAD + NO_CHARGE + '{0,60}?' + LIMIT_WORD, 'i')
  const around = [...clauses, ...readings.flatMap((t) => [...t.matchAll(new RegExp(figure, 'g'))].map((m) => t.slice(Math.max(0, m.index - 250), m.index + 250)))]
  const cents = [...[...said, ...heard].flatMap((v) => v.cents), ...matches(around, new RegExp('(?<!\\d)(?:' + CENTS + ')', 'gi')).map(centsOf)]
  if (
    around.some((t) => LIMIT_AFTER.test(t) || limited.test(t)) || figures.some((v) => v !== amount) || cents.some((v) => v !== rest) ||
    [...said, ...heard].some((v) => v.numbers.length && !v.numbers.includes(whole))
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
  return only(valid)
}
const LENDER = [
  /\bLender\W{1,3}is ([^"]{2,110}?)[.,]? Lender is an? /gi,
  /(?:MERS|\d{4})\.? ([^."]{2,80}?),? \(\W?Lender\W{0,2}\) is organized/gi,
  /\bSecurity Instrument is given to (?:the )?((?:(?!\b(?:trustee|nominee|beneficiary)\b)[^"]){2,110}?),?(?: and)? whose address is (?:(?!\b(?:trustee|nominee|beneficiary|benefit|behalf|favor|for|to)\b)[^(]){5,150}\d{5}(?:-\d{4})?[^\w(]{0,3}\(\W{0,2}(?:Lender|HUD)/gi,
  /\bnominee for ((?!Lender\b)[^"]{2,80}?),? (?:hereinafter|\(?herein) called Grantee/gi,
  /\bGRANTEE\/LENDER(?: NAME AND)? MAILING ADDRESS: (?:MORTGAGE ELECTRONIC [^:"]{0,80}? nominee for )?([A-Z][^:"]{2,80}?(?:LLC|INC|N\.A|BANK|UNION|CORPORATION|COMPANY|LTD)\b(?:, (?:N\.A|LLC|INC|LTD)\b)?\.?)(?=,| \d)/gi,
]
function lender(readings) {
  const read = LENDER.flatMap((re) => matches(readings, re)).map(upper).filter((v) => !/^M\.? ?E\.? ?R\.? ?S\b|MORTGAGE ELECTRONIC/.test(v)) // only a nominee
  if (read.every((v) => /\bLIC\b/.test(v))) return null
  // OCR reads LLC as LIC. Another reading says LLC.
  const names = read.map((v) => v.replace(/\bLIC\b/, 'LLC').replace(/\. COM\b/, '.COM').replace(/,? (?:(?:HIS\/HER|ITS) SUCCESSORS AND(?:\/OR)? ASSIGNS|ISAOA.*)$/, ''))
  // "Ltd." and "Inc. dba ..." may be missing at one place.
  const key = (v) => v.replace(/\W/g, '')
  const longest = names.reduce((a, b) => (key(b).length > key(a).length ? b : a), '')
  return names.length > 1 && names.every((v) => key(longest).startsWith(key(v))) ? longest : null
}
// The number directly after its own label, unless a second one follows.
const PARCEL = /(?:\bPARCEL(?: ID| IDENTIFICATION)?(?: NUMBERS?(?:\(S\))?| NOS?\b\.?| INFORMATION(?: \(IF APPLICABLE\))?)?|\bTAX ID|\bA\.?P\.?N\.?|\bPIN)\s?#?\s?:?\s?(\d\d) ?-? ?(\d{3}) ?-? ?(\d\d) ?-? ?(\d{3})(?![\d-]|\s?(?:[;,&/]|and)\s?\d\d[ -]?\d{3}|\s\d\d ?-? ?\d{3} ?-? ?\d\d ?-? ?\d{3}\b)/gi
const parcel = (readings) => only(readings.flatMap((t) => [...t.matchAll(PARCEL)].map((m) => m.slice(1).join(' '))))

// The earliest title phrase decides, on page one or else, after a cover sheet, on page two. Without any it is
// a loan, as the Clerk listed it. "Security Deed Recording/Recorded" labels a line or a cover sheet.
const DEED = '(?:SECURITY DEED|DEED TO SECURE DEBT)'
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

const STAMP = /\b(\d{4}\W{0,3}\d{6}|\d{8,}) DEED BOOK (\d+) (?:PG|PAGE) (\d+)\b/gi
// It opens the page, or follows a page number or the filing time. The same words behind anything else only refer to
// another deed, unless the page has a stamp of its own.
const stamped = (t) => {
  const found = [...t.matchAll(STAMP)]
  const lead = t.slice(0, found[0]?.index).replace(/Filed and Recorded:?|\d\d?\/\d\d?\/\d{4}|\d\d?:\d\d(?::\d\d)?(?: ?[AP]M)?|\b(?:Page )?\d{1,3} of \d{1,3}\b/gi, '')
  return found.length && /^(?:[\W_]|Page\b|\w\b|\d{1,3}\b)*$/i.test(lead) ? found.map((m) => [m[1].replace(/\W/g, ''), +m[2], +m[3]].join('/')) : []
}
const oneDigitOff = (a, b) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length < 2

const RENEWS = /\b(?:in (?:\w+ )?|(?:is|are|being|given|made) (?:\w+ ){0,4}?)(?:renewal|extension|modification|consolidation)s?\b(?! of credit)|\b(?:renews|extends|modifies|amends|rearranges|consolidates|to (?:renew|rearrange|consolidate)|(?:given|made|executed) to (?:\w+ ){0,3}?(?:extend|modify|amend))\b/i

export async function handler(ctx) {
  const { input, readCaptureBytes, ocr, writeJson, writeRelationship, reject, skip } = ctx
  const caps = input?.captures?.captures
  if (!Array.isArray(caps)) return ctx.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!caps.length) return reject('MISSING_CAPTURE')

  // The capture names carry the listed number, book, page, day and length.
  const [, number, book, page, day, total] = /^sd-(\d+)-(\d+)-(\d+)-(\d{8})-(\d+)-1$/.exec(caps[0]?.name) ?? []
  const id = caps[0]?.request?.multiValueQueryString?.documentId?.[0]
  if (
    !number || !/^\d+$/.test(id) || caps.length !== Math.min(4, +total) ||
    caps.some(({ name, request: r }, i) => {
      const q = r?.multiValueQueryString ?? {}
      return name !== ['sd', number, book, page, day, total, i + 1].join('-') || r?.method !== 'GET' ||
        r.url !== 'https://deeds.dekalbcountyga.gov/LandmarkWeb/Document/GetDocumentImage' ||
        String(q.documentId) !== id || String(q.pageNum) !== String(i + 1)
    })
  )
    return reject('INVALID_CAPTURE_METADATA')
  const pages = caps.flatMap((c) => ocr(readCaptureBytes(c.name), { pages: 1, engines: true }))
  if (pages.length !== caps.length) return reject('PAGE_COUNT_MISMATCH')

  // The Clerk's stamp ties every page to the listed deed. One engine may misread a digit of it, the other may not.
  const stamps = pages.map((p) => Object.values(p).map((t) => new Set(stamped(text(t)))).filter((s) => s.size))
  const front = Object.values(pages[0]).map(text)
  const recorded = dates(front, 'Filed and Recorded:\\s*')
  const recording_date = day.replace(/(....)(..)(..)/, '$1-$2-$3')
  if (
    !stamps[0].length || !recorded.includes(recording_date) || !front.some((t) => /DeKalb County,? Georgia/i.test(t)) ||
    stamps.some((read, i) => {
      const listed = [number, +book, +page + i].join('/')
      return read.some((s) => s.size > 1) || (read.length && !(read.some((s) => s.has(listed)) && read.every((s) => oneDigitOff([...s][0], listed))))
    })
  )
    return reject('RECORDING_STAMP_MISMATCH')

  const latin = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y' } // Cyrillic lookalikes from LiveText and Vision
  const readings = ['vision', 'livetext', 'tesseract']
    .filter((engine) => pages.some((p) => text(p[engine])))
    // A page without a stamp may belong to another deed.
    .map((engine) => text(pages.map((p, i) => (stamps[i].length ? text(p[engine]).replace(STAMP, '') : '')).join(' '))
      .replace(/[“”]/g, '"').replace(/[А-Х]/g, (c) => latin[c] ?? c).replace(/[_\s]+/g, ' '))
  // The Clerk files changes of earlier deeds under the same kind.
  const kinds = ['vision', 'livetext', 'tesseract'].map((engine) => title(pages.filter((_, i) => stamps[i].length), engine)).filter(Boolean)
  if (kinds.includes('change')) return skip('NOT_A_NEW_LOAN')
  if (kinds.includes('other')) return reject('NOT_A_MORTGAGE')

  // "This Note is given in renewal and extension of Borrower's note dated ..." states the earlier note's terms.
  const owing = readings.some((t) => RENEWS.test(t)) ? [] : readings
  const amount = principal(owing)
  // The same date must stand once more: read by the other engine, or on the cover or the deed itself.
  const twice = (value) => (value && dates(owing, '').filter((d) => d === value).length > 1 ? value : null)
  const noted = twice(same([
    ...dates(owing, '(?<![a-z] )\\bNote\\S{0,2} means the (?:promissory )?note (?:signed by Borrower and )?dated\\.? '),
    ...dates(owing, OWED.source + ' dated '),
  ]))
  const due = twice(same(dates(owing, '\\b(?:pay the debt in full not later than|if not (?:sooner paid|paid earlier), due and payable on) ')))
  const matures = dates(owing, '\\bmaturity date(?: for such debt| of loan)?\\s?: ?').every((d) => d === due) ? due : null
  const property = situs(readings)
  const parcel_identifier = parcel(readings)

  const link = (type, from, to) => writeRelationship({ name: 'rel_' + from + '_' + to, type, from, to })
  const requests = []
  for (const [i, cap] of caps.entries()) {
    const name = 'source_http_request_' + (i + 1)
    await writeJson(name, cap.request)
    await link('source_http_request_has_source_document', name, input.capture_documents[cap.name])
    requests.push(name)
  }
  async function emit(type, value) {
    await writeJson(type, value)
    for (const ref of requests) await link(type + '_has_source_http_request', type, ref)
  }
  await emit('loan', {
    loan_identifier: '13089:' + number,
    loan_amount: amount,
    note_amount: amount,
    note_date: noted <= recording_date ? noted : null,
    recording_date,
    end_date: matures > recording_date ? matures : null,
    lender_name: lender(readings),
    property_address_as_written: property?.written ?? null,
    mers_mortgage_identification_number: minNumber(readings),
    borrower_count: null,
    planned_unit_development_rider_indicator: null,
    condominium_rider_indicator: null,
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
  await emit('deed', { book, page, deed_type: 'Security Deed', instrument_number: number })
  await link('loan_has_deed', 'loan', 'deed')
  if (property) {
    await emit('normalized_address', property.site)
    await link('loan_has_address', 'loan', 'normalized_address')
  }
  if (parcel_identifier) {
    await emit('parcel', { parcel_identifier })
    await link('parcel_has_loan', 'parcel', 'loan')
  }
}
