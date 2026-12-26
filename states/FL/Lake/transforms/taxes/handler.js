import { load } from 'cheerio';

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
  const cell = (label) =>
    $('td.property_field')
      .filter((_, el) => $(el).text().trim() === label)
      .next();
  const location = cell('Property Location:');
  if (location.length !== 1) return { reason: 'MISSING_PROPERTY_LOCATION' };
  const parts = (location.html() || '')
    .split(/<br\s*\/?>/i)
    .map((line) => load(line).text().trim().toUpperCase().replace(/\s+/g, ' '))
    .filter(Boolean);
  const [place, city, zip, plusFour] =
    parts.at(-1)?.match(/^(?:([A-Z][A-Z .'\-]*?),?\s+)?FL,?(?:\s*(\d{5})(?:-(\d{4}))?)?$/) || [];
  const line = place && parts.length === 2 ? parts[0] : '';
  const address = situs(line, city, zip, plusFour ?? null, cell('Property Description:').text());
  if (!address.street_name && !address.city_name && !address.postal_code)
    return { reason: 'NO_LOCAL_ADDRESS' };
  return address;
}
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

function readAssessment($, land) {
  // Only working assessment values. No bill, inferred exemptions or cap losses.
  const table = $('#cphMain_gvEstTax');
  const headers = table
    .find('th')
    .toArray()
    .map((el) => $(el).text().trim())
    .join('|');
  const years = [
    ...$('#estTaxes')
      .text()
      .matchAll(/Values shown are\s+(\d{4})\s+Working Values/gi),
  ];
  const year = years.length === 1 ? years[0][1] : null;
  if (table.length > 1) return { reason: 'AMBIGUOUS_ASSESSMENT' };
  if (table.length && headers !== 'Tax Authority|Market Value|Assessed Value|Taxable Value|Millage|Estimated Taxes')
    throw Error('Unexpected Lake assessment table headers');
  const rows = $('#cphMain_gvEstTax tr')
    .toArray()
    .map((tr) =>
      $(tr)
        .find('td')
        .toArray()
        .map((td) => $(td).text().trim()),
    );
  const countyRows = rows.filter((row) => /^LAKE COUNTY BCC GENERAL FUND$/i.test(row[0]));
  const county = countyRows.length === 1 && countyRows[0].length === 6 ? countyRows[0] : null;
  if (years.length > 1 || countyRows.length > 1) return { reason: 'AMBIGUOUS_ASSESSMENT' };
  if (!year || !county) return null;

  function amount(value) {
    if (!/^\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(value)) return NaN;
    return Number(value.replace(/[$,]/g, ''));
  }
  // The appraiser reports working assessments and estimated taxes, not a final bill.
  const tax = {
    tax_year: Number(year),
    property_market_value_amount: amount(county[1]),
    property_assessed_value_amount: amount(county[2]),
    county_taxable_value_amount: amount(county[3]),
    property_building_amount: null,
    monthly_tax_amount: null,
    period_start_date: null,
    period_end_date: null,
  };
  const school = rows.find((row) => /^SCHOOL BOARD STATE$/i.test(row[0]));
  const municipality = rows.find((row) => /^CITY OF /i.test(row[0]));
  if (school) tax.school_taxable_value_amount = amount(school[3]);
  if (municipality) tax.city_taxable_value_amount = amount(municipality[3]);
  const total = rows.find((row) => /^Total:/i.test(row[4]));
  if (total) tax.millage_rate = amount(total[4].replace(/^Total:\s*/i, ''));
  const districts = rows.filter((r) => r.length === 6 && r[0] && r[1].startsWith('$'));
  const hospital = districts.find((r) => /HOSPITAL DIST/i.test(r[0]));
  if (hospital) tax.hospital_taxable_value_amount = amount(hospital[3]);
  const special = districts.filter((r) => /WATER AUTHORITY|WATER MGMT DIST|\bMSTU\b/i.test(r[0]));
  if (special.length && special.every((r) => r[3] === special[0][3]))
    tax.special_district_taxable_value_amount = amount(special[0][3]);
  if (land.length) tax.property_land_amount = land.reduce((sum, row) => sum + amount(row[8]), 0);
  const values = $('.property_building')
    .toArray()
    .map(
      (el) =>
        $(el)
          .text()
          .match(/Building Value:\s*(\$[\d,.]+)/i)?.[1],
    );
  if (values.length && values.every(Boolean)) {
    tax.property_building_amount = values.reduce((sum, v) => sum + amount(v), 0);
  }
  if (districts.length && districts.every((r) => r[3] === county[3]))
    tax.property_taxable_value_amount = amount(county[3]);
  if (Object.values(tax).some((value) => value !== null && !Number.isFinite(value)))
    return { reason: 'INVALID_ASSESSMENT_AMOUNT' };
  return { tax, districts, county };
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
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
  const land = $('#cphMain_gvLandData tr')
    .toArray()
    .map((row) =>
      $(row)
        .children('td')
        .toArray()
        .map((el) => $(el).text().trim()),
    )
    .filter((row) => row.length === 9);
  const assessment = readAssessment($, land);
  if (assessment?.reason) return reject(assessment.reason);
  if (!assessment) return reject('MISSING_ASSESSMENT');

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
  await link('property_has_source_http_request', 'property', appraiser);

  await writeJson('normalized_address', address);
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
  await link('property_has_location', 'property', 'location');
  await link('location_has_source_http_request', 'location', appraiser);

  await writeJson('file', {
    name: 'Lake County Property Appraiser record card',
    original_url: 'https://www.lakecopropappr.com/property-details.aspx?AltKey=' + key,
  });
  await link('property_has_file', 'property', 'file');
  await link('file_has_source_http_request', 'file', appraiser);

  const { tax, districts, county } = assessment;
  const checks = $('.exemptionline')
    .toArray()
    .filter((el) => $(el).find('.exemptioncheckmark').text().trim() === '✓')
    .map((el) => $(el).find('.exemptionname').text().trim().replace(/\s+/g, ' '));
  const homestead = checks.some((s) => /^Homestead Exemption\b/i.test(s));
  const additional = checks.some((s) => /^Additional Homestead Exemption\b/i.test(s));
  function category(name) {
    if (/^CITY OF /i.test(name)) return 'Municipal';
    if (/^SCHOOL BOARD/i.test(name)) return 'School Board';
    if (/HOSPITAL DIST/i.test(name)) return 'Hospital District';
    if (/WATER AUTHORITY|WATER MGMT DIST/i.test(name)) return 'Water District';
    if (/^LAKE COUNTY\b/i.test(name)) return 'County';
    return null;
  }
  await writeJson('tax', tax);
  await link('tax_has_file', 'tax', 'file');
  await link('property_has_tax', 'property', 'tax');
  await link('tax_has_source_http_request', 'tax', appraiser);
  for (const [i, row] of districts.entries()) {
    const key = 'tax_authority_' + (i + 1);
    await writeJson(key, {
      authority_name: row[0],
      authority_account_identifier: null,
      authority_category: category(row[0]),
    });
    await link('tax_authority_has_source_http_request', key, appraiser);
    if (row === county) {
      await link('tax_has_authority', 'tax', key);
      await link('property_has_tax_authority', 'property', key);
    }
  }
  for (const [active, type] of [
    [homestead, 'Homestead'],
    [additional, 'Add. Homestead'],
  ]) {
    if (!active) continue;
    const key = type === 'Homestead' ? 'tax_exemption_1' : 'tax_exemption_2';
    await writeJson(key, {
      // The checkmarks have no year or individually assigned dollar values.
      exemption_type: type,
    });
    await link('tax_exemption_has_source_http_request', key, appraiser);
  }
}
