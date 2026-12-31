import * as cheerio from 'cheerio';

// DOR class: 00400 condominium units are units (the lexicon needs the unit in the address), 00200 mobile and
// 00201 manufactured homes are manufactured homes, anything else is a land parcel.
const propertyType = (use, unit) => /^00400-Condominium$/i.test(use) && unit ? 'Unit' :
  /^0020[01]-(?:Mobile|Manufactured) Home$/i.test(use) ? 'ManufacturedHome' : 'LandParcel';

export async function handler({ input, readCapture, writeJson, writeRelationship, skip, reject, map }) {
  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to });
  }

  async function source(name) {
    const capture = input.captures.captures.find((item) => item.name === name);
    const stem = 'source_http_request_' + name.replace(/-/g, '_');
    await writeJson(stem, capture.request);
    const document = input.capture_documents?.[name];
    if (document) await link('source_http_request_has_source_document', stem, document);
    return stem;
  }

  if (input.captures.captures.filter(item => item.name === 'parcel').length !== 1) {
    return reject('INVALID_CAPTURE_SET');
  }
  const $ = cheerio.load(await readCapture('parcel'));
  // Attribute the written fields of an entity to the page element that supplied them.
  function cite(node, entity, value, ...fields) {
    const path = typeof node === 'string' ? node : selectorOf($, node);
    for (const field of fields) if (value[field] != null) map('parcel', path, { entity, field });
  }
  const selector = input.captures.request_identifier;
  const id = $('#lblParcelID').text().trim();
  if (
    !/^\d{2}-\d{2}-\d{2}-[A-Z\d]{4}-[A-Z\d]{5}-[A-Z\d]{4}$/.test(id) ||
    (selector != null && (typeof selector !== 'string' || selector.toUpperCase() !== id))
  ) {
    return reject('PARCEL_MISMATCH');
  }
  if (!matchesRequest(input, 'parcel', 'parcel.aspx', id)) return reject('INVALID_PARCEL_REQUEST');

  const normalized = situs($);
  if (!normalized) return reject('INVALID_SITUS');

  const transfers = [];
  const records = new Map();
  const references = { typed: new Set(), untyped: new Set() };
  const files = [];
  if ($('#tblSaleLines > tbody').length !== 1) return reject('MISSING_SALES_TABLE');
  for (const row of $('#tblSaleLines > tbody > tr').toArray()) {
    const cells = $(row).children('td');
    if (cells.length !== 5) return reject('INVALID_SALE_ROW');
    const date = $(row).children('th').text().trim();
    const type = cells.eq(1).text().trim();
    const amount = cells.last().text().trim();
    const href = cells.first().find('a').attr('href') || '';
    // Keep only references that appear on the appraiser's card. Never follow them.
    const number =
      /^https:\/\/app\.pascoclerk\.com\/public-pa-results-or-image-view\.asp\?instrument=(\d{10})$/i.exec(
        href,
      )?.[1];
    references[type ? 'typed' : 'untyped'].add(cells.first().text().replace(/\s+/g, ''));
    let file;
    if (number) {
      const signature = JSON.stringify([type, date, amount]);
      if (records.has(number)) {
        if (records.get(number) !== signature) return reject('CONFLICTING_SALE_REFERENCES');
        continue;
      }
      records.set(number, signature);
    }
    // Rows of the 1970s and 1980s often name no instrument type, so nothing shows that they are a deed.
    if (!type) continue;
    if (number) {
      file = 'file_' + records.size;
      files.push({ file, name: 'Pasco ' + type + ' ' + number + ' (' + date + ')', original_url: href });
    }
    if (!/\bdeed$/i.test(type)) continue;
    if (!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{2})?$/.test(amount)) return reject('INVALID_SALE_PRICE');
    const price = Number(amount.replace(/[$,]/g, ''));
    if (!Number.isFinite(price)) return reject('INVALID_SALE_PRICE');
    if (price <= 0) continue;
    const iso = fullDate(date);
    const month = /^(0?[1-9]|1[0-2])\/(\d{4})$/.exec(date);
    if (!iso && !month) return reject('INVALID_SALE_DATE');
    // A month and year can order records but do not establish a transfer day.
    const period = iso ? iso.slice(0, 7) : month[2] + '-' + month[1].padStart(2, '0');
    transfers.push({ period, iso, price, file, cells: { date: $(row).children('th')[0], price: cells.last()[0] } });
  }
  if ([...references.untyped].some((reference) => /[1-9]/.test(reference) && references.typed.has(reference)))
    return reject('CONFLICTING_SALE_REFERENCES');
  if (!transfers.length) return skip('NO_QUALIFYING_SALE');

  const request = await source('parcel');
  const description = $('#lblLegalDescription').text().trim();
  const legal = description && !description.endsWith('[...]') ? description : null;
  const plat = parsePlat(legal);
  const use = $('#lblDORClass').text().trim();
  const property = {
    parcel_identifier: id,
    property_type: propertyType(use, normalized.unit_identifier),
    property_legal_description_text: legal,
    subdivision: plat.subdivision,
  };
  await writeJson('property', property);
  cite('#lblParcelID', 'property', property, 'parcel_identifier');
  cite('#lblLegalDescription', 'property', property, 'property_legal_description_text', 'subdivision');
  if (use) cite('#lblDORClass', 'property', property, 'property_type');
  if (/^00400-/.test(use) && normalized.unit_identifier) cite('#lblPhysicalAddress', 'property', property, 'property_type');
  await link('property_has_source_http_request', 'property', request);

  // Only a single physical address can establish the site.
  await writeJson('normalized_address', normalized);
  cite('#lblPhysicalAddress', 'normalized_address', normalized, ...situsFields);
  await link('property_has_address', 'property', 'normalized_address');
  await link('normalized_address_has_source_http_request', 'normalized_address', request);

  const [section, township, range] = id.split('-');
  const location = {
    section,
    township: township + 'S',
    range: range + 'E',
    block: plat.block ?? null,
    lot: plat.lot,
  };
  await writeJson('location', location);
  cite('#lblParcelID', 'location', location, 'section', 'township', 'range');
  cite('#lblLegalDescription', 'location', location, 'block', 'lot');
  await link('property_has_location', 'property', 'location');
  await link('location_has_source_http_request', 'location', request);

  for (const { file, name, original_url } of files) {
    await writeJson(file, { name, original_url });
    await link('property_has_file', 'property', file);
    await link('file_has_source_http_request', file, request);
  }
  transfers.sort((a, b) => b.period.localeCompare(a.period));
  for (const [index, transfer] of transfers.entries()) {
    const sale = 'sales_history_' + (index + 1);
    const value = {
      ownership_transfer_date: transfer.iso,
      purchase_price_amount: transfer.price,
    };
    await writeJson(sale, value);
    cite(transfer.cells.date, sale, value, 'ownership_transfer_date');
    cite(transfer.cells.price, sale, value, 'purchase_price_amount');
    // The property relationship is singular. Preserve the other rows and source references.
    if (index === 0) await link('property_has_sales_history', 'property', sale);
    if (index === 0 && transfer.file) await link('sales_history_has_file', sale, transfer.file);
    await link('sales_history_has_source_http_request', sale, request);
  }
}

