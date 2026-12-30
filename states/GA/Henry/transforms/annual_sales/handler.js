const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim()
const suffixes = 'Aly Anx Arc Ave Bch Bg Bgs Blf Blfs Blvd Bnd Br Brg Brk Brks Btm Byp Byu Cir Cirs Clb Clf Clfs Cmn Cmns Cor Cors Cp Cpe Cres Crk Crse Crst Cswy Ct Ctr Ctrs Cts Curv Cv Cvs Cyn Dl Dm Dr Drs Dv Est Ests Expy Ext Exts Fall Fld Flds Fls Flt Flts Frd Frds Frg Frgs Frk Frks Frst Fry Ft Fwy Gdn Gdns Gln Glns Grn Grns Grv Grvs Gtwy Hbr Hbrs Hl Hls Holw Hts Hvn Hwy Inlt Is Isle Iss Jct Jcts Knl Knls Ky Kys Land Lck Lcks Ldg Lf Lgt Lgts Lk Lks Ln Lndg Loop Mall Mdw Mdws Mews Ml Mls Mnr Mnrs Msn Mt Mtn Mtns Mtwy Nck Opas Orch Oval Park Pass Path Pike Pkwy Pl Pln Plns Plz Pne Pnes Pr Prt Prts Psge Pt Pts Radl Ramp Rd Rdg Rdgs Rds Riv Rnch Row Rpd Rpds Rst Rte Rue Run Shl Shls Shr Shrs Skwy Smt Spg Spgs Spur Sq Sqs St Sta Stra Strm Sts Ter Tpke Trak Trce Trfy Trl Trlr Trwy Tunl Un Uns Upas Via Vis Vl Vlg Vlgs Vly Vlys Vw Vws Walk Wall Way Ways Wl Wls Xing Xrd Xrds'.split(' ')
// Postal variants. CR stays in the name: it can be a circle or a crescent.
const variants = { AV: 'AVE', STR: 'ST', WY: 'WAY' }

// The words before a number that is the road's own, not a unit: HIGHWAY 81, STATE RTE 20, COUNTY ROAD 5.
const numberedRoad = /\b(?:HIGHWAY|HWY|ROUTE|RTE|RT|SR|CR|US|I|(?:COUNTY|STATE|FARM|FOREST|US|GA)(?: \S+)?)$/

