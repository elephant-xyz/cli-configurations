import { load } from 'cheerio';

// CSS path from the nearest uniquely-identified ancestor to node, in the form map() resolves directly.
function selectorOf($, node) {
  const steps = [];
  for (let el = node; el && el.type === 'tag'; el = el.parent) {
    const id = el.attribs?.id;
    if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && $('[id="' + id + '"]').length === 1)
      return ['#' + id, ...steps].join(' > ');
    if (el.name === 'html') return ['html', ...steps].join(' > ');
    steps.unshift(el.name + ':nth-child(' + ($(el).prevAll().length + 1) + ')');
  }
  return ['html', ...steps].join(' > ');
}

// The innermost element under scope whose text matches pattern.
function holder($, scope, pattern) {
  return $(scope)
    .find('*')
    .addBack()
    .filter((_, el) => pattern.test($(el).text()))
    .last()[0];
}

// Trimmed cell texts, keeping the cells for map().
function texts($, cells) {
  return Object.assign(
    cells.toArray().map((el) => $(el).text().trim()),
    { nodes: cells.toArray() },
  );
}

function verifyRequest(input, key) {
  const captures = input.captures.captures;
  const request = captures[0]?.request;
  const query = request?.multiValueQueryString;
  if (
    captures.length !== 1 ||
    captures[0].name !== 'appraiser' ||
    request?.method !== 'GET' ||
    request.url !== 'https://www.lakecopropappr.com/property-details.aspx' ||
    Object.keys(query || {}).length !== 1 ||
    !Array.isArray(query.AltKey) ||
    query.AltKey.length !== 1 ||
    query.AltKey[0] !== key
  )
    throw Error('Expected only the requested Lake appraiser report');
}