// CSS path from the nearest uniquely-identified ancestor to node, in the form map() resolves directly.
function selectorOf($, node) {
  const steps = [];
  for (let el = node; el && el.type === 'tag'; el = el.parent) {
    const id = el.attribs?.id;
    if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && $('[id="' + id + '"]').length === 1) return ['#' + id, ...steps].join(' > ');
    if (el.name === 'html') return ['html', ...steps].join(' > ');
    steps.unshift(el.name + ':nth-child(' + ($(el).prevAll().length + 1) + ')');
  }
  return ['html', ...steps].join(' > ');
}

// Address fields read from the situs line, without the constants.
const situsFields = ['street_number', 'street_name', 'street_suffix_type', 'street_pre_directional_text',
  'street_post_directional_text', 'city_name', 'postal_code', 'plus_four_postal_code', 'unit_identifier'];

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

function situs(card) {
  const fields = card('[id="lblPhysicalAddress"]');
  const lines = (fields.html() || '').split(/<br\s*\/?\s*>/i)
    .map(line => cheerio.load(line).text().replace(/\s+/g, ' ').trim().toUpperCase()).filter(Boolean);
  if (fields.length !== 1 || lines.length !== 1) return null;
  // "100 SAMPLE ROAD, UNIT 5 DADE CITY, FL 33525" has no comma between the unit and the city.
  const line = lines[0].replace(/(, UNIT (?=[A-Z-]*\d)[A-Z0-9-]+) (?=(?:DADE CITY|HOLIDAY|HUDSON|LAND O'? ?LAKES|LUTZ|NEW PORT RICHEY|ODESSA|PORT RICHEY|SAN ANTONIO|SPRING HILL|ST LEO|TRINITY|WESLEY CHAPEL|ZEPHYRHILLS),? FL )/, '$1, ');
  const match = /^(.+?),(?!\s*UNIT\b)\s*([^,]+),?\s+FL\s+(\d{5}(?:-\d{4})?)$/.exec(line);
  if (!match) return null;
  return address(match[1], match[2].trim() + ' FL ' + match[3]);
}

function matchesRequest(input, name, path, id) {
  const matches = input.captures.captures.filter(item => item.name === name);
  const request = matches[0]?.request;
  const values = request?.multiValueQueryString?.parcel;
  return matches.length === 1 && request?.url === 'https://search.pascopa.com/' + path &&
    request.method === 'GET' && Array.isArray(values) && values.length === 1 && values[0] === id;
}
