const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query';
const words = text => (text ?? '').toUpperCase().split(/\s+/).filter(Boolean).join(' ');

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const id = input.parcel?.parcel_identifier;
  const parts = /^(\d{2})-(\d{2})-(\d{2})-[A-Z\d]{4}-[A-Z\d]{5}-[A-Z\d]{4}$/.exec(id);
  if (!parts || id !== input.captures.request_identifier) return reject('INVALID_PARCEL_IDENTITY');
  const urls = { roll: layer, site: 'https://ftp01.pascopa.com/real_estate/site_addresses.zip', legal: 'https://ftp01.pascopa.com/real_estate/legal.zip' };
  const data = {};
  for (const { name, request } of input.captures.captures) {
    if (!request || request.url !== urls[name]) return reject('INVALID_SOURCE');
    data[name] = JSON.parse(await readCapture(name));
  }
  const { roll, legal } = data;
  const sites = [data.site].flat();
  if (roll?.PARCEL_ID !== id || sites.some(s => s?.PARCEL !== id) || (legal && legal.Parcel_Num !== id)) return reject('PARCEL_MISMATCH');
  // A record replaces the earlier one of its parcel, so another year needs a transform that keeps 2026.
  if (roll.FILE_T !== 'R' || roll.ASMNT_YR !== 2026 ||
      ![roll.JV, roll.AV_NSD, roll.TV_NSD, roll.TV_SD, roll.LND_VAL].every(v => Number.isSafeInteger(v) && v >= 0) ||
      roll.TV_NSD > roll.AV_NSD) return reject('INVALID_ASSESSMENT');
  // Of several addresses the first in the county file counts, even if it cannot be used. The roll may name another one.
  const address = readSite(sites[0]);
  if (!address) return reject('INVALID_SITUS');
  const stated = words(roll.PHY_ADDR1);
  if (stated && !sites.some(s => stated === words(s.ADDRESS_NUMBER + ' ' + s.STREET_NAME))) return reject('CONFLICTING_SITUS');

  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to });
  }
  // Attribute the written fields of an entity to one key of a capture. Several site rows come as an array.
  function cite(capture, key, entity, value, ...fields) {
    const path = capture === 'site' && Array.isArray(data.site) ? [0, key] : [key];
    for (const field of fields) if (value[field] != null) map(capture, path, { entity, field });
  }
  async function entity(type, name, value, ...sources) {
    await writeJson(name, value);
    for (const source of sources) await link(type + '_has_source_http_request', name, 'source_http_request_' + source);
    if (type !== 'property') await link('property_has_' + (type === 'normalized_address' ? 'address' : type), 'property', name);
  }
  for (const { name, request } of input.captures.captures) {
    await writeJson('source_http_request_' + name, request);
    const document = input.capture_documents?.[name];
    if (document) await link('source_http_request_has_source_document', 'source_http_request_' + name, document);
  }
  const text = legal?.Legal_Desc.trim() || null;
  const plat = parsePlat(text);
  const evidence = text ? ['roll', 'legal'] : ['roll'];
  const property = {
    parcel_identifier: id, property_type: 'LandParcel', property_legal_description_text: text, subdivision: plat.subdivision,
  };
  await entity('property', 'property', property, ...evidence);
  cite('roll', 'PARCEL_ID', 'property', property, 'parcel_identifier');
  cite('legal', 'Legal_Desc', 'property', property, 'property_legal_description_text', 'subdivision');
  await entity('normalized_address', 'normalized_address', address, 'site');
  for (const [field, columns] of siteColumns(sites[0], address))
    for (const column of columns) cite('site', column, 'normalized_address', address, field);
  const location = {
    section: parts[1], township: parts[2] + 'S', range: parts[3] + 'E', block: plat.block ?? null, lot: plat.lot,
  };
  await entity('location', 'location', location, ...evidence);
  cite('roll', 'PARCEL_ID', 'location', location, 'section', 'township', 'range');
  cite('legal', 'Legal_Desc', 'location', location, 'block', 'lot');
  await entity('file', 'file', { name: 'Florida Statewide Parcels 2026 real property roll', original_url: layer.replace('/query', '') }, 'roll');
  const tax = {
    tax_year: 2026, property_market_value_amount: roll.JV, property_assessed_value_amount: roll.AV_NSD,
    property_taxable_value_amount: roll.TV_NSD, county_taxable_value_amount: roll.TV_NSD, school_taxable_value_amount: roll.TV_SD,
    property_land_amount: roll.LND_VAL, property_building_amount: null,
    monthly_tax_amount: null, period_start_date: null, period_end_date: null,
  };
  await entity('tax', 'tax_2026', tax, 'roll');
  for (const [key, ...fields] of [['ASMNT_YR', 'tax_year'], ['JV', 'property_market_value_amount'],
    ['AV_NSD', 'property_assessed_value_amount'], ['TV_NSD', 'property_taxable_value_amount', 'county_taxable_value_amount'],
    ['TV_SD', 'school_taxable_value_amount'], ['LND_VAL', 'property_land_amount']])
    cite('roll', key, 'tax_2026', tax, ...fields);
  await link('tax_has_file', 'tax_2026', 'file');
}

