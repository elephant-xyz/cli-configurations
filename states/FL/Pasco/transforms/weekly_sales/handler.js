// DOR use code: 00400 condominium units are units (the lexicon needs the unit in the address), 00200 mobile and
// 00201 manufactured homes described as such are manufactured homes, anything else is a land parcel.
const propertyType = (code, desc, unit) => code === '00400' && unit ? 'Unit' :
  /^0020[01]$/.test(code) && /^(?:Mobile|Manufactured) Home$/i.test(desc.trim()) ? 'ManufacturedHome' : 'LandParcel';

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

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, skip, map }) {
  const id = input.parcel?.parcel_identifier;
  const batch = input.captures?.assembly;
  if (typeof id !== 'string' || !/^\d{2}-\d{2}-\d{2}-[A-Z\d]{4}-[A-Z\d]{5}-[A-Z\d]{4}$/.test(id) ||
      id !== input.captures?.request_identifier || batch?.record_key !== id ||
      batch.dataset !== 'weekly_sites' || batch.assembler !== 'by_parcel' ||
      batch.sources?.length !== 1 || batch.sources[0].source_id !== 'weekly')
    return reject('INVALID_WEEKLY_IDENTITY');

  const data = {};
  for (const { name, request, provenance: ref } of input.captures.captures) {
    const file = name === 'site' ? 'site_addresses' : name;
    const url = 'https://ftp01.pascopa.com/real_estate/' + file + '.zip';
    if (!['parcel', 'site', 'sales', 'land', 'building', 'legal'].includes(name) || data[name] ||
        request?.method !== 'GET' || request.url !== url || request.multiValueQueryString || request.body ||
        ref?.kind !== 'extract' || ref.source_id !== 'weekly' || ref.original_name !== file.replace('_', '-') ||
        ref.input_sha256 !== batch.sources[0].sha256 || ref.input_key !== batch.sources[0].key ||
        ref.member !== (name === 'sales' ? 'sales_all' : file) + '.csv' ||
        ref.original_request?.method !== 'GET' || ref.original_request.url !== url ||
        ref.original_request.multiValueQueryString || ref.original_request.body)
      return reject('INVALID_WEEKLY_SOURCE');
    let rows;
    try { rows = JSON.parse(await readCapture(name)); }
    catch { return reject('INVALID_WEEKLY_JSON'); }
    if (!Array.isArray(rows) || !rows.length || !Array.isArray(ref.lines) || rows.length !== ref.lines.length ||
        ref.lines.some((n, i) => !Number.isSafeInteger(n) || n <= (i ? ref.lines[i - 1] : 1)) ||
        rows.some(r => r?.[name === 'site' ? 'PARCEL' : 'Parcel_Num'] !== id ||
          Object.values(r).some(v => typeof v !== 'string')))
      return reject('INVALID_WEEKLY_ROWS');
    data[name] = rows;
  }
  if (data.parcel?.length !== 1 || !data.site?.length || data.legal?.length > 1)
    return reject('AMBIGUOUS_WEEKLY_PARCEL');
  if ((data.legal && typeof data.legal[0].Legal_Desc !== 'string') ||
      data.land?.some(r => typeof r.Land_Zoning !== 'string')) return reject('INVALID_WEEKLY_FIELDS');
  // Of several addresses the first in the county file counts, even if it cannot be used.
  const site = readSite(data.site[0]);
  if (!site) return reject('INVALID_SITUS');
  const legal = data.legal?.[0].Legal_Desc?.trim() || null;
  const plat = parsePlat(legal);
  const property = {
    parcel_identifier: id,
    property_type: propertyType(data.parcel[0].Prop_Use_Code, data.parcel[0].Prop_Use_Desc, site.unit_identifier),
    property_legal_description_text: legal, subdivision: plat.subdivision,
  };
  const [section, township, range] = id.split('-');
  const location = { section, township: township + 'S', range: range + 'E', block: plat.block ?? null, lot: plat.lot };
  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to });
  }
  // Attribute the written fields of an entity to one column of a capture row.
  function cite(capture, row, column, entity, value, ...fields) {
    for (const field of fields) if (value[field] != null) map(capture, [row, column], { entity, field });
  }
  async function evidence(type, stem, source) {
    await link(type + '_has_source_http_request', stem, 'source_http_request_' + source);
  }
  async function base() {
    for (const { name, request } of input.captures.captures) {
      const stem = 'source_http_request_' + name;
      await writeJson(stem, request);
      const doc = input.capture_documents?.[name];
      if (doc) await link('source_http_request_has_source_document', stem, doc);
    }
    await writeJson('property', property);
    cite('parcel', 0, 'Parcel_Num', 'property', property, 'parcel_identifier');
    const use = data.parcel[0].Prop_Use_Code;
    if (use.trim()) cite('parcel', 0, 'Prop_Use_Code', 'property', property, 'property_type');
    if (/^0020[01]$/.test(use)) cite('parcel', 0, 'Prop_Use_Desc', 'property', property, 'property_type');
    if (use === '00400' && site.unit_identifier) cite('site', 0, 'UNIT_IDENTIFIER', 'property', property, 'property_type');
    cite('legal', 0, 'Legal_Desc', 'property', property, 'property_legal_description_text', 'subdivision');
    await evidence('property', 'property', 'parcel');
    if (legal) await evidence('property', 'property', 'legal');
    await writeJson('normalized_address', site);
    for (const [field, columns] of siteColumns(data.site[0], site))
      for (const column of columns) cite('site', 0, column, 'normalized_address', site, field);
    await link('property_has_address', 'property', 'normalized_address');
    await evidence('normalized_address', 'normalized_address', 'site');
    await writeJson('location', location);
    cite('parcel', 0, 'Parcel_Num', 'location', location, 'section', 'township', 'range');
    cite('legal', 0, 'Legal_Desc', 'location', location, 'block', 'lot');
    await link('property_has_location', 'property', 'location');
    await evidence('location', 'location', 'parcel');
    if (plat.lot) await evidence('location', 'location', 'legal');
  }
  // Sale_Line_Num is the appraiser's record number, with 1 the latest.
  // Keep a single sales archive, including older rows and nonqualifying transfers as evidence.
  const seen = new Set();
  const sales = [];
  for (const [row, r] of (data.sales || []).entries()) {
    if (!/^[1-9]\d{0,8}$/.test(r.Sale_Line_Num) || seen.has(r.Sale_Line_Num))
      return reject('CONFLICTING_SALE_LINES');
    seen.add(r.Sale_Line_Num);
    if (!/^\d{1,11}$/.test(r.Sale_Price)) return reject('INVALID_SALE_PRICE');
    if (Number(r.Sale_Price) === 0 || !['WD', 'QC'].includes(r.Sale_Deed_Type)) continue;
    const date = fullDate(r.Sale_Date);
    if (!date) return reject('INVALID_SALE_DATE');
    sales.push({ line: Number(r.Sale_Line_Num), date, price: Number(r.Sale_Price), row });
  }
  if (!sales.length) return skip('NO_QUALIFYING_SALE');
  sales.sort((a, b) => a.line - b.line);
  await base();
  await writeJson('file', {
    name: 'Pasco Property Appraiser sales_all.csv',
    original_url: 'https://ftp01.pascopa.com/real_estate/sales.zip',
  });
  await link('property_has_file', 'property', 'file');
  await evidence('file', 'file', 'sales');
  await link('property_has_source_http_request', 'property', 'source_http_request_sales');
  // Identical date and price pairs collapse to one sales entity in the linked data.
  const written = new Set();
  for (const row of sales) {
    const signature = row.date + ':' + row.price;
    if (written.has(signature)) continue;
    const i = written.size;
    written.add(signature);
    const stem = 'sales_history_' + (i + 1);
    const value = { ownership_transfer_date: row.date, purchase_price_amount: row.price };
    await writeJson(stem, value);
    cite('sales', row.row, 'Sale_Date', stem, value, 'ownership_transfer_date');
    cite('sales', row.row, 'Sale_Price', stem, value, 'purchase_price_amount');
    if (i === 0) {
      await link('property_has_sales_history', 'property', stem);
      await link('sales_history_has_file', stem, 'file');
    }
    await evidence('sales_history', stem, 'sales');
  }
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

function fullDate(text) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!match) return null;
  const iso = match[3] + '-' + match[1].padStart(2, '0') + '-' + match[2].padStart(2, '0');
  const date = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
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