function addressFor(number, name, type, unit = null, pre = null, post = null) {
  const suffix = suffixes.find(x => x.toUpperCase() === (variants[type] ?? type)) ?? null
  if (type && !suffix) name += ' ' + type
  // The schema reads the S of GINGER'S as a direction.
  name = name.replace(/, JR\b/, ' JR').replace(/'S$/, 'S')
  // Land without a number needs a street type or a highway number to be a street.
  if ((number ? !/^[1-9]\d*[A-Z]?$/.test(number) : !/^[A-Z]/.test(name) || (!suffix && !/^HIGHWAY \d+(?:\/\d+)?$/.test(name))) ||
      !/^[A-Z0-9][A-Z0-9 '.\/-]*$/.test(name) ||
      /\b(?:UNK|UNKNOWN|UNKN|NO NAME|NONAME|NO STREET|UNASSIGNED|UNNAMED|UNAVAILABLE|VACANT|PENDING|TBD|NONE|NULL|NO ADDRESS|NOT ASSIGNED|NOT AVAILABLE|N A|NA|TBA|UNDETERMINED|UNADDRESSED|UNDEFINED|P\.?O\.? BOX|LOT|UNIT|APT|SUITE|STE)\b/.test(name) ||
      !/[A-Z]/.test(name) || /^(?:X+|T\.?B\.?D\.?|N\.?A\.?)$/.test(name) ||
      (!suffix && (suffixes.some(x => x.toUpperCase() === name) ||
        (/ \S*\d\S*$/.test(name) && !numberedRoad.test(name.replace(/ \S+$/, ''))))))
    throw invalidSourceRecord;
  return {
    street_number: number || null, street_name: name, street_suffix_type: suffix,
    street_pre_directional_text: pre, street_post_directional_text: post, unit_identifier: unit,
    city_name: null, postal_code: null, plus_four_postal_code: null, route_number: null,
    county_name: 'Henry', state_code: 'GA', country_code: 'US',
  }
}

async function evidence({ input, writeJson, writeRelationship }, capture) {
  const link = (type, from, to) => writeRelationship({ type, name: type + '_' + from + '_' + to, from, to })
  const cite = async (name, type = name) => link(type + '_has_source_http_request', name, 'source_http_request')
  await writeJson('source_http_request', capture.request)
  if (input.capture_documents)
    await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents[capture.name])
  return { link, cite }
}

// The split preserves the original cell text and the position in the tagged PDF.
function transfers(entries, id) {
  const rows = []
  let last = 0
  if (!Array.isArray(entries)) throw invalidSourceRecord
  for (const [at, { parcel, fields, ordinal }] of entries.entries()) {
    if (parcel !== id || !Number.isSafeInteger(ordinal) || ordinal <= last ||
        !Array.isArray(fields) || fields.length < 7 || fields.length > 10 || fields.some(v => typeof v !== 'string'))
      throw invalidSourceRecord
    last = ordinal
    const [situs, date, price, qualification] = fields
    // Optional cells can collapse. Read positional building facts only on a full row.
    const [use, , year, heated] = fields.length === 10 ? fields.slice(6) : []
    const when = date.match(/^(\d{1,2})\/(\d{1,2})\/(2025)$/)
    if (!when || !/^\$(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(price) || !/^(?:Un)?qualified$/i.test(qualification))
      throw invalidSourceRecord;
    const iso = when[3] + '-' + when[1].padStart(2, '0') + '-' + when[2].padStart(2, '0')
    if (!Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) throw invalidSourceRecord;
    if (rows.length && rows[0].situs !== situs) throw invalidSourceRecord;
    rows.push({ at, cells: fields.length, parcel, situs, date: iso, price: Number(price.slice(1).replace(/,/g, '')), use, year, heated })
  }
  if (!rows.length) throw invalidSourceRecord;
  rows.sort((a, b) => b.date.localeCompare(a.date))
  if (rows.some((r, i) => i && r.date === rows[i-1].date)) throw invalidSourceRecord;
  return rows
}

function parseSitus(situs) {
  const words = situs.toUpperCase().split(' ')
  const number = /^\d+[A-Z]?$/.test(words[0]) ? words.shift().replace(/^0$/, '') : null
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  let unit = null
  if (/^(?:UNIT|APT|STE|SUITE|#)$/.test(words.at(-2))) {
    unit = words.pop()
    words.pop()
    if (!/^(?=.*\d)[A-Z0-9-]+$/.test(unit) || /^0+$/.test(unit)) throw invalidSourceRecord;
  }
  const isType = word => suffixes.some(x => x.toUpperCase() === (variants[word] ?? word))
  // A condominium unit follows the street type without a label.
  if (words.length > 2 && /^(?:\d+[A-Z]?|[A-Z][/&][A-Z]|[A-DF-MO-RT-VX-Z])$/.test(words.at(-1)) && isType(words.at(-2)) &&
      !numberedRoad.test(words.slice(0, -1).join(' '))) {
    if (unit) throw invalidSourceRecord
    unit = words.pop()
  }
  const post = words.length > 1 && direction.test(words.at(-1)) ? words.pop() : null
  const type = words.length > 1 && isType(words.at(-1)) ? words.pop() : ''
  const pre = words.length > 1 && direction.test(words[0]) ? words.shift() : null
  return addressFor(number, words.join(' '), type, unit, pre, post)
}

async function mapPreparedRecord(helpers) {
  const { input, readCapture, writeJson } = helpers
  const [capture, extra] = input.captures.captures
  const id = input.parcel?.parcel_identifier
  if (extra || capture.name !== 'sales' || capture.request?.method !== 'GET' ||
      capture.request.url !== 'https://content.civicplus.com/api/assets/ga-henrycounty/c6bb7e03-7afa-47f0-b03e-4c5b2b2d5b44' || typeof id !== 'string' ||
      !/^[A-Z0-9]{3}[A-Z0-9-][0-9]{8}$/.test(id) || input.captures.request_identifier !== id)
    throw invalidSourceRecord
  const rows = transfers(JSON.parse(await readCapture('sales')), id)
  const current = rows[0]
  const address = parseSitus(current.situs)
  const property = { parcel_identifier: current.parcel, property_type: 'LandParcel', property_legal_description_text: null }
  if (['Residential', 'Commercial', 'Industrial', 'Agricultural'].includes(current.use)) property.property_usage_type = current.use
  if (/^\d{4}$/.test(current.year) && current.year >= 1700 && current.year <= 2026) {
    property.property_structure_built_year = Number(current.year)
    property.build_status = 'Improved'
  }
  if (/^[1-9]\d+$/.test(current.heated)) property.area_under_air = current.heated
  // Record which report cell fed each written field. Call it only for written fields: a mapped field missing from its
  // output fails the transform. Building facts sit in cells 6-9 of a full ten-cell row.
  const from = (row, cell, entity, ...fields) => {
    for (const field of fields) helpers.map('sales', [row.at, ...(cell === 'parcel' ? ['parcel'] : ['fields', cell])], { entity, field })
  }
  from(current, 'parcel', 'property', 'parcel_identifier')
  if (property.property_usage_type) from(current, 6, 'property', 'property_usage_type')
  if (property.property_structure_built_year) from(current, 8, 'property', 'property_structure_built_year', 'build_status')
  if (property.area_under_air) from(current, 9, 'property', 'area_under_air')
  from(current, 0, 'normalized_address', ...['street_number', 'street_name', 'street_suffix_type', 'street_pre_directional_text',
    'street_post_directional_text', 'unit_identifier'].filter(field => address[field]))
  const { link, cite } = await evidence(helpers, capture)
  await writeJson('property', property)
  await writeJson('normalized_address', address)
  await writeJson('file', { original_url: capture.request.url, name: 'Henry County 2025 Sales for 2026', file_format: 'pdf' })
  await link('property_has_address', 'property', 'normalized_address')
  // Sales History requires a location link. The report supplies no PLSS or lot fields.
  await writeJson('location', { township: null, range: null, section: null, block: null })
  await link('property_has_location', 'property', 'location')
  await link('property_has_file', 'property', 'file')
  // The location holds no value from the report: the group requires it, but nothing in the report evidences it.
  for (const name of ['property', 'normalized_address', 'file']) await cite(name)
  // Both direct relationships are singular. Earlier sales remain linked
  // to the same assessor source request and its embedded report.
  for (const [i, row] of rows.entries()) {
    const name = 'sales_history_' + (i + 1)
    from(row, 1, name, 'ownership_transfer_date')
    from(row, 2, name, 'purchase_price_amount')
    await helpers.writeJson(name, { ownership_transfer_date: row.date, purchase_price_amount: row.price })
    if (!i) {
      await link('property_has_sales_history', 'property', name)
      await link('sales_history_has_file', name, 'file')
    }
    await cite(name, 'sales_history')
  }
}

const invalidSourceRecord = Symbol("invalidSourceRecord")


export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  const input = context.input

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
