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
  if (plat) property.subdivision = plat[1];
  if (row.ZONING.trim()) property.zoning = row.ZONING.trim();
  if (row.IMPCOUNT.trim() === '1') {
    if (/^[1-9]\d{3}$/.test(row.YearBlt.trim())) {
      property.property_structure_built_year = Number(row.YearBlt);
      property.build_status = 'Improved';
    }
    if (/^[1-9]\d*$/.test(row.UNITS.trim())) property.number_of_units = Number(row.UNITS);
    if (row.RESSTYLE.trim() === 'MODULAR') property.structure_form = 'Modular';
  }
  if (/^(SINGLE FAMILY RESIDENTIAL|VACANT RESIDENTIAL LOTS)$/.test(row.LANDCODEDESCR.trim()))
    property.property_usage_type = 'Residential';
  return property;
}

function lotSize(acreage) {
  const text = acreage.trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text) || !(Number(text) > 0)) return null;
  const sqft = Number(text) * 43560;
  return {
    lot_type: sqft > 10890 ? 'GreaterThanOneQuarterAcre' : 'LessThanOrEqualToOneQuarterAcre',
    lot_length_feet: null,
    lot_width_feet: null,
    landscaping_features: null,
    view: null,
    fencing_type: null,
    fence_height: null,
    fence_length: null,
    driveway_material: null,
    driveway_condition: null,
    lot_condition_issues: null,
    lot_area_sqft: Math.round(sqft),
    lot_size_acre: Number(text),
  };
}

function area(value) {
  const text = String(value ?? '').trim();
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) ? Number(text.replace(/,/g, '')) : null;
}

function structureFor(b) {
  const structure = {
    architectural_style_type: null,
    attachment_type: null,
    exterior_wall_material_primary: null,
    exterior_wall_material_secondary: null,
    exterior_wall_condition: null,
    exterior_wall_insulation_type: null,
    flooring_material_primary: null,
    flooring_material_secondary: null,
    subfloor_material: null,
    flooring_condition: null,
    interior_wall_structure_material: null,
    interior_wall_surface_material_primary: null,
    interior_wall_surface_material_secondary: null,
    interior_wall_finish_primary: null,
    interior_wall_finish_secondary: null,
    interior_wall_condition: null,
    roof_covering_material: null,
    roof_underlayment_type: null,
    roof_structure_material: null,
    roof_design_type: null,
    roof_condition: null,
    roof_age_years: null,
    gutters_material: null,
    gutters_condition: null,
    roof_material_type: null,
    foundation_type: null,
    foundation_material: null,
    foundation_waterproofing: null,
    foundation_condition: null,
    ceiling_structure_material: null,
    ceiling_surface_material: null,
    ceiling_insulation_type: null,
    ceiling_height_average: null,
    ceiling_condition: null,
    exterior_door_material: null,
    interior_door_material: null,
    window_frame_material: null,
    window_glazing_type: null,
    window_operation_type: null,
    window_screen_material: null,
    primary_framing_material: null,
    secondary_framing_material: null,
    structural_damage_indicators: null,
  };
  const total = area(b.TotalBSMT);
  const finished = area(b.FinishedBSMT);
  if (finished !== null && (total === null || finished <= total)) {
    structure.finished_basement_area = finished;
    if (total !== null) structure.unfinished_basement_area = total - finished;
  }
  // Above-grade floor area does not establish the finished area.
  // A bi-level's lower story may be below grade.
  const stories = b.RESSTYLE.trim().match(/^(\d+(?:\.5)?) STORY$/i);
  if (stories) structure.number_of_stories = Number(stories[1]);
  return structure;
}

