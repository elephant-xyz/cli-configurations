const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query'
const fields = 'OBJECTID,PARCELNO,PARCEL_ID,CO_NO,ASMNT_YR,FILE_T,S_LEGAL,PHY_ADDR1,PHY_ADDR2,PHY_CITY,PHY_ZIPCD,ALT_KEY,NO_BULDNG,NO_RES_UNT,ACT_YR_BLT,EFF_YR_BLT,LND_VAL,JV,AV_NSD,TV_NSD,TV_SD,LND_SQFOOT,TWN,RNG,SEC,DOR_UC,STATE_PAR_,CENSUS_BK'

// What cannot be read stays null. Only `validate` decides whether the rest is enough.
function situs(line, city, zip, plusFour, legal) {
  const local = {
    country_code: 'US', state_code: 'FL', county_name: 'Lake', city_name: /^[A-Z][A-Z '-]*$/.test(city) ? city : null,
    postal_code: /^3\d{4}$/.test(zip) ? zip : null, plus_four_postal_code: plusFour, street_number: null, street_name: null,
    street_pre_directional_text: null, street_post_directional_text: null, street_suffix_type: null, unit_identifier: null, route_number: null,
  }
  let tokens = line.trim().toUpperCase().replace(/#(?=[A-Z0-9])/g, '# ').split(/\s+/)
  const number = /^\d(?!\d*(?:ST|ND|RD|TH)$)/.test(tokens[0]) ? tokens.shift() : null
  // The unit follows its mark: "UNIT 5", "# UNIT A6", "# # 124D". LIBBY NO 3 RD is a street.
  const mark = /^(?:UNIT|APT|APARTMENT|SUITE|STE|#|BLDG|LOT|NO)\.?$/
  const at = tokens.findIndex((t, i) => i > 0 && mark.test(t) && (!/^NO/.test(t) || i === tokens.length - 2))
  let unit = at > 0 ? tokens.splice(at).filter(t => !mark.test(t)).join(' ') : null
  if (!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(unit)) unit = null
  // A bare unit number may follow the street: "100 OAK DR 102", but not in "OLD US HWY 441".
  const suffixes = 'Ave Blvd Cir Ct Dr Hwy Ln Loop Pkwy Pl Pt Rd Sq St Ter Trl Way Path Run Cv Aly Bnd Xing Lndg Trce Pass Cres Rdg Gln Walk Vw Grv Holw Plz'.split(' ')
  const planned = /\bCONDO(?:MINIUM)?\b/i.test(legal) && /\bUNIT\s+(?:NO\.?\s+|#\s*)?([A-Z0-9-]*\d[A-Z0-9-]*)\b/i.exec(legal)?.[1].toUpperCase()
  const bare = new RegExp('^(?!(?:[NS]?[EW] |[NS] )?(?:OLD )?(?:(?:STATE|ST|COUNTY|CO|US)[.]? )?(?:ROAD|RD|HIGHWAY|HWY) ).+ (?:' + suffixes.join('|') + ')(?: [NS]?[EW]| [NS])? [A-Z]?\\d+[A-Z]?$', 'i')
  if (at < 0 && tokens.length > 1 && (tokens.at(-1) === planned || bare.test(tokens.join(' ')))) unit = tokens.pop()
  const dir = /^(?:N|S|W|E|NE|NW|SE|SW)$/
  // E ST and AVENUE E are named by the letter.
  const lettered = tokens.length === 2 && (/^(?:ST|AVE)$/.test(tokens[1]) || /^AVE(?:NUE)?$/.test(tokens[0]))
  const pre = tokens.length > 1 && !lettered && dir.test(tokens[0]) ? tokens.shift() : null
  const post = tokens.length > 1 && !lettered && dir.test(tokens.at(-1)) ? tokens.pop() : null
  const suffix = suffixes.find(s => s.toUpperCase() === tokens.at(-1))
  if (suffix && tokens.length > 1) tokens.pop()
  const street = tokens.join(' ')
  // Without a number, a street type alone, a unit label, another number, a placeholder, an intersection or a relative place is not a street name.
  if (!(number ? /^[1-9]\d*[A-Z]?(?:[-\/](?:[A-Z]?\d+[A-Z]?|[A-Z]))?$/.test(number)
      : street !== suffix?.toUpperCase() && !/^(?:(?:US|STATE|COUNTY)$|(?:UNNAMED|UNKNOWN|PRIVATE)\b|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:AND|AT|OFF?|NEAR) )/.test(street)) ||
      !/^[A-Z0-9](?:[A-Z0-9 .'-]|(?<=\b(?:HIGHWAY|HWY) \d+)\/(?=\d))*$/.test(street) || !/[A-Z]/.test(street) ||
      /\b(?:UNKNOWN|UNASSIGNED|TBD|REDACTED|PO BOX|NO ADDRESS|NOT ASSIGNED|VACANT LAND)\b|^(?:VACANT|NONE|NULL)$/.test(street) ||
      // The lexicon's own rule for street_name: no direction words, except in E ST and AVENUE E.
      !(suffix ? /^[NESW]$/ : /^AVE(?:NUE)? [NESW]$/).test(street) && /\b(?:NE|NW|SE|SW)\b|^[NESW]\b(?! [A-Z]\b)|^[NS] [EW]\b|[^\w'][NESW]$/.test(street))
    return local
  return {
    ...local, street_number: number, street_name: street, street_pre_directional_text: pre, street_post_directional_text: post,
    street_suffix_type: street === suffix?.toUpperCase() ? null : suffix ?? null, unit_identifier: unit,
  }
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
  const captures = input.captures.captures
  const capture = captures[0]
  if (captures.length !== 1 || capture?.name !== 'roll') return reject('INVALID_ROLL_CAPTURE')
  const a = JSON.parse(await readCapture('roll'))
  const request = capture.request
  const q = request?.multiValueQueryString
  const where = q?.where?.[0]
  const range = /^CO_NO = 45 AND OBJECTID BETWEEN ([1-9]\d*) AND ([1-9]\d*)$/.exec(where)
  const expected = {
    f: 'json', where, outFields: fields, orderByFields: 'OBJECTID ASC',
    resultType: 'standard', resultRecordCount: '10000', returnGeometry: 'false',
  }
  if (!range || request.method !== 'GET' || request.url !== layer ||
      Object.keys(q).length !== Object.keys(expected).length ||
      !Object.entries(expected).every(([k, v]) => Array.isArray(q[k]) && q[k].length === 1 && q[k][0] === v) ||
      !Number.isSafeInteger(a?.OBJECTID) || a.OBJECTID < Number(range[1]) || a.OBJECTID > Number(range[2]))
    return reject('INVALID_ROLL_REQUEST')
  const columns = fields.split(',')
  if (Object.keys(a).length !== columns.length || !columns.every(k => Object.hasOwn(a, k)) ||
      a.CO_NO !== 45 || a.FILE_T !== 'R' || !Number.isInteger(a.ASMNT_YR) || a.ASMNT_YR < 2026 ||
      !/^C45-/.test(a.STATE_PAR_) || (a.CENSUS_BK?.trim() && !a.CENSUS_BK.startsWith('12069')) ||
      !/^\d{7}$/.test(a.ALT_KEY) || typeof a.PHY_ADDR1 !== 'string' ||
      /CONFIDENTIAL|REDACTED|WITHHELD|PROTECTED|EXEMPT/i.test([a.S_LEGAL, a.PHY_ADDR1, a.PHY_ADDR2, a.PHY_CITY].join(' ')))
    return reject('INVALID_LAKE_ROLL_ROW')
  const parts = /^(\d{2})-(\d{2})-(\d{2})-[A-Z0-9]{4}-[A-Z0-9]{3}-[A-Z0-9]{5}$/.exec(a.PARCEL_ID)
  if (!parts || a.PARCEL_ID !== a.PARCELNO ||
      parts[1] !== String(a.SEC).padStart(2, '0') || parts[2] + 'S' !== a.TWN || parts[3] + 'E' !== a.RNG)
    return reject('CONFLICTING_PARCEL_IDENTIFIER')
  const id = a.PARCEL_ID.replace(/-/g, '')
  if (input.captures.request_identifier !== id || input.parcel?.parcel_identifier !== id)
    return reject('CONFLICTING_PARCEL_IDENTIFIER')
  // S_LEGAL is the state's short description. It often ends mid-word.
  const legal = a.S_LEGAL?.trim() || ''
  const address = situs(a.PHY_ADDR1 + (/^\s*(?:(?:UNIT|APT|SUITE|STE)\b|#)/i.test(a.PHY_ADDR2) ? ' ' + a.PHY_ADDR2 : ''), a.PHY_CITY?.trim().toUpperCase(), String(a.PHY_ZIPCD), null, legal)
  if (!address.street_name && !address.city_name && !address.postal_code) return reject('NO_LOCAL_ADDRESS')
  if (![a.JV, a.AV_NSD, a.TV_NSD, a.TV_SD, a.LND_VAL].every(v => Number.isSafeInteger(v) && v >= 0) ||
      a.TV_NSD > a.AV_NSD) return reject('INVALID_ASSESSMENT_AMOUNT')

  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to })
  const emit = async (name, value) => {
    await writeJson(name, value)
    await link(name + '_has_source_http_request', name, 'source_http_request')
    if (name !== 'property')
      await link('property_has_' + (name === 'normalized_address' ? 'address' : name), 'property', name)
  }
  await writeJson('source_http_request', request)
  if (input.capture_documents?.roll)
    await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.roll)

  const year = v => a.NO_BULDNG === 1 && Number.isInteger(v) && v >= 1700 && v <= a.ASMNT_YR ? v : undefined
  const positive = v => Number.isSafeInteger(v) && v > 0
  await emit('property', {
    parcel_identifier: id,
    property_legal_description_text: /^(?:--|N\/A|UNKNOWN)?$/i.test(legal) ? null : legal,
    property_type: address.unit_identifier && /\b(?:CONDO|CONDOMINIUM)\b/i.test(legal) ? 'Unit' : 'LandParcel',
    property_structure_built_year: year(a.ACT_YR_BLT),
    property_effective_built_year: year(a.EFF_YR_BLT),
    build_status: positive(a.NO_BULDNG) ? 'Improved' : undefined,
    property_usage_type: /^00[0-9]$/.test(a.DOR_UC) ? 'Residential' : undefined,
    // The lexicon asks for a unit with this field. Cooperative homes have their own house number and no unit,
    // so they go without it. A condominium without a unit stays rejected: the county page knows its unit.
    ownership_estate_type: a.DOR_UC === '004' ? 'Condominium' : a.DOR_UC === '005' && address.unit_identifier ? 'Cooperative' : undefined,
    number_of_units: positive(a.NO_RES_UNT) ? a.NO_RES_UNT : undefined,
  })
  await emit('parcel', { parcel_identifier: id })
  await emit('normalized_address', address)
  const lot = legal.match(/\bLOT\s+([A-Z0-9-]+)(?=\s+(?:BLK|BLOCK|PB|OR[B]?)\b|,)/i)
  const block = legal.match(/\b(?:BLK|BLOCK)\s+([A-Z0-9-]+)(?=\s|,)/i)
  await emit('location', {
    section: parts[1], township: parts[2], range: parts[3],
    block: block?.[1] || null, ...(lot ? { lot: lot[1] } : {}),
  })
  await emit('tax', {
    tax_year: a.ASMNT_YR, property_building_amount: null, monthly_tax_amount: null, period_start_date: null, period_end_date: null,
    property_land_amount: a.LND_VAL, property_market_value_amount: a.JV,
    property_assessed_value_amount: a.AV_NSD, property_taxable_value_amount: a.TV_NSD,
    school_taxable_value_amount: a.TV_SD,
  })
  if (positive(a.LND_SQFOOT)) {
    const lot = {
      lot_type: null,
      lot_length_feet: null,
      lot_width_feet: null,
      lot_area_sqft: null,
      landscaping_features: null,
      view: null,
      fencing_type: null,
      fence_height: null,
      fence_length: null,
      driveway_material: null,
      driveway_condition: null,
      lot_condition_issues: null,
    }
    lot.lot_area_sqft = a.LND_SQFOOT

    lot.lot_type =
      lot.lot_area_sqft > 10890 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre'
    await emit('lot', lot)
  }
  if (positive(a.NO_BULDNG)) {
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
    structure.number_of_buildings = a.NO_BULDNG
    await emit('structure', structure)
  }
}
