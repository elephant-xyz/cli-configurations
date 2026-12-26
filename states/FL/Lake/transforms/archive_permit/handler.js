const archive = 'https://ipfs.filebase.io/ipfs/bafybeiehwg6ivnnlp5cxsbow3yzkkmu4nzaava4qrvtmzwpchspaqdjzn4'
const root = 'baguqeerazxzsvfmtpcz4on6jiimtagn6vswe37opywi6wxipb5sep5o6hcja'
// Where the archive's publisher found the permits, and the query field that names one.
const origins = {
  'https://etrakit.clermontfl.org/eTRAKiT3/Search/permit.aspx': 'activityNo',
  'https://c.lakecountyfl.gov/offices/building_services/permit_report.ashx': 'number',
}

// The same split as in the County roll, so that both give one address.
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
  if (!text?.trim?.()) return reject('NO_PROPERTY_ADDRESS')
  const [, line, city, zip] = /^(.*?)(?:, ([^,]*), FL(?: (\S+))?)?$/.exec(text.trim().replace(/\s+/g, ' '))
  const address = situs(line, city, zip, null, '')
  if (!address.street_name && !address.city_name && !address.postal_code) return reject('NO_LOCAL_ADDRESS')

  const contractor = blocks.contractor?.data
  await writeJson('normalized_address', address)
  await writeJson('parcel', { parcel_identifier: parcel })
  await writeJson('property_improvement', {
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
    await link('property_improvement_has_contractor', 'property_improvement', 'company')
  }
}