function readSitus($) {
  const situs = $('td.property_field')
    .filter((_, el) => $(el).text().trim() === 'Property Location:')
    .next();
  const parts = (situs.html() || '')
    .split(/<br\s*\/?>/i)
    .map((line) => load(line).text().trim().toUpperCase().replace(/\s+/g, ' '))
    .filter(Boolean);
  const city = parts[1]?.match(/^([A-Z][A-Z .'\-]*?),?\s+FL,?\s*(\d{5})(?:-(\d{4}))?$/);
  if (situs.length !== 1 || parts.length !== 2 || !city)
    return { reason: 'INVALID_SITUS_ADDRESS' };
  const tokens = parts[0].replace(/#(?=[A-Z0-9])/g, '# ').split(' ');
  // The lexicon accepts a street without a house number for a LandParcel without a building only.
  const numberless =
    !$('.property_building, .property_building_summary').length &&
    $('#cphMain_gvLandData tr').toArray().some((row) => $(row).children('td').length === 9 && $(row).children('td').eq(1).text().trim()) &&
    !/^\d(?!\d*(?:ST|ND|RD|TH) )/.test(tokens.join(' '));
  const number = numberless ? null : tokens.shift();
  const marker = /^(?:UNIT|APT|APARTMENT|SUITE|STE|#|BLDG|LOT|NO)\.?$/;
  const unitAt = tokens.findIndex((t, i) => i > 0 && marker.test(t));
  const tail = unitAt > 0 ? tokens.splice(unitAt).slice(1) : [];
  // The county repeats the sign: "# # 101", "# UNIT 101".
  while (tail.length > 1 && marker.test(tail[0])) tail.shift();
  let unit = unitAt > 0 ? tail.join(' ') : null;
  // Only use a bare trailing identifier when the legal description corroborates it.
  const legal = $('td.property_field')
    .filter((_, el) => $(el).text().trim() === 'Property Description:')
    .next()
    .text()
    .toUpperCase();
  const condo = /\b(?:CONDO|CONDOMINIUM)\b/.test(legal);
  const units = [...legal.matchAll(/\bUNIT\s+(?:NO\.?\s+|#\s*)?([A-Z0-9-]*\d[A-Z0-9-]*)\b/g)];
  if (condo && units.length) {
    const own = units[0][1];
    // The address may write unit D-112 as 112D, and 4-A as 04-A.
    const plain = (u) => u.replace(/-/g, '').replace(/^([A-Z]*)0*(\d+)([A-Z]*)$/, (all, a, n, b) => (a && b ? all : a + b + n));
    const street = /^(?:AVE|BLVD|CIR|CT|DR|LN|LOOP|PL|RD|ST|TER|TRL|WAY)$/;
    if (!unit && (tokens.at(-1) === own || (street.test(tokens.at(-2)) && plain(tokens.at(-1)) === plain(own)))) {
      tokens.pop();
      unit = own;
    } else if (unit && plain(unit) === plain(own)) unit = own;
    // Without a unit in the address, the description has it. In a condominium with blocks or buildings
    // several homes have the same unit and address, so these stay rejected.
    else if (!unit && street.test(tokens.at(-1)) && !/\b(?:BLK|BLOCK|BLDG|BUILDING)\b/.test(legal)) unit = own;
    if (units.some((m) => m[1] !== unit)) return { reason: 'CONFLICTING_PROPERTY_UNIT' };
  }
  const dir = /^(?:N|S|W|E|NE|NW|SE|SW)$/;
  const pre = tokens.length > 1 && dir.test(tokens[0]) ? tokens.shift() : null;
  const post = tokens.length > 1 && dir.test(tokens.at(-1)) ? tokens.pop() : null;
  const suffixes =
    'Ave Blvd Cir Ct Dr Hwy Ln Loop Pkwy Pl Pt Rd Sq St Ter Trl Way Path Run Cv Aly Bnd Xing Lndg Trce Pass Cres Rdg Gln Walk Vw Grv Holw Plz'.split(
      ' ',
    );
  if (
    !unit &&
    tokens.length > 2 &&
    /^\d+[A-Z]?$/.test(tokens.at(-1)) &&
    suffixes.some((s) => s.toUpperCase() === tokens.at(-2)) &&
    !/^(?:STATE|COUNTY|US) (?:ROAD|RD|HIGHWAY|HWY) /.test(tokens.join(' '))
  )
    return { reason: 'AMBIGUOUS_PROPERTY_UNIT' };
  const suffix = suffixes.find((s) => tokens.length > 1 && s.toUpperCase() === tokens.at(-1));
  if (suffix) tokens.pop();
  // The lexicon reads the S of FISHERMAN'S as the direction South.
  const street = tokens.join(' ').replace(/'S$/, 'S');
  // Without a number, a unit label, another number, a placeholder, a cut route name, an intersection or a relative place is not a street name.
  if (
    !(numberless
      ? !unit && !/^(?:(?:US|STATE|COUNTY)$|(?:UNNAMED|UNKNOWN|PRIVATE)\b|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:AND|AT|OFF?|NEAR) )/.test(street) && !/\bCONDO/.test(legal) && !/\b(?:N|S|E|W|NE|NW|SE|SW)\b/.test(street) && (suffix || /^(?:(?:STATE|COUNTY|US) (?:RD|ROAD|HWY|HIGHWAY)|HWY|HIGHWAY|SR|CR|US) \d+[A-Z]?$/.test(street))
      : /^[1-9]\d*[A-Z]?(?:-\d+)?$/.test(number)) ||
    !/^[A-Z0-9][A-Z0-9 .'-]*$/.test(street) ||
    !/[A-Z]/.test(street) ||
    /\b(?:UNKNOWN|UNASSIGNED|TBD|REDACTED|PO BOX|NO ADDRESS|VACANT LAND)\b/.test(street) ||
    (unitAt > 0 && !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(unit))
  )
    return { reason: 'INVALID_SITUS_ADDRESS' };
  return {
    country_code: 'US',
    state_code: 'FL',
    county_name: 'Lake',
    city_name: city[1],
    postal_code: city[2],
    plus_four_postal_code: city[3] || null,
    street_number: number,
    street_name: street,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix || null,
    unit_identifier: unit,
    route_number: null,
  };
}

function readSales($) {
  const sales = $('#cphMain_gvSalesHistory');
  const headers = sales
    .find('th')
    .toArray()
    .map((el) => $(el).text().trim())
    .join('|');
  if (!sales.length) return null;
  const data = sales.find('tr').toArray().filter((row) => $(row).find('td').length);
  const empty = data.filter((row) => {
    const cells = $(row).find('td');
    return cells.length === 1 && /^no (?:sales?(?: history)?(?: (?:found|available|recorded|to display))?|(?:sales? )?information to display)\.?$/i.test(cells.text().trim());
  });
  if (sales.length !== 1 || (empty.length && data.length !== 1))
    return { reason: 'AMBIGUOUS_SALES_TABLE' };
  if (empty.length) return { records: [] };
  if (headers !== 'Book/Page|Sale Date|Instrument|Qualified/Unqualified|Vacant/Improved|Sale Price')
    throw Error('Unexpected Lake sales table headers');
  if (!data.length) return { reason: 'INCOMPLETE_SALES_TABLE' };
  const records = [];
  for (const row of data) {
    const cells = texts($, $(row).find('td'));
    const match = cells[1]?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!match || cells.length !== 6) return { reason: 'INVALID_SALE_ROW' };
    const date = [match[3], match[1].padStart(2, '0'), match[2].padStart(2, '0')].join('-');
    if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)
      return { reason: 'INVALID_TRANSFER_DATE' };
    const sale = { ownership_transfer_date: date };
    if (/^\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?$/.test(cells[5]))
      sale.purchase_price_amount = Number(cells[5].replace(/[$,]/g, ''));
    // A book/page is an instrument identifier even when several transfers
    // have the same date and consideration.
    const ref = cells[0].match(/^(\d+)\s*\/\s*(\d+)$/);
    const href = $(row).find('a').first().attr('href');
    const url = href?.match(
      /^https:\/\/officialrecords\.lakecountyclerk\.org\/Details\/GetDocumentByBookPage\/O\/(\d+)\/(\d+)$/i,
    );
    if (url && (!ref || ref[1] !== url[1] || ref[2] !== url[2]))
      return { reason: 'CONFLICTING_SALE_REFERENCE' };
    records.push({ cells, date, sale, ref, href, url });
  }
  return { records };
}

export async function handler({ input, readCapture, writeJson, writeRelationship, map, skip, reject }) {
  const html = await readCapture('appraiser');
  if (typeof html !== 'string' || !html.trim()) throw Error('Expected Lake appraiser HTML');
  const $ = load(html);
  const field = (label) =>
    $('td.property_field')
      .filter((_, el) => $(el).text().trim() === label)
      .next()
      .text()
      .trim();
  const id = field('Parcel Number:').replace(/-/g, '');
  const key = field('Alternate Key:');
  const selector = input.captures.request_identifier;
  if (!/^\d{6}[A-Z0-9]{12}$/.test(id) || !/^\d{7}$/.test(key) || (selector != null && selector !== key))
    return reject('INVALID_PARCEL_IDENTIFIER');
  verifyRequest(input, key);
  const address = readSitus($);
  if (address.reason) return reject(address.reason);
  const sales = readSales($);
  if (sales?.reason) return reject(sales.reason);
  if (!sales) return reject('MISSING_SALES_TABLE');
  if (!sales.records.length) return skip('NO_SALES');
  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to });
  }

  async function source(name) {
    const request = input.captures.captures.find((c) => c.name === name)?.request;
    if (!request) throw Error('Missing source request for ' + name);
    const stem = 'source_http_request_' + name;
    await writeJson(stem, request);
    const document = input.capture_documents?.[name];
    if (document) await link('source_http_request_has_source_document', stem, document);
    return stem;
  }

  const appraiser = await source('appraiser');
  const node = (label) =>
    $('td.property_field')
      .filter((_, el) => $(el).text().trim() === label)
      .next()[0];
  const parcelNode = node('Parcel Number:');
  const legalNode = node('Property Description:');
  const situsNode = node('Property Location:');
  // Attribute each written field of entity to the page elements that supplied it.
  function cite(entity, value, from) {
    for (const [field, nodes] of Object.entries(from))
      if (value[field] != null)
        for (const el of [].concat(nodes)) if (el) map('appraiser', selectorOf($, el), { entity, field });
  }
  const property = {
    parcel_identifier: id,
    property_legal_description_text: /^(?:--|N\/A|UNKNOWN)?$/i.test(field('Property Description:'))
      ? null
      : field('Property Description:'),
    // The query returns a parcel. A separately described condominium unit is more specific.
    property_type:
      address.unit_identifier && /\b(?:CONDO|CONDOMINIUM)\b/i.test(field('Property Description:'))
        ? 'Unit'
        : 'LandParcel',
  };
  const land = $('#cphMain_gvLandData tr')
    .toArray()
    .map((row) => texts($, $(row).children('td')))
    .filter((row) => row.length === 9);
  const uses = land.map((row) => row[1]);
  const summaries = $('.property_building_summary');
  if (summaries.length) property.build_status = 'Improved';
  else if (uses.length && uses.every((use) => /^VACANT\b/i.test(use))) property.build_status = 'VacantLand';
  if (summaries.length === 1) {
    const year = summaries.text().match(/\bYear Built:\s*((?:1[0-9]|20)\d{2})\b/i);
    if (year) property.property_structure_built_year = Number(year[1]);
  }
  if (
    uses.length &&
    uses.every((use) => /^(?:SINGLE FAMILY|MULTI FAMILY|(?:VACANT )?RESIDENTIAL)\b/i.test(use))
  ) {
    property.property_usage_type = 'Residential';
  }
  await writeJson('property', property);
  const useNodes = land.map((row) => row.nodes[1]);
  cite('property', property, {
    parcel_identifier: parcelNode,
    property_legal_description_text: legalNode,
    ...(property.property_type === 'Unit' ? { property_type: [situsNode, legalNode] } : {}),
    build_status: summaries.length
      ? summaries.toArray().map((el) => $(el).closest('.property_building').children('div')[0])
      : useNodes,
    property_structure_built_year: holder($, summaries, /Year Built:/i),
    property_usage_type: useNodes,
  });
  await link('property_has_source_http_request', 'property', appraiser);

  await writeJson('normalized_address', address);
  cite('normalized_address', address, {
    city_name: situsNode,
    postal_code: situsNode,
    plus_four_postal_code: situsNode,
    street_number: situsNode,
    street_name: situsNode,
    street_pre_directional_text: situsNode,
    street_post_directional_text: situsNode,
    street_suffix_type: situsNode,
    unit_identifier: [situsNode, legalNode].filter((el) =>
      $(el).text().toUpperCase().includes(address.unit_identifier),
    ),
  });
  await link('normalized_address_has_source_http_request', 'normalized_address', appraiser);
  await link('property_has_address', 'property', 'normalized_address');
  const legal = property.property_legal_description_text || '';
  const lot = legal.match(/\bLOT\s+([A-Z0-9-]+)(?=\s+(?:BLK|BLOCK|PB|OR[B]?)\b|,|$)/i);
  const block = legal.match(/\b(?:BLK|BLOCK)\s+([A-Z0-9-]+)\b/i);
  // The appraiser labels the first three parcel segments section, township and range.
  await writeJson('location', {
    township: id.slice(2, 4),
    range: id.slice(4, 6),
    section: id.slice(0, 2),
    block: block?.[1] || null,
    ...(lot ? { lot: lot[1] } : {}),
  });
  cite('location', { township: id, range: id, section: id, block: block?.[1], lot: lot?.[1] }, {
    township: parcelNode,
    range: parcelNode,
    section: parcelNode,
    block: legalNode,
    lot: legalNode,
  });
  await link('property_has_location', 'property', 'location');
  await link('location_has_source_http_request', 'location', appraiser);

  await writeJson('file', {
    name: 'Lake County Property Appraiser record card',
    original_url: 'https://www.lakecopropappr.com/property-details.aspx?AltKey=' + key,
  });
  await link('property_has_file', 'property', 'file');
  await link('file_has_source_http_request', 'file', appraiser);

  let count = 0;
  let latest;
  for (const { cells, date, sale, ref, href, url } of sales.records) {
    const name = 'sales_history_' + ++count;
    await writeJson(name, sale);
    cite(name, sale, { ownership_transfer_date: cells.nodes[1], purchase_price_amount: cells.nodes[5] });
    const file = ref && url && ref[1] === url[1] && ref[2] === url[2] ? 'file_' + count : null;
    if (file) {
      await writeJson(file, { name: cells[2] + ' ' + cells[0], original_url: href });
      await link('file_has_source_http_request', file, appraiser);
    }
    if (!latest || latest.date < date)
      latest = {
        date,
        name,
        file,
      };
    await link('sales_history_has_source_http_request', name, appraiser);
  }
  if (latest.file) await link('sales_history_has_file', latest.name, latest.file);
  // Only one direct property link is allowed. Every sale retains the shared record card.
  await link('property_has_sales_history', 'property', latest.name);
}
