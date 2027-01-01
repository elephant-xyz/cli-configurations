function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

// LOCATION is the assessor's physical address. LOCATIONZIP is GIS-derived,
// not a postal assertion. Preserve the card's street and unit identity.
function situs(row) {
  const address = {
    country_code: 'US',
    state_code: 'CO',
    county_name: 'El Paso',
    city_name: null,
    postal_code: null,
    plus_four_postal_code: null,
    street_number: null,
    street_name: null,
    street_pre_directional_text: null,
    street_post_directional_text: null,
    street_suffix_type: null,
    unit_identifier: null,
    route_number: null,
  };
  let street = row.LOCATION.trim().toUpperCase().replace(/\s+/g, ' ');
  const unit = street.match(/ (?:#\s*|(?:UNIT|APT|STE|SUITE)\s+#?)([A-Z0-9]+(?:-[A-Z0-9]+)*)$/);
  if (unit) {
    address.unit_identifier = unit[1];
    street = street.slice(0, unit.index);
  }
  if (/[#,;/]|\b(?:UNIT|APT|STE|SUITE|BLDG|UNKNOWN|UNASSIGNED|TBD)\b/.test(street))
    return { reason: 'AMBIGUOUS_STREET_OR_UNIT' };
  const parts = street.split(' ');
  // "100-104 OAK ST" is a range of house numbers, kept as printed. In "100-29 OAK ST", "20-302 OAK ST"
  // and in condominiums the second number is a unit.
  const range = !unit && !/\bUNITS?\b|CONDO/i.test(row.PARTIALLEGAL) && parts[0].match(/^([1-9]\d*)-([1-9]\d*)$/);
  const numbered =
    /^[1-9]\d*[A-Z]?$/.test(parts[0]) || (range && range[1].length === range[2].length && range[1] < range[2]);
  if (numbered) address.street_number = parts.shift();
  const direction = /^(N|S|E|W|NE|NW|SE|SW)$/;
  if (direction.test(parts[0])) address.street_pre_directional_text = parts.shift();
  if (direction.test(parts[parts.length - 1])) address.street_post_directional_text = parts.pop();
  const suffix =
    'Blvd Pike Vw Cv Hwy Est Ave Rdg Cir Trl Way Aly Pkwy Cmn Dr Pt Hts Rd Ter Bnd Cres St Ln Park Gdns Gln Pl Path Vis Run Xing Pass Mnr Sq Ct Loop Grv'
      .split(' ')
      .find((s) => s.toUpperCase() === parts[parts.length - 1]) ??
    // Further types of the roll. With a house number they stay in the name.
    (numbered ? undefined : { EXPY: 'Expy', LP: 'Loop', WY: 'Way' }[parts[parts.length - 1]]);
  if (suffix && parts.length > 1) {
    address.street_suffix_type = suffix;
    parts.pop();
  }
  if (!parts.length || parts.some((s) => direction.test(s)) || !/[A-Z]/.test(parts.join(' ')))
    return { reason: numbered ? 'INVALID_SITUS_STREET' : 'NO_HOUSE_NUMBER' };
  address.street_name = parts.join(' ');
  // Only land without a unit or a building may have a clear street and no house number.
  if (
    !numbered &&
    (unit || row.IMPCOUNT.trim() ||
      !(address.street_suffix_type || /^(?:(?:US|STATE|COUNTY) )?(?:HIGHWAY|HWY) \d+[A-Z]?$/.test(address.street_name)) ||
      !/^[A-Z0-9 ']+$/.test(address.street_name) ||
      /^(?:(?:US|STATE|COUNTY)$|(?:UNNAMED|PRIVATE|PUBLIC|[NS][EW]C|NOT)\b|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO|TRACT|TR|PARCEL|BLOCK|BLK)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:SIDE|COR|CORNER|AND|OR|AKA|AT|TO|THRU|THROUGH|OFF?|NEAR)(?: |$))/.test(address.street_name))
  )
    return { reason: 'NO_HOUSE_NUMBER' };
  return address;
}

function location(legal) {
  return {
    lot: legal?.match(/^LOT\s+([\w-]+)\b/i)?.[1] ?? null,
    block: legal?.match(/\bBL(?:OC)?K\s+([\w-]+)\b/i)?.[1] ?? null,
    township: null,
    range: null,
    section: null,
  };
}

function sales(table, id) {
  if (!Array.isArray(table?.headers) || !Array.isArray(table.body))
    return { reason: 'INVALID_SALES_TABLE' };
  const columns = ['Sale Date', 'Sale Price', 'Sale Type', 'Reception'].map((key) =>
    table.headers.indexOf(key) === table.headers.lastIndexOf(key) ? table.headers.indexOf(key) : -1,
  );
  if (columns.some((i) => i < 0)) return { reason: 'INVALID_SALES_COLUMNS' };
  const rows = [];
  for (const [at, item] of table.body.entries()) {
    if (!Array.isArray(item?.row) || !Array.isArray(item.subdata))
      return { reason: 'INVALID_SALES_ROW' };
    const schedules = item.subdata.filter((c) => c?.title === 'Schedule No');
    if (schedules.length !== 1 || schedules[0].value !== id)
      return { reason: 'SALE_PARCEL_MISMATCH' };
    const [date, amount, type, reception] = columns.map((i) => item.row[i]);
    const details = item.subdata.filter((c) => c?.title === 'Reception');
    if (details.some((c) => /^\d+$/.test(String(c.value)) && String(c.value) !== String(reception)))
      return { reason: 'CONFLICTING_RECEPTION' };
    const parts = typeof date === 'string' && date.match(/^(\d\d)\/(\d\d)\/(\d{4})$/);
    if (!parts) return { reason: 'INVALID_SALE_DATE' };
    const iso = parts[3] + '-' + parts[1] + '-' + parts[2];
    const time = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(time.getTime()) || time.toISOString().slice(0, 10) !== iso)
      return { reason: 'INVALID_SALE_DATE' };
    const key = /^\d+$/.test(String(reception))
      ? String(reception)
      : 'date-' + parts[3] + parts[1] + parts[2];
    // Keep the cell position out of the compared row facts.
    rows.push(Object.defineProperty({ date: iso, amount, type, key }, 'cells', { value: { at, columns } }));
  }
  return { rows: rows.sort((a, b) => b.date.localeCompare(a.date) || b.key.localeCompare(a.key)) };
}

// Roll improvement codes: a lone condominium improvement with a unit number is a Unit; a lone manufactured
// housing improvement is a ManufacturedHome.
function rollPropertyType(row, site) {
  const use = row.IMPCOUNT.trim() === '1' ? row.IMPSTATEDESCR?.trim() : null;
  if (site.unit_identifier && /^(?:CONDOMINIUMS|COMMERCIAL CONDO|INDUSTRIAL CONDOMINIUMS)$/.test(use)) return 'Unit';
  if (use === 'MANUFACTURED HOUSING') return 'ManufacturedHome';
  return 'LandParcel';
}

function parcelProperty(row) {
  // The export labels this text as partial. Do not reconstruct extra lines.
  const legal = row.PARTIALLEGAL.trim() || null;
  const property = {
    parcel_identifier: row.PARCEL,
    property_type: 'LandParcel',
    property_legal_description_text: legal,
  };
  // Only parse a platted description with an explicit subdivision or filing marker.
  const plat = legal
    ?.replace(/\s+/g, ' ')
    .match(
      /^(?:LOT|TRACT) [\w-]+ (?:BL(?:OC)?K [\w-]+ )?(.+?) (?:SUB(?:DIVISION)?|FIL(?:ING)?)\b/i,
    );
  // Survey directions are not a name.
  if (plat && !/\b(?:SEC|BEG)\b/i.test(plat[1])) property.subdivision = plat[1];
  if (row.ZONING.trim()) property.zoning = row.ZONING.trim();
  // Only homes have bedrooms in the roll. It can also name a future year for a planned building.
  const built = row.YearBlt.trim();
  const home = row.IMPCOUNT.trim() === '1' && /^[1-9]\d*$/.test(row.Beds.trim());
  if (home && !(built > row.LastUpdate.slice(-4))) {
    if (/^[1-9]\d{3}$/.test(built)) {
      property.property_structure_built_year = Number(built);
      property.build_status = 'Improved';
    }
    if (/^[1-9]\d*$/.test(row.UNITS.trim())) property.number_of_units = Number(row.UNITS);
    if (/^MODULAR\b/.test(row.RESSTYLE.trim())) property.structure_form = 'Modular';
  }
  // The roll names only the first land use and building of a parcel, so several buildings can hide another use.
  if (/^1?$/.test(row.IMPCOUNT.trim()) && /^(SINGLE FAMILY RESIDENTIAL)?$/.test(row.IMPSTATEDESCR.trim()) &&
      /^(SINGLE FAMILY RESIDENTIAL|VACANT RESIDENTIAL LOTS)$/.test(row.LANDCODEDESCR.trim()))
    property.property_usage_type = 'Residential';
  return property;
}

// Record that roll column `key` fed `entity.field` in the work ledger. Call it only for written fields:
// a mapped field missing from its output fails the transform.
const attribution = (map) => (key, entity, ...fields) => {
  for (const field of fields) map('roll', [key], { entity, field });
};

// Map the property and address fields parsed from the roll row.
function mapRollProperty(from, row, property, site) {
  from('PARCEL', 'property', 'parcel_identifier');
  if (property.property_legal_description_text) from('PARTIALLEGAL', 'property', 'property_legal_description_text');
  if (property.subdivision) from('PARTIALLEGAL', 'property', 'subdivision');
  if (property.zoning) from('ZONING', 'property', 'zoning');
  if (property.property_structure_built_year) from('YearBlt', 'property', 'property_structure_built_year', 'build_status');
  if (property.number_of_units) from('UNITS', 'property', 'number_of_units');
  if (property.structure_form) from('RESSTYLE', 'property', 'structure_form');
  if (property.property_usage_type) {
    from('LANDCODEDESCR', 'property', 'property_usage_type');
    if (row.IMPSTATEDESCR?.trim()) from('IMPSTATEDESCR', 'property', 'property_usage_type');
  }
  // The improvement code rollPropertyType reads, and the unit number of a Unit.
  if (row.IMPCOUNT.trim() === '1' && row.IMPSTATEDESCR?.trim()) from('IMPSTATEDESCR', 'property', 'property_type');
  if (property.property_type === 'Unit') from('LOCATION', 'property', 'property_type');
  from('LOCATION', 'normalized_address', ...['street_number', 'street_name', 'street_pre_directional_text',
    'street_post_directional_text', 'street_suffix_type', 'unit_identifier'].filter((field) => site[field]));
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, skip, map }) {
  const captures = input.captures.captures;
  const roll = captures.find((c) => c.name === 'roll');
  const request = roll?.request;
  const date = request?.url?.match(/^https:\/\/epc-assets\.elpasoco\.com\/wp-content\/uploads\/sites\/4\/Data\/EPC-Parcel-Data-(\d{8})\.zip$/)?.[1];
  if (captures.length !== 2 || request?.method !== 'GET' || !date ||
      roll.provenance?.member !== 'EPC Parcel Data.txt' || roll.provenance.source_id !== 'epc_roll')
    return reject('INVALID_ROLL_SOURCE');
  const row = parseJson(await readCapture('roll'));
  const id = row?.PARCEL;
  const fields = ['LastUpdate', 'LOCATION', 'PARTIALLEGAL', 'ZONING', 'LANDCODEDESCR',
    'IMPCOUNT', 'IMPSTATEDESCR', 'YearBlt', 'UNITS', 'RESSTYLE', 'Beds'];
  if (typeof id !== 'string' || !/^\d{10}$/.test(id) || input.parcel?.parcel_identifier !== id ||
      input.captures.request_identifier !== id || !fields.every((k) => typeof row[k] === 'string'))
    return reject('INVALID_ROLL_ROW');
  const stamp = row.LastUpdate.match(/^(\d\d?)\/(\d\d?)\/(\d{4})$/);
  if (!stamp || stamp[3] + stamp[1].padStart(2, '0') + stamp[2].padStart(2, '0') !== date)
    return reject('INCONSISTENT_ROLL_DATE');
  const site = situs(row);
  if (site.reason) return reject(site.reason);
  const property = parcelProperty(row);
  property.property_type = rollPropertyType(row, site);
  const capture = captures.find((c) => c.name === 'sales');
  if (capture?.request?.method !== 'GET') throw Error('Expected sales request');
  if (capture.request.url !== 'https://api.spatialest.com/v1/co/elpaso/sales-history/' + id)
    return reject('SALES_REQUEST_MISMATCH');
  const history = parseJson(await readCapture('sales'));
  if (!history || history.error || history.payload?.error) return reject('INVALID_SALES_TABLE');
  const { rows, reason } = sales(history.payload?.table, id);
  if (reason) return reject(reason);
  if (!rows.length) return skip('NO_QUALIFYING_SALE');
  const [sale] = rows;
  if (rows.filter((row) => row.key === sale.key).length !== 1)
    return reject('AMBIGUOUS_LATEST_SALE');
  const transfers = [];
  const seen = new Map();
  for (const row of rows) {
    // Dates without a reception number can legitimately recur. Only a
    // requested date must select one unique row.
    if (!row.key.startsWith('date-') && seen.has(row.key)) {
      if (JSON.stringify(seen.get(row.key)) !== JSON.stringify(row))
        return reject('CONFLICTING_SALE_RECORDS');
      continue;
    }
    seen.set(row.key, row);
    transfers.push(row);
  }
  const from = attribution(map);
  mapRollProperty(from, row, property, site);
  // Record which sales table cell fed `entity.field`.
  const cell = (sale, column, entity, field) =>
    map('sales', ['payload', 'table', 'body', sale.cells.at, 'row', sale.cells.columns[column]], { entity, field });
  await writeJson('source_http_request_sales', capture.request);
  await writeJson('source_http_request', request);
  await writeJson('property', property);
  // All rows share the table request and its file.
  await writeJson('file', {
    name: 'El Paso County sales of schedule ' + property.parcel_identifier,
    original_url: capture.request.url,
  });
  let index = 0;
  for (const row of transfers) {
    const entity = { ownership_transfer_date: row.date };
    const price = String(row.amount).trim();
    // A multi-parcel price is not the consideration for this parcel alone.
    if (/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(\.\d+)?$/.test(price) && !/multiple prop/i.test(row.type))
      entity.purchase_price_amount = Number(price.replace(/[$,]/g, ''));
    if (row.type === 'Arms-Length Sale') entity.sale_type = 'TypicallyMotivated';
    if (row.type === 'REO or Sale After Foreclosure') entity.sale_type = 'ReoPostForeclosureSale';
    const name = row === sale ? 'sales_history' : 'sales_history_' + ++index;
    cell(row, 0, name, 'ownership_transfer_date');
    if (entity.purchase_price_amount != null) cell(row, 1, name, 'purchase_price_amount');
    if (entity.sale_type) cell(row, 2, name, 'sale_type');
    await writeJson(name, entity);
    await writeRelationship({
      type: 'sales_history_has_source_http_request',
      name: 'rel_source_' + name,
      from: name,
      to: 'source_http_request_sales',
    });
    await writeRelationship({
      type: 'property_has_sales_history',
      name: 'rel_sale_' + name,
      from: 'property',
      to: name,
    });
    await writeRelationship({
      type: 'sales_history_has_file',
      name: 'rel_file_' + name,
      from: name,
      to: 'file',
    });
  }
  await writeRelationship({
    type: 'property_has_source_http_request',
    name: 'rel_property_source',
    from: 'property',
    to: 'source_http_request',
  });
  await writeRelationship({
    type: 'property_has_file',
    name: 'rel_file_property',
    from: 'property',
    to: 'file',
  });
  await writeRelationship({
    type: 'file_has_source_http_request',
    name: 'rel_source_file',
    from: 'file',
    to: 'source_http_request_sales',
  });
  await writeJson('normalized_address', site);
  const place = location(property.property_legal_description_text);
  for (const field of ['lot', 'block']) if (place[field]) from('PARTIALLEGAL', 'location', field);
  await writeJson('location', place);
  for (const [key, to] of [
    ['address', 'normalized_address'],
    ['location', 'location'],
  ]) {
    await writeRelationship({
      type: 'property_has_' + key,
      name: 'rel_' + key,
      from: 'property',
      to,
    });
    // A location without lot or block holds nothing from the roll: keep it, but do not cite the roll.
    if (to === 'normalized_address' || place.lot || place.block) await writeRelationship({
      type: to + '_has_source_http_request',
      name: 'rel_source_' + key,
      from: to,
      to: 'source_http_request',
    });
  }
}
