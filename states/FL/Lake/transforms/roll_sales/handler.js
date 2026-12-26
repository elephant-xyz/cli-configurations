const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0'

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, skip }) {
  const capture = input.captures.captures[0]
  if (input.captures.captures.length !== 1 || capture.name !== 'roll' || capture.request?.url !== layer + '/query')
    return reject('INVALID_ROLL_CAPTURE')
  const a = JSON.parse(await readCapture('roll'))
  const id = a.PARCEL_ID?.replace(/-/g, '')
  if (!/^\d{6}[A-Z0-9]{12}$/.test(id) || id !== input.captures.request_identifier || id !== input.parcel?.parcel_identifier)
    return reject('CONFLICTING_PARCEL_IDENTIFIER')
  // A record replaces the earlier one of its parcel, so another year needs a transform that keeps 2026.
  if (a.CO_NO !== 45 || a.FILE_T !== 'R' || a.ASMNT_YR !== 2026 || typeof a.PHY_ADDR1 !== 'string') return reject('INVALID_LAKE_ROLL_ROW')
  // S_LEGAL is the state's short description. It often ends mid-word.
  const legal = a.S_LEGAL?.trim() || ''
  const address = situs(a.PHY_ADDR1 + (/^\s*(?:(?:UNIT|APT|SUITE|STE)\b|#)/i.test(a.PHY_ADDR2) ? ' ' + a.PHY_ADDR2 : ''), a.PHY_CITY?.trim().toUpperCase(), String(a.PHY_ZIPCD), null, legal)
  if (!address.street_name && !address.city_name && !address.postal_code) return reject('NO_LOCAL_ADDRESS')
  const sales = []
  for (const i of [1, 2]) {
    const [price, year, month, book, page] = ['SALE_PRC', 'SALE_YR', 'SALE_MO', 'OR_BOOK', 'OR_PAGE'].map(k => a[k + i])
    // An amount for several parcels is not the price of this one. Without a day and a price nothing is left to state.
    if (a['M_PAR_SAL' + i].trim() || !(price > 0)) continue
    const ref = 'OR ' + book + '/' + page
    if (!/^20\d\d$/.test(year) || year > a.ASMNT_YR || !/^(?:0[1-9]|1[0-2])$/.test(month) || !/^OR \d+\/\d+$/.test(ref) || sales.some(s => s.ref === ref))
      return reject('INVALID_SALE')
    sales.push({ price, when: year + '-' + month, ref })
  }
  if (!sales.length) return skip('NO_PRICED_SALE')
  sales.sort((x, y) => y.when.localeCompare(x.when))

  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to })
  async function emit(type, name, value) {
    await writeJson(name, value)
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
  })
  await emit('normalized_address', 'normalized_address', address)
  await link('property_has_address', 'property', 'normalized_address')
  const lot = legal.match(/\bLOT\s+([A-Z0-9-]+)(?=\s+(?:BLK|BLOCK|PB|OR[B]?)\b|,)/i)
  const block = legal.match(/\b(?:BLK|BLOCK)\s+([A-Z0-9-]+)(?=\s|,)/i)
  await emit('location', 'location', {
    section: id.slice(0, 2), township: id.slice(2, 4), range: id.slice(4, 6), block: block?.[1] || null, ...(lot ? { lot: lot[1] } : {}),
  })
  await link('property_has_location', 'property', 'location')
  await emit('file', 'file', {
    name: 'Florida Statewide Parcels 2026 real property roll, sales ' + sales.map(s => s.when + ' ' + s.ref + ' $' + s.price).join(', '), original_url: layer,
  })
  await link('property_has_file', 'property', 'file')
  // The roll gives the month, not the day. Only one direct property link is allowed, so it names the latest sale.
  for (const [i, { price }] of sales.entries())
    await emit('sales_history', 'sales_history_' + (i + 1), { ownership_transfer_date: null, purchase_price_amount: price })
  await link('property_has_sales_history', 'property', 'sales_history_1')
  await link('sales_history_has_file', 'sales_history_1', 'file')
}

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
