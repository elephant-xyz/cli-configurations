const endpoint =
  'https://gcgis.guilfordcountync.gov/arcgis/rest/services/Deveolpment_Tracking/Building_Permits/MapServer/0/query'

const placeholder = (v) =>
  /^(UNKNOWN|NOT PROVIDED|UNASSIGNED ADDRESS|NOT ASSIGNED|UNNAMED|NO SITUS|NO STREET|NOT APPLICABLE|PENDING|TBA|NULL|NONE|TBD|NA|UNASSIGNED|UNAVAILABLE|NO ADDRESS|NOT AVAILABLE|VACANT|GUILFORD(?: COUNTY)?)$/.test(v) || /\b(?:UNIT|APT|SUITE|STE)\b/.test(v)

function situs(p) {
  const clean = (value) => typeof value === 'string'
    ? value.toUpperCase().trim().replace(/\s+/g, ' ').replace(/ +,/g, ',') : ''
  // Numbered highways and a few streets have no type. A highway can have its
  // direction attached, such as US HWY 29N. The register prints the unit or lot
  // after a comma, or after the house number and a dash.
  const street =
    /^([1-9]\d*[A-Z]?)(?:-([A-Z]))? (?:(N|S|E|W|NE|NW|SE|SW) )?(?:((?:NC|US) (?:HIGHWAY|HWY) \d+)|([A-Z0-9' -]+?)(?: (DR|RD|AVE|LN|CT|ST|WAY|PL|CIR|TRL|BLVD|PKWY|TER|LOOP|HWY|XING|RUN|GRV|PT|CV|RDG|PLZ|SQ|TRCE|WALK|PASS|ALY|PARK|PIKE|PATH|EXT|GLN|VW|BND|HOLW|MDWS|COR))?)(?: (N|S|E|W|NE|NW|SE|SW))?(?:,? (?:UNIT |APT |STE |SUITE |# ?)([A-Z0-9-]+)|, (?:LOT )?([A-Z0-9]+))?$/.exec(
      clean(p.PERMITADDRESS1).replace(/ TRACE$/, ' TRCE').replace(/ CIRCLE$/, ' CIR').replace(/\.$/, '')
        .replace(/\b((?:NC|US) (?:HIGHWAY|HWY) \d+) ?([NSEW])(?:ORTH|OUTH|AST|EST)?(?=,|$)/, '$1 $2'),
    )
  // The city, the state and the end of the ZIP are sometimes missing.
  const locality = /^([A-Z][A-Z .'-]*?)??,?(?: ?\bNC)?(?: (\d{1,5})(?:-(\d{1,4}))?)?$/.exec(clean(p.PERMITADDRESS2))
  const name = street && (street[4] || street[5])
  const postal = /^(?!00000|99999)\d{5}(?:-\d{4})?$/.test([locality?.[2], locality?.[3]].filter(Boolean).join('-')) ? locality[2] : null
  if (
    !street ||
    !locality ||
    (!street[4] && !street[6] && !/^(?!.* (?:DR|RD|AVE|LN|CT|ST|PL|CIR|BLVD|HWY|HIGHWAY|LOT)\b)[A-Z][A-Z' -]+$/.test(name)) ||
    placeholder(name)
  )
    return null
  return {
    street_number: street[1],
    street_name: name,
    street_pre_directional_text: street[3] || null,
    street_post_directional_text: street[7] || null,
    street_suffix_type: street[6] ? street[6][0] + street[6].slice(1).toLowerCase() : null,
    unit_identifier: street[2] || street[8] || street[9] || null,
    route_number: null,
    // "GUILFORD COUNTY, NC 99999" states no city.
    city_name: locality[1] && !placeholder(locality[1]) ? locality[1] : null,
    county_name: 'Guilford',
    state_code: 'NC',
    country_code: 'US',
    postal_code: postal,
    plus_four_postal_code: (postal && locality[3]) || null,
  }
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, block }) {
  if (!Array.isArray(input?.captures?.captures)) return block('UNSUPPORTED_CAPTURE_FORMAT')
  const captures = input.captures.captures
  const request = captures[0]?.request
  const query = request?.multiValueQueryString
  if (
    captures.length !== 1 ||
    captures[0]?.name !== 'permit' ||
    request?.url !== endpoint ||
    request.method !== 'GET' ||
    !Array.isArray(query?.objectIds) ||
    query.objectIds.length !== 1
  )
    return reject('INVALID_CAPTURE_METADATA')
  const result = JSON.parse(await readCapture('permit'))
  if (result?.error || result?.exceededTransferLimit || !Array.isArray(result?.features) ||
      result.features.length !== 1 || !result.features[0]?.attributes)
    return reject('INCOMPLETE_PERMIT_RESULT')
  const p = result.features[0].attributes
  if (
    p.COUNTY !== 'GUILFORD' ||
    p.JURISDICTION !== 'GUILFORD' ||
    !Number.isSafeInteger(p.OBJECTID) ||
    p.OBJECTID <= 0 ||
    String(p.OBJECTID) !== query.objectIds[0] ||
    typeof p.PERMITNUMBER !== 'string' ||
    !/^[A-Z0-9-]+$/.test(p.PERMITNUMBER) ||
    p.PERMITNUMBER !== input.captures.request_identifier
  )
    return reject('CONFLICTING_PERMIT_IDENTITY')
  if (
    !Number.isSafeInteger(p.FINALIZEDATE) ||
    p.FINALIZEDATE <= 0 || p.FINALIZEDATE > 253402300799999 ||
    (p.APPLYDATE != null &&
      (!Number.isSafeInteger(p.APPLYDATE) || p.APPLYDATE <= 0 || p.APPLYDATE > p.FINALIZEDATE))
  )
    return reject('INVALID_PERMIT_DATES')
  const clean = (value) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  const kind = clean(p.PERMITTYPE)
  const work = clean(p.WORKCLASS)
  const application = clean(p.APPLICATIONTYPE)
  // The newer form separates the construction action from the subtype.
  const newBuilding =
    (application === 'New Construction' &&
      (kind === 'Residential' ? ['Townhouse', 'New Single Family'] : ['New Commercial']).includes(work)) ||
    (application === 'Commercial - Building - New Multi-Family Structures' && work === 'Apartment Building')
  const manufactured = work === 'Manufactured Home - Private Lot' &&
    /^Residential - (?:Manufactured Home - )+Private Lot$/.test(application)
  if (
    !['Residential', 'Commercial'].includes(kind) ||
    !work ||
    (!newBuilding && !manufactured && application !== kind + ' - Building - ' + work)
  )
    return reject('UNRESOLVED_PERMIT_CLASS')
  const address = situs(p)
  if (!address) return reject('INVALID_PERMIT_ADDRESS')
  const action = newBuilding || /^New\b/.test(work)
    ? 'New'
    : /\bAddition\b/.test(work)
      ? 'Addition'
      : /\bAlteration\b/.test(work)
        ? 'Alteration'
        : /\bRepair\b/.test(work)
          ? 'Repair'
          : null
  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to })
  await writeJson('source_http_request', request)
  await link(
    'source_http_request_has_source_document',
    'source_http_request',
    input.capture_documents.permit,
  )
  async function entity(type, data) {
    await writeJson(type, data)
    await link(type + '_has_source_http_request', type, 'source_http_request')
  }
  await entity('normalized_address', address)
  await entity('property_improvement', {
    permit_number: p.PERMITNUMBER,
    application_received_date:
      p.APPLYDATE == null ? null : new Date(p.APPLYDATE).toISOString().slice(0, 10),
    permit_close_date: new Date(p.FINALIZEDATE).toISOString().slice(0, 10),
    improvement_type: action === 'Addition' ? 'BuildingAddition' : kind + 'Construction',
    improvement_action: action,
    improvement_status: 'Completed',
    completion_date: null,
    contractor_type: null,
  })
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  // Never infer a parcel from the address. The register also has the text NULL
  // and numbers that a spreadsheet has rounded, such as 1.29E+17.
  if (!/^(?!0+$)\d+$/.test(p.PARCELNUMBER ?? '')) return
  await entity('parcel', { parcel_identifier: p.PARCELNUMBER })
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
  // Only whole-building permits support a property area. Permit valuation is not a fee.
  if (/^(New Single Family - Detached|New Commercial|Modular Home)$/.test(work)) {
    const property = {
      parcel_identifier: p.PARCELNUMBER,
      property_legal_description_text: null,
      property_type: 'Building',
      property_usage_type: kind,
    }
    if (work === 'New Single Family - Detached') property.structure_form = 'SingleFamilyDetached'
    if (work === 'Modular Home') property.structure_form = 'Modular'
    if (p.TOTALSQUAREFEET >= 10 && Number.isFinite(p.TOTALSQUAREFEET))
      property.total_area = String(p.TOTALSQUAREFEET)
    await entity('property', property)
    await link('property_has_property_improvement', 'property', 'property_improvement')
  }
}
