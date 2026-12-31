// Street types that the assessor writes in another way than the lexicon.
// TR is not read: it can be a terrace or a trail.
const streetTypes = { TRLS: 'Trl', LP: 'Loop', WY: 'Way', LANE: 'Ln', ROAD: 'Rd', COVE: 'Cv', PKY: 'Pkwy',
  WLK: 'Walk', RT: 'Rte', GLEN: 'Gln', HILL: 'Hl', VIEW: 'Vw' }

function address(row) {
  const fields = [
    'Situs_st_name', 'Situs_Community', 'Situs_unit_nbr', 'Situs_zip',
    'Situs_prfx_dir', 'Situs_sffx_dir', 'Situs_st_type', 'Situs_fraction',
  ]
  if (fields.some((key) => row[key] != null && typeof row[key] !== 'string'))
    return { reason: 'INVALID_SITUS_ADDRESS' }
  const clean = (v) => v?.trim() || ''
  const street = clean(row.Situs_st_name),
    city = clean(row.Situs_Community),
    unit = clean(row.Situs_unit_nbr)
  const postal = clean(row.Situs_zip)
  const zip = /^(\d{5})(?:-(\d{4}))?$/.exec(postal)
  const pre = clean(row.Situs_prfx_dir) || null
  const post = clean(row.Situs_sffx_dir) || null
  const direction = /^(N|NE|E|SE|S|SW|W|NW)$/
  if ((pre && !direction.test(pre)) || (post && !direction.test(post)))
    return { reason: 'INVALID_SITUS_DIRECTION' }
  const suffix = clean(row.Situs_st_type)
  const fraction = clean(row.Situs_fraction)
  const placeholder =
    /^(?:UNKNOWN|NONE|NULL|N\/?A|VACANT|NO (?:SITUS|ADDRESS)|UNASSIGNED|UNNAMED|TBD|0+)$/i
  if (
    !Number.isInteger(row.Situs_st_nbr) ||
    row.Situs_st_nbr <= 0 ||
    !street ||
    !/[A-Z]/i.test(street) ||
    placeholder.test(street) ||
    /\b(?:N|NE|E|SE|S|SW|W|NW)\b/.test(street) ||
    // The roll leaves city and ZIP of many parcels blank. The County script publishes these without them too.
    (city && !/^[A-Z][A-Z '-]*$/.test(city)) ||
    placeholder.test(city) ||
    (postal && !/^9[12]/.test(zip?.[1])) ||
    (fraction && !/^[1-3]\/[24]$/.test(fraction)) ||
    (unit && placeholder.test(unit))
  )
    return { reason: 'INVALID_SITUS_ADDRESS' }
  return {
    state_code: 'CA',
    county_name: 'San Diego',
    country_code: 'US',
    city_name: city || null,
    street_number: row.Situs_st_nbr + (fraction && ' ' + fraction),
    street_name: street,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix ? streetTypes[suffix] ?? suffix[0] + suffix.slice(1).toLowerCase() : null,
    unit_identifier: unit || null,
    route_number: null,
    postal_code: zip?.[1] ?? null,
    plus_four_postal_code: zip?.[2] || null,
  }
}

export async function handler({ input, map, readCapture, writeJson, writeRelationship, skip, reject }) {
  const [capture, ...others] = input.captures.captures
  const roll = capture?.request
  if (others.length || capture?.name !== 'assessment' || roll?.method !== 'GET' || !input.capture_documents.assessment)
    throw Error('Expected only the secured assessment')
  let rows
  try {
    rows = JSON.parse(await readCapture('assessment'))
  } catch (error) {
    if (error instanceof SyntaxError) return reject('INVALID_CAPTURE_JSON')
    throw error
  }
  const numbers = roll.multiValueQueryString?.parcelNumber
  const id = numbers?.[0]
  if (
    roll.url !== 'https://www.sdarcc.gov/bin/cosd/parcel-request' ||
    !Array.isArray(numbers) || numbers.length !== 1 ||
    typeof id !== 'string' || !/^(?!0{10})\d{10}$/.test(id) ||
    (input.captures.request_identifier != null && input.captures.request_identifier.replace(/-/g, '') !== id) ||
    (input.parcel && input.parcel.parcel_identifier !== id) ||
    !Array.isArray(rows) || rows.some((row) => row?.Parcel_number !== id)
  )
    return reject('PARCEL_IDENTIFIER_MISMATCH')
  if (!rows.length) return skip('NO_SECURED_ASSESSMENT')
  if (rows.length > 1) return reject('SEVERAL_ASSESSMENTS')
  const [assessment] = rows
  if (
    typeof assessment.Situs_state !== 'string' ||
    !/^(?:CA)?$/.test(assessment.Situs_state.trim()) ||
    !/^(19|20)\d{2}$/.test(assessment.Assessment_year) ||
    Number(assessment.Assessment_year) > new Date().getUTCFullYear() + 1 ||
    !Number.isFinite(assessment.Total_assessed_value) ||
    [
      'Land_Value',
      'Improvements_Value',
      'Total_assessed_value',
      'Total_exemptions_value',
      'Net_taxable_value',
    ].some((k) => assessment[k] != null && (!Number.isFinite(assessment[k]) || assessment[k] < 0))
  )
    return reject('INVALID_ASSESSMENT')
  const siteAddress = address(assessment)
  if (siteAddress.reason) return reject(siteAddress.reason)

  const link = (type, from, to) =>
    writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  // Record that roll column `key` fed the written fields of `entity` in the work ledger.
  // Map only written fields: a mapped field missing from its output fails the transform.
  const from = (key, entity, ...fields) => {
    for (const field of fields) map('assessment', [0, key], { entity, field })
  }
  const addressKeys = {
    city_name: ['Situs_Community'], street_number: ['Situs_st_nbr', ...(assessment.Situs_fraction?.trim() ? ['Situs_fraction'] : [])],
    street_name: ['Situs_st_name'], street_pre_directional_text: ['Situs_prfx_dir'], street_post_directional_text: ['Situs_sffx_dir'],
    street_suffix_type: ['Situs_st_type'], unit_identifier: ['Situs_unit_nbr'], postal_code: ['Situs_zip'], plus_four_postal_code: ['Situs_zip'],
  }
  for (const [field, keys] of Object.entries(addressKeys))
    if (siteAddress[field] != null) for (const key of keys) from(key, 'normalized_address', field)
  from('Parcel_number', 'property', 'parcel_identifier')
  from('Assessment_year', 'tax', 'tax_year')
  from('Total_assessed_value', 'tax', 'property_assessed_value_amount')
  const amounts = { Land_Value: 'property_land_amount', Improvements_Value: 'property_building_amount',
    Total_exemptions_value: 'property_exemption_amount', Net_taxable_value: 'property_taxable_value_amount' }
  for (const [key, field] of Object.entries(amounts)) if (Number.isFinite(assessment[key])) from(key, 'tax', field)
  const rollSource = 'source_http_request_assessment'
  await writeJson(rollSource, roll)
  await link('source_http_request_has_source_document', rollSource, input.capture_documents.assessment)
  await writeJson('normalized_address', siteAddress)
  await link('normalized_address_has_source_http_request', 'normalized_address', rollSource)
  await writeJson('property', {
    parcel_identifier: assessment.Parcel_number,
    property_type: 'LandParcel',
    property_legal_description_text: null,
  })
  // Tax requires this relationship. ARCC supplies no cadastral fields or coordinates.
  await writeJson('location', { township: null, range: null, section: null, block: null })
  await link('property_has_address', 'property', 'normalized_address')
  await link('property_has_location', 'property', 'location')
  await link('property_has_source_http_request', 'property', rollSource)

  // The secured assessment roll does not state the tax due.
  await writeJson('file', {
    name: assessment.Assessment_year + ' San Diego secured assessment roll entry',
    original_url: roll.url + '?parcelNumber=' + assessment.Parcel_number,
  })
  await writeJson('tax', {
    tax_year: Number(assessment.Assessment_year),
    property_land_amount: assessment.Land_Value ?? null,
    property_building_amount: assessment.Improvements_Value ?? null,
    property_assessed_value_amount: assessment.Total_assessed_value,
    property_exemption_amount: assessment.Total_exemptions_value ?? null,
    ...(Number.isFinite(assessment.Net_taxable_value) && {
      property_taxable_value_amount: assessment.Net_taxable_value,
    }),
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  })
  // The secured roll gives a combined exemption total only. Its
  // Proposition 13 text describes an assessment cap, not an exemption type.
  if (Number.isFinite(assessment.Total_exemptions_value) && assessment.Total_exemptions_value > 0) {
    from('Assessment_year', 'tax_exemption', 'tax_year')
    from('Total_exemptions_value', 'tax_exemption', 'exemption_value')
    await writeJson('tax_exemption', {
      tax_year: Number(assessment.Assessment_year),
      exemption_value: assessment.Total_exemptions_value,
    })
    await link('tax_has_exemptions', 'tax', 'tax_exemption')
    await link('tax_exemption_has_source_http_request', 'tax_exemption', rollSource)
  }
  await writeJson('tax_authority', {
    authority_name: 'County of San Diego',
    authority_category: 'County',
    authority_account_identifier: null,
  })
  await link('tax_has_authority', 'tax', 'tax_authority')
  await link('property_has_tax_authority', 'property', 'tax_authority')
  // The authority's values are constants, not read from the roll: it does not cite the roll.
  await link('property_has_tax', 'property', 'tax')
  await link('property_has_file', 'property', 'file')
  await link('tax_has_file', 'tax', 'file')
  await link('file_has_source_http_request', 'file', rollSource)
  await link('tax_has_source_http_request', 'tax', rollSource)
}
