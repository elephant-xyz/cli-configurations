// Forsyth Clerk security deeds. The address and principal vocabulary is adapted from
// the Volusia, FL mortgage transform.
const text = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (v) => text(v).toUpperCase()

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
const STATE = '\\bG(?:eorgia|\\.?A)\\b\\.?[\\s,]*'
// Only clauses that speak of the property itself. A borrower's residence is no evidence.
const CLAUSE = new RegExp(
  '\\b(?:which (?:currently )?has the address of|property address\\s*[:#]|(?:property|premises|collateral)["”)]*(?: is)?,? (?:commonly )?(?:located|situated|known)(?: in Forsyth County)? (?:at|as))' +
    '[\\s:;,.]*(\\d[^:;$]{5,150}?)' + STATE + '(3[01]\\d{3})(?:(?:\\s?-\\s?)(\\d{4}))?(?!\\d)',
  'gi',
)
// Printed captions such as [Street] [City] stand between or after the parts.
const CAPTIONS = /[[({|]\s*(?:S\w{4,5}|C\w{1,3}y|County|Z[il1]p(?: C\w{2,4})?)\s*[\])}|]+|(?:\[Street\]|\[City\]|\[Zip Code\])/gi
// The address of a party, not of the property.
const PARTY = /\b(?:borrower|grantor|resid(?:es?|ing|ence)|lender|grantee|mortgagee|nominee|beneficiary|bank|notices?|mail(?:ed|ing)|offices?|place of business)\b[^;.]{0,60}$/i
// "Borrower resides at a house which has the address of ..."
const RESIDENCE = /\b(?:resid(?:es?|ing|ence)|dwells?|lives?|living)\b[^;]{0,100}$/i
function site(printed, zip, plus) {
  const left = text(printed).replace(/[›»•„]/g, ',').replace(/[, ]*\bFORSYTH(?: COUNTY)?[ ,.]*$/i, '').replace(/[, _.:(]*$/, '')
  const known = CITY_END.exec(left)
  if (!known) return null
  const [marked, unit] = upper(known[1]).replace(/\./g, '').split(/[\s,]+(?:APT|APARTMENT|UNIT|STE|SUITE|#)[\s#]*(?=[A-Z0-9-]+$)/)
  const parts = marked.replace(/,$/, '').split(' ')
  const number = parts.shift()
  const post = parts.length > 2 && DIRECTIONS[parts.at(-1)] && suffixOf(parts.at(-2)) ? DIRECTIONS[parts.pop()] : null
  const suffix = parts.length > 1 ? suffixOf(parts.at(-1)) : null
  if (suffix) parts.pop()
  const pre = parts.length > 1 && DIRECTIONS[parts[0]] ? DIRECTIONS[parts.shift()] : null
  const name = parts.join(' ')
  if (
    !/^[1-9]\d*[A-Z]?$/.test(number) ||
    !/^(?=.*[A-Z]{2})[A-Z0-9][A-Z0-9 '-]*$/.test(name) ||
    // Another address, or a line of the page printed across the clause.
    / (?:STREET|AVE|AVENUE|BLVD|CIR|CIRCLE|CT|COURT|DR|DRIVE|LN|LANE|PL|PLACE|RD|ROAD|TER|TRL|TRAIL|WAY) [A-Z]/.test(name + ' ') && !suffix ||
    /\b(?:UNKNOWN|UNASSIGNED|TBD|REDACTED|PO BOX|NO ADDRESS|LOT|TRACT|PARCEL)\b/.test(name) ||
    (!suffix && !/^(?:GA |GEORGIA )?(?:HWY|HIGHWAY) \d+$/.test(name) && parts.length > 3)
  )
    return null
  const literal = known[1].replace(/[, ]*$/, '') + ', ' + known[2] + ', Georgia ' + zip + (plus ? '-' + plus : '')
  return { literal, site: {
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
  } }
}
function situs(readings) {
  const found = [], unread = []
  for (const reading of readings) {
    const t = reading.replace(CAPTIONS, ' ').replace(/\s+/g, ' ')
    for (const m of t.matchAll(CLAUSE)) {
      if (!/^(?:which|property address)/i.test(m[0]) && PARTY.test(t.slice(Math.max(0, m.index - 100), m.index))) continue
      if (/^which/i.test(m[0]) && RESIDENCE.test(t.slice(Math.max(0, m.index - 120), m.index)) &&
          !/^.{0,40}property address/i.test(t.slice(m.index + m[0].length))) continue
      const s = site(m[1], m[2], m[3])
      if (s) found.push(s)
      else unread.push(m)
    }
  }
  const plus = new Set(found.map((f) => f.site.plus_four_postal_code).filter(Boolean))
  for (const f of found) f.site.plus_four_postal_code = plus.size === 1 ? [...plus][0] : null
  if (new Set(found.map((f) => JSON.stringify(f.site))).size !== 1) return null
  // A clause that cannot be read in full must still name the same house and ZIP code.
  const { street_number, postal_code } = found[0].site
  return unread.every((m) => upper(m[1]).split(/[ ,]/)[0] === street_number && m[2] === postal_code) ? found[0] : null
}
// The county that the deed gives for the property. The recording stamp does not count.
function counties(readings) {
  return readings.map((t) => t.replace(/\b(?:(in the county) )?FOR ?SY ?TH\b/gi, (_, lead) => (lead ? lead + ' of ' : '') + 'Forsyth')).flatMap((t) =>
    [
      ...t.matchAll(/\b(?:located|situated?|lying|being)\b[^;$.]{0,60}?\bin the county\b(?: ?[[({|][^\])}|]{0,60}[\])}|])* of:? ([a-z]+)/gi),
      ...t.matchAll(/\b(?:property|premises|collateral|lying|being|situated?|located|land lots?|district|section)\b[^;$]{0,90}?\b(?!(?:the|a|an|of|in|any|each|said|such|this|that|or|and) )([a-z]+) county\b/gi),
    ].map((m) => upper(m[1])),
  )
}
const SEVERAL_TRACTS = /\b(?:TRACT|PARCEL) (?:TWO|2|II|B)\b|\bTRACTS (?:ONE|1|I|A)\b/i

function date(raw) {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw)
  const month = parts
    ? +parts[1]
    : 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').indexOf(upper(raw).slice(0, 3)) + 1
  const day = parts ? +parts[2] : Number(raw.match(/\d+/)[0])
  const iso = raw.slice(-4) + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')
  return Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso) ? iso : null
}
// An optional fact that the readings state differently, or not at all, stays empty.
const only = (values) => (new Set(values).size === 1 ? values[0] : null)
const matches = (readings, re) => readings.flatMap((t) => [...t.matchAll(re)].map((m) => m[1]))