function readSite(site) {
  if (!site || !['ADDRESS_NUMBER', 'STREET_NAME', 'STREET_SUFFIX', 'CITY', 'ZIP_CODE', 'UNIT_TYPE', 'UNIT_IDENTIFIER']
      .every(field => typeof site[field] === 'string')) return null;
  const number = site.ADDRESS_NUMBER.trim();
  const name = site.STREET_NAME.trim().replace(/\s+/g, ' ').toUpperCase();
  const suffix = site.STREET_SUFFIX.trim().toUpperCase();
  const unit = site.UNIT_IDENTIFIER.trim().toUpperCase();
  const kind = site.UNIT_TYPE.trim().toUpperCase();
  if (/^(?:NONE|NULL|UNKNOWN|TBD|UNASSIGNED|VACANT|N\/A)$/i.test(site.CITY.trim()) ||
      !/^(?:|UNIT|SUITE|LOT|APT)$/.test(kind) || !/^[1-9]\d*[A-Z]?$/.test(number) || !/^[A-Z\d .'-]+$/.test(name) ||
      (kind && !unit) || (unit && !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(unit))) return null;
  const result = address([number, name, suffix, unit && '#' + unit].filter(Boolean).join(' '),
    site.CITY.trim().toUpperCase() + ' FL ' + site.ZIP_CODE.trim());
  return result && (result.unit_identifier || '') === unit ? result : null;
}

// The site columns behind each address field. Street tokens come from the name, then the suffix column.
function siteColumns(raw, site) {
  const from = [...raw.STREET_NAME.trim().split(/\s+/).map(() => 'STREET_NAME'),
    ...raw.STREET_SUFFIX.trim().split(/\s+/).filter(Boolean).map(() => 'STREET_SUFFIX')];
  const columns = { street_number: ['ADDRESS_NUMBER'], city_name: ['CITY'], postal_code: ['ZIP_CODE'],
    plus_four_postal_code: ['ZIP_CODE'], unit_identifier: ['UNIT_IDENTIFIER'] };
  if (site.street_pre_directional_text) columns.street_pre_directional_text = [from.shift()];
  if (site.street_post_directional_text) columns.street_post_directional_text = [from.pop()];
  if (site.street_suffix_type) columns.street_suffix_type = [from.pop()];
  columns.street_name = [...new Set(from)];
  return Object.entries(columns).filter(([field]) => site[field] != null);
}

function parsePlat(legal) {
  const match = /^(.+?) PB \d+ PGS? \d+(?:-\d+)?(?: BLOCK (\w+))? LOT (\w+)(?: OR \d+ PG \d+)?$/i.exec(
    (legal || '').replace(/\s+/g, ' ').trim(),
  );
  return match ? { subdivision: match[1], block: match[2], lot: match[3] } : {};
}

function address(street, locality) {
  const place = /^([A-Z][A-Z .'\-]*?),?\s+FL\s+(\d{5})(?:-(\d{4}))?$/.exec(locality);
  if (!street || !place || !/^3[34]\d{3}$/.test(place[2])) return null;
  const unit = /(?:,?\s+)(?:(?:APT|UNIT|SUITE|STE|LOT|BLDG)\.?(?:\s+|(?=#))#?\s*|#\s*)([A-Z0-9]+(?:-[A-Z0-9]+)*)$/.exec(street);
  if (unit) street = street.slice(0, unit.index);
  if (/\b(?:APT|UNIT|SUITE|STE|BLDG|LOT|UNKNOWN|UNASSIGNED|VACANT|TBD|UNDETERMINED)\b|[#;,]|\b(?:NO ADDRESS|NOT ASSIGNED|UNNAMED|NOT AVAILABLE)\b/.test(street)) {
    return null;
  }
  const tokens = street.split(' ');
  const number = tokens.shift();
  if (!/^[1-9]\d*[A-Z]?$/.test(number)) return null;
  const direction = /^(?:N|E|S|W|NE|SE|NW|SW)$/;
  const pre = tokens.length > 1 && direction.test(tokens[0]) ? tokens.shift() : null;
  const post = tokens.length > 1 && direction.test(tokens[tokens.length - 1]) ? tokens.pop() : null;
  const suffixes = {
    BOULEVARD: 'Blvd', DRIVE: 'Dr', STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', LANE: 'Ln',
    COURT: 'Ct', WAY: 'Way', TERRACE: 'Ter', PLACE: 'Pl', HIGHWAY: 'Hwy', CIRCLE: 'Cir',
    TRAIL: 'Trl', PARKWAY: 'Pkwy', LOOP: 'Loop', PATH: 'Path',
  };
  for (const short of Object.values(suffixes)) suffixes[short.toUpperCase()] = short;
  const suffix = suffixes[tokens[tokens.length - 1]];
  if (suffix) tokens.pop();
  const name = tokens.join(' ');
  if (!/[A-Z]/.test(name) || /\b(?:STREET|ROAD|DRIVE|LANE|AVENUE|CIRCLE|COURT|WAY|BOULEVARD|ST|RD|DR|LN|AVE|CIR|CT|BLVD)\s+\d+[A-Z]?$/.test(name) &&
      !/^(?:STATE|COUNTY|US) ROAD \d+[A-Z]?$/.test(name)) return null;
  return {
    street_number: number, street_name: name, street_suffix_type: suffix || null,
    street_pre_directional_text: pre, street_post_directional_text: post,
    city_name: place[1], state_code: 'FL', county_name: 'Pasco', country_code: 'US',
    postal_code: place[2], plus_four_postal_code: place[3] || null, route_number: null, unit_identifier: unit?.[1] || null,
  };
}
