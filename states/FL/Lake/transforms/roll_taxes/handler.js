const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0'

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const capture = input.captures.captures[0]
  if (input.captures.captures.length !== 1 || capture.name !== 'roll' || capture.request?.url !== layer + '/query')
    return reject('INVALID_ROLL_CAPTURE')
  const a = JSON.parse(await readCapture('roll'))
  const id = a.PARCEL_ID?.replace(/-/g, '')
  if (!/^\d{6}[A-Z0-9]{12}$/.test(id) || id !== input.captures.request_identifier || id !== input.parcel?.parcel_identifier)
    return reject('CONFLICTING_PARCEL_IDENTIFIER')
  if (a.CO_NO !== 45 || a.FILE_T !== 'R' || !Number.isInteger(a.ASMNT_YR) || a.ASMNT_YR < 2026 || typeof a.PHY_ADDR1 !== 'string') return reject('INVALID_LAKE_ROLL_ROW')
  // S_LEGAL is the state's short description. It often ends mid-word.
  const legal = a.S_LEGAL?.trim() || ''
  const address = situs(a, legal)
  if (address.reason) return reject(address.reason)
  if (![a.JV, a.AV_NSD, a.TV_NSD, a.TV_SD, a.LND_VAL].every(v => Number.isSafeInteger(v) && v >= 0) || a.TV_NSD > a.AV_NSD)
    return reject('INVALID_ASSESSMENT_AMOUNT')

  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to })
  async function emit(type, name, value, keys = {}) {
    await writeJson(name, value)
    // Attribute each written field to the roll attributes that supplied it.
    for (const [field, from] of Object.entries(keys))
      if (value[field] != null) for (const k of [].concat(from)) map('roll', [k], { entity: name, field })
    await link(type + '_has_source_http_request', name, 'source_http_request')
  }
  await writeJson('source_http_request', capture.request)
  if (input.capture_documents?.roll)
    await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.roll)
  await emit('property', 'property', {
    parcel_identifier: id,
    property_legal_description_text: /^(?:--|N\/A|UNKNOWN)?$/i.test(legal) ? null : legal,
    property_type: address.unit_identifier && /\b(?:CONDO|CONDOMINIUM)\b/i.test(legal) ? 'Unit' : 'LandParcel',
    build_status: a.NO_BULDNG > 0 ? 'Improved' : undefined,
  }, {
    parcel_identifier: 'PARCEL_ID', property_legal_description_text: 'S_LEGAL', build_status: 'NO_BULDNG',
    ...(address.unit_identifier && /\b(?:CONDO|CONDOMINIUM)\b/i.test(legal) ? { property_type: ['PHY_ADDR1', 'S_LEGAL'] } : {}),
  })
  await emit('normalized_address', 'normalized_address', address, {
    city_name: 'PHY_CITY', postal_code: 'PHY_ZIPCD', street_number: 'PHY_ADDR1', street_name: 'PHY_ADDR1',
    street_pre_directional_text: 'PHY_ADDR1', street_post_directional_text: 'PHY_ADDR1', street_suffix_type: 'PHY_ADDR1', unit_identifier: 'PHY_ADDR1',
  })
  await link('property_has_address', 'property', 'normalized_address')
  const lot = legal.match(/\bLOT\s+([A-Z0-9-]+)(?=\s+(?:BLK|BLOCK|PB|OR[B]?)\b|,)/i)
  const block = legal.match(/\b(?:BLK|BLOCK)\s+([A-Z0-9-]+)(?=\s|,)/i)
  await emit('location', 'location', {
    section: id.slice(0, 2), township: id.slice(2, 4), range: id.slice(4, 6), block: block?.[1] || null, ...(lot ? { lot: lot[1] } : {}),
  }, { section: 'PARCEL_ID', township: 'PARCEL_ID', range: 'PARCEL_ID', block: 'S_LEGAL', lot: 'S_LEGAL' })
  await link('property_has_location', 'property', 'location')
  await emit('file', 'file', { name: 'Florida Statewide Parcels ' + a.ASMNT_YR + ' real property roll', original_url: layer })
  await link('property_has_file', 'property', 'file')
  await emit('tax', 'tax', {
    tax_year: a.ASMNT_YR, property_market_value_amount: a.JV, property_assessed_value_amount: a.AV_NSD,
    property_taxable_value_amount: a.TV_NSD, county_taxable_value_amount: a.TV_NSD, school_taxable_value_amount: a.TV_SD,
    property_land_amount: a.LND_VAL, property_building_amount: null,
    monthly_tax_amount: null, period_start_date: null, period_end_date: null,
  }, {
    tax_year: 'ASMNT_YR', property_market_value_amount: 'JV', property_assessed_value_amount: 'AV_NSD',
    property_taxable_value_amount: 'TV_NSD', county_taxable_value_amount: 'TV_NSD', school_taxable_value_amount: 'TV_SD', property_land_amount: 'LND_VAL',
  })
  await link('property_has_tax', 'property', 'tax')
  await link('tax_has_file', 'tax', 'file')
}

