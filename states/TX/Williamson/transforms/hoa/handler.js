// Williamson County, TX — HOA transform: one Prism HOA source home -> lexicon HOA group records.
// Input: one per-home archive from assembler hoa_by_parcel, capture "prism-hoa-home" = { source, fee_rule, fee_methods, home }.
// Writes: property (the county's own published record, copied unchanged so it is the same record), normalized_address, location,
// homeowners_association, source_http_request (the IPFS URL of the Prism source file) and their relationships.
// Whether a fee is observed or predicted is NOT a lexicon field: it is stated inside the source file this record points to
// (home.fee.method and the header's fee_methods), which is embedded as this record's source_document (--embed-captures).
// Homes the source gives no fee for are rejected (NO_FEE): homeowners_association_amount is required by the lexicon.

const CAPTURE = 'prism-hoa-home';
const PROPERTY_FIELDS = new Set(['area_under_air', 'build_status', 'historic_designation', 'hoa_cid', 'livable_floor_area', 'number_of_units',
  'number_of_units_type', 'ownership_estate_type', 'parcel_identifier', 'property_effective_built_year', 'property_legal_description_text',
  'property_manager_cid', 'property_structure_built_year', 'property_type', 'property_usage_type', 'structure_form', 'subdivision', 'total_area', 'zoning']);
const ADDRESS_FIELDS = ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type', 'street_post_directional_text',
  'unit_identifier', 'city_name', 'state_code', 'postal_code', 'plus_four_postal_code', 'country_code', 'route_number'];
const LOCATION_FIELDS = ['township', 'range', 'section', 'block', 'lot', 'latitude', 'longitude'];
const FREQUENCIES = new Set(['Monthly', 'Quarterly', 'Annually', 'Bi-Annually', 'One-Time']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
const val = (v) => (v === undefined || v === '' ? null : v);
const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, val(obj?.[k])]));

export async function handler({ input, readCapture, writeJson, writeRelationship, map, logger, reject }) {
  const listed = input.captures?.captures;
  if (!Array.isArray(listed) || listed.length !== 1 || listed[0]?.name !== CAPTURE) {
    throw new Error(`Expected exactly one "${CAPTURE}" capture`);
  }
  const entry = listed[0];
  if (!isPlainObject(entry.request)) throw new Error(`Capture "${CAPTURE}" is missing its originating request`);
  const docStem = input.capture_documents?.[CAPTURE];
  if (typeof docStem !== 'string' || !docStem) throw new Error(`Expected embedded source_document for "${CAPTURE}" (--embed-captures)`);

  const cap = JSON.parse(await readCapture(CAPTURE));
  const home = cap?.home;
  if (!isPlainObject(home) || home.kind !== 'home') throw new Error('Capture does not hold a home object');
  const pid = home.parcel_identifier;
  if (typeof pid !== 'string' || pid !== input.parcel?.parcel_identifier) return reject('PARCEL_IDENTIFIER_MISMATCH');
  if (!isPlainObject(home.property) || home.property.parcel_identifier !== pid) return reject('PROPERTY_RECORD_MISMATCH');
  for (const k of Object.keys(home.property)) {
    if (!PROPERTY_FIELDS.has(k)) throw new Error(`${pid}: unexpected property field "${k}"`);
  }

  const fee = home.fee;
  if (!isPlainObject(fee) || fee.monthly === null || fee.monthly === undefined) return reject('NO_FEE');
  if (typeof fee.monthly !== 'number' || !(fee.monthly > 0)) return reject('INVALID_FEE');
  if (!['observed', 'predicted'].includes(fee.method)) return reject('UNKNOWN_FEE_METHOD');
  if (!FREQUENCIES.has(fee.frequency)) return reject('UNKNOWN_FEE_FREQUENCY');
  if (!isPlainObject(home.address) || !home.address.street_name) return reject('NO_ADDRESS');

  const hoa = home.hoa || {};
  // Texas: membership comes from the association's TREC management certificate (Property Code 209.004 / 82.116); no Sunbiz number.
  // hoa_trec_land_owner_verified: the association owns land in the home's plat and section, its name is in that land's plat name, and TREC lists it (Prism source, Dec 29).
  const validated = ['hoa_sunbiz_verified', 'condo_ctmh_verified', 'hoa_trec_certificate_verified', 'hoa_trec_land_owner_verified'].includes(hoa.member_status);

  const req = 'source_http_request_1';
  await writeJson(req, entry.request);
  await writeJson('property', { ...home.property, parcel_identifier: pid });
  await writeJson('normalized_address', pick(home.address, ADDRESS_FIELDS));
  await writeJson('location', pick(home.address, LOCATION_FIELDS));
  await writeJson('homeowners_association', {
    homeowners_association_name: validated ? val(hoa.association_name) : null,
    homeowners_association_type: hoa.association_type === 'condo' && validated ? 'Condominium' : null,
    homeowners_association_amount: fee.monthly,
    homeowners_association_year: Number.isInteger(fee.year) ? fee.year : null,
    homeowners_association_fee_frequency: fee.frequency,
    amenities: null,
    security_features: null,
    sunbiz_document_number: validated ? val(hoa.sunbiz_document_number) : null,
    company_cid: null,
    property_manager_cid: null,
  });

  const rels = [
    ['property_has_homeowners_association', 'property', 'homeowners_association'],
    ['property_has_address', 'property', 'normalized_address'],
    ['property_has_location', 'property', 'location'],
    ['homeowners_association_has_source_http_request', 'homeowners_association', req],
    ['normalized_address_has_source_http_request', 'normalized_address', req],
    ['location_has_source_http_request', 'location', req],
    ['source_http_request_has_source_document', req, docStem],
  ];
  for (const [type, from, to] of rels) {
    await writeRelationship({ type, name: `relationship_${type}_1`, from, to });
  }

  if (typeof map === 'function') {
    map(CAPTURE, ['home', 'fee', 'monthly'], { entity: 'homeowners_association', field: 'homeowners_association_amount' });
    map(CAPTURE, ['home', 'fee', 'frequency'], { entity: 'homeowners_association', field: 'homeowners_association_fee_frequency' });
    map(CAPTURE, ['home', 'fee', 'year'], { entity: 'homeowners_association', field: 'homeowners_association_year' });
    if (validated && hoa.association_name) map(CAPTURE, ['home', 'hoa', 'association_name'], { entity: 'homeowners_association', field: 'homeowners_association_name' });
    if (validated && hoa.sunbiz_document_number) map(CAPTURE, ['home', 'hoa', 'sunbiz_document_number'], { entity: 'homeowners_association', field: 'sunbiz_document_number' });
  }
  if (logger?.info) logger.info(JSON.stringify({ county: 'TX/Williamson', group: 'HOA', parcel: pid, fee_method: fee.method }));
}

export default { handler };
