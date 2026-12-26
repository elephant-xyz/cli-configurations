// DeKalb Clerk security deeds. Writes what the deed states and leaves out what cannot be read or
// contradicts itself. Only `validate` decides whether a record is complete enough. The address and
// principal vocabulary comes from the Forsyth, GA mortgage transform.
const text = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (v) => text(v).toUpperCase()
// A fact needs two readings that agree, by two engines or at two places of the deed, and none that
// differs. One engine alone also reads handwriting, and reads it wrong.
const same = (values) => (new Set(values).size === 1 ? values[0] : null)
const only = (values) => (values.length > 1 ? same(values) : null)
const matches = (readings, re) => readings.flatMap((t) => [...t.matchAll(re)].map((m) => m[1]))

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
  'SNELLVILLE', 'SANDY SPRINGS']
const CITY_END = new RegExp('^(.*?)[\\s,.]+(' + CITIES.join('|').replace(/ /g, '\\s*') + ')$', 'i')
// Only clauses that speak of the property itself. A party's address is no evidence.
const CLAUSE = new RegExp(
  '\\b(?:which (?:currently )?has the address of|having a street address of|property address\\s*[:#]|(?<=\\b(?:A\\.?P\\.?N|parcel)[^A-Za-z]{5,40})street address\\s*:|' +
    '(?:property|premises|collateral|land)["”)]*(?: or its address)?(?: is)?,? (?:commonly )?(?:located|situated|known)(?: in DeKalb County)? (?:at|as))' +
    '[\\s:;,.]*(\\d[^:;$]{5,150}?)\\b(G(?:eorgia|\\.?A))\\b[\\s,.]*(3[01]\\d{3})(?:(?:\\s?-\\s?)(\\d{4}))?(?!\\d)',
  'gi',
)
// Printed captions such as [Street] [City] stand between or after the parts.
const CAPTIONS = /[[({|]\s*(?:S\w{4,5}|C\w{1,3}y|County|State|Z[il1]p(?: C\w{2,4})?)\s*[\])}|]+/gi
// "Which has the address of" may follow a party as well. The property gets its name after the clause.
const NAMED = /^\W{0,8}(?:herein\w* |the )?\W{0,3}(?:Property|Unit|Premises|Land)\b/i
const PARTY = /\b(?:borrower|grantor|resid(?:es?|ing|ence)|lender|grantee|mortgagee|nominee|beneficiary|bank|notices?|mail(?:ed|ing)|offices?|place of business)\b[^;.]{0,60}$/i
const STREETS = /\b(?:STREET|AVE|AVENUE|BLVD|CIR|CIRCLE|CT|COURT|DR|DRIVE|LN|LANE|PL|PLACE|RD|ROAD|TER|TRL|TRAIL|WAY) [A-Z]/

function site(printed, state, zip, plus) {
  // Typewriter letters: "Windmi11" is "Windmill".
  const line = text(printed).replace(/\b[A-Z][a-z]+1+[a-z]*\b/g, (w) => w.replace(/1/g, 'l'))
  const known = CITY_END.exec(line.replace(/[›»•„]/g, ',').replace(/[, .:(]*$/, ''))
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
    !/^(?=.*[A-Z]{2})[A-Z0-9][A-Z0-9 '-]*$/.test(name) ||
    // "FLAT5HOALS" is a misread word, "10TH" is not.
    parts.some((w) => /\d/.test(w) && /[A-Z]/.test(w) && !/^\d+(?:ST|ND|RD|TH)$/.test(w)) ||
    // Another address, or a line of the page printed across the clause.
    (STREETS.test(name + ' ') && !suffix) ||
    / C[IL]$/.test(name) || // CT or CIR misread
    /\b(?:UNKNOWN|UNASSIGNED|TBD|REDACTED|PO BOX|NO ADDRESS|LOT|TRACT|PARCEL)\b/.test(name) ||
    (!suffix && parts.length > 3)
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
      const own = /^(?:which|having)/i.test(m[0])
        ? NAMED.test(t.slice(m.index + m[0].length))
        : /^property address/i.test(m[0]) || !PARTY.test(t.slice(Math.max(0, m.index - 100), m.index))
      if (!own) continue
      const s = site(...m.slice(1))
      if (s) found.push(s)
      else unread.push(m)
    }
  }
  const plus = new Set(found.map((f) => f.site.plus_four_postal_code).filter(Boolean))
  for (const f of found) f.site.plus_four_postal_code = plus.size === 1 ? [...plus][0] : null
  if (!same(found.map((f) => JSON.stringify(f.site)))) return null
  // LiveText often skips the filled-in line. Then a complete street line must do.
  if (found.length === 1 && !found[0].site.street_suffix_type) return null
  // A clause that cannot be read in full must still name the same house and ZIP code.
  const { street_number, postal_code } = found[0].site
  if (!unread.every((m) => upper(m[1]).split(/[ ,]/)[0] === street_number && m[3] === postal_code)) return null
  return { ...found[0], written: found[0].written + (plus.size === 1 ? '-' + [...plus][0] : '') }
}