// OCR puts spaces inside a figure, "$750, 000. 00". A figure must not go on after the match.
const FIGURE = '(?:\\$|\\bU\\.?\\s?S\\.?)[\\s*]*(\\d{1,3}(?:\\s?[,.;]\\s?\\d{3})+|\\d{4,8})(?:\\s?[.:,]\\s?(\\d\\d))?(?![\\d]|\\s?[,.]\\s?\\d|[ODQSIL]\\b)'
// The places where a deed states its principal. Two different ones must agree. Two engines
// that read one line, or two patterns that end at one figure, are one piece of evidence.
const PRINCIPAL = {
  label: new RegExp('\\b(?:original )?(?:loan|principal) amount(?: of (?:the )?(?:loan|note|debt|indebtedness))?\\s*[:(]\\s*' + FIGURE, 'gi'),
  clause: new RegExp('\\b(?:principal (?:sum|amount)|original (?:loan )?amount) of (?:up to )?(?:the )?[^$;:]{0,120}?' + FIGURE, 'gi'),
  note: new RegExp('\\b(?:owes|to pay)(?: to)? (?:the )?Lender [^$;:]{3,160}?' + FIGURE, 'gi'),
}
// Fees, taxes, insurance, earlier loans and limits are not the principal of this loan.
const OTHER =
  /\b(?:maximum|up to|not (?:to )?exceed|limit|advances?|unpaid|outstanding|new|install?ments?|monthly|payments?|tax(?:es)?|fees?|penalty|insurance|coverage|(?:first|prior|senior|superior|existing) (?:mortgage|lien|security deed))\b/i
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
        if (OTHER.test(t.slice(Math.max(0, m.index - 40), m.index) + m[0])) continue
        add(kind, m, Number(m[1].replace(/\D/g, '') + '.' + (m[2] ?? '00')))
      }
    // The written words end before the figure, so they are a statement of their own.
    for (const m of t.matchAll(/\b(?:owes|to pay)(?: to)? (?:the )?Lender (?:the principal sum of )?["'*]*([A-Z, -]+?)(?: AND (NO|\d\d) ?\/ ?100(?:THS)?)?["'*]* ?Dollars\b/gi)) {
      const words = spelled(m[1])
      if (words) add('words', m, words + (/\d/.test(m[2] ?? '') ? +m[2] / 100 : 0))
    }
    agreed ||= places.size > 1 && new Set([...places.values()].flat()).size > 1
  }
  const amount = only(amounts)
  return agreed && amount >= 1000 ? amount : null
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
  if (pages.some((p) => !Object.values(p).some(text))) return reject('UNREADABLE_PAGE')
  const readings = ['vision', 'livetext', 'tesseract']
    .filter((engine) => pages.some((p) => text(p[engine])))
    .map((engine) => text(pages.map((p) => p[engine]).join(' ')).replace(/[“”]/g, '"'))
  const fronts = Object.values(pages[0]).map(text)

  // The Clerk's stamp ties the scan to the listed book, page, length and day.
  // A later page may cite another deed's book, so there only a whole stamp counts.
  const later = pages.slice(1).flatMap((p) => Object.values(p).map(text)).flatMap((t) => t.match(/\bRecorded:.{0,250}?\bBK\s*\d+\s*P[GA]\s*\d+\s*-\s*\d+/gi) ?? [])
  const stamped = [...fronts, ...later]
  const stamps = stamped.flatMap((t) => [...t.matchAll(/\bBK\s*(\d+)\s*P[GA]\s*(\d+)\s*-\s*(\d+)/gi)])
  const dates = matches(stamped, /\bRecorded:\s*(?:\$[0-9.,]+ )?(\d{1,2}\/\d{1,2}\/\d{4})\b/gi).map(date)
  if (
    !stamps.length ||
    !stamps.every((m) => m[1] === book && m[2] === page && +m[3] - Number(page) + 1 === Number(count)) ||
    only(dates) !== recording_date ||
    !fronts.some((t) => /Forsyth County,? GA/i.test(t))
  )
    return reject('RECORDING_STAMP_MISMATCH')

  // The Clerk files changes of earlier deeds under the same kind.
  if (fronts.some((t) => NOT_A_NEW_LOAN.test(t)) || pages.slice(1).some((p) => Object.values(p).some((t) => CHANGE_TITLE.test(text(t)))))
    return skip('NOT_A_NEW_LOAN')
  // A credit limit does not establish a draw or a note amount.
  if (readings.some((t) => CREDIT_LINE.test(t))) return skip('CREDIT_LIMIT_NOT_PRINCIPAL')
  if (!readings.some((t) => /\b(?:SECURITY DEED|DEED TO SECURE DEBT)\b/i.test(t))) return reject('MISSING_MORTGAGE_TITLE')
  if (readings.some((t) => SEVERAL_TRACTS.test(t))) return reject('SEVERAL_TRACTS')
  if (only(counties(readings)) !== 'FORSYTH') return reject('PROPERTY_COUNTY_UNCLEAR')
  const property = situs(readings)
  if (!property) return reject('UNREADABLE_SITUS')
  const amount = principal(readings)
  if (!amount) return reject('UNREADABLE_PRINCIPAL')

  const DATE = '([A-Z]{3,9}\\.? ?\\d{1,2}[.,]? ?\\d{4})'
  const day_ = (pattern) => only(matches(readings, new RegExp(pattern + DATE, 'gi')).map(date))
  const noted = day_('promissory note (?:signed by Borrower and )?dated\\.? ')
  const due = day_('(?:in full (?:not|no) later than|maturity date(?: for such debt)?\\s*:?) ')
  const note_date = noted && noted <= recording_date ? noted : null
  // A loan that ends in the year it began is a misread year.
  const end_date = due && due.slice(0, 4) > year ? due : null
  const parcel = only(
    matches(
      readings,
      /\b(?:A\.?P\.?N\.?|PIN|TAX ID|(?:MAP(?: AND|\/| &)? )?PARCEL(?: (?:ID|IDENTIFICATION|NUMBER|NO))?(?: (?:NUMBER|NO))?|tax identification number is)(?:\(S\))?\s*[.:# ]*\s*([A-Z]?\d{2,3}[ -]?(?:000[ -]?)?\d{3})\b(?![ -]?\d)/gi,
    ).map((v) => upper(v).replace(/[- ]/g, '').replace(/^([A-Z0-9]\d{2})(\d{3})$/, '$1   $2')), // As the other groups print it.
  )
  const borrower = person(readings)
  const link = (type, from, to) => writeRelationship({ name: 'rel_' + from + '_' + to, type, from, to })
  await writeJson('source_http_request', request)
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents[name])
  async function emit(type, value) {
    await writeJson(type, value)
    await link(type + '_has_source_http_request', type, 'source_http_request')
  }
  const box = (rider) => (new RegExp('\\bXX ' + rider + ' Rider', 'i').test(readings[0]) ? true : null)
  await emit('normalized_address', property.site)
  await emit('deed', { book, page, deed_type: 'Security Deed' })
  await emit('loan', {
    loan_identifier: '13117:' + book + '/' + page,
    loan_amount: amount,
    note_amount: amount,
    note_date,
    recording_date,
    end_date,
    lender_name: only(matches(readings, /\bLender["']{1,2}\s*is (.{2,120}?)\.? Lender\s*is\s*a/gi).map(upper)),
    borrower_count: borrower ? 1 : null,
    property_address_as_written: property.literal,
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
  await link('loan_has_address', 'loan', 'normalized_address')
  await link('loan_has_deed', 'loan', 'deed')
  if (parcel) {
    await emit('parcel', { parcel_identifier: parcel })
    await link('parcel_has_loan', 'parcel', 'loan')
  }
  if (borrower) {
    await emit('person', borrower)
    await link('person_has_loan', 'person', 'loan')
  }
}
const NOT_A_NEW_LOAN =
  /\bMODIFICATION AGREEMENT\b|\b(?:MODIFICATION|AMENDMENT|ASSIGNMENT|CANCELLATION|SATISFACTION|RELEASE|SUBORDINATION|EXTENSION)S? (?:OF|TO) (?:THE |A )?(?:SECURITY DEED|DEED TO SECURE DEBT|SECURITY INSTRUMENT)\b/i
// On a later page only a printed title counts, not the running text of a deed.
const CHANGE_TITLE =
  /\b(?:(?:LOAN )?MODIFICATION AGREEMENT|(?:MODIFICATION|AMENDMENT|ASSIGNMENT|CANCELLATION|SATISFACTION|RELEASE|SUBORDINATION|EXTENSION) (?:OF|TO) (?:THE |A )?(?:SECURITY DEED|DEED TO SECURE DEBT|SECURITY INSTRUMENT))\b|^.{0,300}\b(?:ASSIGNMENT\b(?! OF (?:THE )?(?:RENTS|LEASES))|(?:Loan )?Modification Agreement|(?:Modification|Amendment|Assignment|Cancellation|Satisfaction|Release|Subordination|Extension) (?:of|to) (?:the |a )?(?:Security Deed|Deed to Secure Debt|Security Instrument))\b/
const CREDIT_LINE =
  /\b(?:line of credit|equity line|credit line|credit limit|revolving (?:credit|loan|line)|open.end (?:credit|deed|line))\b/i
