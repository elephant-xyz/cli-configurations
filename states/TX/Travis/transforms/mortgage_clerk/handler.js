export const config = { timeoutMs: 300000 }

class EvidenceError extends Error {}
function check(condition, code) {
  if (!condition) throw new EvidenceError(code)
}
function one(values, code) {
  const distinct = new Set(values)
  check(distinct.size === 1, code)
  return [...distinct][0]
}
const clean = s => s.replace(/\s+/g, ' ').trim()
const matches = (texts, re) => texts.flatMap(t => [...t.matchAll(re)])
const months = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')
function date(month, day, year) {
  const m = /^\d+$/.test(month) ? Number(month) : months.indexOf(month.slice(0, 3).toUpperCase()) + 1
  const iso = [year, String(m).padStart(2,'0'), day.padStart(2,'0')].join('-')
  check(Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso), 'INVALID_DATE')
  return iso
}
function metadata(archive) {
  const c = archive.captures?.[0]
  const m = /^deed-(\d{10})-(\d{4}-\d\d-\d\d)-([1-9]\d{0,3})$/.exec(c?.name)
  const req = c?.request
  const query = req?.multiValueQueryString
  check(m && archive.captures.length === 1 && c.type === 'pdf' &&
    archive.request_identifier === 'travis-or:' + m[1] && req?.method === 'GET' &&
    req.url === 'https://www.tccsearch.org/Controls/printHelper.aspx' &&
    Array.isArray(query?.r) && query.r.length === 1 && typeof query.r[0] === 'string' &&
    /^0\.\d+$/.test(query.r[0]) && Object.keys(query).length === 1 &&
    archive.sourceUrl === req.url + '?r=' + query.r[0], 'INVALID_CAPTURE_METADATA')
  return { capture: c, number: m[1], recorded: m[2], count: Number(m[3]) }
}
function verifyPages(pages, index) {
  check(pages.length === Math.min(4, index.count), 'INCOMPLETE_SCAN')
  const engines = ['vision','livetext','tesseract'].filter(k => pages.every(p => typeof p[k] === 'string'))
  const stamps = matches(engines.map(k => clean(pages[0][k])),
    /FILED AND RECORDED OFFICIAL PUBLIC RECORDS .{1,140}?County Clerk Travis County, Texas ([A-Za-z]{3}) (\d\d?), (\d{4}) \d+:\d\d [AP]M Fee: \$\s*[\d,.]+ (\d{10})\b/gi)
  check(stamps.length && stamps.every(m => m[4] === index.number &&
    date(m[1],m[2],m[3]) === index.recorded), 'INVALID_RECORDING_STAMP')
  for (let i = 1; i < pages.length; ++i) {
    const headers = matches(engines.map(k => clean(pages[i][k])), /\b(\d{10}) Page (\d+) of (\d+)\b/gi)
    check(headers.length && headers.every(h => h[1] === index.number &&
      +h[2] === i + 1 && +h[3] === index.count), 'INVALID_PAGE_HEADERS')
  }
  const lines = engines.map(k => pages.map(p => p[k]).join('\n').normalize('NFKD').replace(/\p{M}/gu,''))
  check(lines.some(t => /^DEED OF ?TRUST(?: [0-9 -]+)?$/im.test(t)), 'UNSUPPORTED_INSTRUMENT')
  return lines
}