const MONTHS = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')
const DATE = '((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]* ?\\d{1,2}(?:st|nd|rd|th)?[.,]? ?\\d{4}|\\d\\d?/\\d\\d?/\\d{4})\\b'
function date(raw) {
  const digits = raw.match(/\d+/g)
  const year = digits.at(-1)
  const month = raw.includes('/') ? digits[0] : String(MONTHS.indexOf(upper(raw).slice(0, 3)) + 1)
  const iso = [year, month.padStart(2, '0'), digits.at(-2).padStart(2, '0')].join('-')
  return Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso) ? iso : null
}
const dates = (readings, lead) => matches(readings, new RegExp(lead + DATE, 'gi')).map(date)

// OCR puts spaces inside a figure, "$750, 000. 00". A figure must not go on after the match.
const DIGITS = '(\\d{1,3}(?:\\s?[,.;]\\s?\\d{3})+|\\d{4,8})(?:\\s?[.:,]\\s?(\\d\\d))?(?![\\d]|\\s?[,.]\\s?\\d|[ODQSIL]\\b)'
const FIGURE = '(?:\\$|\\bU\\.?\\s?S\\.?)[\\s*$]*' + DIGITS
// The places where a deed states its principal. Two different ones must agree. Two engines
// that read one line, or two patterns that end at one figure, are one piece of evidence.
const PRINCIPAL = {
  label: new RegExp('\\b(?:loan|note|principal|mortgage|consideration) amount(?: \\(or [^)$]{0,120}\\))?\\s*:\\s*(?:[A-Z&/0-9 -]{0,120}\\()?\\$?\\s*' + DIGITS, 'gi'),
  clause: new RegExp('\\b(?:principal (?:sum|amount)|original (?:loan )?amount) of (?:the )?[^$;:]{0,120}?' + FIGURE, 'gi'),
  note: new RegExp('\\b(?:owes|to pay|indebted to)(?: to)? ?(?:the )?(?:Lender|Grantee) ?[^$;:]{3,200}?' + FIGURE, 'gi'),
}
// Fees, taxes, insurance, earlier loans and limits are not the principal of this loan.
const OTHER =
  /\b(?:maximum|up to|not (?:to )?exceed|limit|advances?|outstanding|new|install?ments?|monthly|payments?|tax(?:es)?|fees?|penalty|insurance|coverage|subject to|(?:first|prior|senior|superior|existing|another|other|earlier|previous) (?:mortgage|lien|security (?:deed|instrument)|loan|note|debt|indebtedness))\b/i
const EARLIER = /\brefinanc\w* of\b|\bunpaid\b/i
// "The principal sum of" also describes other loans. It must follow the words for this debt.
const THIS_NOTE = /\b(?:owes|indebted|note)\b/i
// The explanation of a limit may follow the figure.
const LIMITED = /^[^;]{0,120}?\b(?:maximum|up to|not (?:to )?exceed|limit)\b/i
const CREDIT_LINE =
  /\b(?:line of credit|equity line|credit line|credit limit|revolving (?:credit|loan|line)|open.end (?:home equity |credit|line))|\badvances to the Borrower in a principal amount outstanding\b/i
