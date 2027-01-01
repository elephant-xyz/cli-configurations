function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function situs(card) {
  // The assessor's "adr" field can be a mailing address. Use the situs header only.
  const header = card.parcel.header.header_address;
  if (header != null && typeof header !== 'string' && !Array.isArray(header))
    return { reason: 'INVALID_SITUS_ADDRESS' };
  const addresses = Array.isArray(header)
    ? header
    : header?.trim().startsWith('[')
      ? parseJson(header)
      : [header || ''];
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
  const details = card.parcel.sections[0][0];
  if (!Array.isArray(details) || details.length !== 1 || details[0]?.id !== card.id || card.active !== true)
    return { reason: 'AMBIGUOUS_SCHEDULE' };
  const clean = (v) => v.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!Array.isArray(addresses) || addresses.length !== 1 || typeof addresses[0] !== 'string')
    return { reason: 'INVALID_SITUS_ADDRESS' };
  let street = clean(addresses[0]);
  const listed = details[0].address_list;
  if (listed != null) {
    const sites = Array.isArray(listed) ? listed : parseJson(listed);
    if (!Array.isArray(sites) || sites.length !== 1 || typeof sites[0] !== 'string' || clean(sites[0]) !== street)
      return { reason: 'CONFLICTING_SITUS_ADDRESS' };
  }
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
  const range = !unit && !/\bUNITS?\b|CONDO/i.test(details[0].legalText) && parts[0].match(/^([1-9]\d*)-([1-9]\d*)$/);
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
  // Only land without a unit, listed buildings or building value may have a clear street and no house number.
  const { 0: [, values], 2: buildings } = card.parcel.sections;
  if (
    !numbered &&
    (unit || values?.length !== 1 || values[0]?.id !== card.id || values[0].impmarket !== '$0' ||
      !Array.isArray(buildings) || !buildings.every((list) => Array.isArray(list) && !list.length) ||
      !(address.street_suffix_type || /^(?:(?:US|STATE|COUNTY) )?(?:HIGHWAY|HWY) \d+[A-Z]?$/.test(address.street_name)) ||
      !/^[A-Z0-9 ']+$/.test(address.street_name) ||
      /^(?:(?:US|STATE|COUNTY)$|(?:UNNAMED|PRIVATE|PUBLIC|[NS][EW]C|NOT)\b|(?:UNIT|APT|APARTMENT|SUITE|STE|BLDG|LOT|NO|TRACT|TR|PARCEL|BLOCK|BLK)(?![A-Z])|\d(?!\d*(?:ST|ND|RD|TH)\b)|(?:.* )?(?:SIDE|COR|CORNER|AND|OR|AKA|AT|TO|THRU|THROUGH|OFF?|NEAR)(?: |$))/.test(address.street_name))
  )
    return { reason: 'NO_HOUSE_NUMBER' };
  return address;
}

function location(card, legal) {
  const location = {
    lot: legal?.match(/^LOT\s+([\w-]+)\b/i)?.[1] ?? null,
    block: legal?.match(/\bBL(?:OC)?K\s+([\w-]+)\b/i)?.[1] ?? null,
    township: null,
    range: null,
    section: null,
  };
  // Use the assessor center only when both coordinates agree with the parcel
  // extent. An extent midpoint need not lie within a parcel.
  const points = Array.from((card.parcel.bounds || '').matchAll(/(-\d+\.\d+)\s+(\d+\.\d+)/g));
  if (points.length) {
    const extent = (i) => {
      const values = points.map((p) => Number(p[i]));
      return [Math.min(...values), Math.max(...values)];
    };
    const [west, east] = extent(1);
    const [south, north] = extent(2);
    const x = Number(card.ctx);
    const y = Number(card.cty);
    const inside = x >= west && x <= east && y >= south && y <= north;
    if (inside) {
      location.longitude = x;
      location.latitude = y;
    }
  }
  return location;
}

// Assessor use codes: a lone condo unit building, or industrial condominium land without buildings, with a unit
// number is a Unit; a lone manufactured home building is a ManufacturedHome.
function cardPropertyType(card, site) {
  const uses = card.parcel.sections[1]?.[0] ?? [];
  const buildings = card.parcel.sections[2]?.[0] ?? [];
  const use = buildings.length === 1 ? buildings[0].CountyUseDescription : null;
  const condoLand = !buildings.length && uses.length > 0 && uses.every((u) => u.CountyUseDescription === 'INDUSTRIAL CONDOMINIUMS');
  if (site.unit_identifier && (use === 'CONDO UNIT' || condoLand)) return 'Unit';
  if (use === 'MANUFACTURED HOME') return 'ManufacturedHome';
  return 'LandParcel';
}

