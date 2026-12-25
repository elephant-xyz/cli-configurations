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
function address(line, cityZip) {
  const city = /^([A-Z][A-Z .'-]*?)[ ,]+(?:FL|FLORIDA)[ ,]+(\d{5})(?:-(\d{4}))?$/.exec(cityZip.trim().toUpperCase())
  let street = line.toUpperCase().trim().replace(/\s+/g, ' ').replace(/\.(?= |$)/g, '')
  const unit = /[ ,]+(?:(?:APT|APARTMENT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)(?:\s+#?\s*|#|(?=\d))|#\s*)([A-Z0-9]+(?:-[A-Z0-9]+)*)$/.exec(street)
  if (unit) street = street.slice(0, unit.index)
  if (!city || !/^3[2-4]\d{3}$/.test(city[2]) || !/^\d+[A-Z]?(?:-\d+)? [A-Z\d '&-]+$/.test(street) ||
      /\b(?:UNKNOWN|NONE|UNASSIGNED|UNAVAILABLE|TBD|VACANT|UNNAMED|ADDRESS|APT|UNIT|SUITE|STE|LOT|BLDG|BUILDING)\b/.test(street) ||
      /^(?:NULL|NONE|UNKNOWN|TBD|UNAVAILABLE)$/.test(city[1])) return null
  const parts = street.split(' ')
  const number = parts.shift()
  const directions = {N:'N',S:'S',E:'E',W:'W',NE:'NE',NW:'NW',SE:'SE',SW:'SW',NORTH:'N',SOUTH:'S',EAST:'E',WEST:'W'}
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
    city_name: city[1], postal_code: city[2], plus_four_postal_code: city[3] || null,
    street_number: number, street_pre_directional_text: pre, street_post_directional_text: post,
    street_name: name, street_suffix_type: suffix, unit_identifier: unit?.[1] || null, route_number: null,
  }
}

// Tie the PDF's recording stamp to the same index instrument before extracting collateral.
// Match one coherent stamp in order while allowing short interleaved Prepared-By/Return-To lines.
function inspectStamp(text, doc, number, recorded) {
  const header = text.slice(0, 1200).replace(/[ \t]+/g, ' ')
  const stamp =
    /\bINSTR\s*(?:[#=:•.-]\s*)?(\d+)\b[\s\S]{0,180}?(?<!\bin\s+)\bBK\s*(\d+)\s+PGS?\s*(\d+)(?:\s*[-–]\s*(\d+))?\b[\s\S]{0,180}?(?:(?<!\b(?:mortgage|deed|instrument)\s+)\bRECORDED\s*[:#-]?\s*(\d\d?)\/(\d\d?)\/(\d{4})\b|\b(\d\d?)\/(\d\d?)\/(\d{4})\s+\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M\b)/i.exec(
      header,
    )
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
  return /\bPOLK COUNTY\b/i.test(tail) ? 'match' : 'unreadable'
}

function parseCollateral(text) {
  const found = new Map()
  let failed = false
  const label = /(?:\bwhich (?:currently )?has the (?:street )?address of|commonly known and having an address of:|Polk County, Florida\.\s*a\/k\/a:|\bProperty Address\s*[:#]|\baddress is commonly known as)\s*(\d.{4,155}?\b(?:FL|Florida)[, ]+\d{5}(?:-\d{4})?)(?!\d)/gi
  for (const match of text.matchAll(label)) {
    const printed = match[1].replace(/\[(?:Street|City|State|Zip Code)\]|›/gi, ' ').replace(/\s+/g,' ').trim()
    // A comma or an explicit street suffix must delimit the city.
    const parsed = /^(.+?),\s*([A-Za-z .'-]+?,?\s+(?:FL|Florida)[, ]+\d{5}(?:-\d{4})?)$/i.exec(printed) ||
      /^(.+?\s(?:ST|AVE|BLVD|CIR|CT|DR|HWY|LN|PKWY|PL|RD|TER|TRL|WAY|LOOP|STREET|DRIVE|ROAD|LANE|COURT|AVENUE|TRAIL)(?:\s+(?:[NS][EW]?|[EW]))?(?:\s+(?:APT|UNIT|STE|#)\s*[\w-]+)?)\s+(.+)$/i.exec(printed)
    const site = parsed && address(parsed[1], parsed[2])
    if (site) found.set(JSON.stringify(site), { site, printed })
    else failed = true
  }
  if (found.size > 1) return { kind: 'conflict' }
  if (failed) return { kind: 'unreadable', found }
  return found.size === 1 ? { kind: 'ok', ...[...found.values()][0] } : { kind: 'none' }
}

function parcelNumber(text) {
  const ids = new Set()
  for (const m of text.matchAll(/\b(?:A\.?\s?P\.?\s?N\.?|(?:Tax\s*\/?\s*)?Parcel(?:\s+(?:ID|Identification))?|Tax ID|Folio)(?:\s+(?:No\.?|Number))?\s*[:#]*\s*(\d{2}[ -]?\d{2}[ -]?\d{2}[ -]?\d{6}[ -]?\d{6})\b/gi)) {
    ids.add(m[1].replace(/[ -]/g,''))
  }
  if (ids.size > 1) return null
  return [...ids][0] || ''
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
  // OCR puts spaces inside a figure, "$237, 500. 00", and reads its commas as periods. Accept
  // the spaces only up to the cents, and no figure that goes on after the match, "$237, 5O0.00".
  const figures = [...text.matchAll(/(?:principal (?:sum|amount) of|promissory note dated.{0,90}?in the amount of|Dollars\s*\(U\.S\.)\s*\$\s*(\d{1,3}(?:\s?[,.]\s?\d{3})+(?:(?=\s?\))|\.\d\d|\s?\.\s?00|(?:,|\s?\.\s?)\d\d(?=\s?\)))(?![A-Z,. ]?\d|[ODQSIL]{1,3}\b|\s[OQ]{1,3}\b|\s[ODQSIL]{1,3}[,.\d])|(?:\d{1,3}(?:,\d{3})+|\d{4,}|\d+\.\d\d)(?=[,.;]?(?:$| ?\)| \(| (?:IS\b|(?![ODQSIL]{1,3}\b)[A-Z]{2,}\b))))/gi)];
  const amounts = new Set(figures.map(m => Number(m[1].replace(/\s|[,.](?=\s?\d{3})/g, '').replace(',', '.'))))
  if (amounts.size > 1) return null
  if (amounts.size === 1) {
    const [principal] = amounts
    if (Number.isFinite(principal) && principal > 0) fields.note_amount = fields.loan_amount = principal
  }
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
  if (stampChecks.includes('conflict') || !stampChecks.includes('match'))
    return reject('STAMP_INDEX_MISMATCH')
  const presentEngines = engineNames.filter((e) => pages.some((p) => p[e]))
  for (const e of presentEngines) {
    const h = (pages[0][e] || '').slice(0, 1200)
    for (const m of h.matchAll(/\bBK\s*(\d+)\s+PGS?\s*(\d+)\s*[-–]\s*(\d+)\b/gi)) {
      if (+m[1] !== doc.book) continue
      const linePrefix = h.slice(h.lastIndexOf('\n', m.index) + 1, m.index)
      if (/\b(?:prior|reference|ref|mortgage|deed|recorded|in)\b/i.test(linePrefix)) continue
      if (+m[2] !== doc.page || +m[3] < +m[2] || Math.min(4, +m[3] - +m[2] + 1) !== pages.length)
        return reject('INCOMPLETE_INSTRUMENT')
    }
  }
  const combinedText = pages
    .map((p) => p.vision || p.livetext || p.tesseract || '\x00')
    .join(' ')
    .replace(/[ \t\r\n]+/g, ' ')
  const engineTexts = presentEngines.map((e) =>
    pages.map((p) => p[e] || '\x00').join(' ').replace(/[ \t\r\n]+/g, ' '),
  )
  const allTexts = [combinedText, ...engineTexts]
  const addrChecks = allTexts.map((t) => parseCollateral(t))
  if (addrChecks.some((r) => r.kind === 'conflict')) return reject('INVALID_COLLATERAL_ADDRESS')
  const validAddrs = addrChecks.filter((r) => r.kind === 'ok')
  if (!validAddrs.length) return reject('INVALID_COLLATERAL_ADDRESS')
  const primaryKey = JSON.stringify(validAddrs[0].site)
  if (
    validAddrs.some((r) => JSON.stringify(r.site) !== primaryKey) ||
    addrChecks.some((r) => r.kind === 'unreadable' && [...r.found.keys()].some((k) => k !== primaryKey))
  )
    return reject('INVALID_COLLATERAL_ADDRESS')
  const { site, printed } = validAddrs[0]
  const parcels = new Set()
  for (const t of allTexts) {
    const p = parcelNumber(t)
    if (p === null) return reject('MULTIPLE_COLLATERAL_PARCELS')
    if (p) parcels.add(p)
  }
  if (parcels.size > 1) return reject('MULTIPLE_COLLATERAL_PARCELS')
  const parcel = [...parcels][0] || ''
  // A revolving credit limit does not establish a draw or a note amount.
  if (
    allTexts.some((t) =>
      /Home Equity Line of Credit|maximum principal balance|credit limit/i.test(t),
    )
  )
    return reject('MISSING_PRINCIPAL')
  const allTerms = allTexts.map((t) => terms(t, rows))
  if (allTerms.some((t) => !t)) return reject('CONFLICTING_PRINCIPAL')
  const fields = {}
  for (const alt of allTerms) {
    for (const [k, v] of Object.entries(alt)) {
      if (v == null || fields[k] === null) continue
      if (fields[k] === undefined) {
        fields[k] = v
      } else if (JSON.stringify(fields[k]) !== JSON.stringify(v)) {
        if (k === 'loan_amount' || k === 'note_amount') return reject('CONFLICTING_PRINCIPAL')
        if (k === 'note_date' || k === 'end_date') return reject('CONTRADICTORY_NOTE_DATES')
        fields[k] = null
      }
    }
  }
  if (!fields.loan_amount || !allTexts.some((t) => /promissory note/i.test(t)))
    return reject('MISSING_PRINCIPAL')
  if (fields.note_date > recordDate || (fields.end_date && fields.note_date && fields.end_date <= fields.note_date))
    return reject('CONTRADICTORY_NOTE_DATES')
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
  await writeJson('normalized_address', { ...site, plus_four_postal_code: null });
  await writeRelationship({
    type: 'loan_has_address',
    name: 'rel_loan_address',
    from: 'loan',
    to: 'normalized_address',
  });
  if (/^\d{18}$/.test(parcel)) {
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
