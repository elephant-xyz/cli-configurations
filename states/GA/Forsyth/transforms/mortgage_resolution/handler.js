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
const CITY_END = new RegExp('^(.*?)[\\s,.]+(' + CITIES.join('|').replace(/ /g, '\\s*') + ')$')
const STATE = '\\bG(?:eorgia|\\.?A)\\b\\.?[\\s,]*'
const CLAUSE = new RegExp(
  '\\b(?:(?:which (?:currently )?has the|at the) address of|property address\\s*[:#]|(?:commonly|also|better|currently) known(?: and (?:addressed|numbered))? as:?|(?:property|premises|collateral)["”)]*(?: is)?,? (?:commonly )?(?:located|situated|known)(?: in Forsyth County)? (?:at|as)|(?<!\\bto (?:a )?)improved property known as(?: No\\.?)?)' +
    '[\\s:;,.]*(\\d[^:;$]{5,150}?)' + STATE + '(3[01]\\d{3})(?:(?:\\s?-\\s?)(\\d{4}))?(?!\\d)',
  'gi',
)
// Printed captions such as [Street] [City] stand between or after the parts.
const CAPTIONS = /[[({|]\s*(?:S\w{4,5}|C\w{1,3}y|County|Z[il1]p(?: C\w{2,4})?)\s*[\])}|]+|(?:\[Street\]|\[City\]|\[Zip Code\])/gi
// The address of a party, not of the property.
const PARTY = /\b(?:lender|grantee|mortgagee|nominee|beneficiary|bank|notices?|mail(?:ed|ing)|offices?|place of business)\b(?:(?!property|premises)[^;]){0,80}$/i
function site(printed, zip, plus) {
  const left = upper(printed).replace(/[›»•„]/g, ',').replace(/[, ]*\b(?:FORSYTH|FULTON|HALL|CHEROKEE|DAWSON)(?: COUNTY)?[ ,.]*$/, '').replace(/[, _.:]*$/, '')
  const known = CITY_END.exec(left)
  if (!known) return null
  const [marked, unit] = known[1].replace(/\./g, '').split(/[\s,]+(?:APT|APARTMENT|UNIT|STE|SUITE|#)[\s#]*(?=[A-Z0-9-]+$)/)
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
  return {
    street_number: number,
    street_name: name,
    street_suffix_type: suffix,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    unit_identifier: unit ?? null,
    route_number: null,
    city_name: CITIES.find((c) => c.replace(/ /g, '') === known[2].replace(/\s/g, '')),
    state_code: 'GA',
    country_code: 'US',
    postal_code: zip,
    plus_four_postal_code: plus ?? null,
    county_name: 'Forsyth',
  }
}
function situs(readings) {
  const found = []
  for (const reading of readings) {
    const t = reading.replace(CAPTIONS, ' ').replace(/\s+/g, ' ')
    for (const m of t.matchAll(CLAUSE)) {
      if (/^(?:at|commonly|also|better|currently)/i.test(m[0]) && PARTY.test(t.slice(Math.max(0, m.index - 100), m.index))) continue
      const s = site(m[1], m[2], m[3])
      if (s) found.push({ site: s, literal: text(m[1]).replace(/ ,/g, ',').replace(/[ ,]*$/, '') + ', Georgia ' + m[2] + (m[3] ? '-' + m[3] : '') })
    }
  }
  const plus = new Set(found.map((f) => f.site.plus_four_postal_code).filter(Boolean))
  for (const f of found) f.site.plus_four_postal_code = plus.size === 1 ? [...plus][0] : null
  return new Set(found.map((f) => JSON.stringify(f.site))).size === 1 ? found[0] : null
}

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
const FIGURE =
  /^[^$]{0,200}?(?:\$|\bU\.?\s?S\.?)[\s*]*(\d{1,3}(?:\s?[,.;]\s?\d{3})+|\d{4,8})(?:\s?[.:,]\s?(\d\d))?(?![\d]|\s?[,.]\s?\d|[ODQSIL]\b)/i
// Fees, taxes, earlier loans and limits are not the principal of this loan.
const OTHER =
  /\b(?:maximum|up to|not (?:to )?exceed|limit|advances?|unpaid|outstanding|install?ments?|monthly|payments?|tax(?:es)?|fees?|penalty|insurance|(?:first|prior|senior|superior|existing) (?:mortgage|lien|security deed))\b/i
function principal(readings) {
  const amounts = []
  for (const t of readings)
    for (const m of t.matchAll(
      /\b(?:(?:original )?(?:loan|principal) amount(?: of(?: the)?(?: (?:loan|note|debt|indebtedness))?| \([^)]{1,120}\))?\s*[:(]?|principal sum of|(?:owes|to pay) (?:the )?Lender|in the (?:original |principal |stated )*(?:amount|sum) of)/gi,
    )) {
      const clause = t.slice(m.index + m[0].length, m.index + m[0].length + 260)
      const figure = FIGURE.exec(clause)
      if (!figure || OTHER.test(clause.slice(0, figure[0].length)) || /\b(?:new|unpaid|maximum|outstanding|up to(?: the)?)\s*$/i.test(t.slice(Math.max(0, m.index - 20), m.index))) continue
      amounts.push(Number(figure[1].replace(/\D/g, '') + '.' + (figure[2] ?? '00')))
    }
  // The deed prints the amount on its cover and in the note clause, and two engines read each.
  const amount = only(amounts)
  return amounts.length > 1 && amount >= 1000 ? amount : null
}

// One individual borrower, "FIRST M LAST". Anything else stays without a person.
function person(readings) {
  const name = only(
    matches(
      readings,
      /\([AB]\) ["'*“”]*Borrower["'*“”]*\s*is ([A-Z' -]{3,80}?)(?:,? (?:currently residing at|(?:A )?(?:SINGLE ?(?:MAN|WOMAN|PERSON)|UNMARRIED (?:MAN|WOMAN|PERSON)))[^.]{0,130}\.?|\.) ?Borrower is the grantor/gi,
    ).map(upper),
  )
  const names = name?.split(' ') ?? []
  if (names.length < 2 || names.length > 3 || /\b(LLC|INC|AND|OR|TRUST|ET AL|JR|SR|I{2,3}|IV|CORP|COMPANY|TRUSTEE|A|AN)\b/.test(name))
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
  const readings = ['vision', 'livetext', 'tesseract']
    .filter((engine) => pages.some((p) => text(p[engine])))
    .map((engine) => text(pages.map((p) => p[engine]).join(' ')).replace(/[“”]/g, '"'))
  const fronts = Object.values(pages[0]).map(text)

  // The Clerk's stamp ties the scan to the listed book, page, length and day.
  const stamps = fronts.flatMap((t) => [...t.matchAll(/\bBK\s*(\d+)\s*P[GA]\s*(\d+)\s*-\s*(\d+)/gi)])
  const dates = matches(fronts, /\bRecorded:\s*(?:\$[0-9.,]+ )?(\d{1,2}\/\d{1,2}\/\d{4})\b/gi).map(date)
  if (
    !stamps.some((m) => m[1] === book && m[2] === page && +m[3] - Number(page) + 1 === Number(count)) ||
    !dates.includes(recording_date) ||
    !fronts.some((t) => /Forsyth County,? GA/i.test(t))
  )
    return reject('RECORDING_STAMP_MISMATCH')

  // The Clerk files changes of earlier deeds under the same kind.
  if (fronts.some((t) => NOT_A_NEW_LOAN.test(t))) return skip('NOT_A_NEW_LOAN')
  // A credit limit does not establish a draw or a note amount.
  if (readings.some((t) => CREDIT_LINE.test(t))) return skip('CREDIT_LIMIT_NOT_PRINCIPAL')
  if (!readings.some((t) => /\b(?:SECURITY DEED|DEED TO SECURE DEBT)\b/i.test(t))) return reject('MISSING_MORTGAGE_TITLE')
  const property = situs(readings)
  if (!property) return reject('UNREADABLE_SITUS')
  const amount = principal(readings)
  if (!amount) return reject('UNREADABLE_PRINCIPAL')

  const DATE = '([A-Z]{3,9}\\.? ?\\d{1,2}[.,]? ?\\d{4})'
  const day_ = (pattern) => only(matches(readings, new RegExp(pattern + DATE, 'gi')).map(date))
  const noted = day_('promissory note (?:signed by Borrower and )?dated\\.? ')
  const due = day_('(?:in full (?:not|no) later than|maturity date(?: for such debt)?\\s*:?) ')
  const note_date = noted && noted <= recording_date ? noted : null
  const end_date = due && due > (note_date ?? recording_date) ? due : null
  const parcel = only(
    matches(
      readings,
      /\b(?:A\.?P\.?N\.?|PIN|TAX ID|(?:MAP(?: AND|\/| &)? )?PARCEL(?: (?:ID|IDENTIFICATION|NUMBER|NO))?(?: (?:NUMBER|NO))?|tax identification number is)(?:\(S\))?\s*[.:# ]*\s*([A-Z]?\d{2,3}[ -]?(?:000[ -]?)?\d{3})\b(?![ -]?\d)/gi,
    ).map((v) => upper(v).replace(/[- ]/g, '').replace(/^(\w{3})000(?=\d{3}$)/, '$1')),
    // The other groups print the parcel number with three spaces.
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
    await emit('parcel', { parcel_identifier: parcel.replace(/(?=\d{3}$)/, '   ') })
    await link('parcel_has_loan', 'parcel', 'loan')
  }
  if (borrower) {
    await emit('person', borrower)
    await link('person_has_loan', 'person', 'loan')
  }
}
const NOT_A_NEW_LOAN =
  /\bMODIFICATION AGREEMENT\b|\b(?:MODIFICATION|AMENDMENT|ASSIGNMENT|CANCELLATION|SATISFACTION|RELEASE|SUBORDINATION|EXTENSION)S? (?:OF|TO) (?:THE |A )?(?:SECURITY DEED|DEED TO SECURE DEBT|SECURITY INSTRUMENT)\b/i
const CREDIT_LINE =
  /\b(?:line of credit|equity line|credit line|credit limit|revolving (?:credit|loan|line)|open.end (?:credit|deed|line))\b/i
