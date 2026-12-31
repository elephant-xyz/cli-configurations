const archive = 'https://ipfs.filebase.io/ipfs/bafybeiehwg6ivnnlp5cxsbow3yzkkmu4nzaava4qrvtmzwpchspaqdjzn4'
const root = 'baguqeerazxzsvfmtpcz4on6jiimtagn6vswe37opywi6wxipb5sep5o6hcja'
// Where the archive's publisher found the permits, and the query field that names one.
const origins = {
  'https://etrakit.clermontfl.org/eTRAKiT3/Search/permit.aspx': 'activityNo',
  'https://c.lakecountyfl.gov/offices/building_services/permit_report.ashx': 'number',
}

/** The parcel's site address, split like the County roll so that both give one address. */
function situs(text) {
  const parts = /^([A-Z0-9][A-Z0-9 .'/&#-]*), ([A-Z][A-Z '-]*), FL(?: (3\d{4}))?$/.exec(text)
  if (!parts) return null
  const tokens = parts[1].split(/\s+/)
  // Land without a house number has only its street.
  const number = /^[1-9]\d*[A-Z]?(?:[-\/][A-Z0-9]+)?$/.test(tokens[0]) ? tokens.shift() : null
  const at = tokens.findIndex((t, i) => i > 0 && /^(?:UNIT|APT|APARTMENT|SUITE|STE|#|BLDG|LOT|NO)\.?$/.test(t))
  const unit = at > 0 ? tokens.splice(at).slice(1).join(' ') : null
  if (at > 0 && !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(unit)) return null
  const dir = /^(?:N|S|W|E|NE|NW|SE|SW)$/
  const pre = tokens.length > 1 && dir.test(tokens[0]) ? tokens.shift() : null
  const post = tokens.length > 1 && dir.test(tokens.at(-1)) ? tokens.pop() : null
  const suffix = 'Ave Blvd Cir Ct Dr Hwy Ln Loop Pkwy Pl Pt Rd Sq St Ter Trl Way Path Run Cv Aly Bnd Xing Lndg Trce Pass Cres Rdg Gln Walk Vw Grv Holw Plz'
    .split(' ').find(s => tokens.length > 1 && s.toUpperCase() === tokens.at(-1))
  if (suffix) tokens.pop()
  const street = tokens.join(' ')
  if (!/[A-Z]/.test(street) ||
      /\b(?:N|S|W|E|NE|NW|SE|SW|UNKNOWN|UNASSIGNED|TBD|REDACTED|PO BOX|NO ADDRESS|VACANT LAND)\b/.test(street)) return null
  return {
    country_code: 'US', state_code: 'FL', county_name: 'Lake', city_name: parts[2],
    postal_code: parts[3] ?? null, plus_four_postal_code: null,
    street_number: number, street_name: street, street_suffix_type: suffix ?? null,
    street_pre_directional_text: pre, street_post_directional_text: post, unit_identifier: unit, route_number: null,
  }
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const captures = input.captures.captures
  const request = captures[0]?.request
  if (captures.length !== 1 || captures[0].name !== 'permit' || request?.method !== 'GET' || request.url !== archive)
    return reject('INVALID_ARCHIVE_REQUEST')
  const { county_index: index, blocks } = JSON.parse(await readCapture('permit'))
  if (index !== root || !blocks?.permit || !blocks.parcel || !blocks.address) return reject('INVALID_ARCHIVE_RECORD')
  const permit = blocks.permit.data
  const origin = permit.source_http_request
  const field = origins[origin?.url]
  if (!field || origin.method !== 'GET') return reject('UNKNOWN_ORIGINAL_SOURCE')
  if (!/^\d[\d-]*$/.test(permit.permit_number) || permit.request_identifier !== permit.permit_number ||
      JSON.stringify(origin.multiValueQueryString?.[field]) !== JSON.stringify([permit.permit_number]))
    return reject('CONFLICTING_PERMIT_NUMBER')
  const parcel = blocks.parcel.data.parcel_identifier.replace(/-/g, '')
  if (!/^\d{6}[A-Z0-9]{12}$/.test(parcel)) return reject('INVALID_PARCEL_IDENTIFIER')
  const text = blocks.address.data.unnormalized_address
  if (!text) return reject('NO_PROPERTY_ADDRESS')
  const address = situs(text)
  if (!address) return reject('INVALID_PROPERTY_ADDRESS')

  const contractor = blocks.contractor?.data
  // Attribute each written field to the archive block fields that supplied it.
  const cite = (entity, value, paths) => {
    for (const [field, path] of Object.entries(paths))
      if (value[field] != null) map('permit', ['blocks', ...path], { entity, field })
  }
  await writeJson('normalized_address', address)
  cite('normalized_address', address, Object.fromEntries(
    ['city_name', 'postal_code', 'street_number', 'street_name', 'street_suffix_type', 'street_pre_directional_text',
      'street_post_directional_text', 'unit_identifier'].map(field => [field, ['address', 'data', 'unnormalized_address']])))
  await writeJson('parcel', { parcel_identifier: parcel })
  cite('parcel', { parcel_identifier: parcel }, { parcel_identifier: ['parcel', 'data', 'parcel_identifier'] })
  const improvement = {
    permit_number: permit.permit_number,
    permit_issue_date: permit.permit_issue_date ?? null,
    application_received_date: permit.application_received_date ?? null,
    completion_date: permit.completion_date,
    contractor_type: permit.contractor_type,
    improvement_type: permit.improvement_type,
    improvement_status: permit.improvement_status,
    improvement_action: permit.improvement_action ?? null,
    permit_required: permit.permit_required,
    ...(contractor?.name === 'OWNER/BUILDER' && { is_owner_builder: true }),
  }
  await writeJson('property_improvement', improvement)
  cite('property_improvement', improvement, {
    ...Object.fromEntries(Object.keys(improvement).filter(field => field !== 'is_owner_builder' && permit[field] != null)
      .map(field => [field, ['permit', 'data', field]])),
    is_owner_builder: ['contractor', 'data', 'name'],
  })
  // Only the archive is a source of this record. Its document also has the request that the publisher made, but as a
  // source here it would make the permit look like one we took from that site, see publication_priority.
  await writeJson('source_http_request', request)
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_' + to, from, to })
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  await link('property_improvement_has_source_http_request', 'property_improvement', 'source_http_request')
  await link('source_http_request_has_source_document', 'source_http_request', input.capture_documents.permit)
  if (contractor && !/^(?:N\/A|TBD|OWNER\/BUILDER)$/.test(contractor.name)) {
    await writeJson('company', { name: contractor.name, sunbiz_document_number: contractor.sunbiz_document_number })
    cite('company', contractor, { name: ['contractor', 'data', 'name'], sunbiz_document_number: ['contractor', 'data', 'sunbiz_document_number'] })
    await link('property_improvement_has_contractor', 'property_improvement', 'company')
  }
}
