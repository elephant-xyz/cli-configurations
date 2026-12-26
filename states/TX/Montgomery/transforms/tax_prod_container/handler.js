function clean(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
}
const suffixes =
  'Ave Blvd Bnd Br Cir Ct Cv Dr Fwy Grn Hwy Ln Loop Park Pass Path Pkwy Pl Pt Rd Rdg Run Sq St Ter Trce Trl Way Xing'.split(
    ' ',
  )
const placeholder =
  /\b(?:UNKNOWN|UNNAMED|NO NAME|NOT AVAILABLE|NOT APPLICABLE|UNASSIGNED|UNAVAILABLE|NONE|NULL|TBD|UNDETERMINED|NOT ASSIGNED|NO ADDRESS|NO SITUS|UNADDRESSED|PLACEHOLDER|VACANT|N A|NA)\b/

// The county's lot field can name several lots, a part of one, or an old number. The legal description decides: lot,
// block and subdivision are published only when it names exactly one whole lot, tract or reserve and the fields agree.
// Otherwise they stay empty, and the legal description keeps the facts.
const designation = "((?!(?:OF|AT|IN|NO|ON|TO|PH)\\b)[A-Z]{1,2}|([A-Z])\\2\\2|(?=[A-Z-]*\\d)[A-Z0-9-]+)(?![\\w/'%-]|\\.\\d)"
const lotNames = new RegExp('\\b(?:LO?TS?|TRACTS?|TRT?S?|RES) (?:# ?)?' + designation + '|\\bRESERVE ([A-Z](?:-?\\d+)?)(?![\\w-])', 'g')
const blockNames = new RegExp('\\b(?:BLOCKS?|BLKS?|BKS?|BL) (?:# ?)?' + designation, 'g')
// "LOT 4, 5-A" goes on with another lot, "TR 17, 3.3200 ACRES" does not.
const another = /^ ?(?:,|&|;|\/|AND\b|THRU\b|TO\b) ?(?:[A-Z]|(?=[A-Z-]*\d)[A-Z0-9-]+)(?![\w'%-]|\.\d| ?(?:X|AC|ACR|ACRES?|FT|SQ|SQFT|FEET)\b)/
const partial = new RegExp("\\*|\\b(?:PTS?(?! \\d)|PARTS?|PORTIONS?|LESS|EXC|EXCEPT|SAVE|UND|SPLIT|FOR (?:AG|TIM(?:BER)?)|OF (?:LO?TS?|TR(?:AC)?TS?)|[NSEW] ?1?\\/2)\\b" +
  // "W 50FT LOT 12"
  "|\\d ?(?:FT|AC|ACR|ACRES?|'|%)(?![A-Z]).*\\b(?:LO?TS?|TR(?:AC)?TS?)\\b")
function legalLot(legalText, lotField, blockField) {
  const legal = clean(legalText)
  const only = (names) => {
    const [found, ...others] = legal.matchAll(names)
    const name = found?.[1] ?? found?.[3]
    const range = /^(\d+)-(\d+)$/.exec(name)
    return !name || others.length || another.test(legal.slice(found.index + found[0].length)) || (range && +range[1] < +range[2]) ? null : name
  }
  const plain = (text) => clean(text).replace(/^RES(?:ERVE)? /, '').replace(/(\d)-(?=[A-Z])|([A-Z])-(?=\d)/g, '$1$2')
  const agrees = (names, field) => !clean(field) || plain(only(names)) === plain(field)
  if (partial.test(legal) || !only(lotNames) || !agrees(lotNames, lotField) || !agrees(blockNames, blockField))
    return { lot: null, block: null, subdivision: null }
  return { lot: clean(lotField) || null, block: clean(blockField) || null, subdivision: /^(?!A\d{4}\b)(?:S\d+ - )?([^,#]+),\s*(?:BLOCK|LOT)\b/i.exec(legalText)?.[1] ?? null }
}

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  if (captures.length !== 1) throw invalidSourceRecord;
  const requests = Object.create(null)
  const refs = Object.create(null)
  let sequence = 0
  const link = (type, from, to) =>
    writeRelationship({ name: 'relationship_' + ++sequence, type, from, to })
  for (const entry of captures) {
    const { name, request } = entry
    if (requests[name]) throw Error('Duplicate capture')
    requests[name] = request
    const ref = 'source_http_request_' + sequence
    await writeJson(ref, request)
    const doc = input.capture_documents?.[name]
    if (!doc) throw Error('Use --embed-captures')
    await link('source_http_request_has_source_document', ref, doc)
    refs[name] = ref
  }
  const source = (type, key, cap) => link(type + '_has_source_http_request', key, refs[cap])
  async function emit(type, key, record, ...sources) {
    await writeJson(key, record)
    for (const cap of sources) await source(type, key, cap)
  }
  const request = requests.roll
  const id = request?.json?.pid?.value
  if (
    request?.url !== 'https://prod-container.trueprodigyapi.com/public/property/search' ||
    request.method !== 'POST' ||
    request.multiValueQueryString ||
    typeof id !== 'string' ||
    !/^[1-9]\d*$/.test(id) ||
    Object.keys(request.json).length !== 1 ||
    Object.keys(request.json.pid).length !== 2 ||
    request.json.pid.operator !== '='
  )
    throw invalidSourceRecord;
  const { results: roll, totalProperty } = JSON.parse(await readCapture('roll'))
  if (!Array.isArray(roll) || !roll.length || totalProperty?.propertyCount !== roll.length)
    throw Error('Incomplete property roll')
  if (
    roll.some(
      (x) =>
        String(x.pid) !== id ||
        x.webSuppression !== 0 ||
        x.confidential !== 0 ||
        x.confidentialName ||
        !/^\d{4}$/.test(x.pYear) ||
        x.propType !== 'R' ||
        x.inactive !== 0 ||
        x.active !== 'Yes',
    )
  )
    throw invalidSourceRecord;
  const year = Math.max(...roll.map((x) => Number(x.pYear)))
  const owners = roll.filter((x) => Number(x.pYear) === year)
  // Several owners give one row each. A value on which their rows disagree is unknown.
  const current = Object.fromEntries(
    Object.entries(owners[0]).map(([k, v]) => [k, owners.every((x) => clean(x[k]) === clean(v)) ? v : null]),
  )
  // Use only MCAD's property address, from its component fields. A part that is missing or unclear stays null.
  function situsOf(x) {
    let [number, prefix, name, suffix, secondary, city, zip, primary, full] = [
      x.streetNum, x.streetPrefix, x.streetName, x.streetSuffix, x.streetSecondary, x.city, x.zip, x.streetPrimary, x.fullSitus,
    ].map((v) => clean(x.primarySitus === 1 ? v : null))
    const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
    // The county also prints the street and the whole address. A part that they dispute is unknown.
    const line = [number, prefix, name, suffix].filter(Boolean).join(' ')
    const [printed, ...place] = full.split(/ ?, ?/)
    const street = (!primary || primary === line) && (!full || [line, clean(line + ' ' + secondary)].includes(printed))
    const placed = !full || place.join() === [city, clean(x.state), zip].filter(Boolean).join()
    // The first unit field can hold the direction after the street ("LOOP 336" "E").
    const post = direction.test(secondary) ? secondary : null
    const unit = (!post && secondary) || clean(x.primarySitus === 1 ? x.condoUnit || x.mhSpaceNum : null)
    if (/^0*$/.test(number)) {
      // Nothing says that a name alone is a street. It can hold the house number ("29135 FM 2978") or the subdivision.
      const [, first, rest] = /^(\d{3,}) ((?!(?:FM|HIGHWAY|HWY|LOOP)$)[A-Z].+)$/.exec(name) ?? []
      if (first && !suffix) [number, name] = [first, rest]
      else if (!suffix && !post && !/^(?:FM|HIGHWAY|HWY|US HIGHWAY|LOOP|INTERSTATE) ?\d+$/.test(name) &&
        ((!city && !zip) || clean(x.legalDescription).includes(name))) name = ''
    }
    const type = suffixes.find((s) => s.toUpperCase() === suffix)
    const known = street && /[A-Z]/.test(name) && !placeholder.test(name)
    city = city.replace(' & ', ' AND ')
    const postal = placed ? /^(?!00000|99999)(\d{5})(?:-(\d{4}))?$/.exec(zip) : null
    return {
      country_code: 'US',
      county_name: 'Montgomery',
      state_code: 'TX',
      // The lexicon accepts a LandParcel without a number. The roll prints 0 for none.
      street_number: street && /^(?!0+[A-Z]?$)\d[\dA-Z &/-]*$/.test(number) ? number : null,
      street_pre_directional_text: known && direction.test(prefix) ? prefix : null,
      street_name: known ? (type || !suffix ? name : name + ' ' + suffix) : null,
      street_suffix_type: (known && type) || null,
      street_post_directional_text: known ? post : null,
      unit_identifier: /^(?:(?:APT|UNIT|STE|#) ?)?[A-Z0-9-]+$/.test(unit) && !placeholder.test(unit) ? unit : null,
      city_name: placed && /^[A-Z '-]+$/.test(city) && !placeholder.test(city) ? city : null,
      postal_code: postal?.[1] ?? null,
      plus_four_postal_code: postal?.[2] ?? null,
      route_number: null,
    }
  }
  const situs = situsOf(current)
  const property = {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: current.legalDescription || null,
  }
  if (clean(current.zoning)) property.zoning = clean(current.zoning)
  const { subdivision, ...position } = legalLot(current.legalDescription, current.lot, current.block)
  if (subdivision) property.subdivision = subdivision
  await emit('property', 'property', property, 'roll')
  await emit('normalized_address', 'normalized_address', situs, 'roll')
  const location = {
    ...position,
    range: null,
    township: null,
    section: null,
  }
  if (
    Number(current.latitude) > 0 &&
    Number(current.latitude) <= 90 &&
    Number(current.longitude) < 0 &&
    Number(current.longitude) >= -180
  ) {
    location.latitude = Number(current.latitude)
    location.longitude = Number(current.longitude)
  }
  await emit('location', 'location', location, 'roll')
  await link('property_has_location', 'property', 'location')
  await link('property_has_address', 'property', 'normalized_address')
  await emit('file', 'file', { name: 'MCAD roll ' + id, original_url: requests.roll.url }, 'roll')
  await link('property_has_file', 'property', 'file')
  // The roll can repeat parcel values once per owner. Never add them together. Values that disagree are unknown.
  for (const pYear of new Set(roll.map((x) => x.pYear))) {
    const rows = roll.filter((x) => x.pYear === pYear)
    if (!rows.every((x) => x.valueReady === 1)) continue
    // The lexicon has no null for an unknown assessed or market value. It is left out.
    const value = (k) => (Number.isFinite(rows[0][k]) && rows.every((x) => x[k] === rows[0][k]) ? rows[0][k] : null)
    const key = 'tax_' + pYear
    await emit('tax', key, {
      tax_year: Number(pYear),
      property_land_amount: value('landValue'),
      property_building_amount: value('improvementValue'),
      property_assessed_value_amount: value('appraisedValue') ?? undefined,
      property_market_value_amount: value('marketValue') ?? undefined,
      monthly_tax_amount: null,
      period_start_date: null,
      period_end_date: null,
    }, 'roll')
    await link('property_has_tax', 'property', key)
    await link('tax_has_file', key, 'file')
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
  // Other consumers use these captures from the same unchanged source archive.
  const other = new Set(["deeds"])
  const captures = archive.captures.filter(capture => !other.has(capture.name))
  if (!captures.length) return context.reject('MISSING_REQUIRED_CAPTURE')
  const input = { ...context.input, captures: { ...archive, captures } }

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
