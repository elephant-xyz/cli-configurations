class EvidenceError extends Error {}
const text = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
const upper = (v) => text(v).toUpperCase()
const streetKey = (v) =>
  upper(v)
    .replace(/\./g, '')
    .replace(
      /\b(ROAD|LANE|DRIVE|WY|TRAIL|COURT|STREET|AVENUE|TRACE)$/,
      (x) =>
        ({
          ROAD: 'RD',
          LANE: 'LN',
          DRIVE: 'DR',
          WY: 'WAY',
          TRAIL: 'TRL',
          COURT: 'CT',
          STREET: 'ST',
          AVENUE: 'AVE',
          TRACE: 'TRCE',
        })[x],
    )

function address(line) {
  const parts = streetKey(line).split(' ')
  const number = parts.shift()
  const direction = /^(N|S|E|W|NE|NW|SE|SW)$/
  const post = direction.test(parts.at(-1)) ? parts.pop() : null
  const pre = direction.test(parts[0]) ? parts.shift() : null
  const suffix =
    'St Ave Blvd Cir Ct Dr Ln Pkwy Pl Rd Ter Trl Way Aly Hwy Sq Loop Path Pass Row Walk Cmn Cv Expy Trce Grv Vw Pt Run Vis Cres Plz Fwy Xing Rdg Gln Mtn'
      .split(' ')
      .find((v) => upper(v) === parts.at(-1))
  if (suffix) parts.pop()
  if (
    !/^[1-9]\d*[A-Z]?$/.test(number) ||
    !parts.length ||
    /\b(UNIT|STE|APT|SUITE)\b|#/.test(upper(line)) ||
    !/^[A-Z0-9 '-]*[A-Z][A-Z0-9 '-]*$/.test(parts.join(' ')) ||
    /\b(UNKNOWN|UNASSIGNED|TBD|UNNAMED|NOT ASSIGNED|NO ADDRESS|NULL|NONE|VACANT|UNAVAILABLE|UNDETERMINED|MULTIPLE|LOT|TRACT|PO BOX)\b/.test(
      upper(line),
    )
  )
    throw new EvidenceError('street')
  return {
    street_number: number,
    street_name: parts.join(' '),
    street_suffix_type: suffix ?? null,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    unit_identifier: null,
    route_number: null,
    city_name: null,
    state_code: 'GA',
    country_code: 'US',
    postal_code: null,
    plus_four_postal_code: null,
    county_name: 'DeKalb',
  }
}

function date(raw) {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw)
  const month = parts
    ? +parts[1]
    : 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').indexOf(upper(raw).slice(0, 3)) +
      1
  const day = parts ? +parts[2] : Number(raw.match(/\d+/)[0])
  const iso =
    raw.slice(-4) + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')
  if (!Number.isFinite(Date.parse(iso)) || !new Date(iso).toISOString().startsWith(iso))
    throw new EvidenceError('date')
  return iso
}

