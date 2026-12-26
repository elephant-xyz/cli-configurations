import { load } from 'cheerio'
const tidy = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
const upper = (s) => tidy(s).toUpperCase()
const isSuffix = (s) =>
  /^(ST|RD|PL|DR|TRCE|CIR|AVE|CT|LN|BLVD|TRL|PKWY|HWY|TER|WAY|PT|CV|XING|PASS|RDG|PLZ|WALK|PATH|RUN|SQ|BND|GLN|LOOP|VW|HL|CRK|GRV|MNR|MDW|VLY|PARK|HTS|LNDG|SPGS|LK)$/.test(s)
// A street that is not known is null.
function street(line) {
  const tokens = upper(line).replace(/\./g, '').split(' ').filter(Boolean)
  // Vacant land has a street but no number, or the number 0.
  const printed = /^\d+(?:-?[A-Z]|-\d+)?$/.test(tokens[0]) ? tokens.shift() : null
  const street_number = /^0*$/.test(printed ?? '') ? null : printed
  const name = tokens.join(' ')
  if (
    !/[A-Z]/.test(name) ||
    /\b(?:UNASSIGNED|UNKNOWN|NONE|NULL|TBD|VACANT|NO ADDRESS|UNAVAILABLE|N\/A|UNDETERMINED|NOT ASSIGNED|UNNAMED)\b|[,&/]/.test(name) ||
    /\b(APT|STE|UNIT|SUITE)\b|#/.test(name)
  )
    return { street_number, street_name: null, street_pre_directional_text: null, street_post_directional_text: null, street_suffix_type: null }
  const dir = (s) => /^(N|S|E|W|NE|NW|SE|SW)$/.test(s)
  const post = tokens.length > 1 && dir(tokens[tokens.length - 1]) ? tokens.pop() : null
  const suffixes = {
    STREET: 'ST',
    ROAD: 'RD',
    PLACE: 'PL',
    DRIVE: 'DR',
    TRACE: 'TRCE',
    CIRCLE: 'CIR',
    AVENUE: 'AVE',
    COURT: 'CT',
    LANE: 'LN',
    BOULEVARD: 'BLVD',
    TRAIL: 'TRL',
    PARKWAY: 'PKWY',
    HIGHWAY: 'HWY',
    TERRACE: 'TER',
  }
  const last = tokens[tokens.length - 1]
  const suffix = suffixes[last] || last
  const hasSuffix = tokens.length > 1 && isSuffix(suffix)
  if (hasSuffix) tokens.pop()
  const pre = tokens.length > 1 && dir(tokens[0]) ? tokens.shift() : null
  return {
    street_number,
    street_name: tokens.join(' '),
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: hasSuffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
  }
}

function date(s) {
  const v = tidy(s)
  if (!v) return null
  const numeric = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v)
  const raw = numeric
    ? numeric[3] + '-' + numeric[1].padStart(2, '0') + '-' + numeric[2].padStart(2, '0')
    : v
  const day = new Date(raw + 'T00:00:00Z')
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === raw ? raw : null
}

