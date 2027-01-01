function clean(v) {
  return String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}
function present(v) {
  return (
    typeof v === 'string' &&
    !!clean(v) &&
    !/\b(?:UNASSIGNED|UNAVAILABLE|UNKNOWN|UNK|NO NAME|NOT APPLICABLE|UNDEFINED|UNDEVELOPED|NOT PROVIDED|TBD|UNDETERMINED|NONE|NULL|N\/?A|PENDING|VACANT|NOT ASSIGNED|NO ADDRESS|NOT AVAILABLE|NO SITUS|UNNAMED|PO BOX|PLACEHOLDER|REDACTED|WITHHELD)\b/.test(
      clean(v),
    )
  );
}
function normalized({ number, pre, name, suffix, post, unit, city, zip }) {
  if (
    !/^[1-9]\d*[A-Z]?$/.test(number) ||
    !present(name) ||
    /\b(?:APT|UNIT|SUITE|STE|BLDG|P O BOX)\b/.test(name) ||
    !/[A-Z]/.test(name) ||
    !present(city) ||
    !/^[A-Z '-]+$/.test(city) ||
    typeof zip !== 'string' ||
    !/^8[01]\d{3}(?:\d{4})?$/.test(zip) ||
    (unit && (!present(unit) || !/^(?!0+$)[A-Z0-9-]+$/.test(unit)))
  )
    throw Error('Missing or invalid Colorado address');
  return {
    county_name: 'Douglas',
    country_code: 'US',
    state_code: 'CO',
    city_name: city,
    postal_code: zip.slice(0, 5),
    plus_four_postal_code: zip.length === 9 && !zip.endsWith('0000') ? zip.slice(5) : null,
    street_number: number,
    street_name: name,
    street_suffix_type: suffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
    street_pre_directional_text: pre || null,
    street_post_directional_text: post || null,
    unit_identifier: unit || null,
    route_number: null,
  };
}
// Douglas County OpenData, All_Permits. OBJECTID can change when the table refreshes.
const endpoint =
  'https://services.arcgis.com/seTexOicoRXDvRsJ/arcgis/rest/services/OpenData/FeatureServer/3/query';
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const valid = (d) =>
  typeof d === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  day(Date.parse(d)) === d;
const numberOk = (v) =>
  typeof v === 'string' && /^[A-Z0-9]+(?:[-.][A-Z0-9]+)*$/.test(v) && /\d/.test(v);
function selection(date, number) {
  const tomorrow = day(Date.parse(date) + 86400000);
  return (
    "ISSUED_DATE >= DATE '" +
    date +
    "' AND ISSUED_DATE < DATE '" +
    tomorrow +
    "'" +
    (number ? " AND PERMIT_NUMBER = '" + number + "'" : '')
  );
}
function rows(data) {
  if (data.error || data.exceededTransferLimit || !Array.isArray(data.features))
    throw Error('Incomplete Douglas permit query');
  return data.features.map((x) => x.attributes);
}
function identity(p) {
  if (
    !numberOk(p.PERMIT_NUMBER) ||
    !Number.isSafeInteger(p.ISSUED_DATE) ||
    p.ISSUED_DATE % 86400000 !== 0
  )
    throw Error('Invalid Douglas permit identity');
  return { request_identifier: p.PERMIT_NUMBER, issue_date: day(p.ISSUED_DATE) };
}
// The county's street table has 16 street types. A street such as TIGER RUN or 100 BROADWAY has none.
function streetOf(line) {
  const types = {
    AVENUE: 'AVE',
    BOULEVARD: 'BLVD',
    CIRCLE: 'CIR',
    COURT: 'CT',
    DRIVE: 'DR',
    LANE: 'LN',
    PARKWAY: 'PKWY',
    PLACE: 'PL',
    ROAD: 'RD',
    STREET: 'ST',
    TRAIL: 'TRL',
  };
  const short = 'AVE|BLVD|CIR|CT|DR|HWY|LN|LOOP|PKWY|PL|PT|RD|ST|TER|TRL|WAY';
  const type = short + '|' + Object.keys(types).join('|');
  const written = 'NORTH|SOUTH|EAST|WEST';
  // The county writes a letter behind the house number: 100 A SAMPLE RD. N, S, E and W are directions.
  const m =
    /^([1-9]\d*[A-Z]?) (?:([A-DF-MO-RT-VX-Z]) (?!CAMP RD$|MORGAN BLVD$))?([A-Z0-9 '-]+?)(?: (?:UNIT |APT |STE |SUITE |# ?)([A-Z0-9-]+))?$/.exec(
      line,
    );
  if (!m) return null;
  // 100 E SOUTH SAMPLE DR SOUTH: the direction is written out, so E belongs to the number.
  const twice = RegExp(`^([NSEW]) (?=(${written}) .+ (?:${type}) \\2$)`).exec(m[3]);
  if (twice) {
    if (m[2]) return null;
    m[2] = twice[1];
    m[3] = m[3].slice(2);
  }
  // 100 5A SAMPLE ST: 5A is a unit, 5TH is a street.
  if (/^(?!\d*(?:1ST|2ND|3RD|\dTH) |9J RD$)\S*\d\S* /.test(m[3])) return null;
  const place = { number: m[1] + (m[2] ?? ''), unit: m[4] };
  // The permits repeat a last direction in front of the street: SOUTH SAMPLE DR SOUTH.
  const rest = m[3].replace(RegExp(`^(${written}) (?=.+ (?:${type}) \\1$)`), '');
  const typed = RegExp(
    `^(?:([NSEW]|[NS][EW]) )?(.+?) (${type})(?: ([NSEW]|[NS][EW]|${written}))?$`,
  ).exec(rest);
  // 100 PB SOUTH SAMPLE DR SOUTH and 100 COUNTY ROAD do not name a street.
  if (
    typed &&
    (typed[2] === 'COUNTY' || (RegExp(` ${typed[4]} `).test(typed[2]) && typed[4]?.length > 2))
  )
    return null;
  if (typed && typed[2] !== 'MILKY')
    return {
      ...place,
      pre: typed[1],
      name: typed[2],
      suffix: types[typed[3]] ?? typed[3],
      post: typed[4]?.length > 2 ? typed[4][0] : typed[4],
    };
  const [, pre, name] = /^(?:([NSEW]|[NS][EW]) )?(.+)$/.exec(rest);
  if (
    /^(?:(?:US |STATE |COUNTY )?HIGHWAY|INTERSTATE) \d+$|^HIGHWAY [CE]470$|^MILKY WAY$|^COUNTY ROAD \d+[A-Z]?$/.test(
      name,
    )
  )
    // 100 E STATE HIGHWAY 1: E can be a direction or a letter of the number.
    return pre ? null : { ...place, name };
  // A type inside the name, a last number or letter, or a last direction can be a unit or a second street.
  if (
    /\d/.test(name.split(' ').at(-1)) ||
    RegExp(`.\\b(?:${type})\\b|(?:^| )(?:[A-Z]|[NS][EW]|ROAD|HIGHWAY|${written})$`).test(name)
  )
    return null;
  return { ...place, pre, name };
}
function validate(p) {
  const issued = p.ISSUED_DATE;
  for (const t of [p.APPLIED_DATE, p.COMPLETED_DATE])
    if (t != null && (!Number.isSafeInteger(t) || t % 86400000 !== 0))
      throw Error('Invalid permit date');
  if (
    (p.APPLIED_DATE != null && p.APPLIED_DATE > issued) ||
    (p.COMPLETED_DATE != null && p.COMPLETED_DATE < issued) ||
    (p.COMPLETED_DATE != null && p.STATUS_CURRENT !== 'COMP')
  )
    throw Error('Conflicting permit timeline');
  if (
    clean(p.JURISDICTION) !== 'DOUGLAS COUNTY' ||
    p.ORIGINAL_STATE !== 'CO' ||
    !present(p.ORIGINAL_ADDRESS_1) ||
    !present(p.ORIGINAL_CITY)
  )
    throw Error('Missing Douglas permit situs');
  const street = streetOf(clean(p.ORIGINAL_ADDRESS_1));
  const second = clean(p.ORIGINAL_ADDRESS_2);
  const unit = second.match(/^(?:UNIT |APT |STE |SUITE |# ?)([A-Z0-9-]+)$/)?.[1];
  if (
    !street ||
    /\b(?:UNIT|BLDG|APT|STE|SUITE|LOT|P O BOX)\b/.test(street.name) ||
    (second && !unit) ||
    (unit && street.unit && unit !== street.unit)
  )
    throw Error('Ambiguous street or unit');
  return normalized({
    ...street,
    unit: street.unit || unit,
    city: clean(p.ORIGINAL_CITY),
    zip: clean(p.ORIGINAL_ZIP).replace(/^(\d{5})-(\d{4})$/, '$1$2'),
  });
}
export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures;
  const json = async (name) => JSON.parse(await readCapture(name));
  let seq = 0;
  const link = (type, from, to) =>
    writeRelationship({ type, from, to, name: 'relationship_' + ++seq });
  const save = async (type, name, value, source) => {
    await writeJson(name, value);
    await link(type + '_has_source_http_request', name, 'source_http_request_' + source);
  };
  for (const { name, request } of captures) {
    const source = 'source_http_request_' + name.replace(/-/g, '_');
    await writeJson(source, request);
    const doc = input.capture_documents?.[name];
    if (doc) await link('source_http_request_has_source_document', source, doc);
  }
  if (captures.length !== 1 || captures[0].name !== 'permit')
    throw Error('Expected one Douglas permit capture');
  const permits = rows(await json('permit'));
  if (permits.length !== 1) throw Error('Missing or duplicate permit');
  const p = permits[0],
    row = identity(p);
  const req = captures[0].request,
    q = req.multiValueQueryString;
  const expected = {
    where: selection(row.issue_date, row.request_identifier),
    outFields: '*',
    returnGeometry: 'false',
    f: 'json',
  };
  if (
    req.method !== 'GET' ||
    req.url !== endpoint ||
    !q ||
    Object.keys(q).length !== 4 ||
    Object.entries(expected).some(
      ([k, v]) => !Array.isArray(q[k]) || q[k].length !== 1 || q[k][0] !== v,
    ) ||
    (input.captures.request_identifier != null &&
      row.request_identifier !== input.captures.request_identifier)
  )
    throw Error('Permit request conflict');
  const address = validate(p);
  const job = p.PERMIT_JOB_TYPE;
  const type =
    job === 'Building'
      ? ['Residential', 'Multi-Family'].includes(p.CONSTRUCTION_CATEGORY)
        ? 'ResidentialConstruction'
        : p.CONSTRUCTION_CATEGORY === 'Commercial'
          ? 'CommercialConstruction'
          : 'GeneralBuilding'
      : job === 'Mechanical'
        ? /^Water Heater/i.test(p.DESCRIPTION)
          ? 'Plumbing'
          : 'MechanicalHVAC'
        : {
            Roofing: 'Roofing',
            Plumbing: 'Plumbing',
            Electrical: 'Electrical',
            Solar: 'Solar',
            Demolition: 'Demolition',
          }[job];
  if (!type) throw Error('Unsupported permit job');
  const status =
    { COMP: 'Completed', ISSUED: 'Permitted', CANC: 'Cancelled' }[p.STATUS_CURRENT] || null;
  const completed = p.COMPLETED_DATE == null ? null : day(p.COMPLETED_DATE);
  const record = {
    permit_number: row.request_identifier,
    application_received_date: p.APPLIED_DATE == null ? null : day(p.APPLIED_DATE),
    permit_issue_date: row.issue_date,
    permit_close_date: completed,
    completion_date: completed,
    improvement_type: type,
    improvement_action: [
      'New',
      'Replacement',
      'Repair',
      'Alteration',
      'Addition',
      'Remove',
    ].includes(p.SCOPE_OF_WORK)
      ? p.SCOPE_OF_WORK
      : null,
    improvement_status: status,
    contractor_type: null,
  };
  // Record which permit attribute fed each written field. Map only written fields: a missing one fails the transform.
  const trace = (key, entity, fields) => {
    for (const field of [].concat(fields))
      map('permit', ['features', 0, 'attributes', key], { entity, field });
  };
  for (const field of [
    'street_number',
    'street_pre_directional_text',
    'street_name',
    'street_suffix_type',
    'street_post_directional_text',
  ])
    if (address[field] != null) trace('ORIGINAL_ADDRESS_1', 'normalized_address', field);
  // The unit is printed on the first line, the second, or both.
  if (address.unit_identifier) {
    if (clean(p.ORIGINAL_ADDRESS_2)) trace('ORIGINAL_ADDRESS_2', 'normalized_address', 'unit_identifier');
    if (/ (?:UNIT |APT |STE |SUITE |#)/.test(clean(p.ORIGINAL_ADDRESS_1)))
      trace('ORIGINAL_ADDRESS_1', 'normalized_address', 'unit_identifier');
  }
  trace('ORIGINAL_CITY', 'normalized_address', 'city_name');
  trace('ORIGINAL_ZIP', 'normalized_address', 'postal_code');
  if (address.plus_four_postal_code) trace('ORIGINAL_ZIP', 'normalized_address', 'plus_four_postal_code');
  await save('normalized_address', 'normalized_address', address, 'permit');
  trace('PERMIT_NUMBER', 'property_improvement', 'permit_number');
  if (record.application_received_date)
    trace('APPLIED_DATE', 'property_improvement', 'application_received_date');
  trace('ISSUED_DATE', 'property_improvement', 'permit_issue_date');
  if (completed) trace('COMPLETED_DATE', 'property_improvement', ['permit_close_date', 'completion_date']);
  trace('PERMIT_JOB_TYPE', 'property_improvement', 'improvement_type');
  if (job === 'Building') trace('CONSTRUCTION_CATEGORY', 'property_improvement', 'improvement_type');
  if (job === 'Mechanical') trace('DESCRIPTION', 'property_improvement', 'improvement_type');
  if (record.improvement_action) trace('SCOPE_OF_WORK', 'property_improvement', 'improvement_action');
  if (status) trace('STATUS_CURRENT', 'property_improvement', 'improvement_status');
  await save('property_improvement', 'property_improvement', record, 'permit');
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address');
  if (type === 'Roofing' && p.DESCRIPTION === 'Composition') {
    trace('DESCRIPTION', 'structure', 'roof_material_type');
    await save(
      'structure',
      'structure',
      {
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
        roof_material_type: 'Composition',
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
      },
      'permit',
    );
    await link('property_improvement_has_structure', 'property_improvement', 'structure');
  }
}
