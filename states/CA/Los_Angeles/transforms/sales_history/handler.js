function address(street, city, zip) {
  if (typeof street !== 'string' || (city != null && typeof city !== 'string')) return null;
  const parts = String(street || '').trim().toUpperCase().replace(/[.,]/g, '')
    // The assessor writes 198th Street East as 198TH STE.
    .replace(/^(\d+ \d*(?:1ST|2ND|3RD|\dTH)) STE$/, '$1 ST E').split(/\s+/);
  const abbreviations = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', STREET: 'ST',
    AVENUE: 'AVE', BOULEVARD: 'BLVD', DRIVE: 'DR', ROAD: 'RD', COURT: 'CT', PLACE: 'PL',
    LANE: 'LN', CIRCLE: 'CIR', TERRACE: 'TER', HIGHWAY: 'HWY', PARKWAY: 'PKWY', TRAIL: 'TRL' };
  const number = /^\d+[A-Z]?(?:-(?:\d+[A-Z]?|[A-Z]))?$/.test(parts[0]) ? parts.shift() : null;
  const unitAt = parts.findIndex(s => /^(?:(?:UNIT|APT|STE|SUITE|APARTMENT)$|#)/.test(s));
  const unit = unitAt >= 0 ? parts.splice(unitAt).join(' ').replace(/^(UNIT|APARTMENT|APT|STE|SUITE|#)\s*/, '') : null;
  if (unitAt >= 0 && !unit) return null;
  if (parts.length > 1) {
    parts[0] = abbreviations[parts[0]] || parts[0];
    const last = parts.length - 1;
    parts[last] = abbreviations[parts[last]] || parts[last];
  }
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/;
  const pre = direction.test(parts[0]) ? parts.shift() : null;
  const post = direction.test(parts[parts.length - 1]) ? parts.pop() : null;
  const suffix = ['Ave', 'St', 'Blvd', 'Dr', 'Rd', 'Ct', 'Way', 'Pl', 'Ln', 'Cir', 'Ter', 'Hwy', 'Pkwy', 'Trl']
    .find(s => s.toUpperCase() === parts[parts.length - 1]);
  if (suffix) parts.pop();
  const postal = /^(\d{5})(?:-(\d{4}))?$/.exec(zip);
  return {
    street_number: number, street_pre_directional_text: pre, street_name: parts.join(' ') || null,
    street_suffix_type: suffix || null, street_post_directional_text: post,
    unit_identifier: unit || null, route_number: null,
    city_name: city?.toUpperCase().replace(/\s+CA$/, '').trim() || null,
    county_name: 'Los Angeles', state_code: 'CA', country_code: 'US',
    postal_code: postal?.[1] || null, plus_four_postal_code: postal?.[2] || null,
  };
}

// On vacant land the assessor writes VAC/AVE R/VIC 22ND STW: on Avenue R, in the vicinity of 22nd Street West.
// Without a building the lexicon needs the street, but no house number.
function landAddress(parcel) {
  const base = address('', parcel.SitusCity, parcel.SitusZipCode);
  if (positiveInteger(parcel.SqftMain) || !base?.city_name || typeof parcel.SitusStreet !== 'string') return null;
  const street = /^(?:VAC\/)?([^/]+)\/ ?VIC\b/.exec(parcel.SitusStreet.trim().toUpperCase())?.[1]
    .replace(/\((?:DRT|PAV|PVD|NOG|TR)\)/g, '').trim(); // notes on the road surface
  const lettered = /^AVE(?:NUE)? ((?![NSEW]$)[A-Z]\d*)$/.exec(street);
  if (lettered) return { ...base, street_name: 'AVENUE ' + lettered[1] };
  const numbered = /^(\d+)(?:ST|ND|RD|TH)? ST ?([EW])$/.exec(street);
  if (numbered) {
    const [, n, side] = numbered;
    const ending = (!/1[123]$/.test(n) && { 1: 'ST', 2: 'ND', 3: 'RD' }[n.at(-1)]) || 'TH';
    return { ...base, street_name: n + ending, street_suffix_type: 'St', street_post_directional_text: side };
  }
  const named = address(street, parcel.SitusCity, parcel.SitusZipCode);
  return named?.street_suffix_type && !named.street_number &&
    /^(?:[A-Z][A-Z ']{2,}|\d*(?:1ST|2ND|3RD|\dTH))$/.test(named.street_name) &&
    !/\b(?:VIC|VCI|COR|NEAR|OFF?|MILES?|MI|AND|AT|TO|NONE|VACANT|UNKNOWN|UNASSIGNED|PRIVATE|UNNAMED)\b/.test(street) ? named : null;
}

function assessor(input, parcel) {
  const requests = input.captures.captures.filter(c => c.name === 'detail');
  const request = requests[0]?.request;
  const ain = parcel?.AIN;
  const query = request?.multiValueQueryString?.ain;
  if (requests.length !== 1 || request?.method !== 'GET' ||
      request.url !== 'https://portal.assessor.lacounty.gov/api/parceldetail' ||
      typeof ain !== 'string' || !/^\d{10}$/.test(ain) || !Array.isArray(query) ||
      query.length !== 1 || query[0] !== ain ||
      (input.parcel && (typeof input.parcel.parcel_identifier !== 'string' ||
        input.parcel.parcel_identifier.replace(/-/g, '') !== ain)))
    return { reason: 'PARCEL_IDENTIFIER_MISMATCH' };
  const street = condoStreet(parcel)?.street ?? parcel.SitusStreet;
  const situs = address(street, parcel.SitusCity, parcel.SitusZipCode);
  if (!situs?.street_number || /^0+(?:-|$)/.test(situs.street_number) || !situs.street_name ||
      !/[A-Z]/.test(situs.street_name) || /^(?:UNKNOWN|NONE|NULL|N\/A|UNASSIGNED|VACANT|NO (?:SITUS|ADDRESS))$/.test(situs.street_name) ||
      !situs.city_name || /\s(?!CA$)[A-Z]{2}$/i.test(parcel.SitusCity.trim()) ||
      (/,/.test(street) && !/\sCA$/i.test(parcel.SitusCity.trim())) ||
      (situs.unit_identifier && /^(?:UNKNOWN|N\/A|NONE)$/.test(situs.unit_identifier)))
    return landAddress(parcel) || { reason: 'INVALID_SITUS_ADDRESS' };
  return situs;
}

function positiveInteger(value) {
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function assessorProperty(parcel) {
  const legal = parcel.LegalDescription?.trim() || null;
  // The assessor identifies a parcel directly. Only classify a building
  // when the data includes measured building area.
  const building = positiveInteger(parcel.SqftMain);
  if (!building && !positiveInteger(parcel.SqftLot) && !/vacant land/i.test(parcel.UseType))
    return null;
  const property = {
    parcel_identifier: parcel.AIN,
    property_legal_description_text: legal,
    property_type: building ? 'Building' : 'LandParcel',
    property_structure_built_year: positiveInteger(parcel.YearBuilt),
    number_of_units: positiveInteger(parcel.NumOfUnits),
    zoning: parcel.ZoningPDB?.trim() || null,
  };
  if (parcel.UseCode1stDigit === 'Residential' || /family residence|apartment/i.test(parcel.UseType))
    property.property_usage_type = 'Residential';
  if (property.property_structure_built_year && property.property_type === 'Building')
    property.build_status = 'Improved';
  const tract = /^(TRACT\s+(?:NO\.?|#)\s*\d+)\b/i.exec(legal) ||
    /^([A-Z][A-Z .'-]+?)\s+LOT\s+\w+\s+BLK\b/i.exec(legal);
  if (tract) property.subdivision = tract[1];
  return property;
}

// Some condo cards print the unit after a comma with no unit marker.
// Require one matching UNIT in the legal description on this same card.
function condoStreet(parcel) {
  const street = parcel.SitusStreet;
  if (parcel.UseType !== 'Condominium' || typeof street !== 'string' || typeof parcel.LegalDescription !== 'string') return null;
  const tail = /^([^,#]+),\s*(?:NO\s+)?(\d+)\s*$/i.exec(street);
  const units = [...parcel.LegalDescription.matchAll(/\bUNIT\s+([A-Z0-9-]+)/gi)];
  return tail && units.length === 1 && units[0][1] === tail[2] ? { street: tail[1] + ' UNIT ' + tail[2], unit: tail[2] } : null;
}

// Record which key of the parcel detail fed each written field. Map only written fields: a mapped field missing
// from its output fails the transform. Returns the helper for further detail keys.
function mapDetail(map, parcel, property, situs, location) {
  const from = (key, entity, ...fields) => {
    for (const field of fields) map('detail', ['Parcel', ...[key].flat()], { entity, field });
  };
  from('AIN', 'property', 'parcel_identifier');
  if (property.property_legal_description_text) from('LegalDescription', 'property', 'property_legal_description_text');
  if (property.subdivision) from('LegalDescription', 'property', 'subdivision');
  from(property.property_type === 'Building' ? 'SqftMain' : positiveInteger(parcel.SqftLot) ? 'SqftLot' : 'UseType',
    'property', 'property_type');
  if (property.property_structure_built_year) from('YearBuilt', 'property', 'property_structure_built_year');
  if (property.build_status) for (const key of ['YearBuilt', 'SqftMain']) from(key, 'property', 'build_status');
  if (property.number_of_units) from('NumOfUnits', 'property', 'number_of_units');
  if (property.zoning) from('ZoningPDB', 'property', 'zoning');
  if (property.property_usage_type)
    from(parcel.UseCode1stDigit === 'Residential' ? 'UseCode1stDigit' : 'UseType', 'property', 'property_usage_type');
  from('SitusStreet', 'normalized_address', ...['street_number', 'street_pre_directional_text', 'street_name',
    'street_suffix_type', 'street_post_directional_text', 'unit_identifier'].filter(field => situs[field]));
  if (situs.unit_identifier && situs.unit_identifier === condoStreet(parcel)?.unit)
    from('LegalDescription', 'normalized_address', 'unit_identifier');
  if (situs.city_name) from('SitusCity', 'normalized_address', 'city_name');
  from('SitusZipCode', 'normalized_address', ...['postal_code', 'plus_four_postal_code'].filter(field => situs[field]));
  if (location.latitude != null) from('Latitude', 'location', 'latitude');
  if (location.longitude != null) from('Longitude', 'location', 'longitude');
  from('LegalDescription', 'location', ...['block', 'lot'].filter(field => location[field]));
  return from;
}

function parseCapture(raw) {
  try {
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, skip, map }) {
  const captures = input.captures.captures;
  const request = name => captures.find(c => c.name === name)?.request;
  if (!request('detail')) return reject('MISSING_PARCEL_DETAIL');
  const parcel = parseCapture(await readCapture('detail'))?.Parcel;
  const situs = assessor(input, parcel);
  if (situs.reason) return reject(situs.reason);
  const ain = parcel.AIN;
  const selector = input.captures.request_identifier;
  if (selector != null && (typeof selector !== 'string' || selector.replace(/-/g, '') !== ain))
    return reject('PARCEL_IDENTIFIER_MISMATCH');
  if ([parcel.LegalDescription, parcel.ZoningPDB].some(value => value != null && typeof value !== 'string'))
    return reject('INVALID_PROPERTY_DETAIL');
  const property = assessorProperty(parcel);
  if (!property) return reject('MISSING_BUILDING_AND_LAND_EVIDENCE');

  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to });
  }

  async function source(name) {
    const stem = 'source_http_request_' + name;
    await writeJson(stem, request(name));
    if (input.capture_documents?.[name])
      await link('source_http_request_has_source_document', stem, input.capture_documents[name]);
    return stem;
  }

  if (!request('ownership')) return reject('MISSING_HISTORY_CAPTURE');
  const data = parseCapture(await readCapture('ownership'));
  const historyRequest = request('ownership');
  const query = historyRequest.multiValueQueryString?.ain;
  if (input.captures.captures.filter(c => c.name === 'ownership').length !== 1 ||
      historyRequest.method !== 'GET' || historyRequest.url !== 'https://portal.assessor.lacounty.gov/api/parcel_ownershiphistory' ||
      !Array.isArray(query) || query.length !== 1 || query[0] !== ain || data?.AIN !== ain ||
      !Array.isArray(data.Parcel_OwnershipHistory) || data.Parcel_OwnershipHistory.some(row =>
        !row || typeof row !== 'object' || Array.isArray(row) ||
        [row.SitusStreet, row.SitusUnit].some(value => value != null && typeof value !== 'string') ||
        [row.AIN, row.ain, row.APN, row.apn].some(id => id != null && id !== ain) ||
        (row.SitusStreet && row.SitusStreet.trim().toUpperCase() !== parcel.SitusStreet.trim().toUpperCase()) ||
        (row.SitusUnit && row.SitusUnit.trim().toUpperCase() !== situs.unit_identifier)))
    return reject('INVALID_ASSESSOR_HISTORY');
  // Keep the latest full-DTT sale as the single primary relationship.
  // Other documented transfers may establish a date without a purchase price.
  const sales = [];
  const seen = new Set();
  // The rows come newest first. Old ones without a type or with a date such as 02/45/1967 are left out,
  // unless that makes an older sale look like the latest one.
  let unclear = null;
  for (const [at, row] of data.Parcel_OwnershipHistory.entries()) {
    if (typeof row.DocumentTypeDesc !== 'string' || !row.DocumentTypeDesc.trim() ||
        (row.DocumentReasonCodeDesc != null && typeof row.DocumentReasonCodeDesc !== 'string')) {
      unclear = 'INCOMPLETE_TRANSFER_TYPE';
      continue;
    }
    const type = row.DocumentTypeDesc.trim();
    const reason = row.DocumentReasonCodeDesc?.trim() || '';
    const full = /^Sale for Consideration - Full DTT$/i.test(type);
    const trustee = type === 'Foreclosure' && /^Trustee Sale/i.test(reason);
    const probate = type === 'Probate Transfer';
    // Reappraisal transfer types explicitly establish a transfer even
    // on older records with no reason or instrument in the assessor feed.
    const reappraisal = /^(?:Reappraisal Transfer - No DTT|Less Liens - Reappraisal Transfers Less Liens DTT)$/i.test(type);
    const otherTransfer = /^(?:Excluded Transfer (?:- No DTT|with DTT)|Judicial Decree or Affidavit|Affidavit of Death of Spouse)$/i.test(type)
      && /^(?:Good Transfer|Partial Interest Transfer|Interspousal Transfer|Parent-Child Transfer|Joint Tenancy Transfer)\b/i.test(reason);
    if (!full && !trustee && !probate && !reappraisal && !otherTransfer) continue;
    const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row.RecordingDate);
    if (!date) return reject('MISSING_RECORDING_DATE');
    const sale = { ownership_transfer_date: date[3] + '-' + date[1] + '-' + date[2] };
    const parsed = new Date(sale.ownership_transfer_date);
    if (!Number.isFinite(parsed.getTime()) || !parsed.toISOString().startsWith(sale.ownership_transfer_date)) {
      unclear = 'INVALID_TRANSFER_DATE';
      continue;
    }
    // DTT estimates consideration. It does not document a purchase price
    // or motivation, even for a single parcel with a full tax stamp.
    const key = JSON.stringify([row.DocumentNumber, sale]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (unclear && (!sales.length || (full && !sales.some(s => s.full)))) return reject(unclear);
    sales.push({ full, sale, at });
  }
  if (!sales.length) return unclear ? reject(unclear) : skip('NO_DOCUMENTED_TRANSFERS');
  sales.sort((a, b) => Number(b.full) - Number(a.full) ||
    b.sale.ownership_transfer_date.localeCompare(a.sale.ownership_transfer_date));

  const detail = await source('detail');
  await writeJson('property', property);
  await link('property_has_source_http_request', 'property', detail);

  await writeJson('normalized_address', situs);
  await link('property_has_address', 'property', 'normalized_address');
  await link('normalized_address_has_source_http_request', 'normalized_address', detail);

  const location = {
    latitude: Number.isFinite(parcel.Latitude) && parcel.Latitude > 0 && parcel.Latitude <= 90 ? parcel.Latitude : null,
    longitude: Number.isFinite(parcel.Longitude) && parcel.Longitude < 0 && parcel.Longitude >= -180 ? parcel.Longitude : null,
    township: null, range: null, section: null,
    block: /\b(?:BLK|BLOCK)\s+([A-Z0-9-]+)\b/i.exec(parcel.LegalDescription)?.[1] || null,
    lot: /\bLOT\s+([A-Z0-9-]+)\b/i.exec(parcel.LegalDescription)?.[1] || null,
  };
  await writeJson('location', location);
  await link('property_has_location', 'property', 'location');
  // A location without coordinates, block or lot holds nothing from the detail, so it cites nothing.
  if (Object.values(location).some(value => value != null))
    await link('location_has_source_http_request', 'location', detail);
  mapDetail(map, parcel, property, situs, location);

  const history = await source('ownership');
  const url = request('ownership').url + '?ain=' + ain;
  await writeJson('file', { name: url.split('/').pop().split('?')[0] + '.json', original_url: url });
  await link('property_has_file', 'property', 'file');
  await link('file_has_source_http_request', 'file', history);

  for (const [i, { sale, at }] of sales.entries()) {
    const name = i ? 'sales_history_' + (i + 1) : 'sales_history';
    map('ownership', ['Parcel_OwnershipHistory', at, 'RecordingDate'], { entity: name, field: 'ownership_transfer_date' });
    await writeJson(name, sale);
    await link('sales_history_has_source_http_request', name, history);
    if (!i) {
      await link('property_has_sales_history', 'property', name);
      await link('sales_history_has_file', name, 'file');
    }
  }
}
