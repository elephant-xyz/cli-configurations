const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
function addressOf(situs, city) {
  const suffixes =
    'Blvd Pike Vw Cv Hwy Est Ave Rdg Cir Trl Way Aly Pkwy Cmn Dr Pt Hts Rd Ter Bnd Cres St Ln Park Gdns Gln Pl Path Vis Run Xing Pass Mnr Sq Ct Loop Grv Hbr Spur'.split(
      ' ',
    );

  const placeholder =
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|NONE|NULL|TBD|PENDING|UNNAMED|VACANT|NO ADDRESS|NOT ASSIGNED|NO SITUS|NO LOCATION|UNINCORPORATED|N A|NA|UNIT|APT|SUITE|STE|LOT|SPACE|BOX)\b/;
  const [line, unit = null] = clean(situs).split(/ UNIT (?=[A-Z0-9]+(?:-[A-Z0-9]+)*$)/);
  const parts = line.split(' ');
  let number = parts.shift();
  if (parts[0] === '1/2') number += ' ' + parts.shift();
  const dir = /^(?:N|E|W|S|NE|NW|SE|SW)$/.test(parts[0]) ? parts.shift() : null;
  const words = { STREET: 'ST', AVENUE: 'AVE', AV: 'AVE' };
  const suffixFor = (code) => suffixes.find((s) => s.toUpperCase() === (words[code] ?? code));
  const town = clean(city);

  // A numbered road has no type: COUNTY ROAD 18 1/2, COUNTY ROAD 18.5, HIGHWAY 52.
  const route = /^(?:COUNTY ROAD|HIGHWAY) (\d+(?:\.\d+)?[A-Z]?(?: [13]\/[24])?)$/.exec(
    parts.join(' '),
  )?.[1];
  const post =
    !route && /^[NEWS]$/.test(parts.at(-1)) && suffixFor(parts.at(-2)) ? parts.pop() : null;
  // Some streets have no type: SAMPLE BAY, STREET B. A type inside the name, or only a
  // number (7TH may be a street or an avenue), leaves the street unclear.
  const lettered = /^(?:STREET|BOULEVARD) [A-Z]$/.test(parts.join(' '));
  const other =
    /^(?:ROAD|HIGHWAY|DRIVE|LANE|COURT|BOULEVARD|CIRCLE|PLACE|TRAIL|PARKWAY|CR|WY|STT|DT|BLDG|REAR)$/;
  const typed = (w) => suffixFor(w) || other.test(w);
  const untyped = lettered || (!parts.some(typed) && /^[A-Z]{2}/.test(parts[0]));
  const suffix = route || untyped ? null : suffixFor(parts.pop());
  const name = parts.join(' ');
  if (
    !/^[1-9]\d*(?:-[A-Z]|[A-DF-MO-RT-VX-Z]| 1\/2)?$/.test(number) ||
    (!route && ((!suffix && !untyped) || !/^[A-Z0-9][A-Z0-9' -]*$/.test(name))) ||
    // The shared format takes a lone N, E, S or W for a direction: E ST, STREET E.
    /\b[NEWS]$/.test(name) ||
    (town && !/^[A-Z][A-Z' -]+$/.test(town)) ||
    placeholder.test(name) ||
    placeholder.test(town) ||
    /^(?:0+|UNKNOWN|TBD|NONE|NA)$/.test(unit ?? '') ||
    /^(?:N|E|W|S|NE|NW|SE|SW)\b/.test(town)
  )
    throw Error('Missing or ambiguous property situs');
  return {
    country_code: 'US',
    state_code: 'CO',
    county_name: 'Weld',
    // The county prints WELD for land outside any town.
    city_name: town === 'WELD' ? null : town || null,
    street_number: number,
    street_pre_directional_text: dir || null,
    street_name: name,
    street_suffix_type: suffix,
    street_post_directional_text: post,
    unit_identifier: unit,
    route_number: route ?? null,
    postal_code: null,
    plus_four_postal_code: null,
  };
}
// Some parcels with a building have their address only in the account table.
const accountOnly = (p) =>
  !['STREETNO', 'STREETDIR', 'STREETNAME', 'STREETSUF', 'STREETALP', 'SITUS'].some((k) =>
    clean(p[k]),
  );
// The parcel table prints CR 44 and 100 SAMPLE ST B, the account table COUNTY ROAD 44 and
// 100 SAMPLE ST UNIT B. Both must name the same place; the account of land without a building may be blank.
function situsOf(p, a) {
  const street = clean([p.STREETNO, p.STREETDIR, p.STREETNAME, p.STREETSUF].join(' '));
  const town = clean(p.LOCCITY);
  const unit = clean(p.STREETALP);
  const post = ['', 'N', 'E', 'W', 'S'].find(
    (d) => clean(p.SITUS) === clean([street, d, unit, town].join(' ')),
  );
  const line = clean([street, post, unit && 'UNIT ' + unit].join(' '))
    .replace(/ CR (?=\d)/, ' COUNTY ROAD ')
    .replace(/ HWY (?=\d)/, ' HIGHWAY ');
  const account = [a.PROPERTYADDRESS, a.PROPERTYCITY].map(clean);
  const extra = /[A-Z1-9]/.test(clean(p.MHSPACE)) || clean(p.AddressPre);
  if (accountOnly(p) && !extra && (!town || town === account[1])) return addressOf(...account);
  if (
    !clean(p.STREETNO) ||
    !clean(p.STREETNAME) ||
    post === undefined ||
    extra ||
    ((account.join('') || a.IMPCOUNT !== 0) && (account[0] !== line || account[1] !== town))
  )
    throw Error('Missing or ambiguous situs');
  return addressOf(line, town);
}
export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures;
  const expected = ['parcel', 'account', 'owners', 'inventory'];
  if (
    captures.length !== expected.length ||
    expected.some((name) => !captures.some((c) => c.name === name && c.request?.method === 'GET'))
  )
    throw Error('Unexpected or missing captures');
  const requests = {};
  let serial = 0;
  for (const capture of captures) {
    const key = 'source_http_request_' + ++serial;
    requests[capture.name] = key;
    await writeJson(key, capture.request);
  }
  async function link(type, from, to) {
    await writeRelationship({ type, from, to, name: 'rel_' + ++serial });
  }
  async function add(type, name, data, ...sources) {
    await writeJson(name, data);
    for (const key of sources) await link(type + '_has_source_http_request', name, requests[key]);
  }
  async function layer(name, path, field) {
    const req = captures.find((c) => c.name === name)?.request;
    const data = JSON.parse(await readCapture(name));
    const rows = data.features?.map((f) => f.attributes);
    if (
      !rows ||
      (!rows.length && name !== 'inventory') ||
      req?.method !== 'GET' ||
      req.multiValueQueryString?.outFields?.join() !== '*' ||
      data.error ||
      data.exceededTransferLimit ||
      req?.url !==
        'https://services.arcgis.com/ewjSqmSyHJnkfBLL/ArcGIS/rest/services/' + path + '/query' ||
      req.multiValueQueryString?.where?.length !== 1 ||
      rows.some((r) => req.multiValueQueryString.where[0] !== field + "='" + r[field] + "'")
    )
      throw Error('Invalid or incomplete ' + name + ' selection');
    if (name === 'parcel') {
      if (
        data.spatialReference?.wkid !== 4326 ||
        req.multiValueQueryString?.outSR?.join() !== '4326'
      )
        throw Error('Missing WGS84 coordinates');
      return data.features.map((f) => ({ ...f.attributes, geometry: f.geometry }));
    }
    return rows;
  }
  // Record which row attribute fed each written field. Map only written fields: a missing one fails the transform.
  function trace(capture, rows, row, key, entity, fields, cls) {
    const selector = ['features', rows.indexOf(row), ...(Array.isArray(key) ? key : ['attributes', key])];
    for (const field of [].concat(fields))
      map(capture, selector, { entity, field, ...(cls && { class: cls }) });
  }
  const parcels = await layer('parcel', 'Parcels_open_data/FeatureServer/0', 'PARCEL');
  const [p] = parcels,
    id = p.PARCEL;
  // A mobile home on the parcel has an account of its own (M...).
  const points = await layer('account', 'Account_Point_open_data/FeatureServer/0', 'PARCELNO');
  const accounts = points.filter((a) => !/^M\d+$/.test(a.ACCOUNTNO));
  const [a] = accounts;
  // The tables write no block as NONE or blank, and lot 5 as 5 or 05.
  const plain = (s) => clean(s).replace(/^(?:NONE$|0+(?=\d))/, '');
  if (
    parcels.length !== 1 ||
    accounts.length !== 1 ||
    typeof id !== 'string' ||
    !/^(?!0{12})\d{12}$/.test(id) ||
    [input.parcel?.parcel_identifier, input.captures.request_identifier, input.parcel_id].some(
      (x) => x != null && x !== id,
    ) ||
    a.PARCELNO !== id ||
    a.ACCOUNTNO !== p.ACCOUNTNO ||
    plain(a.LOT) !== plain(p.LOT) ||
    plain(a.BLOCK) !== plain(p.BLOCK)
  )
    throw Error('Parcel, account or situs mismatch');

  const address = situsOf(p, a);
  if (
    !/^R\d+$/.test(p.ACCOUNTNO) ||
    plain(a.SUBDIVISIONNAME) !== plain(p.SUBNAME) ||
    ['TOWNSHIP', 'RANGE', 'SECTION'].some((k) => Number(a[k]) !== Number(p[k]))
  )
    throw Error('Conflicting parcel description');
  const fromParcel = (key, entity, fields) => trace('parcel', parcels, p, key, entity, fields);
  const fromAccount = (key, entity, fields) => trace('account', points, a, key, entity, fields);
  // Map each situs field to the parcel address attributes sharing its words, else to the printed situs.
  const situsKeys = {
    street_number: ['STREETNO'],
    street_pre_directional_text: ['STREETDIR', 'STREETNAME'],
    street_name: ['STREETNAME', 'STREETDIR', 'STREETSUF'],
    street_suffix_type: ['STREETSUF', 'STREETNAME'],
    route_number: ['STREETNAME'],
    street_post_directional_text: [],
    unit_identifier: ['STREETALP'],
    city_name: ['LOCCITY'],
  };
  for (const [field, keys] of Object.entries(situsKeys)) {
    if (address[field] == null) continue;
    if (accountOnly(p)) {
      const key = field === 'city_name' ? 'PROPERTYCITY' : 'PROPERTYADDRESS';
      fromAccount(key, 'normalized_address', field);
      continue;
    }
    const words = clean(address[field]).split(' ');
    const fed = keys.filter((k) => clean(p[k]) && clean(p[k]).split(' ').some((w) => words.includes(w)));
    for (const key of fed.length ? fed : ['SITUS']) fromParcel(key, 'normalized_address', field);
  }
  const printed = accountOnly(p) ? ['account'] : ['parcel', 'account'];
  // The roll prints the address without the word UNIT, as the parcel table does.
  if (accountOnly(p))
    p.SITUS = [a.PROPERTYADDRESS.replace(/ UNIT (?=\S+\s*$)/, ' '), a.PROPERTYCITY].join(' ');
  await add('normalized_address', 'normalized_address', address, ...printed);
  // The account gives one set of building facts. Publish the year only if the inventory lists the
  // same single building, sheds aside, and the rest only if that building is a home. A garage, a
  // paved lot (Parking Lot *Code) or a mobile home next to it does not tell the age of the property.
  const inventory = await layer('inventory', 'Imps_CurrentInvntry/FeatureServer/14', 'ACCOUNTNO');
  const request = captures.find((c) => c.name === 'inventory').request;
  if (request.multiValueQueryString.where[0] !== "ACCOUNTNO='" + p.ACCOUNTNO + "'")
    throw Error('Inventory of another account');
  const main = inventory.filter((r) => r.PROPTYPE !== 'Out Building');
  const [b] = main;
  const building =
    points.length === 1 &&
    main.length === 1 &&
    !/\*CODE$|Detached Garage/i.test(b.OCCUPANCY) &&
    inventory.length === a.IMPCOUNT &&
    inventory.every((r) => r.MULTIBLTASFLAG === 'NO') &&
    Number(b.YRBLT) === a.BLTASYEARBUILT;
  const dwelling =
    building &&
    b.SF === a.GLA &&
    b.BEDROOMS === a.BEDROOMCOUNT &&
    b.BATHS === a.BATHCOUNT &&
    b.EXTERIOR === a.IMPEXTERIOR &&
    b.OCCUPANCY === a.OCCCODEDESCRIPTION1 &&
    b.BLTASDESC === a.BLTASDESCRIPTION &&
    ['Single Family Residential', 'Townhouse'].includes(b.OCCUPANCY) &&
    ['Residential', 'Townhouse', 'Manufactured Hm'].includes(a.PROPERTYTYPE) &&
    Number.isInteger(a.BEDROOMCOUNT) &&
    a.BEDROOMCOUNT >= 0 &&
    Number.isInteger(a.BLTASYEARBUILT) &&
    a.BLTASYEARBUILT >= 1000 &&
    Number.isInteger(a.GLA) &&
    a.GLA > 0;
  const property = {
    parcel_identifier: id,
    property_legal_description_text: clean(p.LEGAL) || null,
    property_type: 'LandParcel',
  };
  if (clean(p.SUBNAME)) property.subdivision = clean(p.SUBNAME);
  if (a.AcctType === 'Residential') property.property_usage_type = 'Residential';
  if (building && a.BLTASYEARBUILT > 0) {
    property.property_structure_built_year = a.BLTASYEARBUILT;
    property.build_status = 'Improved';
  }
  fromParcel('PARCEL', 'property', 'parcel_identifier');
  if (property.property_legal_description_text)
    fromParcel('LEGAL', 'property', 'property_legal_description_text');
  if (property.subdivision) fromParcel('SUBNAME', 'property', 'subdivision');
  if (property.property_usage_type) fromAccount('AcctType', 'property', 'property_usage_type');
  if (property.property_structure_built_year)
    fromAccount('BLTASYEARBUILT', 'property', ['property_structure_built_year', 'build_status']);
  await add('property', 'property', property, 'parcel', 'account');
  const value = (v) => (clean(v) && clean(v) !== 'NONE' ? clean(v) : null);
  const location = {
    lot: value(p.LOT),
    block: value(p.BLOCK),
    township: value(p.TOWNSHIP),
    range: value(p.RANGE),
    section: value(p.SECTION),
    latitude: p.latitude,
    longitude: p.longitude,
  };
  const locationKeys = {
    lot: 'LOT',
    block: 'BLOCK',
    township: 'TOWNSHIP',
    range: 'RANGE',
    section: 'SECTION',
    latitude: 'latitude',
    longitude: 'longitude',
  };
  const located = Object.keys(locationKeys).filter((field) => location[field] != null);
  for (const field of located) fromParcel(locationKeys[field], 'location', field);
  // A location with no source value cites no request; keep the numbering of later relationships.
  if (located.length) await add('location', 'location', location, 'parcel');
  else {
    await writeJson('location', location);
    serial++;
  }
  await link('property_has_address', 'property', 'normalized_address');
  await link('property_has_location', 'property', 'location');
  if (!dwelling) await link('property_has_source_http_request', 'property', requests.inventory);
  if (dwelling) {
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
    structure.number_of_buildings = a.IMPCOUNT;
    if (/^Ranch\b/i.test(a.BLTASDESCRIPTION)) structure.architectural_style_type = 'Ranch';
    if (b.ROOFCOVER === 'Composition Shingle') structure.roof_material_type = 'Composition';
    if (b.INTERIOR === 'Drywall') structure.interior_wall_surface_material_primary = 'Drywall';
    // Many homes described as two-story or split-level are listed with 1 story.
    const taller = /\b(?:2|Two|1 1\/2) Story|\b(?:Split|Bi|Tri)[ -]Level/i.test(b.BLTASDESC);
    if (b.STORIES > 0 && !(b.STORIES === 1 && taller)) {
      structure.number_of_stories = b.STORIES;
      if (structure.number_of_stories === 1) structure.finished_base_area = a.GLA;
    }
    if (Number.isInteger(a.BasementSF) && Number.isInteger(a.BasementFinRes)) {
      if (a.BasementFinRes < 0 || a.BasementFinRes > a.BasementSF)
        throw Error('Invalid basement areas');
      structure.finished_basement_area = a.BasementFinRes;
      structure.unfinished_basement_area = a.BasementSF - a.BasementFinRes;
    }
    const fromInventory = (key, fields) => trace('inventory', inventory, b, key, 'structure', fields);
    fromAccount('IMPCOUNT', 'structure', 'number_of_buildings');
    if (structure.architectural_style_type)
      fromAccount('BLTASDESCRIPTION', 'structure', 'architectural_style_type');
    if (structure.roof_material_type) fromInventory('ROOFCOVER', 'roof_material_type');
    if (structure.interior_wall_surface_material_primary)
      fromInventory('INTERIOR', 'interior_wall_surface_material_primary');
    if (structure.number_of_stories) fromInventory('STORIES', 'number_of_stories');
    if (structure.finished_base_area != null) fromAccount('GLA', 'structure', 'finished_base_area');
    if (structure.finished_basement_area != null) {
      fromAccount('BasementFinRes', 'structure', ['finished_basement_area', 'unfinished_basement_area']);
      fromAccount('BasementSF', 'structure', 'unfinished_basement_area');
    }
    await add('structure', 'structure', structure, 'account', 'inventory');
  }
  function layout(type, index, area, finished) {
    const space = {
      space_type: null,
      space_type_index: null,
      flooring_material_type: null,
      size_square_feet: null,
      has_windows: null,
      window_design_type: null,
      window_material_type: null,
      window_treatment_type: null,
      is_finished: null,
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
      is_exterior: null,
      pool_condition: null,
      pool_surface_type: null,
      pool_water_quality: null,
    };
    Object.assign(space, {
      space_type: type,
      space_type_index: String(index),
      size_square_feet: area,
      is_finished: finished,
      is_exterior: false,
    });
    return space;
  }
  if (dwelling) {
    const space = layout('Building', 1, null, true);
    if (Number.isInteger(b.BLDGID) && b.BLDGID > 0) space.building_number = b.BLDGID;
    space.built_year = a.BLTASYEARBUILT;
    space.livable_area_sq_ft = a.GLA;
    if (space.building_number) trace('inventory', inventory, b, 'BLDGID', 'layout', 'building_number');
    fromAccount('BLTASYEARBUILT', 'layout', 'built_year');
    fromAccount('GLA', 'layout', 'livable_area_sq_ft');
    await add('layout', 'layout', space, 'account', 'inventory');
    if (['Forced Air', 'Central Air to Air'].includes(b.HEATTYPE)) {
      const utility = {
        cooling_system_type: null,
        heating_system_type: null,
        public_utility_type: null,
        sewer_type: null,
        water_source_type: null,
        plumbing_system_type: null,
        plumbing_system_type_other_description: null,
        electrical_panel_capacity: null,
        electrical_wiring_type: null,
        hvac_condensing_unit_present: null,
        electrical_wiring_type_other_description: null,
        solar_panel_type: null,
        solar_panel_type_other_description: null,
        smart_home_features: null,
        smart_home_features_other_description: null,
        hvac_unit_condition: null,
        hvac_unit_issues: null,
      };
      // HEATTYPE does not specify the fuel or a separate cooling system.
      utility.heating_system_type = 'Central';
      trace('inventory', inventory, b, 'HEATTYPE', 'utility', 'heating_system_type');
      await add('utility', 'utility', utility, 'inventory');
      await link('layout_has_utility', 'layout', 'utility');
      await link('property_has_utility', 'property', 'utility');
    }
  }
  fromParcel('PARCEL', 'parcel', 'parcel_identifier');
  await add('parcel', 'parcel', { parcel_identifier: id }, 'parcel');

  const rings = p.geometry?.rings;
  if (rings?.length === 1) {
    const polygon = rings[0].map(([longitude, latitude]) => ({ latitude, longitude }));
    if (polygon.length < 4 || JSON.stringify(polygon[0]) !== JSON.stringify(polygon.at(-1)))
      throw Error('Open parcel boundary');
    fromParcel(['geometry', 'rings', 0], 'geometry', 'polygon');
    if (p.latitude != null) fromParcel('latitude', 'geometry', 'latitude');
    if (p.longitude != null) fromParcel('longitude', 'geometry', 'longitude');
    await add(
      'geometry',
      'geometry',
      { polygon, latitude: p.latitude, longitude: p.longitude },
      'parcel',
    );
    await link('parcel_has_geometry', 'parcel', 'geometry');
  }
  // The parcel publishes a single latest sale. No sales-history lookup.
  if (Number.isFinite(p.SALEDT) && p.SALEDT > Date.UTC(1900, 0, 1)) {
    const sale = { ownership_transfer_date: new Date(p.SALEDT).toISOString().slice(0, 10) };
    if (Number.isFinite(p.SALEP) && p.SALEP > 0) sale.purchase_price_amount = p.SALEP;
    fromParcel('SALEDT', 'sales_history', 'ownership_transfer_date');
    if (sale.purchase_price_amount) fromParcel('SALEP', 'sales_history', 'purchase_price_amount');
    await add('sales_history', 'sales_history', sale, 'parcel');
    await link('property_has_sales_history', 'property', 'sales_history');
    if (/^\d+$/.test(clean(p.RECEPTION_))) {
      const deed = { instrument_number: clean(p.RECEPTION_) };
      const kind = { WD: 'Warranty Deed', SWD: 'Special Warranty Deed', QCD: 'Quitclaim Deed' }[
        clean(p.DEEDTYPE)
      ];
      if (kind) deed.deed_type = kind;
      fromParcel('RECEPTION_', 'deed', 'instrument_number');
      if (kind) fromParcel('DEEDTYPE', 'deed', 'deed_type');
      await add('deed', 'deed', deed, 'parcel');
      await link('sales_history_has_deed', 'sales_history', 'deed');
    }
  }
  async function identify(raw, source, row) {
    const words = clean(raw).split(' ');
    let type, data;
    if (/\b(?:LLC|INC|CORP|LP|BANK|COMPANY|UNIVERSITY|CONSTRUCTION|ASSOCIATION)\b/.test(raw)) {
      type = 'company';
      data = { name: clean(raw), sunbiz_document_number: null };
    } else {
      if (
        !/^[A-Z]+(?:[-'][A-Z]+)*(?: [A-Z]+(?:[-'][A-Z]+)*){1,2}$/.test(clean(raw)) ||
        /\b(?:AND|TRUST|ESTATE|JR|SR|II|III|IV)\b/.test(raw)
      )
        return null;
      const title = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
      type = 'person';
      data = {
        birth_date: null,
        first_name: null,
        last_name: null,
        middle_name: null,
        prefix_name: null,
        suffix_name: null,
        us_citizenship_status: null,
        veteran_status: null,
      };
      data.last_name = title(words[0]);
      data.first_name = title(words[1]);
      data.middle_name = words[2] ? title(words[2]) : null;
    }
    const name = type + '_' + ++serial;
    for (const [field, v] of Object.entries(data))
      if (v != null) trace(source, ownerRows, row, 'ownername1', name, field, type);
    await add(type, name, data, source);
    return { type, name };
  }
  const ownerRows = await layer('owners', 'Mobile_Parcel_View/FeatureServer/0', 'PARCEL');
  const owners = ownerRows.filter((o) => o.accountno === p.ACCOUNTNO);
  const short = (s) =>
    clean(s)
      .replace(/ COUNTY ROAD (?=\d)/, ' CR ')
      .replace(/ HIGHWAY (?=\d)/, ' HWY ');
  const primary = owners.filter((o) => o.primaryowner === 1);
  if (
    primary.length !== 1 ||
    !/^(19|20)\d{2}$/.test(primary[0].Taxyear) ||
    new Set(owners.map((o) => clean(o.ownername1))).size !== owners.length ||
    owners.some(
      (o) =>
        o.PARCEL !== id ||
        (clean(o.SITUS) && short(o.SITUS) !== short(p.SITUS)) ||
        o.Taxyear !== primary[0].Taxyear ||
        o.Assessedval !== primary[0].Assessedval ||
        o.Actualval !== primary[0].Actualval ||
        o.Totalmilllevy !== primary[0].Totalmilllevy ||
        clean(o.Legal) !== clean(p.LEGAL),
    )
  )
    throw Error('Conflicting ownership snapshot');
  // After a sale the two tables can name different owners. Publish none of them then.
  const current = clean(primary[0].ownername1) === clean(p.NAME);
  for (const owner of current ? owners : []) {
    const party = await identify(clean(owner.ownername1), 'owners', owner);
    if (!party) continue;
    await link(party.type + '_has_property', party.name, 'property');

    // Owner mailing and property situs are separate records even if the street matches.
    if (
      !clean(owner.mailaddress1) ||
      !clean(owner.mailcity) ||
      clean(owner.mailaddress2) ||
      clean(owner.mailstate) !== 'CO' ||
      !/^\d{5}(?:\d{4})?$/.test(owner.mailzipcode)
    )
      continue;
    let mail;
    try {
      mail = addressOf(owner.mailaddress1, clean(owner.mailcity));
    } catch {
      continue;
    }
    // Only the parcel tables are known to print streets without a type.
    if (!mail.street_suffix_type && !mail.route_number) continue;
    // A Colorado mailing address may be in another county.
    delete mail.county_name;
    mail.postal_code = owner.mailzipcode.slice(0, 5);
    mail.plus_four_postal_code = owner.mailzipcode.slice(5) || null;
    const key = 'normalized_address_' + ++serial;
    for (const [ownerKey, fields] of Object.entries({
      mailaddress1: [
        'street_number',
        'street_pre_directional_text',
        'street_name',
        'street_suffix_type',
        'street_post_directional_text',
        'unit_identifier',
        'route_number',
      ],
      mailcity: ['city_name'],
      mailzipcode: ['postal_code', 'plus_four_postal_code'],
    }))
      for (const field of fields)
        if (mail[field] != null)
          trace('owners', ownerRows, owner, ownerKey, key, field, 'normalized_address');
    await add('normalized_address', key, mail, 'owners');
    await link(party.type + '_has_mailing_address', party.name, key);
  }
  const o = primary[0];
  // The roll gives some parcels, such as new ones, no value.
  if (o.Actualval !== 0) {
    // Use the explicitly dated roll. The live parcel feed may already show
    // the next year's assessed values, even if actual values are unchanged.
    const tax = {
      tax_year: Number(o.Taxyear),
      millage_rate: o.Totalmilllevy,
      property_assessed_value_amount: o.Assessedval,
      property_market_value_amount: o.Actualval,
      property_building_amount: null,
      monthly_tax_amount: null,
      period_start_date: null,
      period_end_date: null,
    };
    const sources = ['owners'];
    if (o.Actualval === p.TOTALACT && p.LANDACT + p.IMPACT === p.TOTALACT) {
      tax.property_land_amount = p.LANDACT;
      tax.property_building_amount = p.IMPACT;
      sources.push('parcel');
    }
    for (const [key, field] of Object.entries({
      Taxyear: 'tax_year',
      Totalmilllevy: 'millage_rate',
      Assessedval: 'property_assessed_value_amount',
      Actualval: 'property_market_value_amount',
    }))
      if (tax[field] != null) trace('owners', ownerRows, o, key, 'tax', field);
    if (tax.property_land_amount != null) {
      fromParcel('LANDACT', 'tax', 'property_land_amount');
      fromParcel('IMPACT', 'tax', 'property_building_amount');
    }
    await add('tax', 'tax', tax, ...sources);
    await link('property_has_tax', 'property', 'tax');
  } else {
    await link('property_has_source_http_request', 'property', requests.owners);
  }
  const lot = {
    lot_type: null,
    lot_length_feet: null,
    lot_width_feet: null,
    lot_area_sqft: null,
    landscaping_features: null,
    view: null,
    fencing_type: null,
    fence_height: null,
    fence_length: null,
    driveway_material: null,
    driveway_condition: null,
    lot_condition_issues: null,
  };
  lot.lot_size_acre = a.LANDNETACRECOUNT;
  // The lexicon takes whole square feet. The source may give a fraction.
  lot.lot_area_sqft =
    Number.isFinite(a.LANDNETSF) && a.LANDNETSF > 0 ? Math.round(a.LANDNETSF) : a.LANDNETSF;
  if (lot.lot_size_acre != null) fromAccount('LANDNETACRECOUNT', 'lot', 'lot_size_acre');
  if (lot.lot_area_sqft != null) fromAccount('LANDNETSF', 'lot', 'lot_area_sqft');
  // A lot with no land area holds no source value and cites no request.
  if (lot.lot_size_acre != null || lot.lot_area_sqft != null) await add('lot', 'lot', lot, 'account');
  else {
    await writeJson('lot', lot);
    serial++;
  }
  for (const key of dwelling ? ['parcel', 'layout', 'structure', 'lot'] : ['parcel', 'lot'])
    await link('property_has_' + key, 'property', key);
  if (!dwelling) return;
  await link('layout_has_structure', 'layout', 'structure');
  // A room maps the area attributes of its size. A bedroom, counted but not measured, holds no
  // source value and cites no request.
  async function room(type, index, size, finished, keys = []) {
    const key = 'layout_' + ++serial;
    for (const k of keys) fromAccount(k, key, 'size_square_feet');
    if (keys.length) await add('layout', key, layout(type, index, size, finished), 'account');
    else {
      await writeJson(key, layout(type, index, size, finished));
      serial++;
    }
    await link('property_has_layout', 'property', key);
    await link('layout_has_layout', 'layout', key);
  }
  for (let i = 1; i <= a.BEDROOMCOUNT; i++) await room('Bedroom', i, null, true);
  if (a.BasementSF > 0 && Number.isInteger(a.BasementFinRes)) {
    if (a.BasementFinRes) await room('Basement', 1, a.BasementFinRes, true, ['BasementFinRes']);
    if (a.BasementSF > a.BasementFinRes)
      await room('Basement', a.BasementFinRes ? 2 : 1, a.BasementSF - a.BasementFinRes, false, [
        'BasementSF',
        'BasementFinRes',
      ]);
  }
}