// Generate the expected spelling so OCR spaces and hyphens cannot change the principal.
function spell(n) {
  if (n < 20) return 'ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN'.split(' ')[n]
  const rest = scale => n % scale ? spell(n % scale) : ''
  if (n < 100) return 'ZERO TEN TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY'.split(' ')[Math.floor(n / 10)] + rest(10)
  const scale = n >= 1000000 ? 1000000 : n >= 1000 ? 1000 : 100
  return spell(Math.floor(n / scale)) + ({100:'HUNDRED',1000:'THOUSAND',1000000:'MILLION'})[scale] + rest(scale)
}
function money(figure) {
  check(/^(?:[1-9]\d{0,2}(?:,\d{3}){1,2}|[1-9]\d{0,8})\.\d\d$/.test(figure), 'INVALID_AMOUNT')
  return Number(figure.replace(/,/g,''))
}
function uniformAmount(texts) {
  check(texts.every(t => (t.match(/\(E\) .?Note\b/gi) || []).length <= 1), 'MULTIPLE_OBLIGATIONS')
  const sections = matches(texts, /\(E\) .?Note\b.{1,600}?Dollars \(U\.S\. *\$ *([\d,]+\.\d\d)(?!\d)/gi)
  check(sections.some(m => /signed the Note to pay Lender\b/i.test(m[0])) &&
    texts.every(t => (t.match(/signed the Note to pay Lender\b/gi) || []).length <= 1), 'INVALID_NOTE')
  const amount = one(sections.map(m => money(m[1])), 'CONFLICTING_AMOUNT')
  for (const m of matches(texts, /Dollars \(U\.S\. *\$ *([\d,]+\.\d\d)/gi))
    check(money(m[1]) === amount, 'CONFLICTING_AMOUNT')
  const cents = Math.round(amount * 100) % 100
  const words = spell(Math.floor(amount)) + 'AND' + (cents ? String(cents).padStart(2,'0') : '(NO|00)') + '/100'
  const written = new RegExp('(?:SIGNEDTHENOTETOPAYLENDER|THENOTE)' + words + '[*•I]*DOLLARS')
  check(sections.some(m => written.test(m[0].toUpperCase().replace(/[\s-]/g,''))), 'UNVERIFIED_AMOUNT')
  for (const m of matches(texts, /\b(?:principal (?:sum|amount)|loan amount|note amount|borrower owes)\b[^$]{0,100}\$ *([\d,]+\.\d\d)/gi))
    check(money(m[1]) === amount, 'CONFLICTING_AMOUNT')
  return amount
}

function terms(texts, junior) {
  if (junior) {
    // Only this obligation. The senior loan has a separate principal on the same page.
    const notes = matches(texts, /Obligation: Promissory Note \("Note"\) with following terms: Date: (\d\d?)\/(\d\d?)\/(\d{4}) Original Principal Amount: \$([\d,]+\.\d\d) .{1,360}?Maturity Date: (\d\d?)\/(\d\d?)\/(\d{4})/gi)
    check(notes.length >= 2 && texts.every(t => (t.match(/Original Principal Amount:/gi) || []).length <= 1), 'UNVERIFIED_OBLIGATION')
    return JSON.parse(one(notes.map(m => JSON.stringify({
      note: date(m[1],m[2],m[3]), amount: money(m[4]), end: date(m[5],m[6],m[7]),
    })), 'CONFLICTING_OBLIGATION'))
  }
  const dates = re => one(matches(texts,re).map(m => date(m[1],m[2],m[3])), 'INVALID_NOTE_DATES')
  return {
    amount: uniformAmount(texts),
    note: dates(/\(E\) .?Note\b.{1,60}? dated ([A-Z]+) (\d\d?), (\d{4})/gi),
    end: dates(/pay the debt in ful{1,2} not later than ([A-Z]+) (\d\d?), (\d{4})/gi),
  }
}

function collateral(lines, junior) {
  // Ignore mailing, return-to and trustee addresses.
  const re = junior
    ? /^Property: Legal Description: .+\nCommonly known as: (.+?), TX (\d{5})(?:-(\d{4}))?$/gim
    : /which currently has the address of (.+?)\nTexas (\d{5})(?:-(\d{4}))? \(.?Property Address.?[)]/gi
  const addresses = []
  const anchor = junior ? /Commonly known as:/gi : /which currently has the address of/gi
  check(lines.every(t => (t.match(anchor) || []).length <= 1), 'AMBIGUOUS_ADDRESS')
  for (const [,raw,zip,plus] of matches(lines,re)) {
    const text = clean(raw.toUpperCase().replace(/:?\s+[\[(]ST[A-Z]{2,5}[\])]?\s+\[CITY[\]L]$/i,''))
    const m = /^([1-9]\d*[A-Z]?) ([A-Z'-]+(?: [A-Z'-]+){0,6}) (ST|DR|AVE|RD|LN|CT|BLVD|TRL|WAY|CV|CIR|PL|PKWY|LOOP|TER),? ([A-Z'-]+(?: [A-Z'-]+){0,3})$/.exec(text)
    if (!m) {
      check(!/\b(?:APT|UNIT|BLDG|SUITE|STE)\b|#/.test(text), 'AMBIGUOUS_ADDRESS')
      continue
    }
    const [,number,street,suffix,city] = m
    check(!/\b(?:UNIT|APT|BLDG|SUITE|LOT|AND|STE|N|S|E|W|NE|SE|NW|SW)\b/.test(street+' '+city), 'AMBIGUOUS_ADDRESS')
    check(!/^(00000|99999)$/.test(zip), 'INVALID_POSTAL_CODE')
    addresses.push(JSON.stringify({
      country_code: 'US', state_code: 'TX', county_name: 'Travis', city_name: city,
      postal_code: zip, plus_four_postal_code: plus || null, street_number: number,
      street_pre_directional_text: null, street_post_directional_text: null,
      street_suffix_type: suffix[0]+suffix.slice(1).toLowerCase(), street_name: street,
      unit_identifier: null, route_number: null,
    }))
  }
  return JSON.parse(one(addresses,'INVALID_COLLATERAL'))
}
function validMin(value) {
  if (!/^\d{18}$/.test(value)) return false
  return [...value].reduce((sum, d, i) => {
    const n = Number(d) * (i % 2 ? 1 : 2)
    return sum + (n > 9 ? n - 9 : n)
  }, 0) % 10 === 0
}

function parse(pages, index) {
  const lines = verifyPages(pages,index)
  check(lines.every(t => (t.match(/^DEED OF ?TRUST(?: [0-9 -]+)?$/gim) || []).length <= 1), 'MULTIPLE_INSTRUMENTS')
  const texts = lines.map(clean)
  const junior = texts.some(t => /Obligation: Promissory Note/i.test(t))
  check(!junior || !texts.some(t => /signed the Note to pay Lender/i.test(t)), 'MULTIPLE_OBLIGATIONS')
  const address = collateral(lines,junior)
  if (!junior) check(texts.some(t => /\bof Travis:|in Travis County, Texas/i.test(t)), 'MISSING_COLLATERAL_COUNTY')
  const {note,amount,end} = terms(texts,junior)
  check(note <= index.recorded && note < end, 'INVALID_NOTE_DATES')
  function corroborated(re) {
    const values = lines.map(t => [...t.matchAll(re)].map(m => clean(m[1])))
    const all = new Set(values.flat())
    return values.filter(v => v.length).length >= 2 && all.size === 1 ? [...all][0] : null
  }
  const lender = corroborated(junior ? /^Lender: (.+)$/gim : /^\(B\) .?Lender.? is (.+?)\.$/gim)
  const trustee = corroborated(junior ? /^Trustee\[s\]: (.+)$/gim : /Trustee.? is (.+?)\.$/gim)
  const mins = matches(lines, /\bMIN[: #]*([\d-]{18,20})\b/gi).map(m => m[1].replace(/-/g,'')).filter(validMin)
  const loan = {
    loan_identifier: '48453:' + index.number, recording_date: index.recorded,
    loan_amount: amount, note_amount: amount, note_date: note, end_date: end,
    lender_name: lender, trustee_name: trustee, property_address_as_written: null,
    borrower_count: null, lien_priority_type: null, loan_closing_date: null,
    loan_purpose_type: null, note_rate_percent: null, occupancy: null,
    prepayment_penalty_indicator: null, loan_term_months: null, interest_rate_type: null,
    condominium_rider_indicator: null, planned_unit_development_rider_indicator: null,
    mers_mortgage_identification_number: mins.length ? one(mins,'CONFLICTING_MIN') : null,
    mortgage_type: texts.some(t => /\bFHA Case No\b/i.test(t)) ? 'Fha' : null,
  }
  return { loan, address }
}

export async function handler({input,readCaptureBytes,ocr,writeJson,writeRelationship,reject}) {
  let index, record
  try {
    index = metadata(input.captures)
    const bytes = readCaptureBytes(index.capture.name)
    check(bytes.subarray(0,5).toString() === '%PDF-' &&
      bytes.subarray(-1024).toString().trimEnd().endsWith('%%EOF'), 'INVALID_PDF')
    record = parse(ocr(bytes,{engines:true,pages:4}),index)
  } catch (err) {
    if (err instanceof EvidenceError) return reject(err.message)
    throw err
  }
  const {name,request} = index.capture
  const link = (type,from,to) => writeRelationship({type,name:'rel_'+from+'_'+to,from,to})
  await writeJson('source_http_request',request)
  const doc = input.capture_documents?.[name]
  if (doc) await link('source_http_request_has_source_document','source_http_request',doc)
  const deed = {instrument_number:index.number,deed_type:'Deed of Trust'}
  for (const [key,value] of Object.entries({loan:record.loan,deed,normalized_address:record.address})) {
    await writeJson(key,value)
    await link(key+'_has_source_http_request',key,'source_http_request')
  }
  await link('loan_has_deed','loan','deed')
  await link('loan_has_address','loan','normalized_address')
}
