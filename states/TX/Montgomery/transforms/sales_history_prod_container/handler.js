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

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures
  if (captures.length !== 2) throw invalidSourceRecord;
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
  // Attribute the written fields of an entity to the key of the capture row that supplied them.
  const cite = (cap, row, key, entity, record, fields, type) => {
    for (const field of fields)
      if (record[field] != null) map(cap, ['results', row, key], { entity, field, ...(type && { class: type }) })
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
        x.primarySitus !== 1 ||
        x.inactive !== 0 ||
        x.active !== 'Yes',
    )
  )
    throw invalidSourceRecord;
  const year = Math.max(...roll.map((x) => Number(x.pYear)))
  const owners = roll.filter((x) => Number(x.pYear) === year)
  const current = owners[0]
  const at = roll.indexOf(current)
  // Use only MCAD's property address, from its component fields. The formatted line must agree with them.
  function situsOf(x) {
    const [number, prefix, name, suffix, secondary, city, state, zip] = [
      x.streetNum, x.streetPrefix, x.streetName, x.streetSuffix, x.streetSecondary, x.city, x.state, x.zip,
    ].map(clean)
    // The unit field can hold the direction after the street ("LOOP 336" "E").
    const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
    const post = direction.test(secondary) ? secondary : ''
    const street = [number, prefix, name, suffix].filter(Boolean).join(' ')
    const type = suffixes.find((s) => s.toUpperCase() === suffix)
    const postal = /^(?!00000|99999)(\d{5})(?:-(\d{4}))?$/.exec(zip)
    if (
      !/^(?:\d+[A-Z]?)?$/.test(number) ||
      (prefix && !direction.test(prefix)) ||
      !/^[A-Z0-9 .'-]*[A-Z][A-Z0-9 .'-]*$/.test(name) ||
      [name, city].some((v) => placeholder.test(v)) ||
      // The lexicon accepts an initial ("JOHN Q SAMPLE"), but no direction at either end.
      /\b(?:APT|UNIT|STE|PMB|NE|NW|SE|SW)\b|^[NSEW]\b|\b[NSEW]$/.test(name) ||
      // Some streets have no suffix ("301 CEDAR"). A suffix word left inside the name stays ambiguous.
      (suffix ? !type : suffixes.some((s) => name.split(' ').pop() === s.toUpperCase())) ||
      // Without a number, a name alone can be the subdivision.
      (/^0*$/.test(number) && !suffix && !post && !/^(?:FM|HIGHWAY|HWY|US HIGHWAY|LOOP|INTERSTATE) ?\d+$/.test(name)) ||
      (secondary && !post && !/^(?:APT|UNIT|STE|#) ?[A-Z0-9-]+$/.test(secondary)) ||
      clean(x.streetPrimary) !== street ||
      ![[street], [street, secondary]].some(
        (line) => clean(x.fullSitus) === clean([line.filter(Boolean).join(' '), city, state, zip].filter(Boolean).join(', ')),
      ) ||
      x.condoUnit ||
      x.mhSpaceNum ||
      (city && !/^[A-Z '-]+$/.test(city)) ||
      state !== 'TX' ||
      (zip && !postal) ||
      (x.country && !['US', 'USA', 'UNITED STATES'].includes(clean(x.country))) ||
      x.international
    )
      throw invalidSourceRecord;
    return {
      country_code: 'US',
      county_name: 'Montgomery',
      state_code: state,
      // The lexicon accepts a LandParcel without a number. The roll prints 0 for none.
      street_number: /^0*[A-Z]?$/.test(number) ? null : number,
      street_pre_directional_text: prefix || null,
      street_name: name,
      street_suffix_type: type ?? null,
      street_post_directional_text: post || null,
      unit_identifier: post ? null : secondary || null,
      city_name: city || null,
      postal_code: postal?.[1] ?? null,
      plus_four_postal_code: postal?.[2] ?? null,
      route_number: null,
    }
  }
  const situs = situsOf(current)
  // Every row was checked to carry this property ID. Earlier rolls can have another address or legal
  // description, before a split or a new street. Only the owners of the current roll must agree.
  for (const x of owners) {
    if (
      JSON.stringify(situsOf(x)) !== JSON.stringify(situs) ||
      ['geoID', 'legalDescription', 'lot', 'block', 'tract', 'additionalLegal', 'latitude', 'longitude', 'zoning'].some(
        (k) => clean(x[k]) !== clean(current[k]),
      )
    )
      throw invalidSourceRecord;
  }
  const property = {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: current.legalDescription || null,
  }
  if (clean(current.zoning)) property.zoning = clean(current.zoning)
  const { subdivision, ...position } = legalLot(current.legalDescription, current.lot, current.block)
  if (subdivision) property.subdivision = subdivision
  await emit('property', 'property', property, 'roll')
  cite('roll', at, 'pid', 'property', property, ['parcel_identifier'])
  cite('roll', at, 'legalDescription', 'property', property, ['property_legal_description_text', 'subdivision'])
  cite('roll', at, 'zoning', 'property', property, ['zoning'])
  await emit('normalized_address', 'normalized_address', situs, 'roll')
  for (const [key, fields] of [
    ['streetNum', ['street_number']],
    ['streetPrefix', ['street_pre_directional_text']],
    ['streetName', ['street_name']],
    ['streetSuffix', ['street_suffix_type']],
    ['streetSecondary', ['street_post_directional_text', 'unit_identifier']],
    ['city', ['city_name']],
    ['state', ['state_code']],
    ['zip', ['postal_code', 'plus_four_postal_code']],
  ])
    cite('roll', at, key, 'normalized_address', situs, fields)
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
  // A location without lot, block or coordinates holds nothing read from the roll, so it cites no source.
  if (['lot', 'block', 'latitude', 'longitude'].some((k) => location[k] != null)) {
    await emit('location', 'location', location, 'roll')
    for (const key of ['lot', 'block', 'latitude', 'longitude']) cite('roll', at, key, 'location', location, [key])
  } else await writeJson('location', location)
  await link('property_has_location', 'property', 'location')
  await link('property_has_address', 'property', 'normalized_address')
  await emit(
    'file',
    'file',
    { name: 'MCAD deeds ' + id, original_url: requests.deeds.url },
    'deeds',
  )
  await link('property_has_file', 'property', 'file')
  if (
    requests.deeds.method !== 'GET' ||
    requests.deeds.multiValueQueryString ||
    requests.deeds.url !==
      'https://prod-container.trueprodigyapi.com/public/property/' + id + '/deeds'
  )
    throw invalidSourceRecord;
  const deeds = JSON.parse(await readCapture('deeds')).results
  if (!Array.isArray(deeds)) throw Error('Missing deed results')
  const days = new Map()
  const seen = new Set()
  let latest
  for (const row of deeds) {
    const key = String(row.deedID)
    if (!/^\d+$/.test(key) || seen.has(key) || (row.pid != null && String(row.pid) !== id))
      throw invalidSourceRecord;
    seen.add(key)
    const day = row.deedDt?.split(' ')[0]
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || new Date(day).toISOString().slice(0, 10) !== day)
      throw invalidSourceRecord;
    if (!latest || day > latest) latest = day
    // The county keeps deleted deeds in the list. They transferred nothing.
    if (/DELET|VOID/i.test([row.deedType, row.deedDescription].join(' '))) continue
    if (!days.has(day)) days.set(day, [])
    days.get(day).push(row)
  }
  const dates = [...days.keys()].sort().reverse()
  // The roll can still name a deed that the county has deleted since.
  if (owners.some((x) => x.deedDt && ![dates[0], latest].includes(x.deedDt.split(' ')[0])))
    throw Error('Latest deed conflicts with property roll')
  if (!dates.length) throw noPublishedTransfer
  for (const [index, day] of dates.entries()) {
    const sale = 'sales_history_' + (index + 1)
    await emit('sales_history', sale, { ownership_transfer_date: day }, 'deeds')
    for (const row of days.get(day))
      map('deeds', ['results', deeds.indexOf(row), 'deedDt'], { entity: sale, field: 'ownership_transfer_date' })
    // The Sales History schema permits one primary link. Other transfer dates retain source links.
    if (index === 0) {
      await link('property_has_sales_history', 'property', sale)
      await link('sales_history_has_file', sale, 'file')
    }
  }
}

const invalidSourceRecord = Symbol("invalidSourceRecord")
const noPublishedTransfer = Symbol("noPublishedTransfer")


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
      map: (...args) => { pending.push(['map', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    if (error === noPublishedTransfer) return context.skip('NO_QUALIFYING_SALE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
