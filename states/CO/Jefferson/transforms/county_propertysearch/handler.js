const service = 'https://propertysearch.jeffco.us/api/';
const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ');
function check(ok, why) {
  if (!ok) throw Error(why);
}
function site(street, cityZip, county = 'Jefferson') {
  const locality = /^([A-Z .'-]+),? ([A-Z]{2}) (\d{5})(?:-(\d{4}))?$/.exec(
    clean(cityZip).toUpperCase(),
  );
  const tokens = clean(street).toUpperCase().replace(/\./g, '').split(' ');
  const number = tokens.shift();
  check(locality && /^\d+[A-Z]?$/.test(number) && +number !== 0, 'Invalid property address');
  const missing =
    /\b(?:UNKNOWN|NONE|NULL|UNASSIGNED|UNAVAILABLE|NOT ASSIGNED|PENDING|NO NAME|NO NUMBER|UNNAMED|TBD|UNDETERMINED|VACANT|UNINCORPORATED|UNADDRESSED|NOT AVAILABLE|NO (?:SITUS|ADDRESS|STREET)|N\/?A)\b/;
  check(
    !/^0+[A-Z]?$/.test(number) &&
      !missing.test(tokens.join(' ')) &&
      !missing.test(locality[1]) &&
      !/^(00000|99999)$/.test(locality[3]) &&
      (!county || locality[2] === 'CO'),
    'Missing or placeholder situs',
  );
  const dir = /^(N|NE|E|SE|S|SW|W|NW)$/;
  const suffixes =
    'St Dr Ave Pl Blvd Pkwy Rd Cir Sq Ct Way Trl Ln Ter Hwy Loop Run Aly Pt Path Pass Pike Vw Cv Rdg Xing Grv Bnd Hts Gln Park'.split(
      ' ',
    );
  const type = (t) => suffixes.find((s) => s.toUpperCase() === t);
  const pre = tokens.length > 1 && dir.test(tokens[0]) ? tokens.shift() : null;
  // A numbered road is a name without a street type: STATE HWY 74, COUNTY RD 126, AVENUE E.
  const road =
    /^(?:(?:(?:US |STATE |COUNTY )?HWY|(?:COUNTY|STATE|FS) (?:RD|ROAD)) \d+[A-Z]?|(?:AVENUE|ROAD) [A-Z])(?= |$)/.exec(
      tokens.join(' '),
    );
  const name =
    road && !/ (?:FRONTAGE|ACCESS) /.test(tokens.join(' ')) ? road[0].split(' ').length : 0;
  // The county prints most units without a mark: 100 SAMPLE ST B, 100 SAMPLE CIR 5-202.
  // A last N, S, E or W is a unit too, except on the streets that its address table lists
  // with a direction after the street type.
  const directed =
    /^(?:48TH AVE|CONIFER TOWN CENTER DR|HAMPDEN AVE FRONTAGE RD|I-70 FRONTAGE RD|KINGS VALLEY|MONTANE DR|POMONA DR|PROMENADE DR|SIDNEY RD)$/;
  // OLD HWY 81, RANCH RD 620 and COUNTY RD F are roads too, not units on OLD, RANCH or COUNTY.
  const numbered =
    /(?:^| )HWY$|^(?:(?:CO|COUNTY|FARM|FM|FOREST|FS|INTERSTATE|OLD|PRIVATE|RANCH|SERVICE|ST|STATE|TOWNSHIP|TWP|US) )+[A-Z]+$/;
  let unitAt = tokens.findIndex((t) => /^(?:UNIT|APT|STE|SUITE|#.*)$/.test(t));
  if (
    unitAt < 0 &&
    tokens.length > 1 &&
    (name
      ? tokens.length === name + 1
      : (tokens.length > 2 &&
          type(tokens.at(-2)) &&
          !numbered.test(tokens.slice(0, -1).join(' '))) ||
        (dir.test(tokens.at(-2)) && directed.test(tokens.slice(0, -2).join(' '))) ||
        // A few streets have no type: 100 SAMPLE PROMENADE 203.
        (county && !tokens.some(type))) &&
    /^(?:[A-Z]|[A-Z]?\d+[A-Z]?)(?:-[A-Z\d]+)?$/.test(tokens.at(-1)) &&
    !(dir.test(tokens.at(-1)) && (!county || directed.test(tokens.slice(0, -1).join(' '))))
  )
    unitAt = tokens.length - 1;
  const unit =
    unitAt < 0
      ? null
      : tokens
          .splice(unitAt)
          .join(' ')
          .replace(/^(?:(?:UNIT|APT|STE|SUITE) )?#?\s*/, '');
  const post = tokens.length > 1 && dir.test(tokens.at(-1)) ? tokens.pop() : null;
  const suffix = tokens.length > 1 && !name && type(tokens.at(-1));
  if (suffix) tokens.pop();
  check(
    tokens.length &&
      tokens.every((t) => /^[A-Z0-9'-]+$/.test(t)) &&
      /[A-Z]/.test(tokens.join(' ')) &&
      (unitAt < 0 || (/^[A-Z\d-]+$/.test(unit) && !missing.test(unit))) &&
      !tokens.some((t) => dir.test(t)) &&
      // A word such as PARK or PASS can be part of a name: PARK RANGE RD. Another street, as in
      // SAMPLE ST OAK AVE, cannot, except before FRONTAGE or ACCESS.
      (name
        ? tokens.length === name
        : (suffix || !tokens.slice(0, -1).some(type)) &&
          !/ (?:ST|DR|AVE|PL|BLVD|PKWY|RD|CIR|SQ|CT|WAY|TRL|LN|TER|HWY) (?!\d* ?(?:FRONTAGE|ACCESS))/.test(
            tokens.join(' '),
          )),
    'Ambiguous street or unit',
  );
  return {
    country_code: 'US',
    state_code: locality[2],
    county_name: county,
    city_name: locality[1],
    postal_code: locality[3],
    plus_four_postal_code: locality[4] || null,
    street_number: number,
    street_name: tokens.join(' '),
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix || null,
    unit_identifier: unit,
    route_number: null,
  };
}

// The seed's GIS PIN is called AIN by the assessor. The latter's numeric PIN
// and opaque public property key must agree on all subsequent requests.
async function collect(id, read) {
  check(
    typeof id === 'string' && /^\d{2}-\d{3}-\d{2}-\d{3}$/.test(id),
    'Expected a Jefferson parcel ID string',
  );
  const lookup = await read('index', service + 'ain', { ain: [id] });
  const row = lookup.items?.[0];
  check(
    lookup.success === true &&
      lookup.responseStatus === 200 &&
      lookup.uri === 'api/ain?ain=' + id &&
      lookup.totalCount === 1 &&
      lookup.filteredCount === 1 &&
      lookup.items.length === 1 &&
      row?.ain === id &&
      typeof row.pin === 'string' &&
      typeof row.uniquePropertyId === 'string' &&
      /^\d+$/.test(row.pin) &&
      /^[\w-]+$/.test(row.uniquePropertyId),
    'Ambiguous or missing parcel match',
  );
  const { pin, uniquePropertyId: key } = row;
  function verifyKeys(obj) {
    if (!obj || typeof obj !== 'object') return;
    check(
      (obj.uniquePropertyId == null || obj.uniquePropertyId === key) &&
        (obj.pin == null || obj.pin === pin) &&
        (obj.ain == null || obj.ain === id),
      'Conflicting parcel identifier',
    );
    for (const child of Object.values(obj)) verifyKeys(child);
  }
  async function api(name, path) {
    const data = await read(name, service + path);
    verifyKeys(data);
    check(data.success === true && data.responseStatus === 200, 'Invalid response for ' + name);
    return data;
  }
  function verify(p) {
    check(
      p?.ain === id &&
        p.pin === pin &&
        p.uniquePropertyId === key &&
        typeof p.propertyAddress === 'string' &&
        typeof row.city === 'string' &&
        clean(row.city) &&
        typeof row.postalCode === 'string' &&
        /^\d{5}(-\d{4})?$/.test(row.postalCode) &&
        (p.city == null || clean(p.city) === clean(row.city)) &&
        (p.postalCode == null || p.postalCode === row.postalCode) &&
        p.addressNumber === parseInt(clean(p.propertyAddress), 10) &&
        clean(p.propertyAddress) === clean(row.propertyAddress) &&
        clean(p.propertyCityStateZip) === clean(row.city) + ', CO ' + row.postalCode,
      'Parcel or situs conflict',
    );
    return p;
  }
  const card = verify((await api('card', 'property/' + key)).propertyDetails);
  const address = site(card.propertyAddress, card.propertyCityStateZip);
  function verifyHistory(h) {
    check(
      h?.ain === id &&
        h.pin === pin &&
        h.uniquePropertyId === key &&
        clean(h.propertyAddress) === clean(card.propertyAddress) &&
        clean(h.propertyCityStateZip).replace(/-\d{4}$/, '') ===
          clean(card.propertyCityStateZip).replace(/-\d{4}$/, ''),
      'History property conflict',
    );
  }
  async function list(name, type = name, param = key) {
    const rows = (await api(name, type + '/' + param))[type + 'DetailsList'];
    check(
      Array.isArray(rows) && rows.every((x) => x.pin === pin),
      'Detail PIN mismatch for ' + name,
    );
    return rows;
  }
  const legal = await list('legal', 'legalDescription');
  check(legal.length > 0, 'No legal description');
  const result = { id, card, address, legal };
  result.sales = await list('transfers', 'transfer');
  const documents = new Set();
  for (const sale of result.sales) {
    check(
      typeof sale.docNumber === 'string' &&
        clean(sale.docNumber) &&
        !documents.has(sale.docNumber) &&
        /^\d{4}-\d{2}-\d{2}T/.test(sale.docDate) &&
        Number.isFinite(Date.parse(sale.docDate)) &&
        new Date(sale.docDate.slice(0, 10)).toISOString().slice(0, 10) ===
          sale.docDate.slice(0, 10) &&
        (sale.consideration == null ||
          (Number.isFinite(sale.consideration) && sale.consideration >= 0)),
      'Invalid or duplicate transfer',
    );
    documents.add(sale.docNumber);
  }
  result.buildings = await list('buildings', 'inventoryImprovement');
  result.extras = await list('extras', 'inventoryExtraFeature');
  for (const [i, b] of result.buildings.entries()) {
    check(Number.isInteger(b.inventoryImprovementId), 'Missing inventory ID');
    for (const type of ['SubArea', 'StructuralUnit', 'StructuralArea']) {
      const items = await list(
        type.toLowerCase() + i,
        'improvement' + type,
        b.inventoryImprovementId,
      );
      check(
        items.every((x) => x.improvementNumber === b.improvementNumber),
        'Conflicting improvement numbers',
      );
      b[type] = items;
    }
  }
  result.values = await list('values', 'value');
  const year = (v) => Number(/^(\d{4}) payable \d{4}$/.exec(v.taxYear)?.[1]);
  check(
    result.values.length && result.values.every((v) => year(v) > 1900),
    'Invalid assessment roll',
  );
  for (const v of result.values) v.source = 'values';
  if (card.hasHistory) {
    const history = (await api('rolls', 'propertyHistory/' + key + '/0')).propertyHistoryDetails;
    verifyHistory(history);
    const years = new Set();
    for (const { value: y, name } of history.assessmentYears) {
      check(
        Number.isInteger(y) && y >= 1900 && name === String(y) && !years.has(y),
        'Invalid assessment year',
      );
      years.add(y);
      if (result.values.some((v) => year(v) === y)) continue;
      const source = 'value' + y;
      const values = await list(source, 'valueHistory', key + '/' + y);
      check(values.length === 1 && values.every((v) => year(v) === y), 'Assessment year mismatch');
      for (const v of values) result.values.push({ ...v, source });
    }
  }
  check(
    new Set(result.values.map(year)).size === result.values.length,
    'Duplicate assessment year',
  );
  for (const v of result.values) {
    check(v.taxYear === year(v) + ' payable ' + (year(v) + 1), 'Conflicting payable year');
    for (const kind of ['Actual', 'Assessed']) {
      const total = v['total' + kind];
      check(
        Number.isFinite(total) && total === v['land' + kind] + v['improvement' + kind],
        'Assessment components conflict',
      );
    }
  }
  // Authority names and combined levies are published by roll year. An
  // unpublished levy is shown as TBD, with zeroes in the detail rows.
  result.levies = [];
  const current = (await api('levies', 'authorityMillLevy/' + key)).authorityMillLevyDetailsList;
  for (const v of result.values) {
    const y = year(v);
    let source = 'levies',
      rates = current;
    if (!current.some((x) => x.taxYearText === v.taxYear)) {
      source = 'levy' + y;
      rates = (await api(source, 'authorityMillLevyHistory/' + key + '/' + y))
        .authorityMillLevyHistoryDetailsList;
    }
    const matching = rates.filter((x) => x.taxYearText === v.taxYear);
    check(
      matching.length === 1 && (source === 'levies' || rates.length === 1),
      'Levy year conflict',
    );
    for (const rate of matching) {
      const districts = rate.districtTaxYearDetailsList ?? rate.districtTaxYearHistoryDetailsList;
      if (y === Math.max(...result.values.map(year)))
        check(
          districts.some((x) => x.tagShortDescription === row.tagShortDescription),
          'District mismatch',
        );
      const authorities = districts.flatMap(
        (x) =>
          x.authorityMillLevyAuthorityDetailsList ?? x.authorityMillLevyAuthorityHistoryDetailsList,
      );
      if (rate.totalMillLevy !== 'TBD') {
        const sum = authorities.reduce((total, a) => total + a.millLevy, 0);
        check(
          /^\d+(?:\.\d+)?$/.test(rate.totalMillLevy) &&
            Math.abs(Number(rate.totalMillLevy) - sum) < 0.0001,
          'Conflicting mill levy total',
        );
      }
      result.levies.push({ year: y, source, mills: rate.totalMillLevy, authorities });
    }
  }
  return result;
}
function person(value, surnameFirst) {
  const name = clean(value).toUpperCase().replace(/\./g, '');
  if (
    !/^[A-Z '-]+$/.test(name) ||
    /\b(?:LLC|LLP|AND|INC|TRUST|ESTATE|TRUSTEE|CORP|BANK|LTD|CO|HOLDINGS|PARTNERS|ET AL)\b/.test(
      name,
    )
  )
    return null;
  const title = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  const parts = name.split(' ');
  const suffix = { JR: 'Jr.', SR: 'Sr.', II: 'II', III: 'III', IV: 'IV' }[parts.at(-1)];
  if (suffix) parts.pop();
  if (parts.length < 2 || parts.length > 4) return null;
  const last = surnameFirst ? parts.shift() : parts.pop(),
    first = parts.shift();
  if (!/^[A-Z]+(?:[-'][A-Z]+)*$/.test(last) || !/^[A-Z]+(?:[-'][A-Z]+)*$/.test(first)) return null;
  return {
    ...{
      birth_date: null,
      first_name: null,
      last_name: null,
      middle_name: null,
      prefix_name: null,
      suffix_name: null,
      us_citizenship_status: null,
      veteran_status: null,
    },
    first_name: title(first),
    last_name: title(last),
    middle_name: parts.length ? parts.map((t) => (t.length === 2 ? t : title(t))).join(' ') : null,
    suffix_name: suffix || null,
  };
}
// Fields read from the source, without the constants.
const present = (value, ...names) => names.filter((n) => value[n] != null);
const streetFields = [
  'street_number',
  'street_pre_directional_text',
  'street_name',
  'street_suffix_type',
  'street_post_directional_text',
  'unit_identifier',
];
const localityFields = ['city_name', 'state_code', 'postal_code', 'plus_four_postal_code'];
export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures;
  const capture = (name) => captures.find((c) => c.name === name);
  const id = capture('index')?.request.multiValueQueryString?.ain?.[0];
  check(
    [input.captures.request_identifier, input.parcel?.parcel_identifier].every(
      (v) => v == null || v === id,
    ),
    'Requested parcel conflicts with capture',
  );
  const used = new Set();
  // Where each parsed object sits in its capture, so map() can cite its keys.
  const origin = new WeakMap();
  const parsed = {};
  function place(value, name, path) {
    if (!value || typeof value !== 'object') return;
    origin.set(value, [name, path]);
    for (const [k, v] of Object.entries(value))
      place(v, name, [...path, Array.isArray(value) ? Number(k) : k]);
  }
  const data = await collect(id, async (name, url, query) => {
    const req = capture(name)?.request;
    check(
      !used.has(name) &&
        req?.url === url &&
        req.method === 'GET' &&
        JSON.stringify(req.multiValueQueryString || {}) === JSON.stringify(query || {}),
      'Unexpected source for ' + name,
    );
    used.add(name);
    const value = JSON.parse(await readCapture(name));
    place(value, name, []);
    parsed[name] = value;
    return value;
  });
  check(used.size === captures.length, 'Unexpected extra capture');
  // A prior-year roll is copied with its request name; it is the one row of that response.
  for (const v of data.values)
    if (!origin.has(v)) origin.set(v, [v.source, ['valueHistoryDetailsList', 0]]);
  const { address, card, legal } = data;
  let serial = 0;
  const link = (type, from, to) => writeRelationship({ type, from, to, name: 'rel_' + ++serial });
  const source = (k) => 'source_http_request_' + k.replace(/-/g, '_').toLowerCase();
  for (const { name, request } of input.captures.captures) {
    await writeJson(source(name), request);
    await link(
      'source_http_request_has_source_document',
      source(name),
      input.capture_documents[name],
    );
  }
  const classes = {};
  // Attribute entity fields to the key of a parsed capture object that supplied them.
  function trace(obj, key, entity, ...fields) {
    const [name, path] = origin.get(obj) ?? [];
    check(name && obj[key] != null, 'Unplaced source for ' + entity);
    for (const field of fields)
      map(name, [...path, key], { entity, field, class: classes[entity] });
  }
  // Write an entity holding no value read from a source, keeping later relationship names stable.
  async function bare(name, value, ...sources) {
    await writeJson(name, value);
    serial += new Set(sources).size;
    return name;
  }
  async function emit(type, name, value, ...sources) {
    classes[name] = type;
    await writeJson(name, value);
    for (const k of new Set(sources))
      await link(type + '_has_source_http_request', name, source(k));
    return name;
  }
  await emit('normalized_address', 'normalized_address', address, 'index', 'card');
  trace(card, 'propertyAddress', 'normalized_address', ...present(address, ...streetFields));
  trace(card, 'propertyCityStateZip', 'normalized_address', ...present(address, ...localityFields));
  const subdivision = clean(card.subdivision).replace(/^\d+\s+/, '') || undefined;
  const description = legal
    .map((r) =>
      [
        ['Lot', r.lot],
        ['Block', r.block],
        ['Tract', r.tract],
        ['Section', r.section],
        ['Township', r.township],
        ['Range', r.range],
        ['Quarter', r.quarterSection],
      ]
        .filter(([, v]) => clean(v))
        .map((pair) => pair.join(' '))
        .join(', '),
    )
    .filter(Boolean)
    .join(' / ');
  const property = {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: [subdivision, description].filter(Boolean).join(', ') || null,
    subdivision,
  };
  if (/\bResidential\b/i.test(card.propertyClassDescription))
    property.property_usage_type = 'Residential';
  const propertySources = ['card', 'legal'];
  if (data.buildings?.length) {
    property.build_status = 'Improved';
    const b = data.buildings[0];
    if (data.buildings.length === 1) {
      if (b.yearBuilt > 1600) property.property_structure_built_year = b.yearBuilt;
      if (Number.isInteger(b.adjustedYearBuilt) && b.adjustedYearBuilt > 1600)
        property.property_effective_built_year = b.adjustedYearBuilt;
      const units = b.StructuralUnit.find(
        (r) => r.structuralUnitDescription === 'Nbr of Dwelling Units',
      )?.units;
      if (Number.isInteger(units) && units > 0) {
        property.number_of_units = units;
        propertySources.push('structuralunit0');
      }
    }
    propertySources.push('buildings');
  }
  await emit('property', 'property', property, ...propertySources);
  for (const b of property.build_status ? data.buildings : [])
    trace(b, 'improvementNumber', 'property', 'build_status');
  if (property.property_structure_built_year)
    trace(data.buildings[0], 'yearBuilt', 'property', 'property_structure_built_year');
  if (property.property_effective_built_year)
    trace(data.buildings[0], 'adjustedYearBuilt', 'property', 'property_effective_built_year');
  if (property.number_of_units)
    trace(
      data.buildings[0].StructuralUnit.find(
        (r) => r.structuralUnitDescription === 'Nbr of Dwelling Units',
      ),
      'units',
      'property',
      'number_of_units',
    );
  trace(card, 'ain', 'property', 'parcel_identifier');
  if (subdivision)
    trace(card, 'subdivision', 'property', 'subdivision', 'property_legal_description_text');
  for (const r of legal)
    for (const k of ['lot', 'block', 'tract', 'section', 'township', 'range', 'quarterSection'])
      if (clean(r[k])) trace(r, k, 'property', 'property_legal_description_text');
  if (property.property_usage_type)
    trace(card, 'propertyClassDescription', 'property', 'property_usage_type');
  await link('property_has_address', 'property', 'normalized_address');
  const location = {};
  for (const k of ['township', 'range', 'section', 'block', 'lot']) {
    const v = clean(legal[0][k]);
    location[k] = v && legal.every((r) => clean(r[k]) === v) ? v : null;
  }
  if (card.latitude > 39 && card.latitude < 41 && card.longitude < -104 && card.longitude > -107)
    Object.assign(location, { latitude: card.latitude, longitude: card.longitude });
  if (Object.values(location).some((v) => v != null)) {
    await emit('location', 'location', location, 'legal', 'card');
    for (const k of ['township', 'range', 'section', 'block', 'lot'])
      if (location[k]) for (const r of legal) trace(r, k, 'location', k);
    if (location.latitude != null) {
      trace(card, 'latitude', 'location', 'latitude');
      trace(card, 'longitude', 'location', 'longitude');
    }
  } else await bare('location', location, 'legal', 'card');
  await link('property_has_location', 'property', 'location');
  async function file(k, label) {
    const name = await emit(
      'file',
      'file_' + k,
      { name: label, original_url: capture(k).request.url },
      k,
    );
    await link('property_has_file', 'property', name);
    return name;
  }
  await emit('parcel', 'parcel', { parcel_identifier: id }, 'index', 'card');
  trace(card, 'ain', 'parcel', 'parcel_identifier');
  await link('property_has_parcel', 'property', 'parcel');
  await file('card', 'Jefferson County assessor property record');
  if (legal.length === 1) {
    const { landSquareFeet: area, landAcres: acres } = legal[0];
    if (area > 0 || acres > 0) {
      const lot = {
        ...{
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
        },
        lot_area_sqft: area > 0 ? area : null,
        lot_size_acre: acres > 0 ? acres : undefined,
        lot_type: (area > 0 ? area > 10890 : acres > 0.25)
          ? 'GreaterThanOneQuarterAcre'
          : 'LessThanOrEqualToOneQuarterAcre',
      };
      await emit('lot', 'lot', lot, 'legal');
      if (area > 0) trace(legal[0], 'landSquareFeet', 'lot', 'lot_area_sqft', 'lot_type');
      if (acres > 0) trace(legal[0], 'landAcres', 'lot', 'lot_size_acre');
      if (!(area > 0)) trace(legal[0], 'landAcres', 'lot', 'lot_type');
      await link('property_has_lot', 'property', 'lot');
    }
  }
  // The assessor supplies one correspondence address for the ownership group.
  let mail;
  if (
    clean(card.mailPropertyAddress) === clean(card.propertyAddress) &&
    clean(card.mailPropertyCityStateZip).replace(/-\d{4}$/, '') === clean(card.propertyCityStateZip)
  ) {
    const postal = site(card.mailPropertyAddress, card.mailPropertyCityStateZip);
    mail =
      postal.plus_four_postal_code === address.plus_four_postal_code
        ? 'normalized_address'
        : await emit('normalized_address', 'normalized_address_mail', postal, 'card');
    if (mail !== 'normalized_address') {
      trace(card, 'mailPropertyAddress', mail, ...present(postal, ...streetFields));
      trace(card, 'mailPropertyCityStateZip', mail, ...present(postal, ...localityFields));
    }
  } else if (/^\d+ /.test(card.mailPropertyAddress || '') && card.mailPropertyCityStateZip) {
    let postal;
    try {
      postal = site(card.mailPropertyAddress, card.mailPropertyCityStateZip, null);
    } catch {
      /* Nonstandard mailing address */
    }
    // The card does not state the county of a mailing address. The lexicon
    // accepts an address with no county_name but not a null one.
    if (postal) {
      delete postal.county_name;
      mail = await emit('normalized_address', 'normalized_address_mail', postal, 'card');
      trace(card, 'mailPropertyAddress', mail, ...present(postal, ...streetFields));
      trace(card, 'mailPropertyCityStateZip', mail, ...present(postal, ...localityFields));
    }
  }
  for (const [i, owner] of card.ownerList.entries()) {
    const name = clean(owner.displayName);
    const company = /\b(?:LLC|LLP|INC|CORP|TRUST|LTD|CORPORATION)\b/i.test(name);
    const type = company ? 'company' : 'person';
    const details = company ? { name, sunbiz_document_number: null } : person(name, true);
    if (!details) continue;
    const who = await emit(type, type + '_' + i, details, 'card');
    trace(
      owner,
      'displayName',
      who,
      ...(company
        ? ['name']
        : present(details, 'first_name', 'last_name', 'middle_name', 'suffix_name')),
    );
    await link(type + '_has_property', who, 'property');
    if (mail) await link(type + '_has_mailing_address', who, mail);
  }
  // The assessor table includes certificates and other administrative documents.
  // A deed with zero consideration is still a transfer, not a sale for $0.
  const sales = data.sales.filter(
    (r) =>
      (/\bdeed\b/i.test(r.deedTypeDescription) &&
        !/trust deed|deed of trust|release|correction/i.test(r.deedTypeDescription)) ||
      (r.deedTypeDescription === 'Other' && r.consideration > 0),
  );
  sales.sort((a, b) => b.docDate.localeCompare(a.docDate));
  for (const [i, r] of sales.entries()) {
    const date = r.docDate?.split('T')[0];
    const sale = { ownership_transfer_date: date };
    if (r.consideration > 0) sale.purchase_price_amount = r.consideration;
    const name = await emit('sales_history', 'sales_history_' + i, sale, 'transfers');
    trace(r, 'docDate', name, 'ownership_transfer_date');
    if (sale.purchase_price_amount) trace(r, 'consideration', name, 'purchase_price_amount');
    await link('property_has_sales_history', 'property', name);
    if (r.docNumber && r.deedTypeDescription !== 'Other') {
      const label = r.deedTypeDescription.split(' - ')[0];
      const types = {
        'Quit Claim Deed': 'Quitclaim Deed',
        'Public Trustees Deed': "Trustee's Deed",
        'Full Covenant and Warranty Deed': 'Warranty Deed',
      };
      const known = [
        'Special Warranty Deed',
        'Warranty Deed',
        'Bargain and Sale Deed',
        'Personal Representative Deed',
        'Tax Deed',
        'Gift Deed',
      ];
      const deed = await emit(
        'deed',
        'deed_' + i,
        {
          instrument_number: r.docNumber,
          deed_type: types[label] || (known.includes(label) ? label : undefined),
        },
        'transfers',
      );
      trace(r, 'docNumber', deed, 'instrument_number');
      if (types[label] || known.includes(label)) trace(r, 'deedTypeDescription', deed, 'deed_type');
      await link('sales_history_has_deed', name, deed);
    }
  }

  const annual = new Map();
  for (const v of data.values) {
    const y = Number(v.taxYear.slice(0, 4));
    check(!annual.has(y), 'Multiple assessment totals for one year');
    annual.set(y, {
      tax: {
        ...{
          tax_year: null,
          property_building_amount: null,
          monthly_tax_amount: null,
          period_end_date: null,
          period_start_date: null,
        },
        tax_year: y,
        property_land_amount: v.landActual,
        property_building_amount: v.improvementActual,
        property_market_value_amount: v.totalActual,
        property_assessed_value_amount: v.totalAssessed,
      },
      sources: [v.source],
      roll: v,
    });
  }
  for (const { year, source, mills, authorities } of data.levies) {
    const row = annual.get(year);
    row.sources.push(source);
    if (/^\d+(?:\.\d+)?$/.test(mills)) row.tax.millage_rate = Number(mills);
    row.authorities = authorities;
    if (row.tax.millage_rate != null) {
      const list =
        parsed[source].authorityMillLevyDetailsList ??
        parsed[source].authorityMillLevyHistoryDetailsList;
      row.rate = list.find((x) => x.taxYearText === row.roll.taxYear);
    }
  }

  for (const [y, { tax, sources, roll, rate }] of annual) {
    const name = await emit('tax', 'tax_' + y, tax, ...sources);
    trace(roll, 'taxYear', name, 'tax_year');
    trace(roll, 'landActual', name, 'property_land_amount');
    trace(roll, 'improvementActual', name, 'property_building_amount');
    trace(roll, 'totalActual', name, 'property_market_value_amount');
    trace(roll, 'totalAssessed', name, 'property_assessed_value_amount');
    if (rate) trace(rate, 'totalMillLevy', name, 'millage_rate');
    await link('property_has_tax', 'property', name);
    const jurisdictions = new Set();
    for (const authority of annual.get(y).authorities || []) {
      const { authorityName } = authority;
      const title = clean(authorityName);
      if (!title || jurisdictions.has(title)) continue;
      jurisdictions.add(title);
      const category =
        title === 'COUNTY'
          ? 'County'
          : title === 'SCHOOL'
            ? 'School District'
            : title === address.city_name
              ? 'Municipal'
              : /FIRE/.test(title)
                ? 'Fire District'
                : /WATER/.test(title)
                  ? 'Water District'
                  : /IMPROVEMENT DIST/.test(title)
                    ? 'Improvement District'
                    : /\bDIST$/.test(title)
                      ? 'Special District'
                      : null;
      const request = data.levies.find((x) => x.year === y).source;
      const area = await emit(
        'tax_jurisdiction',
        'tax_jurisdiction_' + y + '_' + jurisdictions.size,
        { jurisdiction_name: title, jurisdiction_type: category },
        request,
      );
      trace(
        authority,
        'authorityName',
        area,
        ...(category ? ['jurisdiction_name', 'jurisdiction_type'] : ['jurisdiction_name']),
      );
      await link('tax_has_tax_jurisdiction', name, area);
    }
  }
  // The inventory is construction evidence, not a permit register. Neither
  // adjusted age nor a remodel year is an original construction year.
  const indexes = new Map();
  const rooms = new Set([
    'Full Bathroom',
    'Three-Quarter Bathroom',
    'Half Bathroom / Powder Room',
    'Bedroom',
  ]);
  let layoutCount = 0;
  async function layout(space_type, size_square_feet, is_finished, is_exterior, year, ...sources) {
    const position = (indexes.get(space_type) || 0) + 1;
    indexes.set(space_type, position);
    const value = {
      ...{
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
      },
      space_type,
      space_type_index: String(position),
      size_square_feet,
      is_finished,
      is_exterior,
    };
    if (Number.isInteger(year) && year >= 1600) value.built_year = year;
    // Rooms expanded from a count hold no value read from a source.
    const key = rooms.has(space_type)
      ? await bare('layout_' + ++layoutCount, value, ...sources)
      : await emit('layout', 'layout_' + ++layoutCount, value, ...sources);
    await link('property_has_layout', 'property', key);
    return key;
  }
  // The schema permits only one primary structure. Unsupported multi-building
  // records must not silently attach another structure's rooms or equipment.
  if (data.buildings.length !== 1) return;
  const b = data.buildings[0];
  if (!(b.yearBuilt > 1600 && b.grossArea > 0 && b.percentComplete === 100)) return;
  const house = await layout('Building', b.grossArea, true, false, b.yearBuilt, 'buildings');
  trace(b, 'grossArea', house, 'size_square_feet');
  trace(b, 'yearBuilt', house, 'built_year');
  const structure = {
    ...{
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
    },
    number_of_buildings: 1,
  };
  if (/\b1 Story\/Ranch$/i.test(b.designDescription)) {
    structure.architectural_style_type = 'Ranch';
    structure.number_of_stories = 1;
  }
  if (b.constructionClass === 'Brick') structure.exterior_wall_material_primary = 'Brick';
  const basement = b.SubArea.find((r) => r.subAreaDescription === 'Basement Total')?.area;
  const finish = b.StructuralArea.filter((r) => /^Bsmt Finish\b/.test(r.structuralAreaDescription));
  check(
    !finish.length || (finish.length === 1 && finish[0].area >= 0 && finish[0].area <= basement),
    'Basement finish inconsistent with total area',
  );
  if (basement && finish.length === 1) {
    structure.finished_basement_area = finish[0].area;
    structure.unfinished_basement_area = basement - finish[0].area;
  }
  const base = b.SubArea.find((r) => r.subAreaDescription === 'First Floor')?.area;
  if (base && basement)
    structure.foundation_type =
      base === basement ? 'Full Basement' : basement < base ? 'Partial Basement' : null;
  const basementRow = b.SubArea.find((r) => r.subAreaDescription === 'Basement Total');
  const baseRow = b.SubArea.find((r) => r.subAreaDescription === 'First Floor');
  const read = present(
    structure,
    'architectural_style_type',
    'exterior_wall_material_primary',
    'finished_basement_area',
    'foundation_type',
  );
  // Only number_of_buildings, a constant, can remain: then the structure cites no source.
  if (!read.length) await bare('structure', structure, 'buildings', 'subarea0', 'structuralarea0');
  else {
    await emit('structure', 'structure', structure, 'buildings', 'subarea0', 'structuralarea0');
    if (structure.architectural_style_type)
      trace(b, 'designDescription', 'structure', 'architectural_style_type', 'number_of_stories');
    if (structure.exterior_wall_material_primary)
      trace(b, 'constructionClass', 'structure', 'exterior_wall_material_primary');
    if (structure.finished_basement_area != null) {
      trace(finish[0], 'area', 'structure', 'finished_basement_area', 'unfinished_basement_area');
      trace(basementRow, 'area', 'structure', 'unfinished_basement_area');
    }
    if (structure.foundation_type) {
      trace(baseRow, 'area', 'structure', 'foundation_type');
      trace(basementRow, 'area', 'structure', 'foundation_type');
    }
  }
  const utility = {
    ...{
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
    },
  };
  const hvac = b.StructuralArea.map((x) => x.structuralAreaDescription);
  if (hvac.some((x) => /^Central Air\b/.test(x))) utility.cooling_system_type = 'CentralAir';
  if (b.StructuralUnit.some((x) => x.structuralUnitDescription === 'Solar Electric' && x.units > 0))
    utility.solar_panel_present = true;
  const hasUtility = utility.cooling_system_type || utility.solar_panel_present;
  if (hasUtility) {
    await emit('utility', 'utility', utility, 'structuralarea0', 'structuralunit0');
    if (utility.cooling_system_type)
      for (const r of b.StructuralArea.filter((x) =>
        /^Central Air\b/.test(x.structuralAreaDescription),
      ))
        trace(r, 'structuralAreaDescription', 'utility', 'cooling_system_type');
    if (utility.solar_panel_present)
      for (const r of b.StructuralUnit.filter(
        (x) => x.structuralUnitDescription === 'Solar Electric' && x.units > 0,
      ))
        trace(r, 'structuralUnitDescription', 'utility', 'solar_panel_present');
  }
  await link('property_has_structure', 'property', 'structure');
  await link('layout_has_structure', house, 'structure');
  if (hasUtility) {
    await link('property_has_utility', 'property', 'utility');
    await link('layout_has_utility', house, 'utility');
  }
  const spaces = {
    'First Floor': 'Floor',
    'Second Floor': 'Floor',
    'Third Floor': 'Floor',
    // A garage area alone cannot establish the required finish status.
    'Covered Porch': 'Porch',
    Carport: 'Carport',
    Deck: 'Deck',
    'Out Shed': 'Shed',
    'Open Porch': 'Open Porch',
    Patio: 'Patio',
  };
  for (const r of b.SubArea) {
    const type = spaces[r.subAreaDescription];
    if (!type || !(r.area > 0)) continue;
    const extra = data.extras.find((x) => x.description.startsWith(type) && x.sqFtUnits === r.area);
    const child = await layout(
      type,
      r.area,
      type === 'Floor',
      /Porch|Deck|Carport|Patio|Shed/.test(type),
      extra?.yearBuilt,
      'subarea0',
      ...(extra ? ['extras'] : []),
    );
    trace(r, 'subAreaDescription', child, 'space_type');
    trace(r, 'area', child, 'size_square_feet');
    if (Number.isInteger(extra?.yearBuilt) && extra.yearBuilt >= 1600)
      trace(extra, 'yearBuilt', child, 'built_year');
    await link('layout_has_layout', house, child);
  }
  for (const part of ['finished', 'unfinished']) {
    const size = structure[part + '_basement_area'];
    if (size > 0) {
      const child = await layout(
        'Basement',
        size,
        part === 'finished',
        false,
        null,
        'subarea0',
        'structuralarea0',
      );
      trace(finish[0], 'area', child, 'size_square_feet');
      if (part === 'unfinished') trace(basementRow, 'area', child, 'size_square_feet');
      await link('layout_has_layout', house, child);
    }
  }
  for (const r of b.StructuralUnit) {
    const kind = r.structuralUnitDescription.split(' (')[0];
    const space = {
      'Full Bath': 'Full Bathroom',
      '3/4 Bath': 'Three-Quarter Bathroom',
      '1/2 Bath': 'Half Bathroom / Powder Room',
      Bedroom: 'Bedroom',
    }[kind];
    if (!space) continue;
    check(Number.isInteger(r.units) && r.units >= 0 && r.units <= 100, 'Invalid room count');
    for (let i = 0; i < r.units; i++)
      await link(
        'layout_has_layout',
        house,
        await layout(space, null, true, false, null, 'structuralunit0'),
      );
  }
}