function spaces(b, structure) {
  const layouts = [];
  function add(type, index, size, finished) {
    layouts.push({
      flooring_material_type: null,
      has_windows: null,
      window_design_type: null,
      window_material_type: null,
      window_treatment_type: null,
      furnished: null,
      paint_condition: null,
      flooring_wear: null,
      clutter_level: null,
      visible_damage: null,
      countertop_material: null,
      cabinet_style: null,
      fixture_finish_quality: null,
      design_style: null,
      natural_light_quality: null,
      decor_elements: null,
      pool_type: null,
      pool_equipment: null,
      spa_type: null,
      safety_features: null,
      view_type: null,
      lighting_features: null,
      condition_issues: null,
      pool_condition: null,
      pool_surface_type: null,
      pool_water_quality: null,
      space_type: type,
      space_type_index: String(index),
      size_square_feet: size,
      is_exterior: false,
      is_finished: finished,
    });
  }
  // Room counts cannot supply the finish flag required by layout.
  // Only a wholly finished or wholly unfinished basement has a known flag.
  const basement = area(b.TotalBSMT);
  if (basement > 0 && [0, basement].includes(structure.finished_basement_area))
    add('Basement', 1, basement, basement === structure.finished_basement_area);
  // The roll does not report garage finish, which layout requires.
  return layouts;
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

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const captures = input.captures.captures;
  const roll = captures.find((c) => c.name === 'roll');
  const request = roll?.request;
  const date = request?.url?.match(/^https:\/\/epc-assets\.elpasoco\.com\/wp-content\/uploads\/sites\/4\/Data\/EPC-Parcel-Data-(\d{8})\.zip$/)?.[1];
  if (captures.length !== 1 || request?.method !== 'GET' || !date ||
      roll.provenance?.member !== 'EPC Parcel Data.txt' || roll.provenance.source_id !== 'epc_roll')
    return reject('INVALID_ROLL_SOURCE');
  const row = parseJson(await readCapture('roll'));
  const id = row?.PARCEL;
  const fields = ['LastUpdate', 'LOCATION', 'PARTIALLEGAL', 'ZONING', 'LANDCODEDESCR', 'Acreage',
    'IMPCOUNT', 'IMPLOCALDESCR', 'YearBlt', 'UNITS', 'RESSTYLE', 'TotalBSMT', 'FinishedBSMT',
    'MARKETVALUE', 'ASSESSEDVALUE_NONSCHOOL'];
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
  const from = attribution(map);
  mapRollProperty(from, row, property, site);
  from('PARCEL', 'parcel', 'parcel_identifier');
  await writeJson('source_http_request', request);
  await writeJson('property', property);
  await writeJson('parcel', { parcel_identifier: id });
  await writeRelationship({
    type: 'property_has_parcel',
    name: 'rel_parcel',
    from: 'property',
    to: 'parcel',
  });
  for (const from of ['parcel', 'property']) {
    await writeRelationship({
      type: from + '_has_source_http_request',
      name: 'rel_source_' + from,
      from,
      to: 'source_http_request',
    });
  }
  async function attach(type, name, data, from = 'property', cite = true) {
    await writeJson(name, data);
    await writeRelationship({
      type: from + '_has_' + type,
      name: 'rel_' + name,
      from,
      to: name,
    });
    if (cite) await writeRelationship({
      type: type + '_has_source_http_request',
      name: 'rel_source_' + name,
      from: name,
      to: 'source_http_request',
    });
  }
  const lot = lotSize(row.Acreage);
  if (lot) {
    from('Acreage', 'lot', 'lot_type', 'lot_area_sqft', 'lot_size_acre');
    await attach('lot', 'lot', lot);
  }
  if (row.IMPCOUNT.trim() === '1' && row.IMPLOCALDESCR.trim() === 'SINGLE FAMILY RESIDENTIAL') {
    const structure = structureFor(row);
    if (structure.finished_basement_area != null) from('FinishedBSMT', 'structure', 'finished_basement_area');
    if (structure.unfinished_basement_area != null)
      for (const key of ['TotalBSMT', 'FinishedBSMT']) from(key, 'structure', 'unfinished_basement_area');
    if (structure.number_of_stories != null) from('RESSTYLE', 'structure', 'number_of_stories');
    // A structure without basement or story values holds nothing from the roll: keep it, but do not cite the roll.
    const held = ['finished_basement_area', 'unfinished_basement_area', 'number_of_stories'].some((f) => structure[f] != null);
    await attach('structure', 'structure', structure, 'property', held);
    const layouts = spaces(row, structure);
    for (const [index, layout] of layouts.entries()) {
      const name = 'layout_' + (index + 1);
      from('TotalBSMT', name, 'space_type', 'size_square_feet', 'is_finished', 'is_exterior');
      from('FinishedBSMT', name, 'is_finished');
      await attach('layout', name, layout);
      await writeRelationship({
        type: 'layout_has_structure',
        name: 'rel_' + name + '_structure',
        from: name,
        to: 'structure',
      });
    }
  }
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
