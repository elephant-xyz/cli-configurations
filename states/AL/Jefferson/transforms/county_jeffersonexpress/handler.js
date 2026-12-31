const tidy = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const upper = (value) => tidy(value).toUpperCase()
const parcelKey = (value) => tidy(value).replace(/[ .-]/g, '')
function street(value) {
  const tokens = upper(value).replace(/\./g, '').split(' ')
  const street_number = tokens.shift()
  const direction = /^(N|S|E|W|NE|SE|NW|SW)$/
  const post = direction.test(tokens.at(-1)) ? tokens.pop() : null
  const pre = direction.test(tokens[0]) && tokens.length > 2 ? tokens.shift() : null
  const names = {
    AVENUE: 'AVE',
    CIRCLE: 'CIR',
    COURT: 'CT',
    DRIVE: 'DR',
    STREET: 'ST',
    LANE: 'LN',
    ROAD: 'RD',
    BOULEVARD: 'BLVD',
    PLACE: 'PL',
    PARKWAY: 'PKWY',
    TRAIL: 'TRL',
    HIGHWAY: 'HWY',
    TERRACE: 'TER',
  }
  let suffix = names[tokens.at(-1)] || tokens.at(-1)
  if (
    tokens.length > 1 &&
    /^(AVE|CIR|CT|DR|ST|LN|RD|BLVD|PL|PKWY|TRL|HWY|TER|WAY|TRCE|PT|CV|LOOP|PASS|PATH|RDG|RUN|GLN|SQ|BND|GRV|XING)$/.test(
      suffix,
    )
  )
    tokens.pop()
  else suffix = null
  if (
    !/^[1-9]\d*[A-Z]?$/.test(street_number) ||
    !tokens.length ||
    /[;,&/]|\bP\.?O\.? BOX\b/i.test(value) ||
    !/[A-Z]/.test(tokens.join(' ')) ||
    /\b(UNKNOWN|UNASSIGNED|VACANT|TBD|NONE|NULL|NA|N\/A|NO ADDRESS|NO SITUS|NOT AVAILABLE|UNDETERMINED|UNNAMED|UNADDRESSED|NO NAME|NOT ASSIGNED|NO STREET|ADDRESS PENDING|UNAVAILABLE)\b/.test(
      upper(value),
    ) ||
    /#|\b(APT|STE|SUITE|UNIT|BLDG)\b/i.test(value)
  )
    throw invalidSourceRecord;
  return {
    street_number,
    street_name: tokens.join(' '),
    street_suffix_type: suffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
  }
}
function situs(card) {
  const city = upper(card.PropCity)
  const zip = /^(\d{5})(?:-?(\d{4}))?$/.exec(tidy(card.PropZip))
  if (
    upper(card.PropState) !== 'AL' ||
    !zip ||
    /^(00000|99999)$/.test(zip[1]) ||
    (city &&
      (!/^[A-Z][A-Z '-]+$/.test(city) ||
        /^(UNKNOWN|NONE|NULL|NA|N A|UNASSIGNED|NOT AVAILABLE|TBD)$/.test(city)))
  )
    throw Error('Invalid property locality')
  let line = upper(card.PropAddr1)
  const unit = /(?:^|\s)(?:APT\.?|UNIT|STE\.?|SUITE|#)\s*#?([A-Z0-9-]+)$/
  const inline = unit.exec(line)
  const second = upper(card.PropAddr2)
  const other = unit.exec(second)
  if ((second && (!other || other.index !== 0)) || (inline && other && inline[1] !== other[1]))
    throw Error('Ambiguous property unit')
  if (inline) line = line.slice(0, inline.index)
  const unit_identifier = inline?.[1] || other?.[1] || null
  if (unit_identifier && /^(0+|NONE|NA|TBD|UNKNOWN|NULL)$/.test(unit_identifier))
    throw Error('Invalid property unit')
  return {
    ...street(line),
    unit_identifier,
    city_name: city || null,
    state_code: upper(card.PropState),
    postal_code: zip[1],
    plus_four_postal_code: zip[2] && zip[2] !== '0000' ? zip[2] : null,
    county_name: 'Jefferson',
    country_code: 'US',
    route_number: null,
  }
}
// The assessor's lot when it is not simply the first lot printed in the legal description, such as
// "5-B" or "6&7". The field is short, so a longer list is cut off: "14&" for "LOTS 14 & 15 & 16".
// Read those from the legal description, up to any earlier plat it resurveys.
function assessedLot(lot, legal) {
  if (!/[&-]$/.test(lot)) return lot
  const number = String.raw`\d+[A-Z]?\b(?![.'"/%]|\s*(?:\d+\s*)?(?:FT|FEET|IN|INCHES|AC|ACS|ACRES)\b)`
  const joiner = String.raw`\s*(?:,\s*&|&|,|\bAND\b|\bTHRU\b|\bTO\b|-|\s)\s*`
  const found = new RegExp(String.raw`\bLOTS?\s+(${number}(?:${joiner}${number})*)`, 'g')
  const lots = [...upper(legal).split(/\bRESUR/)[0].matchAll(found)].map((m) => m[1])
  const first = /^\d+[A-Z]?/.exec(lot)?.[0]
  const named = lots.join(' & ').match(/\d+[A-Z]?/g) || []
  return named.includes(first) ? [...new Set(lots)].join(' & ') : lot.replace(/[&-]+$/, '')
}
// Record that `path` in capture `name` fed `fields` of entity `key`, of class `type`. Call it only for written fields:
// a mapped field missing from its output fails the transform.
const attribution = (map) => (name, path, type, key, ...fields) => {
  for (const field of fields) map(name, path, { entity: key, field, class: type })
}
// Attribute a written situs or mailing address to the card columns it came from.
function mapAddress(from, name, key, address, columns) {
  const [line, second, city, state, zip] = columns
  const parts = ['street_number', 'street_name', 'street_suffix_type', 'street_pre_directional_text',
    'street_post_directional_text'].filter((f) => address[f])
  from(name, [0, line], 'normalized_address', key, ...parts)
  if (address.unit_identifier) {
    const inline = /(?:^|\s)(?:APT\.?|UNIT|STE\.?|SUITE|#)\s*#?([A-Z0-9-]+)$/.test(upper(address.line))
    from(name, [0, inline ? line : second], 'normalized_address', key, 'unit_identifier')
  }
  if (address.city_name) from(name, [0, city], 'normalized_address', key, 'city_name')
  from(name, [0, state], 'normalized_address', key, 'state_code')
  from(name, [0, zip], 'normalized_address', key, ...['postal_code', 'plus_four_postal_code'].filter((f) => address[f]))
}
async function assessment({ input, map, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  if (new Set(captures.map((c) => c.name)).size !== captures.length)
    throw invalidSourceRecord;
  const req = (name) => captures.find((c) => c.name === name)?.request
  const parcelno = req('years')?.json?.parcelno
  if (
    typeof parcelno !== 'string' ||
    !/^\d{2} \d{2} \d{2} \d \d{3} \d{3}\.\d{3}$/.test(parcelno) ||
    req('years').json.proptype !== 'RP'
  )
    throw invalidSourceRecord;
  const id = parcelKey(parcelno)
  const host = 'https://jeffersonexpress.capturecama.com'
  async function rows(name, method, year, building) {
    const request = req(name),
      body = request?.json
    if (!request) throw invalidSourceRecord
    const records = JSON.parse(await readCapture(name))
    if (
      request?.url !== host + '/Get' + method ||
      request.method !== 'POST' ||
      body?.parcelno !== parcelno ||
      body.tenantUrl !== 'https://eringcapture.jccal.org' ||
      body.expressUrl !== host ||
      (year != null && body.recordyear !== year) ||
      (building && body.bldgid !== building.Id) ||
      !Array.isArray(records) ||
      records.some(
        (r) =>
          (name !== 'years' && !r.ParcelNo && !r.ParcelNum) ||
          [r.ParcelNo, r.ParcelNum].some(
            (v) => v != null && (typeof v !== 'string' || v.trim() !== parcelno),
          ) ||
          (year != null && r.RecordYear !== year) ||
          (building &&
            (r.BldgNo !== building.BldgNo ||
              [r.BuildingId, r.BldgId].some((v) => v != null && v !== building.Id))),
      )
    )
      throw invalidSourceRecord;
    return records
  }
  const years = await rows('years', 'ParcelSpecificSearchYears')
  const values = years.map((r) => r.RecordYear)
  if (
    !values.length ||
    values.some((y) => !Number.isInteger(y) || y < 1900) ||
    new Set(values).size !== values.length
  )
    throw invalidSourceRecord
  const year = Math.max(...values)
  const cards = await rows('current', 'ParcelDetail', year)
  if (cards.length !== 1) throw invalidSourceRecord
  const current = cards[0],
    address = situs(current)
  const from = attribution(map)
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  const source = (name) => 'source_http_request_' + name.replace(/-/g, '_')
  for (const { name, request } of captures) {
    await writeJson(source(name), request)
    if (input.capture_documents?.[name])
      await link(
        'source_http_request_has_source_document',
        source(name),
        input.capture_documents[name],
      )
  }
  async function emit(type, name, fields, ...sources) {
    await writeJson(name, fields)
    for (const n of sources) await link(type + '_has_source_http_request', name, source(n))
  }
  mapAddress(from, 'current', 'normalized_address', { ...address, line: current.PropAddr1 },
    ['PropAddr1', 'PropAddr2', 'PropCity', 'PropState', 'PropZip'])
  await emit('normalized_address', 'normalized_address', address, 'current')
  async function property(extra = {}, ...sources) {
    const legal = tidy(current.MetesBounds)
    from('current', [0, 'ParcelNo'], 'property', 'property', 'parcel_identifier')
    if (legal) from('current', [0, 'MetesBounds'], 'property', 'property', 'property_legal_description_text')
    if (tidy(current.SubDiv1)) from('current', [0, 'SubDiv1'], 'property', 'property', 'subdivision')
    await emit(
      'property',
      'property',
      {
        parcel_identifier: id,
        property_type: 'LandParcel',
        property_legal_description_text: legal || null,
        subdivision: tidy(current.SubDiv1) || undefined,
        ...extra,
      },
      'current',
      ...sources,
    )
    await link('property_has_address', 'property', 'normalized_address')
    const field = (v) => (tidy(v) && !/^0+(\.0+)?$/.test(tidy(v)) ? tidy(v) : null)
    const printedLot = /\bLOTS?\s+([0-9]+[A-Z]?)(?=\s|$)/i.exec(legal)?.[1]
    const lot1 = field(current.Lot1)
    const assessed = printedLot && lot1 && printedLot !== lot1 && assessedLot(lot1, legal)
    const listed = /\bLOTS\s+([\dA-Z]+\s*&\s*[\dA-Z]+)/i.exec(legal)?.[1]
    const lots = [field(current.Lot1), field(current.Lot2)].filter(Boolean).join(' & ')
    const lot = assessed || listed || lots || null
    const location = {
      lot,
      block: field(current.Block1) || /\bBLK (\w+)/.exec(legal)?.[1] || null,
      section: field(current.Sec1),
      township: field(current.Township1),
      range: field(current.Range1),
    }
    const card = (key, ...fields) => from('current', [0, key], 'location', 'location', ...fields)
    if (assessed) {
      card('Lot1', 'lot')
      if (/[&-]$/.test(lot1)) card('MetesBounds', 'lot')
    } else if (listed) card('MetesBounds', 'lot')
    else for (const key of ['Lot1', 'Lot2']) if (field(current[key])) card(key, 'lot')
    if (location.block) card(field(current.Block1) ? 'Block1' : 'MetesBounds', 'block')
    for (const [key, f] of [['Sec1', 'section'], ['Township1', 'township'], ['Range1', 'range']])
      if (location[f]) card(key, f)
    // Cite the card only when the location holds a value read from it.
    const cited = Object.values(location).some((v) => v != null)
    await emit('location', 'location', location, ...(cited ? ['current'] : []))
    await link('property_has_location', 'property', 'location')
  }
  return { id, req, emit, link, rows, year, years, current, address, property, from }
}
function party(value, lastFirst = false) {
  const name = tidy(value)
  if (/\b(LLC|INC|CORP|LTD|LP|COMPANY|BANK|CO LP|CORPORATION|PARTNERSHIP)\b/i.test(name))
    return ['company', { name, sunbiz_document_number: null }]
  const parts = upper(value).replace(/[.,]/g, '').split(' ')
  const suffix = { JR: 'Jr.', SR: 'Sr.', II: 'II', III: 'III', IV: 'IV' }[parts.at(-1)]
  if (suffix) parts.pop()
  if (
    parts.length < 2 ||
    parts.length > 4 ||
    parts.some((p) => !/^[A-Z]+(?:['-][A-Z]+)*$/.test(p) || /^(AND|ET|AL|TRUST|ESTATE)$/.test(p))
  )
    return null
  const title = (s) => s.toLowerCase().replace(/(^|['-])[a-z]/g, (c) => c.toUpperCase())
  const last = lastFirst ? parts.shift() : parts.pop()
  const person = {
    birth_date: null,
    first_name: null,
    last_name: null,
    middle_name: null,
    prefix_name: null,
    suffix_name: null,
    us_citizenship_status: null,
    veteran_status: null,
  }
  person.first_name = title(parts.shift())
  person.middle_name = parts.map(title).join(' ') || null
  person.last_name = title(last)
  person.suffix_name = suffix || null
  return ['person', person]
}

async function transfers(c, onDeed) {
  const deeds = await c.rows('deeds', 'DeedDetail')
  if (
    new Set(deeds.map((d) => d.Id)).size !== deeds.length ||
    deeds.some((d) => !Number.isSafeInteger(d.Id))
  )
    throw invalidSourceRecord;
  const row = new Map(deeds.map((d, k) => [d, k]))
  deeds.sort((a, b) => b.SaleDate.localeCompare(a.SaleDate))
  for (const [i, d] of deeds.entries()) {
    if (d.InstrNum != null && typeof d.InstrNum !== 'string') throw Error('Invalid instrument type')
    if (d.SalePrice != null && (!Number.isFinite(d.SalePrice) || d.SalePrice < 0))
      throw Error('Invalid sale price')
    const date = d.SaleDate.slice(0, 10)
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date)
      throw invalidSourceRecord;
    const sale = 'sales_history_' + i
    c.from('deeds', [row.get(d), 'SaleDate'], 'sales_history', sale, 'ownership_transfer_date')
    if (d.SalePrice > 0) c.from('deeds', [row.get(d), 'SalePrice'], 'sales_history', sale, 'purchase_price_amount')
    await c.emit(
      'sales_history',
      sale,
      {
        ownership_transfer_date: date,
        purchase_price_amount: d.SalePrice > 0 ? d.SalePrice : undefined,
      },
      'deeds',
    )
    await c.link('property_has_sales_history', 'property', sale)
    // Older deeds are typed as book-page or book/page; the recorder's own link drops the separator.
    const instrument = tidy(d.InstrNum)
      .replace(/^(\d+)[-/](\d+)$/, '$1$2')
      .replace(/^0+$/, '')
    if (
      instrument &&
      ((tidy(d.DBook) && tidy(d.DPage) && tidy(d.DBook) + tidy(d.DPage) !== instrument) ||
        (d.DeedUrl && !d.DeedUrl.endsWith('quickSearchSelection=%3A%22' + instrument + '%22')))
    )
      throw invalidSourceRecord;
    const file = 'file_record_' + i
    if (
      instrument &&
      d.DeedUrl?.startsWith('https://landmarkweb.jccal.org/LandmarkWeb/search/index?')
    ) {
      await c.emit(
        'file',
        file,
        { name: 'Jefferson County recorded instrument ' + instrument, original_url: d.DeedUrl },
        'deeds',
      )
    }
    await onDeed(
      d,
      i,
      row.get(d),
      sale,
      instrument,
      instrument && d.DeedUrl?.startsWith('https://landmarkweb.jccal.org/LandmarkWeb/search/index?')
        ? file
        : null,
    )
  }
}

const positive = (n) => (Number.isFinite(n) && n > 0 ? n : null)
// The schema takes building areas in whole square feet only.
const wholeFeet = (n) => positive(Math.round(n))
const residential = (b) =>
  /^(SINGLE FAMILY|GARDEN HOME|DUPLEX|TOWNHOUSE|APARTMENT)$/.test(upper(b.BldgTypeDesc))
function propertyDetails(buildings) {
  if (buildings.length !== 1) return {}
  const b = buildings[0],
    duplex = upper(b.BldgTypeDesc) === 'DUPLEX'
  return {
    build_status: positive(b.YrBuilt) ? 'Improved' : undefined,
    property_usage_type: residential(b) ? 'Residential' : undefined,
    property_structure_built_year: positive(b.YrBuilt) || undefined,
    structure_form: duplex ? 'Duplex' : undefined,
    number_of_units: duplex
      ? 2
      : upper(b.BldgTypeDesc) === 'SINGLE FAMILY'
        ? 1
        : positive(b.NumApts) || undefined,
  }
}
// The space each assessor label names, first match wins. A label that matches nothing names no space.
const PART_SPACES = [
  [/^BASEMENT/, 'Basement'],
  [/^ATTACHED GARAGE/, 'Attached Garage'],
  [/^CARPORT/, 'Carport'],
  [/^UTILITY ROOM/, 'Utility Closet'],
  [/^OPEN PORCH/, 'Open Porch'],
  [/PORCH/, 'Porch'],
  [/STOOP/, 'Stoop'],
  [/UTILITY SHED/, 'Shed'],
  [/DECK/, 'Deck'],
  [/^UPPER FLOOR/, 'Floor'],
  [/PATIO/, 'Patio'],
]
const ACCESSORY_SPACES = [
  [/CARPORT/, 'Carport'],
  [/^GARAGE/, 'Detached Garage'],
  [/^UTILITY/, 'Shed'],
  [/^BARN/, 'Barn'],
  [/^POOL\b/, 'Outdoor Pool'],
]
const spaceFor = (label, spaces) => spaces.find(([pattern]) => pattern.test(label))?.[1] || null
// The finish the label states, or null when a basement or garage states none. The county counts
// upper floors in the living area.
function partFinished(label, type) {
  if (/NO FINISH|UNFINISHED|DIRT FLOOR/.test(label)) return false
  if (/FINISHED INTERIOR|INTERIOR FINISH|NORMAL LIVING AREA|FULL FINISH|LIVING QUARTERS/.test(label))
    return true
  if (type === 'Floor') return true
  return /Basement|Garage/.test(type) ? null : false
}
async function details(c) {
  const buildings = await c.rows('buildings', 'BldgDetail', c.year)
  if (
    new Set(buildings.map((b) => b.BldgNo)).size !== buildings.length ||
    new Set(buildings.map((b) => b.Id)).size !== buildings.length ||
    buildings.some((b) => !Number.isSafeInteger(b.Id) || !/^\d+$/.test(b.BldgNo))
  )
    throw invalidSourceRecord;
  const misc = await c.rows('misc', 'MiscImpDetail', c.year)
  if (misc.some((m) => !buildings.some((b) => m.BldgId === b.Id && m.BldgNo === b.BldgNo)))
    throw invalidSourceRecord;
  c.from('current', [0, 'ParcelNo'], 'parcel', 'parcel', 'parcel_identifier')
  await c.emit('parcel', 'parcel', { parcel_identifier: c.id }, 'current')
  const extra = propertyDetails(buildings)
  const only = (column, ...fields) => c.from('buildings', [0, column], 'property', 'property', ...fields)
  if (extra.property_structure_built_year) only('YrBuilt', 'property_structure_built_year', 'build_status')
  if (extra.property_usage_type) only('BldgTypeDesc', 'property_usage_type')
  if (extra.structure_form) only('BldgTypeDesc', 'structure_form')
  if (extra.number_of_units) only(/^(DUPLEX|SINGLE FAMILY)$/.test(upper(buildings[0].BldgTypeDesc)) ? 'BldgTypeDesc' : 'NumApts', 'number_of_units')
  await c.property(extra, 'buildings')
  await c.link('property_has_parcel', 'property', 'parcel')
  if (buildings.reduce((sum, b) => sum + b.TotalValue, 0) !== c.current.TotalBldgValue)
    throw Error('Building value conflict')
  for (const [i, b] of buildings.entries()) {
    const num = b.BldgNo,
      app = 'appendage-' + num,
      units = 'constunits-' + num,
      ext = 'extfeature-' + num
    const parts = await c.rows(app, 'AppendageDetail', c.year, b)
    const materials = await c.rows(units, 'ConstUnitsDetail', c.year, b)
    const features = await c.rows(ext, 'ExtFeatureDetail', c.year, b)
    if (
      buildings.length === 1 &&
      (c.current.TotalLivingArea !== b.TotalLivingArea || c.current.TotalHCArea !== b.TotalHCArea)
    )
      throw Error('Conflicting building area')
    const main = 'property_improvement_' + i
    async function improvement(key, type, action, ...source) {
      await c.emit(
        'property_improvement',
        key,
        {
          improvement_type: type,
          improvement_action: action,
          improvement_status: null,
          contractor_type: null,
          completion_date: null,
        },
        ...source,
      )
      await c.link('property_has_property_improvement', 'property', key)
    }
    if (b.PctCompCond !== 100 || b.PctIntCond !== 100 || !positive(b.TotalLivingArea))
      throw Error('Unverified living space completion')
    if (!positive(b.YrBuilt) || !positive(b.TotalArea))
      throw Error('Missing construction year or area')
    const construction = residential(b) ? 'ResidentialConstruction' : 'GeneralBuilding'
    const bldg = (column, type, key, ...fields) => c.from('buildings', [i, column], type, key, ...fields)
    bldg('BldgTypeDesc', 'property_improvement', main, 'improvement_type')
    await improvement(main, construction, 'New', 'buildings')
    if (b.YrRemodeled > 0) {
      const remodel = main + '_remodel'
      bldg('BldgTypeDesc', 'property_improvement', remodel, 'improvement_type')
      await improvement(remodel, construction, 'Alteration', 'buildings')
    }
    const index = {}
    const building = 'layout_building_' + i
    async function space(type, key, data, source) {
      index[type] = (index[type] || 0) + 1
      const layout = {
        space_type: null,
        space_type_index: null,
        flooring_material_type: null,
        size_square_feet: null,
        has_windows: null,
        window_design_type: null,
        window_material_type: null,
        window_treatment_type: null,
        is_finished: null,
        furnished: null,
        paint_condition: null,
        flooring_wear: null,
        clutter_level: null,
        visible_damage: null,
        countertop_material: null,
        cabinet_style: null,
        fixture_finish_quality: null,
        design_style: null,
        natural_light_quality: null,
        decor_elements: null,
        pool_type: null,
        pool_equipment: null,
        spa_type: null,
        safety_features: null,
        view_type: null,
        lighting_features: null,
        condition_issues: null,
        is_exterior: null,
        pool_condition: null,
        pool_surface_type: null,
        pool_water_quality: null,
      }
      Object.assign(
        layout,
        {
          // Completed appraised living space is interior. Open exterior areas
          // and carports have no finished interior.
          is_exterior: type === 'Carport',
          is_finished: type !== 'Carport',
          space_type: type,
          space_type_index: String(index[type]),
          building_number: Number(num),
        },
        data,
      )
      await c.emit('layout', key, layout, source)
      await c.link('property_has_layout', 'property', key)
      if (key !== building) await c.link('layout_has_layout', building, key)
    }
    bldg('YrBuilt', 'layout', building, 'built_year')
    bldg('BldgNo', 'layout', building, 'building_number')
    if (wholeFeet(b.TotalArea)) bldg('TotalArea', 'layout', building, 'total_area_sq_ft')
    if (wholeFeet(b.TotalLivingArea)) bldg('TotalLivingArea', 'layout', building, 'livable_area_sq_ft')
    if (wholeFeet(b.TotalHCArea)) bldg('TotalHCArea', 'layout', building, 'area_under_air_sq_ft')
    // Each room exists because the building's count column says so.
    const room = (column, key) => bldg(column, 'layout', key, 'space_type', 'building_number')
    await space(
      'Building',
      building,
      {
        built_year: b.YrBuilt,
        total_area_sq_ft: wholeFeet(b.TotalArea),
        livable_area_sq_ft: wholeFeet(b.TotalLivingArea),
        area_under_air_sq_ft: wholeFeet(b.TotalHCArea),
      },
      'buildings',
    )
    for (let j = 0; j < b.NumBedrooms; j++) {
      room('NumBedrooms', 'layout_bed_' + i + '_' + j)
      await space('Bedroom', 'layout_bed_' + i + '_' + j, { is_exterior: false }, 'buildings')
    }
    for (let j = 0; j < Math.floor(b.NumBaths); j++) {
      room('NumBaths', 'layout_bath_' + i + '_' + j)
      await space(
        'Full Bathroom',
        'layout_bath_' + i + '_' + j,
        { is_exterior: false },
        'buildings',
      )
    }
    if (b.NumBaths % 1 === 0.5) {
      room('NumBaths', 'layout_half_' + i)
      await space(
        'Half Bathroom / Powder Room',
        'layout_half_' + i,
        { is_exterior: false },
        'buildings',
      )
    }
    const structure = {
      architectural_style_type: null,
      attachment_type: null,
      exterior_wall_material_primary: null,
      exterior_wall_material_secondary: null,
      exterior_wall_condition: null,
      exterior_wall_insulation_type: null,
      flooring_material_primary: null,
      flooring_material_secondary: null,
      subfloor_material: null,
      flooring_condition: null,
      interior_wall_structure_material: null,
      interior_wall_surface_material_primary: null,
      interior_wall_surface_material_secondary: null,
      interior_wall_finish_primary: null,
      interior_wall_finish_secondary: null,
      interior_wall_condition: null,
      roof_covering_material: null,
      roof_underlayment_type: null,
      roof_structure_material: null,
      roof_design_type: null,
      roof_condition: null,
      roof_age_years: null,
      gutters_material: null,
      gutters_condition: null,
      roof_material_type: null,
      foundation_type: null,
      foundation_material: null,
      foundation_waterproofing: null,
      foundation_condition: null,
      ceiling_structure_material: null,
      ceiling_surface_material: null,
      ceiling_insulation_type: null,
      ceiling_height_average: null,
      ceiling_condition: null,
      exterior_door_material: null,
      interior_door_material: null,
      window_frame_material: null,
      window_glazing_type: null,
      window_operation_type: null,
      window_screen_material: null,
      primary_framing_material: null,
      secondary_framing_material: null,
      structural_damage_indicators: null,
    }
    structure.number_of_buildings = buildings.length
    structure.number_of_stories = positive(b.NumStories)
    if (b.GroundFloorArea > 0 && b.GroundFloorArea + b.UpperFloorArea === b.TotalLivingArea) {
      structure.finished_base_area = wholeFeet(b.GroundFloorArea)
      structure.finished_upper_story_area = wholeFeet(b.UpperFloorArea)
    }
    const ranked = (name) =>
      [...materials.entries()]
        .filter(([, m]) => m.Category === name)
        .sort(([, a], [, b]) => b.Usage - a.Usage)
    const category = (name) => ranked(name).map(([, m]) => upper(m.SubCategory))
    // Attribute `fields` to the `n`th material of a category, by usage.
    const material = (type, key, name, n, ...fields) =>
      c.from(units, [ranked(name)[n][0], 'SubCategory'], type, key, ...fields)
    const walls = category('EXTERIOR WALLS')
    const cladding = (s) =>
      ({
        'BRICK ON WOOD': 'Brick',
        'VINYL SIDING': 'Vinyl Siding',
        'CEDAR, BEVELED': 'Wood Siding',
        'ALUMINUM SIDING': 'Metal Siding',
      })[s] || null
    structure.exterior_wall_material_primary = cladding(walls[0])
    structure.exterior_wall_material_secondary =
      { Brick: 'Brick Accent', 'Vinyl Siding': 'Vinyl Accent' }[cladding(walls[1])] || null
    if (category('FOUNDATION')[0] === 'SLAB') structure.foundation_type = 'Slab on Grade'
    if (category('ROOF TYPE')[0] === 'HIP-GABLE') structure.roof_design_type = 'Combination'
    if (/^ASPHALT SHINGLES/.test(category('ROOF MATERIAL')[0]))
      structure.roof_material_type = 'Shingle'
    if (/^CARPET/.test(category('FLOORS')[0])) structure.flooring_material_primary = 'Carpet'
    const finish = category('INTERIOR FINISH')[0]
    structure.interior_wall_surface_material_primary = /^DRYWALL/.test(finish)
      ? 'Drywall'
      : /^PLASTER/.test(finish)
        ? 'Plaster'
        : null
    const basements = []
    for (const [j, p] of parts.entries()) {
      const label = upper(p.AppDesc)
      const type = spaceFor(label, PART_SPACES)
      const finished = type && partFinished(label, type)
      // Leave out a part whose space or finish the label does not say. The building still stands.
      if (!type || finished === null) continue
      if (type === 'Basement' && label.includes('NO FINISH')) {
        structure.unfinished_basement_area = (structure.unfinished_basement_area || 0) + Math.round(p.Area)
        basements.push(j)
      }
      const key = 'layout_appendage_' + i + '_' + j
      c.from(app, [j, 'AppDesc'], 'layout', key, 'space_type', 'is_exterior', 'is_finished')
      c.from(app, [j, 'BldgNo'], 'layout', key, 'building_number')
      if (positive(p.Area)) c.from(app, [j, 'Area'], 'layout', key, 'size_square_feet')
      await space(
        type,
        'layout_appendage_' + i + '_' + j,
        {
          size_square_feet: positive(p.Area),
          is_exterior: /Porch|Deck|Patio|Stoop|Carport/.test(type),
          is_finished: finished,
        },
        app,
      )
    }
    for (const [j, m] of misc.entries()) {
      if (m.BldgId !== b.Id) continue
      // A misc improvement holds only constants: write it without citing the misc capture.
      await improvement(main + '_misc_' + j, 'GeneralBuilding', null)
      const type = spaceFor(upper(m.SubCategory), ACCESSORY_SPACES)
      // Paving, fences and similar items are improvements, not spaces.
      if (!type) continue
      const accessory = (column, ...fields) => c.from('misc', [j, column], 'layout', 'layout_misc_' + j, ...fields)
      accessory('SubCategory', 'space_type', 'is_exterior')
      accessory('BldgNo', 'building_number')
      if (positive(m.Size)) accessory('Size', 'size_square_feet')
      if (positive(m.YrBuilt)) accessory('YrBuilt', 'built_year')
      await space(
        type,
        'layout_misc_' + j,
        {
          size_square_feet: positive(m.Size),
          built_year: positive(m.YrBuilt),
          is_exterior: /Carport|Pool/.test(type),
          is_finished: false,
        },
        'misc',
      )
    }
    const key = 'structure_' + i
    for (const k of buildings.keys()) c.from('buildings', [k, 'BldgNo'], 'structure', key, 'number_of_buildings')
    if (structure.number_of_stories) bldg('NumStories', 'structure', key, 'number_of_stories')
    if (structure.finished_base_area) bldg('GroundFloorArea', 'structure', key, 'finished_base_area')
    if (structure.finished_upper_story_area) bldg('UpperFloorArea', 'structure', key, 'finished_upper_story_area')
    if (structure.exterior_wall_material_primary)
      material('structure', key, 'EXTERIOR WALLS', 0, 'exterior_wall_material_primary')
    if (structure.exterior_wall_material_secondary)
      material('structure', key, 'EXTERIOR WALLS', 1, 'exterior_wall_material_secondary')
    for (const [name, field] of [['FOUNDATION', 'foundation_type'], ['ROOF TYPE', 'roof_design_type'],
      ['ROOF MATERIAL', 'roof_material_type'], ['FLOORS', 'flooring_material_primary'],
      ['INTERIOR FINISH', 'interior_wall_surface_material_primary']])
      if (structure[field]) material('structure', key, name, 0, field)
    for (const j of basements) {
      c.from(app, [j, 'Area'], 'structure', key, 'unfinished_basement_area')
      c.from(app, [j, 'AppDesc'], 'structure', key, 'unfinished_basement_area')
    }
    await c.emit('structure', key, structure, 'buildings', units, app)
    await c.link('layout_has_structure', building, key)
    if (i === 0) await c.link('property_has_structure', 'property', key)
    const utility = {
      cooling_system_type: null,
      heating_system_type: null,
      public_utility_type: null,
      sewer_type: null,
      water_source_type: null,
      plumbing_system_type: null,
      plumbing_system_type_other_description: null,
      electrical_panel_capacity: null,
      electrical_wiring_type: null,
      hvac_condensing_unit_present: null,
      electrical_wiring_type_other_description: null,
      solar_panel_type: null,
      solar_panel_type_other_description: null,
      smart_home_features: null,
      smart_home_features_other_description: null,
      hvac_unit_condition: null,
      hvac_unit_issues: null,
    }
    if (features.some((f) => f.SubCategory === 'HEAT/AC FHA/AC')) {
      utility.heating_system_type = 'Central'
      utility.cooling_system_type = 'CentralAir'
    }
    if (category('PLUMBING')[0] === 'AVERAGE') utility.plumbing_fixture_quality = 'Standard'
    if (positive(b.NumFixtures)) utility.plumbing_fixture_count = b.NumFixtures
    if (
      utility.heating_system_type ||
      utility.plumbing_fixture_quality ||
      utility.plumbing_fixture_count
    ) {
      const key = 'utility_' + i
      if (utility.heating_system_type) {
        const k = features.findIndex((f) => f.SubCategory === 'HEAT/AC FHA/AC')
        c.from(ext, [k, 'SubCategory'], 'utility', key, 'heating_system_type', 'cooling_system_type')
      }
      if (utility.plumbing_fixture_quality) material('utility', key, 'PLUMBING', 0, 'plumbing_fixture_quality')
      if (utility.plumbing_fixture_count) bldg('NumFixtures', 'utility', key, 'plumbing_fixture_count')
      await c.emit('utility', key, utility, units, ext, 'buildings')
      await c.link('layout_has_utility', building, key)
      if (i === 0) await c.link('property_has_utility', 'property', key)
    }
  }
  return buildings
}

function assessmentValues(r) {
  return {
    property_building_amount: r.TotalBldgValue ?? null,
    property_land_amount: r.TotalLandValue ?? undefined,
    property_market_value_amount: r.FinalValue ?? undefined,
    property_assessed_value_amount: r.AssessedValue ?? undefined,
    property_taxable_value_amount: r.TaxableValue ?? undefined,
  }
}
// The card columns behind each assessment value.
const assessmentColumns = {
  property_building_amount: 'TotalBldgValue',
  property_land_amount: 'TotalLandValue',
  property_market_value_amount: 'FinalValue',
  property_assessed_value_amount: 'AssessedValue',
  property_taxable_value_amount: 'TaxableValue',
}
const cents = (value) => Math.round(value * 100) / 100
// Keep the portal's parcel-wide TaxableValue separate from the assessed
// base after jurisdiction-specific exemptions. Rates are mills per $1,000.
async function charges(c, card, tax, edges) {
  if (!card.ReceiptNo) return []
  const source = 'charges-' + card.RecordYear
  if (c.req(source)?.json?.receiptnum !== card.ReceiptNo) throw Error('Receipt mismatch')
  const items = await c.rows(source, 'TaxDetail', card.RecordYear)
  if (
    !items.length ||
    items.some(
      (r) =>
        ![r.ItemTotalTax, r.ItemValue, r.ItemExmtValue].every(Number.isFinite) ||
        !tidy(r.MillageRate) ||
        !Number.isFinite(Number(r.MillageRate)) ||
        Number(r.MillageRate) < 0,
    )
  )
    throw Error('Missing tax distribution')
  if (cents(items.reduce((sum, r) => sum + r.ItemTotalTax, 0)) !== cents(card.TotalTax))
    throw Error('Tax distribution mismatch')
  const active = items.filter((r) => Number(r.MillageRate) > 0)
  const taxable = (r) => r.ItemValue - r.ItemExmtValue
  const key = 'tax_current'
  const item = (r, column, type, name, ...fields) =>
    c.from(source, [items.indexOf(r), column], type, name, ...fields)
  if (
    active.some(
      (r) =>
        r.ItemValue !== card.AssessedValue || r.ItemExmtValue < 0 || r.ItemExmtValue > r.ItemValue,
    )
  )
    throw Error('Inconsistent tax basis')
  if (active.length) {
    if (active.every((r) => r.ItemExmtValue === active[0].ItemExmtValue)) {
      tax.property_exemption_amount = active[0].ItemExmtValue
      for (const r of active) item(r, 'ItemExmtValue', 'tax', key, 'property_exemption_amount')
    }
    tax.millage_rate = Number(active.reduce((sum, r) => sum + Number(r.MillageRate), 0).toFixed(6))
    for (const r of active) item(r, 'MillageRate', 'tax', key, 'millage_rate')
    for (const [pattern, field] of [
      [/^CITY$/, 'city_taxable_value_amount'],
      [/^COUNTY$/, 'county_taxable_value_amount'],
      [/SCHOOL/, 'school_taxable_value_amount'],
    ]) {
      const values = new Set(active.filter((r) => pattern.test(r.MillageType)).map(taxable))
      if (values.size === 1) tax[field] = [...values][0]
      if (values.size === 1)
        for (const r of active.filter((r) => pattern.test(r.MillageType)))
          for (const column of ['ItemValue', 'ItemExmtValue']) item(r, column, 'tax', key, field)
    }
  }
  for (const [i, r] of active.entries()) {
    const type = r.MillageType
    const category =
      { STATE: 'State', COUNTY: 'County', CITY: 'Municipal' }[type] ||
      (/SCHOOL/.test(type) ? 'School District' : null)
    const title = { STATE: 'Alabama', COUNTY: 'Jefferson County', CITY: tidy(r.MunDesc) }[type]
    const entity = 'tax_jurisdiction'
    const name = entity + '_' + i
    if (card.RecordYear === c.year && title) {
      // State and county jurisdictions are constants, not read from the distribution: cite only a city's.
      if (type === 'CITY') item(r, 'MunDesc', entity, name, 'jurisdiction_name')
      await c.emit(
        entity,
        name,
        { jurisdiction_name: title, jurisdiction_type: category },
        ...(type === 'CITY' ? [source] : []),
      )
      edges.push(['tax_has_tax_jurisdiction', name])
    }
    if (r.ItemExmtValue > 0) {
      const exemption = 'tax_exemption_' + card.RecordYear + '_' + i
      item(r, 'RecordYear', 'tax_exemption', exemption, 'tax_year')
      item(r, 'ItemExmtValue', 'tax_exemption', exemption, 'exemption_value', 'taxable_value_amount')
      item(r, 'ItemValue', 'tax_exemption', exemption, 'taxable_value_amount')
      item(r, 'MillageRate', 'tax_exemption', exemption, 'tax_rate')
      await c.emit(
        'tax_exemption',
        exemption,
        {
          tax_year: card.RecordYear,
          exemption_value: r.ItemExmtValue,
          taxable_value_amount: taxable(r),
          tax_rate: Number(r.MillageRate) / 10,
        },
        source,
      )
      if (title) await c.link('tax_jurisdiction_has_tax_exemption', name, exemption)
    }
  }
  return [source]
}

async function owners(c) {
  const row = c.current
  const mail = upper(row.Address1)
  const postal = /^(\d{5})(?:-?(\d{4}))?$/.exec(tidy(row.Zip))
  let address
  if (
    postal &&
    !/^(00000|99999)$/.test(postal[1]) &&
    !tidy(row.Address2) &&
    !tidy(row.Address3) &&
    upper(row.City) &&
    upper(row.State) &&
    /^\d+[A-Z]? /.test(mail) &&
    !/#|\b(APT|STE|SUITE|UNIT|BLDG)\b/.test(mail)
  ) {
    address = {
      ...street(mail),
      unit_identifier: null,
      route_number: null,
      city_name: upper(row.City),
      state_code: upper(row.State),
      country_code: 'US',
      postal_code: postal[1],
      plus_four_postal_code: postal[2] && postal[2] !== '0000' ? postal[2] : null,
    }
    mapAddress(c.from, 'current', 'normalized_address_mail', { ...address, line: row.Address1 },
      ['Address1', 'Address2', 'City', 'State', 'Zip'])
    await c.emit('normalized_address', 'normalized_address_mail', address, 'current')
  }
  const names = upper(row.MigratedOwners).split(' & ')
  // An additional string after "&" can be in a different name order, or lack a surname.
  for (const [i, value] of names.entries()) {
    if (i > 0 && !/\b(LLC|INC|CORP|LP)\b/.test(value)) continue
    const p = party(value, true)
    if (!p) continue
    const key = p[0] + '_owner_' + i
    c.from('current', [0, 'MigratedOwners'], p[0], key, ...Object.keys(p[1]).filter((f) => p[1][f] != null))
    await c.emit(p[0], key, p[1], 'current')
    await c.link(p[0] + '_has_property', key, 'property')
    if (address) await c.link(p[0] + '_has_mailing_address', key, 'normalized_address_mail')
  }
}
async function mapPreparedRecord(ctx) {
  const c = await assessment(ctx)
  const { emit, link, current } = c
  const buildings = await details(c)
  await owners(c)
  await emit(
    'file',
    'file',
    { name: 'Jefferson County parcel ' + c.id, original_url: c.req('current').url },
    'current',
  )
  await link('property_has_file', 'property', 'file')
  const land = await c.rows('land', 'LandDetail', c.year)
  const size = land.length === 1 ? tidy(land[0].LotSize) : ''
  const dimensions = /^([1-9]\d*) X ([1-9]\d*)$/.exec(size)
  const acres = positive(current.AppraisedAcreage) || positive(Number(current.Acreage))
  // The lot schema accepts whole square feet only. Preserve the reported acreage independently.
  const squareFeet = Number.isSafeInteger(current.Sqft) ? positive(current.Sqft) : null
  if (dimensions || acres || squareFeet) {
    const lot = {
      lot_type: null,
      lot_length_feet: null,
      lot_width_feet: null,
      lot_area_sqft: squareFeet,
      landscaping_features: null,
      view: null,
      fencing_type: null,
      fence_height: null,
      fence_length: null,
      driveway_material: null,
      driveway_condition: null,
      lot_condition_issues: null,
    }
    if (acres) {
      lot.lot_size_acre = acres
      lot.lot_type = acres > 0.25 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre'
    }
    if (dimensions) {
      lot.lot_length_feet = Number(dimensions[1])
      lot.lot_width_feet = Number(dimensions[2])
    }
    if (squareFeet) c.from('current', [0, 'Sqft'], 'lot', 'lot', 'lot_area_sqft')
    const acreage = positive(current.AppraisedAcreage) ? 'AppraisedAcreage' : 'Acreage'
    if (acres) c.from('current', [0, acreage], 'lot', 'lot', 'lot_size_acre', 'lot_type')
    if (dimensions) c.from('land', [0, 'LotSize'], 'lot', 'lot', 'lot_length_feet', 'lot_width_feet')
    await emit('lot', 'lot', lot, 'current', 'land')
    await link('property_has_lot', 'property', 'lot')
  }
  const tax = {
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
    property_building_amount: null,
  }
  const annual = {
    ...tax,
    ...assessmentValues(current),
    tax_year: c.year,
    yearly_tax_amount: Number.isFinite(current.TotalTax) ? cents(current.TotalTax) : undefined,
  }
  if (
    buildings.length &&
    buildings.every((b) => positive(b.ReplCost) && Number.isFinite(b.Value))
  ) {
    annual.building_replacement_cost_amount = buildings.reduce((sum, b) => sum + b.ReplCost, 0)
    annual.building_depreciated_value_amount = buildings.reduce((sum, b) => sum + b.Value, 0)
  }
  const edges = []
  const sources = await charges(c, current, annual, edges)
  c.from('current', [0, 'RecordYear'], 'tax', 'tax_current', 'tax_year')
  for (const [field, column] of Object.entries(assessmentColumns))
    if (annual[field] != null) c.from('current', [0, column], 'tax', 'tax_current', field)
  if (annual.yearly_tax_amount != null) c.from('current', [0, 'TotalTax'], 'tax', 'tax_current', 'yearly_tax_amount')
  if (annual.building_replacement_cost_amount != null)
    for (const k of buildings.keys()) {
      c.from('buildings', [k, 'ReplCost'], 'tax', 'tax_current', 'building_replacement_cost_amount')
      c.from('buildings', [k, 'Value'], 'tax', 'tax_current', 'building_depreciated_value_amount')
    }
  await emit('tax', 'tax_current', annual, 'current', 'buildings', ...sources)
  await link('property_has_tax', 'property', 'tax_current')
  for (const [type, to] of edges) await link(type, 'tax_current', to)
  await transfers(c, async (d, i, k, sale, instrument, file) => {
    const key = 'deed_' + i
    if (instrument) {
      c.from('deeds', [k, 'InstrNum'], 'deed', key, 'instrument_number')
      if (tidy(d.DBook)) c.from('deeds', [k, 'DBook'], 'deed', key, 'book')
      if (tidy(d.DPage) && tidy(d.DPage) !== '0') c.from('deeds', [k, 'DPage'], 'deed', key, 'page')
      await emit(
        'deed',
        key,
        {
          instrument_number: instrument,
          book: tidy(d.DBook) || undefined,
          page: tidy(d.DPage) === '0' ? undefined : tidy(d.DPage) || undefined,
        },
        'deeds',
      )
      await link('sales_history_has_deed', sale, key)
      if (file) await link('deed_has_file', key, file)
    }
    for (const [j, value] of [...new Set([d.Grantor, d.Grantee].filter(Boolean))].entries()) {
      const p = party(value, true)
      if (!p) continue
      const name = p[0] + '_transfer_' + i + '_' + j
      for (const column of ['Grantor', 'Grantee'])
        if (d[column] === value) c.from('deeds', [k, column], p[0], name, ...Object.keys(p[1]).filter((f) => p[1][f] != null))
      await emit(p[0], name, p[1], 'deeds')
      await link('sales_history_has_' + p[0], sale, name)
    }
  })
}

const invalidSourceRecord = Symbol("invalidSourceRecord")


async function transformReport(context) {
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
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}

// Read only this report's captures. Keep original request objects and map
// each local name back to the actual embedded document in the shared ZIP.
export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  const captures = [], names = new Map(), documents = Object.create(null)
  for (const item of archive.captures) {
    const parts = /^([cst]+)-(.+)$/.exec(item?.name)
    if (!parts || !item.request) return context.reject('INVALID_CAPTURE_METADATA')
    if (!parts[1].includes('c')) continue
    const name = parts[2]
    if (names.has(name)) return context.reject('DUPLICATE_CAPTURE')
    names.set(name, item.name)
    documents[name] = context.input.capture_documents?.[item.name]
    captures.push({ ...item, name })
  }
  if (!captures.length) return context.reject('MISSING_REPORT')
  function resolve(name) {
    if (!names.has(name)) throw Error('UNKNOWN_CAPTURE')
    return names.get(name)
  }
  return transformReport({
    ...context,
    input: { ...context.input, capture_documents: documents, captures: { ...archive, captures } },
    readCapture: name => context.readCapture(resolve(name)),
    readCaptureBytes: name => context.readCaptureBytes(resolve(name)),
    map: (name, ...args) => context.map(resolve(name), ...args),
  })
}