function number(value) {
  const text = tidy(value).replace(/[$,]/g, '')
  return /^-?(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : null
}

const root = 'https://publicaccess.claytoncountyga.gov'
async function cards({ input, readCapture, writeJson, writeRelationship }) {
  const captures = input.captures.captures
  const required = [
    'residential',
    'land',
    'oby',
    'dek-profile',
    'value-history-main',
    'permits-summary',
    'report',
    'transfers',
  ]
  const names = new Set(captures.map((c) => c.name))
  if (
    names.size !== captures.length ||
    required.some((key) => !names.has(key)) ||
    captures.some((c) => !required.includes(c.name) && !/^dek-profile-(\d{4})$/.test(c.name))
  )
    throw invalidSourceRecord;
  const req = (n) => captures.find((c) => c.name === n).request
  const tables = {},
    profiles = new Map()
  let id, year, site, primary, moreBuildings
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'rel_' + from + '_to_' + to })
  const source = (n) => 'source_http_request_' + n.replace(/-/g, '_')
  async function emit(type, name, fields, ...sources) {
    await writeJson(name, fields)
    for (const n of sources) await link(type + '_has_source_http_request', name, source(n))
  }
  for (const { name: key, request } of captures) {
    if (request.method !== 'GET' || !request.url.startsWith(root + '/'))
      throw Error('Unexpected Clayton request')
    await writeJson(source(key), request)
    const doc = input.capture_documents?.[key]
    if (doc) await link('source_http_request_has_source_document', source(key), doc)
    if (key === 'report' || key === 'transfers') continue
    const q = request.multiValueQueryString
    const $ = load(await readCapture(key))
    const prior = /^dek-profile-(\d{4})$/.exec(key)?.[1]
    const mode = prior ? 'dek_profile' : key.replace(/-/g, '_')
    const pin = $('#hdXPin').attr('value')
    const line = $('h1 td.DataletHeaderBottom[align="right"]')
    const current = upper(line.text())
    const y = $('#hdXTaxYr').attr('value')
    if (
      request.url !== root + '/Datalets/Datalet.aspx' ||
      !/^\d{5}[A-Z]? [A-Z0-9]{4,7}$/.test(pin) ||
      String(q.pin) !== pin ||
      $('#hdPin').attr('value') !== pin ||
      tidy($('h1 td.DataletHeaderTop').first().text()) !== 'PARID: ' + pin ||
      String(q.mode) !== mode ||
      $('#hdMode').attr('value') !== upper(mode) ||
      line.length !== 1 ||
      (id && id !== pin) ||
      !/^\d{4}$/.test(y) ||
      $('#hdTaxYear').attr('value') !== y ||
      (prior || year || y) !== y ||
      q.taxyr?.[0] !== prior
    )
      throw invalidSourceRecord;
    if (!prior && (!year || key === required[0])) {
      primary = key
      year = y
    }
    // An address that differs between the pages is not known.
    site = id && site !== current ? '' : current
    id = pin
    const empty = !$('div[id^="datalet_div"]').length
    if (empty && !/-- No Data --/.test($('.holder').text())) throw invalidSourceRecord;
    // The parcel did not exist yet in that year, or has nothing of this kind.
    if (empty) continue
    const sections = {}
    $('div[id^="datalet_div"]').each((_, div) => {
      const key = $(div).attr('name')
      const rows = []
      $(div)
        .find('table[id] tr')
        .each((_, tr) => {
          const cells = $(tr)
            .children('td')
            .toArray()
            .map((td) => tidy($(td).text()))
          if (cells.some(Boolean)) rows.push(cells)
        })
      if (sections[key] || (!prior && tables[key])) throw Error('Duplicate section ' + key)
      sections[key] = rows
      if (!prior) tables[key] = rows
    })
    if (mode === 'residential') {
      // The site says when a parcel has no residential card. Only the first card is captured.
      if (!sections.RESIDENTIAL && !/-- No Data --/.test($('.holder').text())) throw invalidSourceRecord;
      moreBuildings = $('a[title="next page"]').length > 0
    }
    if (mode === 'dek_profile') {
      const summary = Object.fromEntries(sections.DEK_PROFILE || [])
      const status = sections.DEK_PROF_C1
      if (
        summary['Tax Year'] !== y ||
        profiles.has(y)
      )
        throw invalidSourceRecord;
      profiles.set(y, {
        source: key,
        rate: status?.length === 2 && /^Total *Millage Rate$/.test(status[0][5]) ? number(status[1][5]) : null,
        bills: (sections.DEK_PROF_C6 || []).slice(1).filter((row) => !/^Total:?$/i.test(row[0])),
        appraised: number(/^100% ([\d,.]+)$/.exec(sections.DEK_PROF_C7?.[1]?.[0])?.[1]),
        assessed: number(sections.DEK_PROF_C7?.slice(-1)[0]?.[2]),
        district: summary['Tax District/Description'],
        code: Object.fromEntries(sections.DEK_PROF_C2_2 || []).Exemptions,
      })
      if (!prior)
        for (const opt of $('#DTLNavigator_ddTaxYear option').toArray()) {
          const other = $(opt).attr('value')
          if (other !== y && !captures.some((c) => c.name === 'dek-profile-' + other))
            throw invalidSourceRecord;
        }
    }
  }
  if (!id || !year) throw invalidSourceRecord;
  const fields = (k) => Object.fromEntries(tables[k] || [])
  const rows = (k) => (tables[k] || []).slice(1).filter((a) => !/^Total:?$/i.test(a[0]))
  // The right-hand parcel header supplies the situs street. The owner table gives mailing data only.
  await emit(
    'normalized_address',
    'normalized_address',
    {
      ...street(site),
      city_name: null,
      postal_code: null,
      plus_four_postal_code: null,
      state_code: 'GA',
      country_code: 'US',
      county_name: 'Clayton',
      route_number: null,
      unit_identifier: null,
    },
    primary,
  )
  async function property(extra = {}, ...sources) {
    await emit(
      'property',
      'property',
      {
        parcel_identifier: id,
        property_type: 'LandParcel',
        property_legal_description_text: null,
        ...extra,
      },
      ...new Set([primary, ...sources]),
    )
    await link('property_has_address', 'property', 'normalized_address')
    // Required location relation. The header gives no survey or plat fields.
    await emit(
      'location',
      'location',
      { township: null, range: null, section: null, block: null },
      primary,
    )
    await link('property_has_location', 'property', 'location')
  }
  const hasBuilding = Boolean(tables.RESIDENTIAL)
  return { hasBuilding, moreBuildings, rows, fields, year: +year, property, id, site, profiles, emit, link, req, readCapture }
}
// The page belongs to this parcel, so its permits do too. The permit's own
// address is often blank or spelled differently (LANE for LN, MORRISON for
// MORRISSON, a city appended). Its first letters are enough to tell streets apart,
// but another house number or street is a permit of another parcel: elsewhere.
// Only one permit has details. The others state number, date and status.
function detailedPermit({ rows, fields, site }) {
  const permit = fields('PERMITS')
  const at = rows('PERMITS_SUMMARY').findIndex(
    ([num, , when, status]) =>
      num === permit['Permit #'] && when === permit['Permit Date'] && status === permit.Status,
  )
  const place = (address) =>
    /^0*(\d*)(?: (?:[NS][EW]?|[EW])\b)?(?: ([A-Z0-9-]{1,3}))?/.exec(upper(address).replace(/'/g, '')) || []
  const [, house, road] = place(permit.Address)
  const [, siteHouse, siteRoad] = place(site)
  const elsewhere = Boolean((house && siteHouse && house !== siteHouse) || (road && siteRoad && road !== siteRoad))
  return { at, elsewhere, detail: at < 0 || elsewhere ? {} : permit }
}
async function improvements(c) {
  const { rows, emit, link } = c
  const { at, elsewhere, detail } = detailedPermit(c)
  const seen = new Set()
  for (const [i, row] of rows('PERMITS_SUMMARY').entries()) {
    const [num, , when, status] = row
    const repeated = seen.has(JSON.stringify(row))
    seen.add(JSON.stringify(row))
    if (repeated || (i === at && elsewhere)) continue
    const type = i === at ? upper(detail['Permit Type']) : ''
    const name = 'property_improvement' + (i ? '_' + (i + 1) : '')
    await emit(
      'property_improvement',
      name,
      {
        permit_number: num || null,
        permit_issue_date: date(when),
        permit_close_date: i === at ? date(detail['Closed Date']) : null,
        improvement_status: /^C - Closed Permit$/i.test(status)
          ? 'Completed'
          : /Cancel/i.test(status)
            ? 'Cancelled'
            : null,
        improvement_type:
          type === 'SINGLE FAMILY DETACHED'
            ? 'ResidentialConstruction'
            : /ROOF/.test(type)
              ? 'Roofing'
              : /POOL/.test(type)
                ? 'PoolSpaInstallation'
                : null,
        contractor_type: null,
        completion_date: null,
      },
      'permits_summary',
    )
    await link('property_has_property_improvement', 'property', name)
  }
}
async function outbuildings({ hasBuilding, id, emit, link, rows }) {
  // The outbuilding card does not distinguish an attached from a detached garage.
  // Without a building it can list other things, such as a ground lease, by other units.
  for (const [i, [, description, , , , , built, , , size]] of rows('OBY').entries()) {
    const name = 'file_oby_' + i
    await emit(
      'file',
      name,
      {
        name: [description, built, hasBuilding && size && size + ' sq ft'].filter(Boolean).join(', '),
        original_url:
          root + '/Datalets/Datalet.aspx?mode=oby&UseSearch=no&pin=' + encodeURIComponent(id),
      },
      'oby',
    )
    await link('property_has_file', 'property', name)
  }
}
async function buildings(c) {
  const { emit, link, fields } = c
  const home = fields('RESIDENTIAL')
  const land = fields('LAND_MAIN')
  const zoning = (number(land.Year) === c.year && land.Zoning) || null
  if (!c.hasBuilding) {
    // The parcel can be vacant, commercial or public. State no building facts.
    await c.property({ zoning }, 'land')
    return
  }
  // A card of another year does not describe the building of this one.
  if (number(home.Year) !== c.year) {
    await c.property({ property_usage_type: 'Residential', zoning }, 'residential', 'land')
    return
  }
  const positive = (value) => (number(value) > 0 ? number(value) : null)
  const built = positive(home['Year Built'])
  const year = built <= c.year ? built : null
  const area = positive(home['Living Area'])
  const card = positive(home['Card #'])
  const finished = home['% Complete'] === '100%'
  const rooms = (value) => (Number.isInteger(number(value)) && number(value) <= 100 ? number(value) : 0)
  const { detail } = detailedPermit(c)
  const detached =
    year !== null &&
    detail['Permit Type'] === 'SINGLE FAMILY DETACHED' &&
    /^C - Closed Permit$/i.test(detail.Status) &&
    Number(date(detail['Closed Date'])?.slice(0, 4)) === year
  const sources = ['residential', ...(detached ? ['permits_summary'] : [])]
  await c.property(
    {
      property_usage_type: 'Residential',
      ...(finished && !c.moreBuildings ? { build_status: 'Improved' } : {}),
      property_structure_built_year: c.moreBuildings ? null : year,
      zoning,
      ...(detached && !c.moreBuildings ? { structure_form: 'SingleFamilyDetached' } : {}),
    },
    ...sources,
    'land',
  )
  const walls = home['Exterior Walls']?.split(' - ')[1]
  const foundation = home.Foundation?.split(' - ')[1]
  const structure = {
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
    architectural_style_type: null,
    attachment_type: detached ? 'Detached' : null,
    number_of_stories: number(home.Stories),
    foundation_type:
      {
        SLAB: 'Slab on Grade',
        'CRAWL SPACE': 'Crawl Space',
        'HALF BASEMENT': 'Partial Basement',
        'FULL BASEMENT': 'Full Basement',
      }[foundation] || null,
    exterior_wall_material_primary: /^BRICK/.test(walls) ? 'Brick' : null,
    // FRAME & BRICK / STONE gives no surface proportions or trim detail.
    exterior_wall_material_secondary: null,
    finished_basement_area: number(home['Finished Basement Area']),
    unfinished_basement_area: number(home['Unfinished Basement Area']),
  }
  await emit('structure', 'structure', structure, ...sources)
  await link('property_has_structure', 'property', 'structure')
  if (!/^\d+%$/.test(home['% Complete'])) return
  const layout = {
    flooring_material_type: null,
    size_square_feet: null,
    has_windows: null,
    window_design_type: null,
    window_material_type: null,
    window_treatment_type: null,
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
    pool_condition: null,
    pool_surface_type: null,
    pool_water_quality: null,
    space_type: 'Building',
    space_type_index: '1',
    building_number: card,
    built_year: year,
    livable_area_sq_ft: area,
    is_finished: finished,
    is_exterior: false,
  }
  await emit('layout', 'layout', layout, 'residential')
  await link('property_has_layout', 'property', 'layout')
  await link('layout_has_structure', 'layout', 'structure')
  // The rooms of an unfinished building are planned.
  if (!finished) return
  let i = 0
  for (const [label, space_type] of [
    ['Bedrooms', 'Bedroom'],
    ['Full Baths', 'Full Bathroom'],
    ['Half Baths', 'Half Bathroom / Powder Room'],
  ]) {
    for (let n = 0; n < rooms(home[label]); n++) {
      const name = 'layout_room_' + ++i
      await emit(
        'layout',
        name,
        {
          ...layout,
          built_year: null,
          livable_area_sq_ft: null,
          space_type,
          space_type_index: '1.' + i,
        },
        'residential',
      )
      await link('property_has_layout', 'property', name)
      await link('layout_has_layout', 'layout', name)
    }
  }
}

// Tax Commissioner amounts are cycle bills including charges to date. Paid
// and due columns are neither additional taxes nor original assessments.
async function assessments({ rows, emit, link, profiles }) {
  const totals = new Map()
  function entry(y) {
    if (!totals.has(y))
      totals.set(y, {
        tax_year: Number(y),
        property_building_amount: null,
        monthly_tax_amount: null,
        period_start_date: null,
        period_end_date: null,
      })
    return totals.get(y)
  }
  // Every profile lists the bills of all years. Without a current one, those that the archived ones agree on count.
  const printed = [...profiles.values()].filter((profile) => profile.bills.length)
  const billing =
    printed.find((profile) => profile.source === 'dek-profile') ??
    (new Set(printed.map((profile) => JSON.stringify(profile.bills))).size === 1 ? printed[0] : null)
  // The rows of one key, each once. A year has four digits.
  const listed = (table, key) => {
    const groups = new Map()
    for (const row of new Map(table.map((row) => [JSON.stringify(row), row])).values())
      if (/^\d{4}$/.test(row[0])) groups.set(key(row), [...(groups.get(key(row)) || []), row])
    return groups.values()
  }
  // A year has several cycles. One that is unreadable or billed twice leaves the year's sum unknown.
  const billed = new Map()
  for (const cycle of listed(billing?.bills ?? [], (row) => row[0] + '/' + row[1])) {
    const y = cycle[0][0]
    const amount = cycle.length === 1 ? number(cycle[0][2]) : null
    const sum = billed.has(y) ? billed.get(y) : 0
    billed.set(y, sum === null || amount === null ? null : Math.round((sum + amount) * 100) / 100)
  }
  for (const [y, sum] of billed) {
    if (sum !== null) entry(y).yearly_tax_amount = sum
    const rate = profiles.get(y)?.rate
    if (sum !== null && rate != null) entry(y).millage_rate = rate
  }
  // A year with two different rows has no known values.
  for (const [[y, land, building, , total], other] of listed(rows('VALUE_HISTORY_MAIN'), (row) => row[0])) {
    if (other) continue
    const tax = entry(y)
    const [parts, sum] = [[number(land), number(building)], number(total)]
    // Of values that do not add up, only a total that the year's profile states too is known.
    const adds = [...parts, sum].includes(null) || parts[0] + parts[1] === sum
    if (adds) tax.property_building_amount = parts[1]
    if (adds && parts[0] !== null) tax.property_land_amount = parts[0]
    if (sum !== null && (adds || sum === profiles.get(y)?.appraised)) tax.property_market_value_amount = sum
  }
  for (const [[y, , , assessed], other] of listed(rows('VALUE_HIST_ASMT'), (row) => row[0])) {
    const own = profiles.get(y)?.assessed
    if (other || number(assessed) === null || (own != null && own !== number(assessed))) continue
    entry(y).property_assessed_value_amount = number(assessed)
  }
  for (const [y, tax] of totals) {
    const sources = []
    const profile = profiles.get(y)
    if (profile && profile.source !== 'dek-profile') sources.push(profile.source)
    if (tax.yearly_tax_amount != null) sources.push(billing.source)
    if (['market_value', 'land', 'building', 'assessed_value'].some((part) => tax[`property_${part}_amount`] != null))
      sources.push('value_history_main')
    if (!sources.length) {
      totals.delete(y)
      continue
    }
    const name = 'tax_' + y
    await emit('tax', name, tax, ...new Set(sources))
    await link('property_has_tax', 'property', name)
  }
  // The district of a year without any amount has no tax record to belong to.
  for (const y of profiles.keys()) if (!totals.has(y)) profiles.delete(y)
  return totals
}
// Only published H1 and H5 categories. Neither implies a dollar amount.
function exemption(code) {
  return { H1: 'Homestead', H5: 'Wid/Vet/Dis' }[code]
}

async function districts({ profiles, emit, link }) {
  const districts = new Map()
  for (const [y, { source, code, district }] of profiles) {
    const label = district?.replace(/^\d+ - /, '')
    if (!label) continue
    const type =
      label === 'COUNTY FIRE'
        ? 'Fire District'
        : /^(FOREST PARK|JONESBORO|LOVEJOY|RIVERDALE|MORROW|LAKE CITY|MOUNTAIN VIEW)$/.test(label)
          ? 'Municipal'
          : null
    if (!districts.has(label)) districts.set(label, 'tax_jurisdiction_' + y)
    const name = districts.get(label)
    if (name === 'tax_jurisdiction_' + y)
      await emit('tax_jurisdiction', name, { jurisdiction_name: label, jurisdiction_type: type }, source)
    else
      await link(
        'tax_jurisdiction_has_source_http_request',
        name,
        'source_http_request_' + source.replace(/-/g, '_'),
      )
    await link('tax_has_tax_jurisdiction', 'tax_' + y, name)
    if (exemption(code)) {
      const ex = 'tax_exemption_' + y
      await emit('tax_exemption', ex, { exemption_type: exemption(code), tax_year: +y }, source)
      await link('tax_jurisdiction_has_tax_exemption', name, ex)
    }
  }
}
// Words that no person's name has here. A missing person is better than a false one.
const notPerson =
  /\b(?:AND|OR|AS|OF|TRUST|TRUSTEE|ESTATE|COUNTY|CITY|STATES?|AUTHORITY|DEPARTMENT|DEPT|DIVISION|DISTRICT|COMMISSION|BOARD|SCHOOLS?|HOUSING|WATER|FEDERAL|NATIONAL|INTERNATIONAL|ASSOC|ASSN|ASSOCIATION|MORTGAGE|MTG|SAVINGS|LOAN|CREDIT|FUND|CORPORATION|CORP|COMPANY|[A-Z]*BANK|FSB|LEAS(?:E|ING)|HOMES|PROPERT(?:Y|IES)|REALTY|INVEST(?:MENTS?|ORS)|HOLDINGS|PARTNERS(?:HIP)?|GROUP|VENTURES?|ENTERPRISES|DEVELOP(?:MENT|ERS)|BUILDERS|CONSTRUCTION|SERVICES?|SOLUTIONS|CHURCH|MINISTRIES|FOUNDATION|UNIVERSITY|COLLEGE|HOSPITAL|CENTER|ONE|TWO|THREE|FOUR|FIVE|SIX|RAIL(?:ROAD|WAY)|ASSOCIATES|RESOURCES|CHAPEL|PENTECOSTAL|HOLINESS|AME|AFRICAN)\b/i

function person(name, surnameFirst = false) {
  if (notPerson.test(name)) return null
  const parts = upper(name).replace(/[.,]/g, '').split(' ')
  if (parts.slice(0, -1).some((p) => /^(?:JR|SR|II|III|IV)$/.test(p))) return null
  const suffix = { JR: 'Jr.', SR: 'Sr.', II: 'II', III: 'III', IV: 'IV' }[parts[parts.length - 1]]
  if (suffix) parts.pop()
  if (parts.length < 2 || parts.length > 4 || parts.some((p) => !/^[A-Z]+(?:['-][A-Z]+)*$/.test(p)))
    return null
  const title = (s) => s.toLowerCase().replace(/(^|['-])[a-z]/g, (c) => c.toUpperCase())
  const last = title(surnameFirst ? parts.shift() : parts.pop())
  return {
    first_name: title(parts.shift()),
    last_name: last,
    middle_name: parts.map(title).join(' ') || null,
    suffix_name: suffix || null,
    prefix_name: null,
    birth_date: null,
    us_citizenship_status: null,
    veteran_status: null,
  }
}

// The end of a company name that went on in the second column.
const nameEnd =
  /^(?:(?:AND|&|OF|ASSET|MANAGEMENT|SERVICES?|SOLUTIONS|GROUP|HOLDINGS?|PROPERT(?:Y|IES)|INVEST(?:MENTS?|ORS)|DEVELOP(?:MENT|ERS)|PARTNERS(?:HIP)?|VENTURES?|ENTERPRISES|LLC|INC|CORP|CORPORATION|LTD|LP|COMPANY)(?: |$))+$/i

// The lexicon has no name with a direction at its ends. The address is optional, so it is left out.
const mailable = (name) => name && !/^[NESW]\b|\b[NESW]$|\b[NS][EW]\b/.test(name)

async function owners({ rows, emit, link }) {
  // Current owners are listed surname first. A separate digest row describes
  // January 1; it cannot establish the current title or date of acquisition.
  const company = /\b(LLC|INC|CORP|CORPORATION|LTD|LP|COMPANY)\b/i
  for (const [i, [first, second, line, line2, city, state, zip]] of rows('DEK_PROF_P3').entries()) {
    // Some business names wrap across both fixed-width columns.
    const continuation =
      /^& /.test(second) && / (LLC|INC|CORP|LTD|LP)$/.test(second) && / & /.test(first)
    // Two people in the first column can go on in the second: that is a fragment.
    const joint = / (?:&|OR|AND) ./.test(first) && !company.test(first)
    const names = continuation || (nameEnd.test(second) && !company.test(first))
      ? [first + ' ' + second]
      : joint
        ? []
        : [first.replace(/ (?:&|OR|AND)$/, ''), second].filter(Boolean)
    const supported = []
    for (const [j, owner] of names.entries()) {
      const type = company.test(owner) ? 'company' : 'person'
      const value = type === 'company' ? { name: owner, sunbiz_document_number: null } : person(owner, true)
      if (value) supported.push({ type, name: type + '_owner_' + i + '_' + j, value })
    }
    if (!supported.length) continue
    const mail = 'normalized_address_mail_' + i
    const postal = /^(\d{5})(?:-?(\d{4}))?$/.exec(zip)
    // The address is optional: one with a suite is left out.
    const hasMail =
      /^\d+ /.test(line) && mailable(street(line).street_name) && !line2 && /^[A-Z '-]+$/i.test(city) && state && postal
    if (hasMail) {
      await emit(
        'normalized_address',
        mail,
        {
          ...street(line),
          city_name: upper(city),
          state_code: upper(state),
          country_code: 'US',
          postal_code: postal[1],
          plus_four_postal_code: postal[2] || null,
          unit_identifier: null,
          route_number: null,
        },
        'dek_profile',
      )
    }
    for (const { type, name, value } of supported) {
      await emit(type, name, value, 'dek_profile')
      await link(type + '_has_property', name, 'property')
      if (hasMail) await link(type + '_has_mailing_address', name, mail)
    }
  }
}

// CSVSales includes separate instruments even when dates and consideration coincide.
async function transfers({ readCapture, req, fields, year, id, emit, link }) {
  const report = req('report'),
    download = req('transfers')
  const q = report.multiValueQueryString
  const token = download.multiValueQueryString.d
  const page = load(await readCapture('report'))
  if (
    report.url !== root + '/reports/ShowReport.aspx' ||
    String(q.parid) !== id ||
    String(q.taxyr) !== String(year) ||
    String(q.reportClass) !== 'CSVSales' ||
    download.url !== root + '/reports/showreport.aspx' ||
    String(download.multiValueQueryString.internal) !== 'csv' ||
    !/^[a-f0-9-]{36}$/i.test(String(token)) ||
    page('body').attr('onload') !== "window.location = 'showreport.aspx?internal=csv&d=" + token + "'"
  )
    throw invalidSourceRecord;
  const lines = (await readCapture('transfers')).trim().split(/\r?\n/)
  if (
    lines.shift() !== '"parid","sale_date","sale_price","sale_key","book","page","grantor","grantee"'
  )
    throw Error('Missing Sales CSV')
  const stated = []
  for (const line of new Set(lines)) {
    // Some names have quotes that the county does not double.
    const quoted = line.match(/"(?:[^"]|"")*"/g)
    const parts = quoted?.length === 8 && quoted.join(',') === line
      ? quoted.map((s) => s.slice(1, -1).replace(/""/g, '"'))
      : line.slice(1, -1).split('","')
    if (parts.length !== 8) continue
    const [pin, when, amount, key, book, page, grantor, grantee] = parts.map(tidy)
    if (pin !== id) throw invalidSourceRecord;
    const day = date(when.replace(/ 12:00:00 AM$/, ''))
    if (!day || !/^\d+$/.test(key)) continue
    stated.push({ day, price: number(amount) < 0 ? null : number(amount), key, book, page, grantor, grantee })
  }
  // Two different rows with one key do not say which is the sale.
  const sales = stated.filter((s) => stated.every((o) => o === s || o.key !== s.key))
  sales.sort((a, b) => (a.day === b.day ? b.key.localeCompare(a.key) : b.day.localeCompare(a.day)))
  // The summary can be blank, and a parcel without a building card has none.
  // It backs one instrument only when it selects exactly one of the newest.
  const latest = fields('APPEAL_SALE_INFO')
  const day = date(latest['Latest Sale Date'])
  const price = number(latest['Sale Price'])
  const matches = sales.filter((s) => s.day === sales[0].day && (price === null || s.price === price))
  const summarized = day && day === sales[0]?.day && matches.length === 1 ? matches[0] : null
  if (!sales.length) return
  await emit(
    'file',
    'file',
    {
      name: 'Clayton County Sales ' + id,
      original_url:
        report.url +
        '?reportClass=CSVSales&parid=' +
        encodeURIComponent(id) +
        '&taxyr=' +
        year +
        '&jur=000&internal=',
    },
    'report',
    'transfers',
  )
  await link('property_has_file', 'property', 'file')
  for (const s of sales) {
    const name = 'sales_history_' + s.key
    const facts = { ownership_transfer_date: s.day }
    if (s.price !== null) facts.purchase_price_amount = s.price
    await emit(
      'sales_history',
      name,
      facts,
      'transfers',
      ...(s === summarized ? ['residential'] : []),
    )

    await link('property_has_sales_history', 'property', name)
    if (s.book || s.page) {
      const deed = 'deed_' + s.key
      await emit(
        'deed',
        deed,
        { ...(s.book ? { book: s.book } : {}), ...(s.page ? { page: s.page } : {}) },
        'transfers',
      )
      await link('sales_history_has_deed', name, deed)
      await link('deed_has_file', deed, 'file')
    }
    // These links describe participation. Only the current-owner table establishes current ownership.
    for (const [role, party] of [
      ['grantor', s.grantor],
      ['grantee', s.grantee],
    ]) {
      if (!party) continue
      const company = /\b(LLC|INC|CORP|CORPORATION|LTD|LP|BANK|COMPANY|INVESTMENT)\.?$/i.test(party)
      if (
        !company &&
        (/\b(OR|AND|SECRETARY|ESTATE|TRUST|ET AL)\b|&/.test(party) ||
          !/^[A-Z'-]+ [A-Z'-]+(?: [A-Z'-]+){0,2}$/.test(party))
      )
        continue
      const type = company ? 'company' : 'person'
      const who = type + '_' + role + '_' + s.key
      const value = company ? { name: party, sunbiz_document_number: null } : person(party, true)
      if (!value) continue
      await emit(type, who, value, 'transfers')
      await link('sales_history_has_' + type, name, who)
    }
  }
}

async function mapPreparedRecord(ctx) {
  const c = await cards(ctx)
  await buildings(c)
  await c.emit('parcel', 'parcel', { parcel_identifier: c.id }, c.hasBuilding ? 'residential' : 'land')
  await c.link('property_has_parcel', 'property', 'parcel')
  await outbuildings(c)
  await improvements(c)
  await owners(c)
  const appraisal = c.rows('VALUE_HISTORY_MAIN').find((row) => +row[0] === c.year)
  const current = c.fields('RESIDENTIAL_ASMT')
  // Current values that the two pages state differently are not known.
  if (appraisal && c.hasBuilding)
    for (const [key, i] of [['Land FMV', 1], ['Improvement - FMV', 2], ['Total - FMV', 4]])
      if (number(current[key]) !== number(appraisal[i])) appraisal[i] = null
  await assessments(c)
  await districts(c)
  await transfers(c)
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
  })
}
