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
    const capture = input.captures.captures.find(item => item.name === name);
    const stem = 'source_http_request_' + name.replace(/-/g, '_');
    await writeJson(stem, capture.request);
    const document = input.capture_documents?.[name];
    if (document) await link('source_http_request_has_source_document', stem, document);
    return stem;
  }

  for (const name of ['parcel', 'history']) {
    if (input.captures.captures.filter(item => item.name === name).length !== 1) return reject('INVALID_CAPTURE_SET');
  }
  const $ = cheerio.load(await readCapture('history'));
  // Attribute the written fields of an entity to the page element that supplied them.
  function cite(capture, page, node, entity, value, ...fields) {
    const path = typeof node === 'string' ? node : selectorOf(page, node);
    for (const field of fields) if (value[field] != null) map(capture, path, { entity, field });
  }
  const selector = input.captures.request_identifier;
  const id = $('#ContentPlaceHolder1_lblParcelID').text().trim();
  if (!/^\d{2}-\d{2}-\d{2}-[A-Z\d]{4}-[A-Z\d]{5}-[A-Z\d]{4}$/.test(id) ||
      (selector != null && (typeof selector !== 'string' || selector.toUpperCase() !== id))) {
    return reject('PARCEL_MISMATCH');
  }
  if (!matchesRequest(input, 'parcel', 'parcel.aspx', id)) return reject('INVALID_PARCEL_REQUEST');
  if (!matchesRequest(input, 'history', 'assessment-history.aspx', id)) return reject('INVALID_HISTORY_REQUEST');
  if ($('#tblHistory > caption').text().trim() !== 'Property Value History for Parcel ' + id) {
    return reject('HISTORY_TABLE_MISMATCH');
  }

  // Only a single physical address can establish the site.
  const card = cheerio.load(await readCapture('parcel'));
  if (card('#lblParcelID').text().trim() !== id) return reject('PARCEL_MISMATCH');
  const normalized = situs(card);
  if (!normalized) return reject('INVALID_SITUS');

  function money(text) {
    const n = text.replace(/[$,]/g, '').trim();
    return /^\d+(?:\.\d+)?$/.test(n) ? Number(n) : undefined;
  }

  const authorities = new Map();
  const authorityCells = new Map();
  let latestCounty;
  const assessments = new Map();
  const cells = new Map();
  const rows = $('#tblHistory > tbody > tr.table-secondary');
  if (!rows.length) return reject('MISSING_ASSESSMENT_ROWS');
  for (const row of rows.toArray()) {
    const tds = $(row).children('td');
    const year = tds.eq(1).text().trim();
    const certified = tds.eq(2).text().trim();
    if (tds.length < 4 || !/^\d{4}$/.test(year)) return reject('INVALID_ASSESSMENT_ROW');
    if (!certified) continue;
    const stamp = /^(\d{2})-(\d{2})-(\d{4})$/.exec(certified);
    const iso = stamp && stamp[3] + '-' + stamp[1] + '-' + stamp[2];
    const details = $(row).next('tr');
    if (assessments.has(year) || !iso || !Number.isFinite(Date.parse(iso)) ||
        new Date(iso).toISOString().slice(0, 10) !== iso || Number(stamp[3]) < Number(year) ||
        details.attr('id') !== 'details-' + year || details.find('caption').text().trim() !== 'Taxing Authority Details for ' + year) {
      return reject('INVALID_ASSESSMENT_YEAR');
    }
    const value = money(tds.eq(3).text());
    if (value === undefined) return reject('INVALID_CERTIFIED_VALUE');
    const tax = {
      tax_year: Number(year), property_market_value_amount: value,
      property_building_amount: money(tds.eq(4).text()) ?? null,
      property_land_amount: money(tds.eq(5).text()) ?? null,
      monthly_tax_amount: null, period_start_date: null, period_end_date: null,
    };
    const from = [[tds[1], 'tax_year'], [tds[3], 'property_market_value_amount'],
      [tds[4], 'property_building_amount'], [tds[5], 'property_land_amount']];
    const districts = new Set();
    const districtCells = [];
    details.find('tbody tr').each((_, tr) => {
      const tds = $(tr).children('td');
      const authority = tds.eq(0).text().trim();
      if (!authority || tds.length !== 4) return;
      if (!authorities.has(authority)) {
        authorities.set(authority, 'tax_authority_' + (authorities.size + 1));
        authorityCells.set(authority, tds[0]);
      }
      if (/WATER MANAGEMENT DIST|FIRE DIST|MOSQUITO CONTROL| MSTU$/.test(authority)) {
        districts.add(money(tds.eq(3).text()));
        districtCells.push(tds[3]);
      }
      if (authority === 'COUNTY COMMISSION - OPERATING') {
        tax.property_assessed_value_amount = money(tds.eq(1).text());
        tax.property_exemption_amount = money(tds.eq(2).text()) ?? null;
        tax.county_taxable_value_amount = money(tds.eq(3).text());
        from.push([tds[1], 'property_assessed_value_amount'], [tds[2], 'property_exemption_amount'],
          [tds[3], 'county_taxable_value_amount']);
      }
      if (authority === 'SCHOOL - STATE LAW' || authority === 'COUNTY SCHOOL OPERATING ST LW') {
        tax.school_taxable_value_amount = money(tds.eq(3).text());
        from.push([tds[3], 'school_taxable_value_amount']);
      }
    });
    if (districts.size === 1) {
      tax.special_district_taxable_value_amount = [...districts][0];
      for (const cell of districtCells) from.push([cell, 'special_district_taxable_value_amount']);
    }
    cells.set(year, from);
    if (tax.county_taxable_value_amount !== undefined) {
      if (!latestCounty || tax.tax_year > latestCounty) latestCounty = tax.tax_year;
    }
    assessments.set(year, tax);
  }
  if (!assessments.size) return skip('NO_CERTIFIED_ASSESSMENT');

  const history = await source('history');
  const request = await source('parcel');
  const description = card('#lblLegalDescription').text().trim();
  const legal = description && !description.endsWith('[...]') ? description : null;
  const plat = parsePlat(legal);
  const use = card('#lblDORClass').text().trim();
  const property = {
    parcel_identifier: id, property_type: propertyType(use, normalized.unit_identifier), property_legal_description_text: legal,
    subdivision: plat.subdivision,
  };
  await writeJson('property', property);
  cite('parcel', card, '#lblParcelID', 'property', property, 'parcel_identifier');
  cite('parcel', card, '#lblLegalDescription', 'property', property, 'property_legal_description_text', 'subdivision');
  if (use) cite('parcel', card, '#lblDORClass', 'property', property, 'property_type');
  if (/^00400-/.test(use) && normalized.unit_identifier) cite('parcel', card, '#lblPhysicalAddress', 'property', property, 'property_type');
  await link('property_has_source_http_request', 'property', request);
  await writeJson('normalized_address', normalized);
  cite('parcel', card, '#lblPhysicalAddress', 'normalized_address', normalized, ...situsFields);
  await link('property_has_address', 'property', 'normalized_address');
  await link('normalized_address_has_source_http_request', 'normalized_address', request);

  const [section, township, range] = id.split('-');
  const location = { section, township: township + 'S', range: range + 'E', block: plat.block ?? null, lot: plat.lot };
  await writeJson('location', location);
  cite('parcel', card, '#lblParcelID', 'location', location, 'section', 'township', 'range');
  cite('parcel', card, '#lblLegalDescription', 'location', location, 'block', 'lot');
  await link('property_has_location', 'property', 'location');
  await link('location_has_source_http_request', 'location', request);

  await writeJson('file', {
    name: 'Pasco County certified assessment history', original_url: 'https://search.pascopa.com/assessment-history.aspx?parcel=' + id,
  });
  await link('property_has_file', 'property', 'file');
  await link('file_has_source_http_request', 'file', history);

  for (const [year, tax] of assessments) {
    const stem = 'tax_' + year;
    await writeJson(stem, tax);
    for (const [cell, field] of cells.get(year)) cite('history', $, cell, stem, tax, field);
    await link('property_has_tax', 'property', stem);
    await link('tax_has_source_http_request', stem, history);
    await link('tax_has_file', stem, 'file');
  }

  // Tax has a single property/authority and a single tax/authority edge.
  // Keep every printed authority label sourced, and use the county operating
  // row underlying the latest certified general assessment for those edges.
  for (const [name, stem] of authorities) {
    const category = /SCHOOL/.test(name) ? 'School District' :
      /WATER MANAGEMENT DIST/.test(name) ? 'Water District' :
      /FIRE DIST/.test(name) ? 'Fire District' :
      /MOSQUITO CONTROL| MSTU$/.test(name) ? 'Special District' : /^COUNTY /.test(name) ? 'County' : null;
    const authority = { authority_name: name, authority_account_identifier: null, authority_category: category };
    await writeJson(stem, authority);
    cite('history', $, authorityCells.get(name), stem, authority, 'authority_name', 'authority_category');
    await link('tax_authority_has_source_http_request', stem, history);
    if (name === 'COUNTY COMMISSION - OPERATING' && latestCounty) {
      await link('property_has_tax_authority', 'property', stem);
      await link('tax_has_authority', 'tax_' + latestCounty, stem);
    }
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
    (legal || '').replace(/\s+/g, ' ').trim()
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