function parcelProperty(card) {
  const {
    id,
    parcel: { sections },
  } = card;
  const details = sections[0][0][0];
  const legal = details.legalText?.trim() || null;
  const property = {
    parcel_identifier: id,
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
  if (details.zone?.trim()) property.zoning = details.zone.trim();
  const buildings = sections[2]?.[0] ?? [];
  if (!Array.isArray(buildings) || buildings.some((b) => b.id != null && b.id !== id)) return { reason: 'BUILDING_SCHEDULE_MISMATCH' };
  if (buildings.length === 1) {
    const { YearBlt, UnitCount, ResStyle } = buildings[0];
    if (Number.isInteger(YearBlt) && YearBlt >= 1000) {
      property.property_structure_built_year = YearBlt;
      property.build_status = 'Improved';
    }
    if (Number.isInteger(UnitCount) && UnitCount > 0) property.number_of_units = UnitCount;
    if (ResStyle === 'MODULAR') property.structure_form = 'Modular';
  }
  const uses = sections[1]?.[0] ?? [];
  if (!Array.isArray(uses) || uses.some((u) => u.id != null && u.id !== id)) return { reason: 'LAND_SCHEDULE_MISMATCH' };
  if (
    uses.length &&
    uses.every((u) =>
      /^(SINGLE FAMILY RESIDENTIAL|VACANT RESIDENTIAL LOTS)$/.test(u.CountyUseDescription),
    )
  )
    property.property_usage_type = 'Residential';
  return property;
}

// A simple exterior ring is lossless in geometry.polygon. Never flatten holes
// or join disjoint polygons into a fabricated boundary.
function boundary(wkt) {
  const ring = wkt?.match(/^MULTIPOLYGON\s*\(\s*\(\s*\(([^()]+)\)\s*\)\s*\)$/i);
  if (!ring) return null;
  const polygon = [];
  for (const point of ring[1].split(',')) {
    const pair = point.trim().split(/\s+/).map(Number);
    if (pair.length !== 2 || !pair.every(Number.isFinite)) return null;
    const [longitude, latitude] = pair;
    if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return null;
    polygon.push({ longitude, latitude });
  }
  const end = polygon[polygon.length - 1];
  if (
    polygon.length < 4 ||
    polygon[0].latitude !== end.latitude ||
    polygon[0].longitude !== end.longitude
  )
    return null;
  return { polygon };
}

function lotSize(uses) {
  // A single land use describes the parcel. Do not sum overlapping classifications.
  if (uses?.length !== 1 || uses[0].Category !== 'L') return null;
  const area = uses[0].DisplayArea?.trim().match(/^([\d,]+(?:\.\d+)?)\s*(SQFT|ACRES?)$/i);
  if (!area) return null;
  const value = Number(area[1].replace(/,/g, ''));
  if (!(value > 0)) return null;
  const sqft = area[2].toUpperCase() === 'SQFT' ? value : value * 43560;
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
    lot_size_acre: sqft / 43560,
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
  const stories = b.ResStyle?.match(/^(\d+(?:\.5)?) STORY$/i);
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
  // The card does not report garage finish, which layout requires.
  return layouts;
}

// Record which card values fed each written field in the work ledger. Call it only for written fields:
// a mapped field missing from its output fails the transform.
function cardAttribution(map, card) {
  const { sections } = card.parcel;
  const section = (n, ...rest) => ['parcel', 'sections', Array.isArray(sections) ? n : String(n), ...rest];
  const from = (path, entity, ...fields) => {
    for (const field of fields) map('card', path, { entity, field });
  };
  return { from, section };
}

// Map the property and address fields parsed from the card.
function mapCardProperty({ from, section }, card, property, site) {
  const details = (key) => section(0, 0, 0, key);
  const building = (key) => section(2, 0, 0, key);
  from(['id'], 'property', 'parcel_identifier');
  if (property.property_legal_description_text) from(details('legalText'), 'property', 'property_legal_description_text');
  if (property.subdivision) from(details('legalText'), 'property', 'subdivision');
  if (property.zoning) from(details('zone'), 'property', 'zoning');
  if (property.property_structure_built_year) from(building('YearBlt'), 'property', 'property_structure_built_year', 'build_status');
  if (property.number_of_units) from(building('UnitCount'), 'property', 'number_of_units');
  if (property.structure_form) from(building('ResStyle'), 'property', 'structure_form');
  if (property.property_usage_type)
    for (const index of card.parcel.sections[1][0].keys()) from(section(1, 0, index, 'CountyUseDescription'), 'property', 'property_usage_type');
  // The use codes cardPropertyType reads, and the unit number of a Unit.
  const buildings = card.parcel.sections[2]?.[0] ?? [];
  const named = (u) => typeof u.CountyUseDescription === 'string' && u.CountyUseDescription.trim();
  if (buildings.length === 1 && named(buildings[0])) from(building('CountyUseDescription'), 'property', 'property_type');
  if (!buildings.length)
    for (const [index, use] of (card.parcel.sections[1]?.[0] ?? []).entries())
      if (named(use)) from(section(1, 0, index, 'CountyUseDescription'), 'property', 'property_type');
  if (property.property_type === 'Unit') from(['parcel', 'header', 'header_address'], 'property', 'property_type');
  const street = ['street_number', 'street_name', 'street_pre_directional_text', 'street_post_directional_text',
    'street_suffix_type', 'unit_identifier'].filter((field) => site[field]);
  from(['parcel', 'header', 'header_address'], 'normalized_address', ...street);
}

// Map the location parsed from the legal text and the card center. Return whether it holds any value.
function mapCardLocation({ from, section }, place) {
  if (place.lot) from(section(0, 0, 0, 'legalText'), 'location', 'lot');
  if (place.block) from(section(0, 0, 0, 'legalText'), 'location', 'block');
  if (place.latitude != null) {
    from(['cty'], 'location', 'latitude');
    from(['ctx'], 'location', 'longitude');
  }
  return Boolean(place.lot || place.block || place.latitude != null);
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const captures = input.captures.captures;
  const request = captures.find((c) => c.name === 'card')?.request;
  if (captures.length !== 1 || request?.method !== 'GET')
    throw Error('Expected assessor card request');
  const card = parseJson(await readCapture('card'));
  const id = card?.id;
  if (
    typeof id !== 'string' || !/^\d{10}$/.test(id) ||
    card.parcel?.header?.par !== id || !Array.isArray(card.parcel.sections?.[0]) ||
    request.url !== 'https://property.spatialest.com/co/elpaso/api/v1/recordcard/' + id ||
    (input.captures.request_identifier != null && input.captures.request_identifier !== id) ||
    (input.parcel && input.parcel.parcel_identifier !== id)
  )
    return reject('INVALID_ASSESSOR_CARD');
  if (card.active !== true) return reject('INACTIVE_PARCEL');
  const site = situs(card);
  if (site.reason) return reject(site.reason);
  const property = parcelProperty(card);
  if (property.reason) return reject(property.reason);
  property.property_type = cardPropertyType(card, site);
  const sections = card.parcel.sections;
  const mapping = cardAttribution(map, card);
  const { from, section } = mapping;
  mapCardProperty(mapping, card, property, site);
  from(['id'], 'parcel', 'parcel_identifier');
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
  const geometry = boundary(card.parcel.bounds);
  if (geometry) {
    from(['parcel', 'bounds'], 'geometry', 'polygon');
    await attach('geometry', 'geometry', geometry, 'parcel');
  }
  const lot = lotSize(sections[1]?.[0]);
  if (lot) {
    from(section(1, 0, 0, 'DisplayArea'), 'lot', 'lot_type', 'lot_area_sqft', 'lot_size_acre');
    await attach('lot', 'lot', lot);
  }
  const buildings = sections[2]?.[0] ?? [];
  if (buildings.length === 1 && buildings[0].CountyUseDescription === 'SINGLE FAMILY RESIDENTIAL') {
    const structure = structureFor(buildings[0]);
    const basement = (...keys) => (entity, ...fields) => keys.forEach((key) => from(section(2, 0, 0, key), entity, ...fields));
    if (structure.finished_basement_area != null) basement('FinishedBSMT')('structure', 'finished_basement_area');
    if (structure.unfinished_basement_area != null) basement('TotalBSMT', 'FinishedBSMT')('structure', 'unfinished_basement_area');
    if (structure.number_of_stories != null) basement('ResStyle')('structure', 'number_of_stories');
    // A structure without basement or story values holds nothing from the card: keep it, but do not cite the card.
    const held = ['finished_basement_area', 'unfinished_basement_area', 'number_of_stories'].some((f) => structure[f] != null);
    await attach('structure', 'structure', structure, 'property', held);
    const layouts = spaces(buildings[0], structure);
    for (const [index, layout] of layouts.entries()) {
      const name = 'layout_' + (index + 1);
      basement('TotalBSMT')(name, 'space_type', 'size_square_feet', 'is_exterior');
      basement('TotalBSMT', 'FinishedBSMT')(name, 'is_finished');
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
  const place = location(card, property.property_legal_description_text);
  // A location without lot, block or center holds nothing from the card: keep it, but do not cite the card.
  const located = mapCardLocation(mapping, place);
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
    if (to === 'normalized_address' || located) await writeRelationship({
      type: to + '_has_source_http_request',
      name: 'rel_source_' + key,
      from: to,
      to: 'source_http_request',
    });
  }
}