function unique(values, label) {
  const items = [...new Set(values)]
  if (items.length !== 1) throw new EvidenceError('Missing or conflicting ' + label)
  return items[0]
}
function spelled(raw) {
  const small =
    'ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN'.split(
      ' ',
    )
  const tens = 'ZERO TEN TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY'.split(' ')
  let amount = 0,
    part = 0
  for (const word of upper(raw).split(/[- ]+/)) {
    if (small.includes(word)) part += small.indexOf(word)
    else if (tens.includes(word)) part += tens.indexOf(word) * 10
    else if (word === 'HUNDRED') part *= 100
    else if (word === 'THOUSAND' || word === 'MILLION') {
      amount += part * (word === 'THOUSAND' ? 1000 : 1000000)
      part = 0
    } else if (word !== 'AND') throw new EvidenceError('Unclear written principal')
  }
  return amount + part
}
function minNumber(readings) {
  const numbers = new Set()
  for (const t of readings) {
    for (const m of t.matchAll(/\bMIN[: ]+([0-9-]{18,20})\b/gi)) {
      const min = m[1].replace(/-/g, '')
      const check = [...min].reverse().reduce((sum, n, i) => {
        const v = Number(n) * (i % 2 ? 2 : 1)
        return sum + (v > 9 ? v - 9 : v)
      }, 0)
      if (min.length === 18 && check % 10 === 0) numbers.add(min)
    }
  }
  if (numbers.size > 1) throw new EvidenceError('Conflicting MINs')
  return [...numbers][0] || null
}
function situs(readings) {
  // Only the deed's explicit collateral clause can supply an address.
  const sites = new Map()
  for (const s of readings)
    for (const m of s.matchAll(
      /\bthe address of (.{4,110}?),? (?:GA|GEORGIA) (\d{5})(?:-(\d{4}))?\b/gi,
    )) {
      const value = upper(m[1])
        .replace(/, ([NS][WE]),/g, ' $1,')
        .replace(/(?: \[(?:CITY|STREET)\])+\s*,?$/, '')
      // A trailing quadrant is part of the street even when the comma is omitted.
      const fields = value.includes(',')
        ? /^(\d+ [A-Z0-9 '-]+), ([A-Z '-]+)$/.exec(value)
        : /^(\d+ [A-Z0-9 '-]+? (?:CIR|RD|ST|DR|CT|LN|WAY|AVE|TER|PL|BLVD|TRL|RDG)(?: [NS][WE])?) ([A-Z '-]+)$/.exec(
            value,
          )
      if (
        !fields ||
        /\b(?:UNIT|APT|SUITE|UNINCORPORATED|UNKNOWN|NULL|NONE|TBD)\b/.test(fields[2]) ||
        !/^3[01]\d{3}$/.test(m[2])
      )
        throw new EvidenceError('situs')
      const site = {
        ...address(
          fields[1]
            .replace(/\bRIDGE(?= [NS][WE]$|$)/, 'RDG')
            .replace(/ DRIVE (?=[NS][WE]$)/, ' DR '),
        ),
        city_name: fields[2],
        postal_code: m[2],
        plus_four_postal_code: m[3] || null,
      }
      if (!site.street_suffix_type) throw new EvidenceError('suffix')
      sites.set(JSON.stringify(site), { site, literal: m[0].slice('the address of '.length) })
    }
  if (sites.size !== 1) throw new EvidenceError('ambiguous collateral')
  return sites.values().next().value
}
function terms(readings) {
  // Require matching written and numeric amounts in the loan obligation.
  const amounts = [],
    dates = [],
    due = [],
    lenders = [],
    parcels = []
  for (const t of readings) {
    if (
      /\b(?:HOME EQUITY LINE|CREDIT LIMIT|LINE OF CREDIT|REVOLVING CREDIT|OPEN.END CREDIT|MODIFICATION AGREEMENT|PARCEL TWO|TRACT TWO)\b/i.test(
        t,
      )
    )
      throw new EvidenceError('unsupported deed')
    for (const m of t.matchAll(
      /\b(?:owes|pay) Lender ([A-Z -]+?) AND (NO|\d\d)\/100[ *+]{1,100}Dollars\s*\(U\.S\.\s*[$S]\s*([0-9,. ]+)\s*\)/gi,
    )) {
      const digits = m[3].replace(/ /g, '')
      const cents = spelled(m[1]) * 100 + (upper(m[2]) === 'NO' ? 0 : +m[2])
      if (
        !/^(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/.test(digits) ||
        !Number.isSafeInteger(cents) ||
        cents <= 0 ||
        Number(digits.replace(/\D/g, '')) !== cents
      )
        throw new EvidenceError('conflicting principal')
      amounts.push(cents / 100)
    }
    for (const m of t.matchAll(
      /promissory note (?:signed by Borrower and )?dated ([a-z]+ \d{1,2}, ?\d{4})/gi,
    ))
      dates.push(date(m[1]))
    for (const m of t.matchAll(/in full not later than ([a-z]+ \d{1,2}, ?\d{4})/gi))
      due.push(date(m[1]))
    for (const m of t.matchAll(/\bLender["'”]{1,2} is (.{2,110}?)\.? Lender is a/gi))
      lenders.push(upper(m[1]))
    for (const m of t.matchAll(
      /\bParcel (?:Identification (?:Number|Information(?: \(if applicable\))?)|ID Number(?:\(s\))?):\s*(\d\d)[ -](\d{3})[ -](\d\d)[ -](\d{3})\b/gi,
    ))
      parcels.push(m.slice(1).join(' '))
  }
  const amount = unique(amounts, 'principal')
  const lender = new Set(lenders)
  return {
    loan_amount: amount,
    note_amount: amount,
    note_date: unique(dates, 'note date'),
    end_date: due.length ? unique(due, 'maturity') : null,
    lender_name:
      lender.size === 1 && lenders.length >= 2 && !/\bLIC\b/.test(lenders[0]) ? lenders[0] : null,
    parcel: parcels.length ? unique(parcels, 'parcel') : null,
  }
}
function parse({ input, readCaptureBytes, ocr }) {
  const caps = input.captures.captures
  if (caps.length < 1 || caps.length > 4) throw new EvidenceError('pages')
  // Verify the stamped instrument and consecutive book pages independently of capture names.
  const pages = []
  let id, book, page, day, number, total
  for (let i = 0; i < caps.length; i++) {
    const { name, request: r } = caps[i] ?? {},
      q = r?.multiValueQueryString
    if (!r || !q || !Array.isArray(q.documentId) || !input.capture_documents?.[name])
      throw new EvidenceError('capture metadata')
    const m = /^sd-(\d+)-(\d+)-(\d+)-(\d{8})-(\d+)-(\d)$/.exec(name)
    if (
      !m ||
      +m[6] !== i + 1 ||
      r.url !== 'https://deeds.dekalbcountyga.gov/LandmarkWeb/Document/GetDocumentImage' ||
      r.method !== 'GET' ||
      r.body != null ||
      Object.keys(r.headers ?? {}).length ||
      Object.keys(q).sort().join() !== 'documentId,index,pageNum,rotate,type'
    )
      throw new EvidenceError('source')
    if (i === 0) {
      ;[, number, book, page, day, total] = m
      id = q.documentId[0]
    }
    if (
      typeof id !== 'string' ||
      !/^\d+$/.test(id) ||
      +total < 1 ||
      +total > 1000 ||
      caps.length !== Math.min(4, +total) ||
      m.slice(1, 6).join('-') !== [number, book, page, day, total].join('-')
    )
      throw new EvidenceError('metadata')
    for (const [k, v] of Object.entries({
      documentId: id,
      index: '0',
      type: 'normal',
      rotate: '0',
      pageNum: String(i + 1),
    }))
      if (!Array.isArray(q[k]) || q[k].length !== 1 || q[k][0] !== v)
        throw new EvidenceError('request')
    const bytes = readCaptureBytes(name)
    if (bytes.length < 24 || [137, 80, 78, 71, 13, 10, 26, 10].some((v, j) => bytes[j] !== v))
      throw new EvidenceError('png')
    const out = ocr(bytes, { pages: 1, engines: true })
    if (out.length !== 1) throw new EvidenceError('ocr')
    const stamps = Object.values(out[0])
      .map(text)
      .map((t) => /^(\d{8,})\s+DEED BOOK (\d+) (?:PG|PAGE) (\d+)\b/i.exec(t))
      .filter(Boolean)
    if (
      !stamps.length ||
      stamps.some((s) => s[1] !== number || +s[2] !== +book || +s[3] !== +page + i)
    )
      throw new EvidenceError('stamp')
    pages.push(out[0])
  }
  const readings = ['vision', 'livetext', 'tesseract']
    .filter((k) => pages.every((p) => text(p[k])))
    .map((k) => text(pages.map((p) => p[k]).join(' ')).replace(/[“”]/g, '"'))
  const front = Object.values(pages[0]).map(text)
  if (
    !front.some((t) => /DeKalb County,? Georgia/i.test(t)) ||
    !readings.some((t) => /\bSECURITY DEED\b/i.test(t)) ||
    readings.some((t) =>
      /\b(?:assignment|satisfaction|release|cancellation|modification) of (?:a |the )?security deed\b/i.test(
        t,
      ),
    )
  )
    throw new EvidenceError('county')
  const recording_date = unique(
    front.flatMap((t) =>
      [...t.matchAll(/Filed and Recorded:\s*(\d{1,2}\/\d{1,2}\/\d{4})/gi)].map((m) => date(m[1])),
    ),
    'stamp date',
  )
  const { parcel, ...facts } = terms(readings)
  if (
    recording_date.replace(/-/g, '') !== day ||
    facts.note_date > recording_date ||
    (facts.end_date && facts.end_date <= facts.note_date)
  )
    throw new EvidenceError('chronology')
  const { site, literal } = situs(readings)
  return {
    site,
    parcel,
    deed: { book, page, deed_type: 'Security Deed', instrument_number: number },
    loan: {
      loan_identifier: '13089:' + number,
      recording_date,
      ...facts,
      property_address_as_written: literal,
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
    },
  }
}
export async function handler(ctx) {
  if (!Array.isArray(ctx.input?.captures?.captures)) return ctx.block('UNSUPPORTED_CAPTURE_FORMAT')
  let facts
  try {
    facts = parse(ctx)
  } catch (e) {
    if (e instanceof EvidenceError) return ctx.reject('INVALID_SOURCE_EVIDENCE')
    throw e
  }
  const { writeJson, writeRelationship, input } = ctx
  const link = (type, from, to) =>
    writeRelationship({ name: 'rel_' + from + '_' + to, type, from, to })
  const requests = []
  for (const [i, cap] of input.captures.captures.entries()) {
    const name = 'source_http_request_' + (i + 1)
    await writeJson(name, cap.request)
    await link('source_http_request_has_source_document', name, input.capture_documents[cap.name])
    requests.push(name)
  }
  async function emit(type, value) {
    await writeJson(type, value)
    for (const ref of requests) await link(type + '_has_source_http_request', type, ref)
  }
  await emit('loan', facts.loan)
  await emit('deed', facts.deed)
  await emit('normalized_address', facts.site)
  await link('loan_has_address', 'loan', 'normalized_address')
  await link('loan_has_deed', 'loan', 'deed')
  if (facts.parcel) {
    await emit('parcel', { parcel_identifier: facts.parcel })
    await link('parcel_has_loan', 'parcel', 'loan')
  }
}
