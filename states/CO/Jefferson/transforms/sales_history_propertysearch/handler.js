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
  return result;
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
  // The shared assessor download also holds the inventory, value and levy responses, which this
  // group does not read. Each is still recorded below and tied to its saved response.
  for (const { name } of captures) {
    if (used.has(name)) continue;
    check(
      /^(?:buildings|extras|(?:subarea|structuralunit|structuralarea)\d+|values|rolls|value\d{4}|levies|levy\d{4})$/.test(
        name,
      ),
      'Unexpected extra capture',
    );
    check(input.capture_documents?.[name], 'Missing saved response for ' + name);
  }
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
  await emit('property', 'property', property, ...propertySources);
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
    if (i === 0) await link('property_has_sales_history', 'property', name);
  }
  // Sales History permits only one direct transfer and file link.
  check(sales.length, 'No qualifying transfers');
  const table = await file('transfers', 'Jefferson County transfer history');
  await link('sales_history_has_file', 'sales_history_0', table);
}