const UNITS = 'ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN'.split(' ')
const TENS = 'ZERO TEN TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY'.split(' ')
function spelled(raw) {
  let amount = 0, part = 0
  for (const word of upper(raw).split(/[-, ]+/).filter(Boolean)) {
    if (UNITS.includes(word)) part += UNITS.indexOf(word)
    else if (TENS.includes(word)) part += TENS.indexOf(word) * 10
    else if (word === 'HUNDRED') part *= 100
    else if (word === 'THOUSAND' || word === 'MILLION') {
      amount += part * (word === 'THOUSAND' ? 1000 : 1000000)
      part = 0
    } else if (word !== 'AND') return null
  }
  return amount + part
}
function principal(readings) {
  if (readings.some((t) => CREDIT_LINE.test(t))) return null // A limit is not an amount lent.
  const amounts = []
  let agreed = false
  for (const t of readings) {
    const places = new Map()
    const add = (kind, m, amount) => {
      amounts.push(amount)
      const end = m.index + m[0].length
      places.set(end, [...(places.get(end) ?? []), kind])
    }
    for (const [kind, re] of Object.entries(PRINCIPAL))
      for (const m of t.matchAll(re)) {
        // A cover's label may explain itself in brackets.
        const said = t.slice(Math.max(0, m.index - 40), m.index) + m[0].replace(/\(or [^)]*\)/, '')
        if (OTHER.test(said) || EARLIER.test(t.slice(Math.max(0, m.index - 80), m.index)) || LIMITED.test(t.slice(m.index + m[0].length))) continue
        if (kind === 'clause' && !THIS_NOTE.test(t.slice(Math.max(0, m.index - 120), m.index))) continue
        add(kind, m, Number(m[1].replace(/\D/g, '') + '.' + (m[2] ?? '00')))
      }
    // The written words end before the figure, so they are a statement of their own.
    for (const m of t.matchAll(/\b(?:principal (?:sum|amount) of|(?:owes|to pay|indebted to)(?: to)? ?(?:the )?(?:Lender|Grantee))["'* ]*([A-Z, -]+?)(?: (?:AND|&) (NO|\d\d?) ?\/ ?100(?:THS)?)?["'*, ]*Dollars\b(?: AND (\d\d) CENTS)?/gi)) {
      if (OTHER.test(t.slice(Math.max(0, m.index - 40), m.index) + m[0]) || LIMITED.test(t.slice(m.index + m[0].length))) continue
      if (/^principal/i.test(m[0]) && !THIS_NOTE.test(t.slice(Math.max(0, m.index - 120), m.index))) continue
      const words = spelled(m[1].replace(/^.*\b(?:sum|amount) of /i, ''))
      const cents = m[3] ?? m[2]
      if (words) add('words', m, words + (/\d/.test(cents ?? '') ? +cents / 100 : 0))
    }
    agreed ||= places.size > 1 && new Set([...places.values()].flat()).size > 1
  }
  const amount = only(amounts)
  return agreed && amount >= 1000 ? amount : null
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
  /\bSecurity Instrument is given to (?:the )?([^"]{2,110}?),?(?: and)? whose address is/gi,
  /\bnominee for ((?!Lender\b)[^"]{2,80}?),? (?:hereinafter|\(?herein) called Grantee/gi,
  /\bGRANTEE\/LENDER(?: NAME AND)? MAILING ADDRESS: ([A-Z][^:"]{2,80}?(?:LLC|INC|N\.A|BANK|UNION|CORPORATION|COMPANY|LTD)\b(?:, (?:N\.A|LLC|INC|LTD)\b)?\.?)(?=,| \d)/gi,
]
function lender(readings) {
  const read = LENDER.flatMap((re) => matches(readings, re)).map(upper)
  if (read.every((v) => /\bLIC\b/.test(v))) return null
  // OCR reads LLC as LIC. Another reading says LLC.
  const names = read.map((v) => v.replace(/\bLIC\b/, 'LLC').replace(/\. COM\b/, '.COM').replace(/,? (?:(?:HIS\/HER|ITS) SUCCESSORS AND(?:\/OR)? ASSIGNS|ISAOA.*)$/, ''))
  // "Ltd." and "Inc. dba ..." may be missing at one place.
  const key = (v) => v.replace(/\W/g, '')
  const longest = names.reduce((a, b) => (key(b).length > key(a).length ? b : a), '')
  return names.length > 1 && names.every((v) => key(longest).startsWith(key(v))) ? longest : null
}
// Loan and file numbers look alike, so one reading must carry the label. The others must agree.
const PARCEL = /(\b(?:PARCE[LF]|TAX ID|A\.?P\.?N|PIN)\b(?:(?!\b(?:LOAN|FILE|ACCOUNT|ORDER)\b)\D){0,60})?(?<![\d-])(\d\d)( ?[ -]? ?)(\d{3}) ?[ -]? ?(\d\d) ?[ -]? ?(\d{3})(?![\d-])/gi
function parcel(readings) {
  const found = readings.flatMap((t) => [...t.matchAll(PARCEL)]).filter((m) => m[1] || m[3])
  return found.some((m) => m[1]) ? only(found.map((m) => [m[2], ...m.slice(4)].join(' '))) : null
}

const NOT_A_NEW_LOAN =
  /\bMODIFICATION AGREEMENT\b|\b(?:MODIFICATION|AMENDMENT|ASSIGNMENT|CANCELLATION|SATISFACTION|RELEASE|SUBORDINATION|EXTENSION)S? (?:OF|TO) (?:THE |A )?(?:SECURITY DEED|DEED TO SECURE DEBT|SECURITY INSTRUMENT)\b/
const MORTGAGE = /\b(?:SECURITY DEED|DEED TO SECURE DEBT|SECURITY INSTRUMENT|MORTGAGE|DEED OF TRUST)\b/i

const STAMP = /\b(\d{8,}) DEED BOOK (\d+) (?:PG|PAGE) (\d+)\b/gi
const oneDigitOff = (a, b) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length < 2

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

  // The Clerk's stamp ties every page to the listed deed. One engine may misread a digit of it.
  const stamps = pages.map((p) => Object.values(p).flatMap((t) => [...text(t).matchAll(STAMP)].map((m) => [m[1], +m[2], +m[3]].join('/'))))
  const front = Object.values(pages[0]).map(text)
  const recorded = dates(front, 'Filed and Recorded:\\s*')
  const recording_date = day.replace(/(....)(..)(..)/, '$1-$2-$3')
  if (
    !stamps[0].length || !recorded.includes(recording_date) || !front.some((t) => /DeKalb County,? Georgia/i.test(t)) ||
    stamps.some((read, i) => {
      const listed = [number, +book, +page + i].join('/')
      return read.length && !(read.includes(listed) && read.every((s) => oneDigitOff(s, listed)))
    })
  )
    return reject('RECORDING_STAMP_MISMATCH')

  const latin = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y' } // Cyrillic lookalikes from LiveText and Vision
  const readings = ['vision', 'livetext', 'tesseract']
    .filter((engine) => pages.some((p) => text(p[engine])))
    // A page without a stamp may belong to another deed.
    .map((engine) => text(pages.map((p, i) => (stamps[i].length ? text(p[engine]).replace(STAMP, '') : '')).join(' '))
      .replace(/[“”]/g, '"').replace(/[А-Х]/g, (c) => latin[c] ?? c).replace(/[_\s]+/g, ' '))
  // The Clerk files changes of earlier deeds under the same kind. Their titles are in capitals.
  if (readings.some((t) => NOT_A_NEW_LOAN.test(t))) return skip('NOT_A_NEW_LOAN')
  if (!readings.some((t) => MORTGAGE.test(t))) return reject('NOT_A_MORTGAGE')

  const amount = principal(readings)
  // The note usually bears the date of the deed, which is a second reading of it.
  const noted = same(dates(readings, '\\bnote (?:signed by Borrower and )?dated\\.? '))
  const note_date = noted <= recording_date && dates(readings, '').filter((d) => d === noted).length > 1 ? noted : null
  const due = only(dates(readings, '(?:in full not later than|due and payable on|maturity date(?: for such debt| of loan)?\\s*:?|maturity date of) '))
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
    note_date,
    recording_date,
    end_date: due > recording_date ? due : null,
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