function situs(a, legal) {
  const city = a.PHY_CITY?.trim().toUpperCase()
  const zip = String(a.PHY_ZIPCD)
  const tokens = a.PHY_ADDR1.trim().toUpperCase().replace(/#(?=[A-Z0-9])/g, '# ').split(/\s+/)
  // The lexicon accepts a street without a house number for a LandParcel without a building only.
  const numberless = a.NO_BULDNG === 0 && !/^00[45]$/.test(a.DOR_UC) && !/\bCONDO/i.test(legal) && !/^\d(?!\d*(?:ST|ND|RD|TH) )/.test(tokens.join(' '))
  const number = numberless ? null : tokens.shift()
  if (!(numberless || /^[1-9]\d*[A-Z]?(?:-\d+)?$/.test(number)) || !tokens.length ||
      !city || !/^[A-Z][A-Z .'-]*$/.test(city) || !/^3\d{4}$/.test(zip) || a.PHY_ADDR2?.trim())
    return { reason: 'INVALID_SITUS_ADDRESS' }
  const marker = /^(?:UNIT|APT|APARTMENT|SUITE|STE|#|BLDG|LOT|NO)\.?$/
  const at = tokens.findIndex((t, i) => i > 0 && marker.test(t))
  let unit = at > 0 ? tokens.splice(at).slice(1).join(' ') : null
  if (at > 0 && !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(unit))
    return { reason: 'AMBIGUOUS_PROPERTY_UNIT' }
  // Lake sometimes embeds a bare unit number in the street column.
  if (/\b(?:CONDO|CONDOMINIUM)\b/i.test(legal)) {
    const units = [...legal.toUpperCase().matchAll(/\bUNIT\s+(?:NO\.?\s+|#\s*)?([A-Z0-9-]*\d[A-Z0-9-]*)\b/g)]
    if (units.length && !unit && tokens.at(-1) === units[0][1]) unit = tokens.pop()
    if (units.some(m => m[1] !== unit)) return { reason: 'CONFLICTING_PROPERTY_UNIT' }
  }
  const dir = /^(?:N|S|W|E|NE|NW|SE|SW)$/
  const pre = tokens.length > 1 && dir.test(tokens[0]) ? tokens.shift() : null
  const post = tokens.length > 1 && dir.test(tokens.at(-1)) ? tokens.pop() : null
  const suffixes = 'Ave Blvd Cir Ct Dr Hwy Ln Loop Pkwy Pl Pt Rd Sq St Ter Trl Way Path Run Cv Aly Bnd Xing Lndg Trce Pass Cres Rdg Gln Walk Vw Grv Holw Plz'.split(' ')
  if (!unit && tokens.length > 2 && /^\d+[A-Z]?$/.test(tokens.at(-1)) &&
      suffixes.some(s => s.toUpperCase() === tokens.at(-2)) &&
      !/^(?:STATE|COUNTY|US) (?:ROAD|RD|HIGHWAY|HWY) /.test(tokens.join(' '))) {
    // The 30-character legal field may stop at CONDOMINIUM. Require a
    // single unit, condo use, and a corroborating Lake parcel suffix.
    if (a.DOR_UC !== '004' || a.NO_RES_UNT !== 1 || !/\b(?:CONDO|CONDOMINIUM)\b/i.test(legal) ||
        !/^\d{3}$/.test(tokens.at(-1)) || !a.PARCEL_ID.endsWith('-' + tokens.at(-1) + '00'))
      return { reason: 'AMBIGUOUS_PROPERTY_UNIT' }
    unit = tokens.pop()
  }
  const suffix = suffixes.find(s => tokens.length > 1 && s.toUpperCase() === tokens.at(-1))
  if (suffix) tokens.pop()
  const street = tokens.join(' ')
  // Without a number, a unit label, another number, a placeholder, a cut route name, an intersection or a relative place is not a street name.
  if ((numberless && (unit || /^(?:(?:US|STATE|COUNTY)$|(?:UNNAMED|UNKNOWN|PRIVATE)\b|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:AND|AT|OFF?|NEAR) )/.test(street) || !(suffix || /^(?:(?:STATE|COUNTY|US) (?:RD|ROAD|HWY|HIGHWAY)|HWY|HIGHWAY|SR|CR|US) \d+[A-Z]?$/.test(street)))) ||
      !/^[A-Z0-9][A-Z0-9 .'-]*$/.test(street) || !/[A-Z]/.test(street) ||
      /\b(?:N|S|W|E|NE|NW|SE|SW|UNKNOWN|UNASSIGNED|TBD|REDACTED|PO BOX|NO ADDRESS|VACANT LAND)\b/.test(street))
    return { reason: 'INVALID_SITUS_ADDRESS' }
  return {
    country_code: 'US', state_code: 'FL', county_name: 'Lake', city_name: city,
    postal_code: zip, plus_four_postal_code: null, street_number: number, street_name: street,
    street_pre_directional_text: pre, street_post_directional_text: post,
    street_suffix_type: suffix || null, unit_identifier: unit, route_number: null,
  }
}
