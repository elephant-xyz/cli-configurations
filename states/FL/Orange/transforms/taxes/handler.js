import { load } from 'cheerio';
// The path from the nearest unique id down to the node, as map() reads it.
function selectorOf($, node) {
  const steps = [];
  for (let el = node; el && el.type === 'tag'; el = el.parent) {
    const id = el.attribs?.id;
    if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && $('[id="' + id + '"]').length === 1)
      return ['#' + id, ...steps].join(' > ');
    if (el.name === 'html') break;
    steps.unshift(el.name + ':nth-child(' + ($(el).prevAll().length + 1) + ')');
  }
  return ['html', ...steps].join(' > ');
}
function propertyCard($) {
  const heading = $('h1');
  const parts = heading
    .text()
    .trim()
    .match(
      /^Property Record\s*-\s*(\d{2})-(\d{2})-(\d{2})-([A-Z0-9]{4})-([A-Z0-9]{2})-([A-Z0-9]{3})\b/i,
    );
  if (heading.length !== 1 || !parts) return { reason: 'INVALID_PROPERTY_HEADING' };
  const id = parts[3] + parts[2] + parts[1] + parts.slice(4).join('');
  const box = $('fieldset').filter(
    (_, el) => $(el).children('legend').text().trim() === 'Physical Address',
  );
  const physical = box.clone();
  if (physical.length !== 1) return { reason: 'NO_UNIQUE_PHYSICAL_ADDRESS' };
  physical.find('legend').remove();
  physical.find('br').replaceWith('\n');
  const lines = physical
    .text()
    .split(/\n/)
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  const city = lines[1]?.match(/^([A-Z][A-Z .'-]*),\s*FL\s+(\d{5})(?:-(\d{4}))?$/i);
  if (lines.length !== 2 || !city || city[2] === '00000')
    return { reason: 'INCOMPLETE_PHYSICAL_ADDRESS' };
  const situs = address(lines[0], city[1], city[2], city[3], $);
  if (situs.reason) return situs;
  if (
    /\b(?:condo|condominium)\b/i.test($('#PropertyUse').text()) &&
    !situs.unit_identifier &&
    /\bUNIT\s+[A-Z0-9]/i.test($('#PropertyDescription').text())
  )
    return { reason: 'MISSING_CONDOMINIUM_UNIT' };
  return { id, situs, street: lines[0].toUpperCase(), box: box[0], heading: heading[0] };
}
// The newest roll values the buildings at exactly $0, no other year has a value and the card describes no building.
// A small correction below zero in an older year, "($7)", is no building either.
function isBareLand($) {
  const grid = $('table.BenefitsGrid').filter(
    (_, el) => $(el).find('th').first().text().trim() === 'Tax Year Values',
  );
  const column = grid
    .find('th.ValueColumnHeader')
    .toArray()
    .findIndex((th) => $(th).text().trim() === 'Building(s)');
  const values = grid
    .find('td.DataCell')
    .eq(column)
    .find('tr.ValueRow')
    .toArray()
    .map((row) => $(row).find('td.ValueCell').text().trim());
  return (
    grid.length === 1 &&
    grid.find('th.ValueColumnHeader').length === grid.find('td.DataCell').length &&
    (column < 0
      ? isAllLandValue($, grid)
      : values.length === grid.find('tr.MetaRow').length &&
        values[0] === '$0' &&
        values.every((value) => /^(?:\$0|\(\$\d+\))?$/.test(value))) &&
    !$('td.HeaderColumn').length &&
    !/condo|(?:mobile|manufactured)\s+home/i.test($('#PropertyUse').text())
  );
}
// A new parcel has one year, without a building column. Its land is worth exactly the whole market value.
function isAllLandValue($, grid) {
  const names = grid
    .find('th.ValueColumnHeader')
    .toArray()
    .map((th) => $(th).text().trim());
  const market = grid.find('td.DataCell').eq(names.indexOf('Market Value')).find('td.ValueCell');
  const land = $('#LandGrid tr.DataRow, #LandGrid tr.alt')
    .toArray()
    .map((row) => money($(row).children('td').eq(4).text()));
  return (
    names.join('|') === 'Market Value|Assessed Value' &&
    grid.find('tr.MetaRow').length === 1 &&
    market.length === 1 &&
    $('#LandGrid tr.HeaderRow').first().children().eq(4).text().trim() === 'Land Value' &&
    land.length > 0 &&
    !land.includes(null) &&
    land.reduce((a, b) => a + b, 0) === money(market.text())
  );
}
function address(line, city, zip = null, plus = null, $ = null) {
  const parts = line.trim().toUpperCase().split(/\s+/);
  const num = /^\d+[A-Z]?$/.test(parts[0]) ? parts.shift() : null;
  const unit = parts.findIndex((s) => /^(?:#|APT$|UNIT$|STE$|SUITE$)/.test(s));
  let unitId =
    unit < 0
      ? null
      : parts
          .splice(unit)
          .join(' ')
          .replace(/^(?:#|UNIT|APT|STE|SUITE)\s*/, '') || null;
  // Unusual unit forms count only if the legal description names the same unit.
  const units = [
    ...($ ? $('#PropertyDescription').text() : '')
      .toUpperCase()
      .replace(/\s+/g, ' ')
      .matchAll(/\bUNIT ([A-Z0-9][A-Z0-9./-]*(?: [NS](?= ?$))?)/g),
  ].map((found) => found[1]);
  const plainUnit = /^[A-Z0-9][A-Z0-9.-]*$/;
  let legalUnit = false;
  if (num && unitId && !plainUnit.test(unitId)) {
    // "2020 N", "100/102", "C-9 A/K/A UNIT 104", "D/STE 205"
    const named = unitId
      .split(/ ?A\/K\/A ?|\/(?=STE )/)
      .map((s) => s.replace(/^(?:#|UNIT|APT|STE|SUITE)\s*/, ''))
      .filter((s) => units.includes(s));
    legalUnit = named.length === 1;
    if (legalUnit) unitId = named[0];
  } else if (
    num &&
    unit < 0 &&
    /^\d+$/.test(parts[parts.length - 1]) &&
    units.includes(parts[parts.length - 1]) &&
    /\b(?:condo|condominium)\b/i.test($('#PropertyUse').text())
  ) {
    // "100 Oak Rd Hngr 77", "100 Oak Rd 205"
    const before = parts[parts.length - 2];
    if (before === 'HNGR' || /^(?:AVE|BLVD|CIR|CT|DR|LN|LOOP|PKWY|PL|RD|ST|TER|TRL|WAY)$/.test(before)) {
      unitId = parts.pop();
      if (before === 'HNGR') parts.pop();
    }
  }
  // "100 Oak Dr Bay 24": a condominium's bay is its unit if the legal description names the same one.
  if (
    num &&
    unit < 0 &&
    !unitId &&
    parts[parts.length - 2] === 'BAY' &&
    /^\d+[A-Z]?$/.test(parts[parts.length - 1]) &&
    /\b(?:condo|condominium)\b/i.test($ ? $('#PropertyUse').text() : '')
  ) {
    const bays = [...$('#PropertyDescription').text().toUpperCase().matchAll(/\bBAY\s+([A-Z0-9-]+)/g)];
    if (bays.length === 1 && bays[0][1] === parts[parts.length - 1]) unitId = parts.splice(-2)[1];
  }
  const dir = /^(N|S|E|W|NE|NW|SE|SW)$/;
  const pre = dir.test(parts[0]) ? parts.shift() : null;
  const post = dir.test(parts[parts.length - 1]) ? parts.pop() : null;
  const suffixes =
    'Blvd Pike Ldg Cv Hwy Ave Row Cir Trl Way Aly Pkwy Dr Pt Lndg Rd Ter Bnd Plz St Ln Trce Gln Pl Path Run Xing Pass Mnr Sq Ct Loop Walk Grv'.split(
      ' ',
    );
  const suffix =
    parts.length > 1 && suffixes.find((s) => s.toUpperCase() === parts[parts.length - 1]);
  if (suffix) parts.pop();
  // Land without a building may have a street and no house number.
  const numberless =
    !num &&
    unit < 0 &&
    suffix &&
    $ &&
    isBareLand($) &&
    /^[A-Z0-9 ']+$/.test(parts.join(' ')) &&
    !/^(?:(?:US|STATE|COUNTY)$|(?:UNNAMED|UNASSIGNED|UNKNOWN|PRIVATE|PUBLIC|[NS][EW]C|NOT)\b|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:SIDE|COR|CORNER|AND|OR|AKA|AT|TO|THRU|THROUGH|OFF?|NEAR)(?: |$))/.test(
      parts.join(' '),
    );
  if (
    (!numberless && !/^[1-9]/.test(num || '')) ||
    !parts.length ||
    !city ||
    !/[A-Z]/.test(parts.join(' ')) ||
    /^(?:UNKNOWN|UNASSIGNED|TBD|NONE|N\/A|NO ADDRESS)$/.test(parts.join(' ')) ||
    (unit >= 0 && !legalUnit && !plainUnit.test(unitId || ''))
  )
    return { reason: 'INVALID_STREET_OR_UNIT' };
  return {
    street_number: num,
    street_name: parts.join(' '),
    street_suffix_type: suffix || null,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    unit_identifier: unitId,
    route_number: null,
    city_name: city.toUpperCase(),
    state_code: 'FL',
    country_code: 'US',
    county_name: 'Orange',
    postal_code: zip,
    plus_four_postal_code: plus,
  };
}

function money(text) {
  const raw = text.trim();
  return /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)
    ? Number(raw.replace(/[$,]/g, ''))
    : null;
}
function taxRoll($) {
  // The historical table stores a nested vertical table for each value column.
  const grid = $('table.BenefitsGrid').filter(
    (_, el) => $(el).find('th').first().text().trim() === 'Tax Year Values',
  );
  if (
    grid.length > 1 ||
    grid.find('th.ValueColumnHeader').length !== grid.find('td.DataCell').length
  )
    return { reason: 'AMBIGUOUS_TAX_TABLE' };
  const values = Object.create(null);
  const cellsOf = Object.create(null);
  for (const [i, th] of grid.find('th.ValueColumnHeader').toArray().entries()) {
    const name = $(th).text().trim();
    const cells = grid
      .find('td.DataCell')
      .eq(i)
      .find('tr.ValueRow')
      .toArray()
      .map((row) => $(row).find('td.ValueCell'));
    // Some years have a market and an assessed value but a blank row for land, buildings and features.
    const required = /^(?:Market|Assessed) Value$/.test(name);
    if (
      name in values ||
      cells.length !== grid.find('tr.MetaRow').length ||
      cells.some((cell) => cell.length !== 1 && (required || cell.length))
    )
      return { reason: 'MISALIGNED_TAX_VALUES' };
    values[name] = cells.map((cell) => money(cell.text()));
    cellsOf[name] = cells.map((cell) => cell[0]);
  }
  const taxYears = grid.find('tr.MetaRow');
  if (!taxYears.length || !values['Market Value'] || !values['Assessed Value'])
    return { reason: 'MISSING_TAX_VALUES' };
  const certified = $('#TaxableValueLabel')
    .text()
    .trim()
    .match(/^(\d{4}) Taxable Value and Certified Taxes$/);
  const nonAdYear = $('#NonAdValoremLabel')
    .text()
    .trim()
    .match(/^(\d{4}) Non-Ad Valorem Assessments$/)?.[1];
  // Current certified taxes may include separate non-ad valorem assessments.
  const taxes = $('#AdTaxGrid tr');
  const county = taxes
    .filter((_, row) => /^Orange County \(General\)/i.test($(row).find('td').first().text().trim()))
    .first()
    .find('td');
  const total = taxes
    .last()
    .filter((_, row) => !$(row).children('td').first().text().trim() && $(row).find('b').length > 0)
    .children('td');
  const ad = money(total.eq(5).text());
  const other = /no Non-Ad Valorem Assessments/i.test($('#NonAdGrid').text())
    ? 0
    : money($('#NonAdGrid tr').last().children('td').eq(4).find('b').text());

  const authorities = [];
  for (const row of $(
    '#AdTaxGrid tr.DataRow, #AdTaxGrid tr.alt, #NonAdGrid tr.DataRow, #NonAdGrid tr.alt',
  ).toArray()) {
    const cells = $(row).find('td');
    const name = cells.eq(0).text().trim().replace(/\s+/g, ' ');
    if (cells.length < 5 || !name) continue;
    let category = null;
    if (/^Orange County \(General\)/i.test(name)) category = 'County';
    else if (/^Public Schools/i.test(name)) category = 'School District';
    else if (/\bFire District\b/i.test(name)) category = 'Fire District';
    else if (/\bLibrary District\b/i.test(name)) category = 'Library District';
    else if (/\bWmd\b/i.test(name)) category = 'Water District';
    else if (/Taxing District/i.test(name)) category = 'Special District';
    if (cells.length === 5) {
      if (nonAdYear && nonAdYear === certified?.[1])
        authorities.push({ name, category, cells: cells.toArray() });
    } else {
      authorities.push({
        name,
        category,
        taxable: money(cells.eq(3).text()),
        cells: cells.toArray(),
      });
    }
  }
  // A district-wide figure is safe only when the levy rows agree.
  function taxableFor(categories) {
    const amounts = authorities
      .filter((a) => categories.includes(a.category) && 'taxable' in a)
      .map((a) => a.taxable);
    return amounts.length && amounts.every((v) => v === amounts[0]) ? amounts[0] : null;
  }
  const rows = [];
  const sources = [];
  const seenYears = new Set();
  for (let i = 0; i < taxYears.length; i++) {
    const row = taxYears.eq(i);
    const year = row.find('td.MetaDescription').text().trim();
    if (!/^(?:18|19|20)\d{2}$/.test(year)) return { reason: 'INVALID_TAX_YEAR' };
    if (!row.find('img[title="Certified Tax Roll"]').length) continue;
    if (seenYears.has(year)) return { reason: 'DUPLICATE_TAX_YEAR' };
    seenYears.add(year);
    const market = values['Market Value']?.[i],
      assessed = values['Assessed Value']?.[i];
    if (market == null || assessed == null) return { reason: 'INCOMPLETE_TAX_ROW' };
    const tax = {
      tax_year: +year,
      property_market_value_amount: market,
      property_assessed_value_amount: assessed,
      property_land_amount: values.Land?.[i],
      property_building_amount: values['Building(s)']?.[i] ?? null,
      period_start_date: null,
      period_end_date: null,
      monthly_tax_amount: null,
    };
    if (tax.property_land_amount == null) delete tax.property_land_amount;
    if (year === certified?.[1]) {
      const countyTaxable = money(county.eq(3).text());
      if (countyTaxable != null) tax.county_taxable_value_amount = countyTaxable;

      if (
        countyTaxable != null &&
        authorities.filter((a) => 'taxable' in a).every((a) => a.taxable === countyTaxable)
      )
        tax.property_taxable_value_amount = countyTaxable;
      const school = taxableFor(['School District']);
      const special = taxableFor([
        'Fire District',
        'Special District',
        'Water District',
        'Library District',
      ]);
      if (school != null) tax.school_taxable_value_amount = school;
      if (special != null) tax.special_district_taxable_value_amount = special;
      // Undated inventory values cannot be assigned to a certified roll.
      const exemption = money(county.eq(2).text());
      const levyRows = $('#AdTaxGrid tr.DataRow, #AdTaxGrid tr.alt').toArray();
      if (
        exemption != null &&
        levyRows.length &&
        levyRows.every((r) => money($(r).children('td').eq(2).text()) === exemption)
      )
        tax.property_exemption_amount = exemption;
      tax.millage_rate = money(total.eq(4).find('span').first().text());
      if (ad != null && other != null && nonAdYear === year)
        tax.yearly_tax_amount = Math.round((ad + other) * 100) / 100;
    }
    // The cells each value was read from, by field.
    const from = [
      [row.find('td.MetaDescription')[0], 'tax_year'],
      [cellsOf['Market Value'][i], 'property_market_value_amount'],
      [cellsOf['Assessed Value'][i], 'property_assessed_value_amount'],
      [cellsOf.Land?.[i], 'property_land_amount'],
      [cellsOf['Building(s)']?.[i], 'property_building_amount'],
    ];
    if (year === certified?.[1]) {
      const levies = (field, categories) =>
        authorities
          .filter((a) => categories.includes(a.category) && 'taxable' in a)
          .forEach((a) => from.push([a.cells[3], field]));
      levies('school_taxable_value_amount', ['School District']);
      levies('special_district_taxable_value_amount', [
        'Fire District',
        'Special District',
        'Water District',
        'Library District',
      ]);
      from.push(
        [county[3], 'county_taxable_value_amount'],
        [county[3], 'property_taxable_value_amount'],
        [county[2], 'property_exemption_amount'],
        [total.eq(4).find('span')[0], 'millage_rate'],
        [total[5], 'yearly_tax_amount'],
        [$('#NonAdGrid tr').last().children('td').eq(4).find('b')[0], 'yearly_tax_amount'],
      );
    }
    sources.push(from);
    rows.push(tax);
  }
  return { rows, sources, authorities, certified, county };
}

export async function handler({
  input,
  readCapture,
  writeJson: write,
  writeRelationship,
  reject,
  skip,
  map,
}) {
  const [capture] = input.captures.captures;
  const document = input.capture_documents?.['property-card'];
  const source = capture?.request;
  if (
    input.captures.captures.length !== 1 ||
    capture?.name !== 'property-card' ||
    source?.method !== 'GET'
  )
    return reject('INVALID_PROPERTY_CAPTURE');
  if (!document) throw Error('Need one embedded OCPA response');
  const $ = load(await readCapture('property-card'));
  // Queue each field with the element that printed it; map the written ones at the end.
  const written = Object.create(null);
  const writeJson = (name, value) => ((written[name] = value), write(name, value));
  const pending = [];
  const cite = (node, entity, ...fields) => {
    if (node) for (const field of fields) pending.push([node, entity, field]);
  };
  const { id, situs, box, heading, reason } = propertyCard($);
  if (reason) return reject(reason);
  const url = 'https://prc.ocpafl.org/Searches/vabparcel.aspx/PDF/false/PID/' + id;
  if (
    source.url !== url ||
    (input.captures.request_identifier != null && input.captures.request_identifier !== id)
  )
    return reject('WRONG_PROPERTY_CARD');

  const use = $('#PropertyUse').text().trim();
  if (!use) return reject('MISSING_PROPERTY_USE');
  const legal = $('#PropertyDescription').text().trim().replace(/\s+/g, ' ') || null;
  if (!legal && !$('#LandGrid tr.DataRow').length && !$('td.HeaderColumn').length)
    return reject('NO_LAND_OR_STRUCTURE');
  const roll = taxRoll($);
  if (roll.reason) return reject(roll.reason);
  if (!roll.rows.length) {
    if (roll.certified) return reject('MISSING_CERTIFIED_TAX_ROW');
    return skip('NO_CERTIFIED_TAX_YEARS');
  }
  const { authorities, certified, county } = roll;
  await writeJson('source_http_request', source);
  await writeRelationship({
    type: 'source_http_request_has_source_document',
    name: 'source_http_request_has_source_document',
    from: 'source_http_request',
    to: document,
  });
  const property = {
    parcel_identifier: id,
    property_legal_description_text: legal,
    property_type: /vacant|agricultural land|^00\d\d/i.test(use)
      ? 'LandParcel'
      : /\bcondo/i.test(use)
        ? 'Unit'
        : /mobile home|manufactured home/i.test(use)
          ? 'ManufacturedHome'
          : $('td.HeaderColumn')
                .toArray()
                .some((el) => $(el).text().trim() === 'Actual Year Built')
            ? 'Building'
            : 'LandParcel',
    zoning: null,
  };
  const zonings = $('#LandGrid tr.DataRow, #LandGrid tr.alt')
    .toArray()
    .map((row) => $(row).children('td').eq(1).text().trim());
  if (zonings[0] && zonings.every((z) => z === zonings[0])) property.zoning = zonings[0];
  if (/residential|single fam|multi.fam|townhouse|duplex|apartment/i.test(use))
    property.property_usage_type = 'Residential';
  if (/commercial/i.test(use)) property.property_usage_type = 'Commercial';
  if (/industrial/i.test(use)) property.property_usage_type = 'Industrial';

  if (/\bhotel\b/i.test(use)) property.property_usage_type = 'Hotel';
  if (/\bgolf course\b/i.test(use)) property.property_usage_type = 'GolfCourse';
  const plat = legal?.match(/^(.+?)\s+\d+\/\d+\s+(?:LOT|PARCEL)\s+[A-Z0-9-]+$/i);
  if (plat) property.subdivision = plat[1];
  const years = $('td.HeaderColumn')
    .filter((_, el) => $(el).text().trim() === 'Actual Year Built')
    .toArray()
    .map((el) => $(el).next().text().trim());
  if (years.length && years.every((y) => y === years[0] && /^[1-2]\d{3}$/.test(y)))
    property.property_structure_built_year = Number(years[0]);
  if (years.some((y) => /^[1-2]\d{3}$/.test(y))) property.build_status = 'Improved';
  // Only count units on the matching rental/hotel row. Other rows can be tower sites or land areas.
  if (/multi.fam|\bhotel\b/i.test(use)) {
    const unitRows = $('#LandGrid tr.DataRow, #LandGrid tr.alt')
      .toArray()
      .map((row) => $(row).find('td'))
      .filter((c) => c.eq(0).text().trim() === use);
    const units =
      unitRows.length === 1 &&
      unitRows[0]
        .eq(2)
        .text()
        .trim()
        .match(/^([\d,]+) Units$/i);
    if (units && Number(units[1].replace(/,/g, '')) > 0) {
      property.number_of_units = Number(units[1].replace(/,/g, ''));
      cite(unitRows[0][2], 'property', 'number_of_units');
    }
  }
  const useCell = $('#PropertyUse')[0];
  const legalCell = $('#PropertyDescription')[0];
  cite(heading, 'property', 'parcel_identifier');
  cite(legalCell, 'property', 'property_legal_description_text', 'subdivision');
  cite(useCell, 'property', 'property_type', 'property_usage_type');
  const builtLabels = $('td.HeaderColumn')
    .filter((_, el) => $(el).text().trim() === 'Actual Year Built')
    .toArray();
  if (property.property_type === 'Building') cite(builtLabels[0], 'property', 'property_type');
  for (const el of builtLabels) {
    cite($(el).next()[0], 'property', 'property_structure_built_year');
    if (/^[1-2]\d{3}$/.test($(el).next().text().trim()))
      cite($(el).next()[0], 'property', 'build_status');
  }
  for (const row of $('#LandGrid tr.DataRow, #LandGrid tr.alt').toArray())
    cite($(row).children('td')[1], 'property', 'zoning');
  cite(heading, 'location', 'range', 'township', 'section');
  cite(legalCell, 'location', 'block', 'lot');
  const read = (address) =>
    Object.keys(address).filter((key) => !/^(?:state|country|county)_/.test(key));
  cite(box, 'normalized_address', ...read(situs));
  const link = (type, from, to, index = '') =>
    writeRelationship({ type, name: type + index, from, to });
  await writeJson('property', property);
  await writeJson('normalized_address', situs);
  await writeJson('location', {
    range: id.slice(0, 2),
    township: id.slice(2, 4),
    section: id.slice(4, 6),
    block: legal?.match(/\b(?:BLK|BLOCK)\s+([A-Z0-9]+)\b/i)?.[1] || null,
    lot: legal?.match(/\bLOT\s+([A-Z0-9]+)\b/i)?.[1] || null,
  });
  await link('property_has_source_http_request', 'property', 'source_http_request');
  await link('property_has_address', 'property', 'normalized_address');
  await link('property_has_location', 'property', 'location');
  await writeJson('file', {
    name: 'Orange County Property Appraiser property record',
    original_url: url,
  });
  await link('property_has_file', 'property', 'file');
  for (const [k, tax] of roll.rows.entries()) {
    const year = String(tax.tax_year);
    const name = 'tax_' + year;
    for (const [node, field] of roll.sources[k]) cite(node, name, field);
    await writeJson(name, tax);
    await link('tax_has_source_http_request', name, 'source_http_request', '_' + year);
    await link('property_has_tax', 'property', name, '_' + year);
    await link('tax_has_file', name, 'file', '_' + year);

    if (year === certified?.[1]) {
      for (const [index, a] of authorities.entries()) {
        const key = 'tax_authority_' + index;
        cite(a.cells[0], key, 'authority_name', 'authority_category');
        await writeJson(key, {
          authority_name: a.name,
          authority_category: a.category,
          authority_account_identifier: null,
        });
        await link(
          'tax_authority_has_source_http_request',
          key,
          'source_http_request',
          '_' + index,
        );
        if (a.category === 'County' && a.name === county.eq(0).text().trim().replace(/\s+/g, ' ')) {
          await link('tax_has_authority', name, key);
          await link('property_has_tax_authority', 'property', key);
        }
      }
    }
  }
  for (const [node, entity, field] of pending)
    if (written[entity]?.[field] != null)
      map('property-card', selectorOf($, node), { entity, field });
}
