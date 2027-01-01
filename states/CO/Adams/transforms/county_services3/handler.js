const projection = {
  Parcels:
    'PIN,PARCELNB,SUBNAME,STREETNO,STREETDIR,STREETNAME,STREETSUF,STREETPOSTDIR,STREETALP,LOCCITY,LOCZIP,CONCATADDR1,CONCATADDR2,LEGAL',
  Addresses: 'PIN,PARCELNB,St_Num,St_Dir,St_Name,St_Type,Unit,MH_Space,ADDR_FULL',
  Property_Sales: 'pin,parcelnb,recptno,book,page,deedtype,saledt,salep',
};

const clean = (v) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const upper = (v) => clean(v).toUpperCase();
// The county gives these streets no type.
const typeless =
  /^(?:(?:HIGHWAY|HWY|INTERSTATE) (?:\d+|E-470)|I-\d+|VALLEY HIGHWAY|EXPLORADOR CALLE)$/;
function street(v) {
  const words = {
    NORTH: 'N',
    SOUTH: 'S',
    EAST: 'E',
    WEST: 'W',
    PARKWAY: 'PKWY',
    PKY: 'PKWY',
    STREET: 'ST',
    PLACE: 'PL',
    ROAD: 'RD',
    AVENUE: 'AVE',
    BOULEVARD: 'BLVD',
    DRIVE: 'DR',
    CIRCLE: 'CIR',
    COURT: 'CT',
    LANE: 'LN',
    TERRACE: 'TER',
    TRAIL: 'TRL',
  };
  return (
    upper(v)
      .replace(/\./g, '')
      // `VILLAGE CIRE` is Village Circle East.
      .replace(/\b(BLVD|CIR|CT|DR|PKW?Y)([NSEW])\b/g, '$1 $2')
      .split(' ')
      .map((s) => words[s] || s)
      .join(' ')
  );
}
async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const requests = new Map();
  for (const { name, request } of input.captures.captures) {
    if (
      !['parcels', 'addresses', 'property-sales', 'receptions'].includes(name) ||
      request.method !== 'GET' ||
      Object.keys(request).length !== 3 ||
      !request.multiValueQueryString
    )
      throw invalidSourceRecord;
    requests.set(name, request);
    await writeJson('source_http_request_' + name.replace(/-/g, '_'), request);
  }
  async function link(type, from, to) {
    await writeRelationship({ name: 'rel_' + from + '_' + to, type, from, to });
  }
  async function entity(name, data, ...sources) {
    await writeJson(name, data);
    const kind = name.replace(/_\d+$/, '');
    for (const key of sources) {
      if (!requests.has(key)) throw Error('Missing ' + key);
      await link(
        kind + '_has_source_http_request',
        name,
        'source_http_request_' + key.replace(/-/g, '_'),
      );
    }
  }
  const id = requests
    .get('parcels')
    ?.multiValueQueryString?.where?.[0]?.match(/^PARCELNB='([A-Z0-9]{13})'$/)?.[1];
  if (!id) throw invalidSourceRecord;
  async function gis(layer) {
    const key = layer.toLowerCase().replace(/_/g, '-');
    const req = requests.get(key);
    const field = 'PARCELNB';
    const hasGeometry = layer !== 'Property_Sales';
    const query = req?.multiValueQueryString;
    if (
      req?.url !==
        'https://services3.arcgis.com/4PNQOtAivErR7nbT/ArcGIS/rest/services/' +
          layer +
          '/FeatureServer/0/query' ||
      Object.keys(query).length !== (hasGeometry ? 5 : 4) ||
      query.f?.join() !== 'json' ||
      query.outFields?.join() !== projection[layer] ||
      query.returnGeometry?.join() !== String(hasGeometry) ||
      (hasGeometry && query.outSR?.join() !== '4326') ||
      query.where?.join() !== field + "='" + id + "'"
    )
      throw invalidSourceRecord;
    const data = JSON.parse(await readCapture(key));
    if (data.error || data.exceededTransferLimit || !Array.isArray(data.features))
      throw invalidSourceRecord;
    const fields = new Set(projection[layer].split(','));
    if (
      data.fields?.some((f) => !fields.has(f.name)) ||
      (hasGeometry && data.spatialReference?.wkid !== 4326)
    )
      throw invalidSourceRecord;
    return data.features.map(({ attributes: a, geometry }) => {
      if (
        !a ||
        Object.keys(a).length !== fields.size ||
        Object.keys(a).some((k) => !fields.has(k)) ||
        (a[field] ?? a.parcelnb) !== id ||
        (a.PIN ?? a.pin) !== id.slice(1) ||
        (a.PARCELNB != null && a.parcelnb != null && a.PARCELNB !== a.parcelnb) ||
        (a.PIN != null && a.pin != null && a.PIN !== a.pin)
      )
        throw invalidSourceRecord;
      return { ...a, geometry };
    });
  }
  const parcels = await gis('Parcels'),
    points = await gis('Addresses');
  if (parcels.length !== 1) throw invalidSourceRecord;
  const [p] = parcels;
  const line = clean(
    [p.STREETNO, p.STREETDIR, p.STREETNAME, p.STREETSUF, p.STREETPOSTDIR].join(' '),
  );
  const [suffix, glued] = street(p.STREETSUF).split(' ');
  // Parcels prints a unit as `#5`, Addresses as `UNIT#5`.
  const unit = upper(p.STREETALP).match(/^# ?([A-Z0-9-]+)$/)?.[1] ?? null;
  const address = (v) => street(v).replace(/ (?:UNIT ?)?# ?/, ' #');
  const full = address(line + (unit ? ' #' + unit : ''));
  const sameUnit = (a) =>
    ['', unit ?? ''].includes(upper(a.Unit).replace(/^# ?/, '')) && !clean(a.MH_Space);
  const listed = points.filter((a) => clean(a.ADDR_FULL));
  const own = listed.filter(
    (a) =>
      address(a.ADDR_FULL) === full &&
      [
        ['St_Num', 'STREETNO'],
        ['St_Dir', 'STREETDIR'],
        ['St_Name', 'STREETNAME'],
      ].every(([k, v]) => street(a[k]) === street(p[v])) &&
      // Addresses has no column for a direction after the street type, only `CIRE`.
      [street(p.STREETSUF), street(p.STREETSUF + ' ' + clean(p.STREETPOSTDIR))].includes(
        street(a.St_Type),
      ) &&
      sameUnit(a),
  );
  // Addresses may be blank or list several, but then the address of the parcel is one of them.
  // A parcel with several units is a building, not the unit that Parcels prints.
  if (
    (listed.length && !own.length) ||
    (unit && own.length !== listed.length) ||
    points.some((a) => !clean(a.ADDR_FULL) && !sameUnit(a))
  )
    throw invalidSourceRecord;
  if (
    !/^[1-9]\d*$/.test(clean(p.STREETNO)) ||
    !/[A-Z]/.test(upper(p.STREETNAME)) ||
    (!clean(p.STREETSUF) && !typeless.test(upper(p.STREETNAME))) ||
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|VACANT|NONE|NULL|TBD|NO ADDRESS|UNNAMED|NOT ASSIGNED|N\/A|UNIT|APT|STE|SUITE)\b|#/.test(
      upper(line + ' ' + p.LOCCITY),
    ) ||
    (clean(p.LOCZIP) && !/^(?!00000)\d{5}(?:-?\d{4})?$/.test(clean(p.LOCZIP))) ||
    (clean(p.CONCATADDR2) &&
      upper(p.CONCATADDR2).replace(/-/g, '') !==
        clean([upper(p.LOCCITY), 'CO', clean(p.LOCZIP).replace(/-/g, '')].join(' '))) ||
    (clean(p.STREETALP) && !unit) ||
    (glued && clean(p.STREETPOSTDIR)) ||
    address(p.CONCATADDR1) !== full
  )
    throw invalidSourceRecord;
  const site = {
    country_code: 'US',
    state_code: 'CO',
    county_name: 'Adams',
    city_name: upper(p.LOCCITY) || null,
    postal_code: clean(p.LOCZIP).slice(0, 5) || null,
    plus_four_postal_code: clean(p.LOCZIP).replace(/-/g, '').slice(5) || null,
    street_number: clean(p.STREETNO),
    // `1ST AVDR` is 1st Avenue Drive.
    street_name: upper(p.STREETNAME) + (/^AV(?:CT|DR)$/.test(suffix) ? ' AVE' : ''),
    street_pre_directional_text: upper(p.STREETDIR) || null,
    street_post_directional_text: glued || upper(p.STREETPOSTDIR) || null,
    street_suffix_type:
      suffix
        .toLowerCase()
        .replace(/^lp$/, 'loop')
        .replace(/^av(?=(?:ct|dr)$)/, '')
        .replace(/^./, (x) => x.toUpperCase()) || null,
    unit_identifier: unit,
    route_number: null,
  };
  // Record which layer attribute fed each written field. Map only written fields: a missing one fails the transform.
  const trace = (capture, at, key, entity, fields) => {
    const selector = ['features', at, ...(Array.isArray(key) ? key : ['attributes', key])];
    for (const field of [].concat(fields)) map(capture, selector, { entity, field });
  };
  for (const [key, fields] of Object.entries({
    LOCCITY: ['city_name'],
    LOCZIP: ['postal_code', 'plus_four_postal_code'],
    STREETNO: ['street_number'],
    STREETNAME: ['street_name'],
    STREETDIR: ['street_pre_directional_text'],
    STREETPOSTDIR: glued ? [] : ['street_post_directional_text'],
    STREETSUF: ['street_suffix_type', ...(glued ? ['street_post_directional_text'] : [])],
    STREETALP: ['unit_identifier'],
  }))
    for (const field of fields)
      if (site[field] != null) trace('parcels', 0, key, 'normalized_address', field);
  await entity('normalized_address', site, 'parcels', 'addresses');

  const property = {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: clean(p.LEGAL) || null,
    subdivision: clean(p.SUBNAME) || null,
  };
  if (input.captures.request_identifier != null && input.captures.request_identifier !== id)
    throw invalidSourceRecord;

  const legal = upper(p.LEGAL);
  // Several places for one address, such as the buildings of a farm, leave the point unknown.
  const at = own.length ? own : points;
  const places = new Map(at.map(({ geometry: g }) => [g?.x + ' ' + g?.y, g]));
  const { x, y } = (places.size === 1 && [...places.values()][0]) || { x: null, y: null };
  if (
    places.size === 1 &&
    (!Number.isFinite(x) || !Number.isFinite(y) || !(x >= -106 && x <= -103 && y >= 39 && y <= 41))
  )
    throw invalidSourceRecord;
  const lot = legal.match(/\bLOT[: ]+([\w-]+)/)?.[1] ?? null;
  const block = legal.match(/\bBL(?:OC)?K[: ]+([\w-]+)/)?.[1] ?? null;
  if (lot != null) trace('parcels', 0, 'LEGAL', 'location', 'lot');
  if (block != null) trace('parcels', 0, 'LEGAL', 'location', 'block');
  const tracePlace = (name) => {
    if (places.size !== 1) return;
    trace('addresses', points.indexOf(at[0]), ['geometry', 'x'], name, 'longitude');
    trace('addresses', points.indexOf(at[0]), ['geometry', 'y'], name, 'latitude');
  };
  tracePlace('location');
  await entity(
    'location',
    {
      lot,
      block,
      township: null,
      section: null,
      range: null,
      longitude: x,
      latitude: y,
    },
    'parcels',
    'addresses',
  );
  async function attachLocation() {
    await link('property_has_location', 'property', 'location');
    await link('property_has_address', 'property', 'normalized_address');
  }

  const sales = await gis('Property_Sales');
  // Keep each sale's row position: the rows are sorted below.
  const saleRow = new Map(sales.map((r, i) => [r, i]));
  const docs = sales.map((r) => r.recptno);
  if (
    docs.some((d) => typeof d !== 'string' || !/^[A-Z0-9-]+$/.test(d)) ||
    new Set(docs).size !== docs.length ||
    requests.has('receptions') !== docs.length > 0
  )
    throw invalidSourceRecord;
  const counts = new Map();
  if (requests.has('receptions')) {
    const lookup = JSON.parse(await readCapture('receptions'));
    const query = requests.get('receptions').multiValueQueryString;
    const where = 'recptno IN (' + docs.map((d) => "'" + d + "'").join(',') + ')';
    if (
      lookup.error ||
      !Array.isArray(lookup.features) ||
      Object.keys(query).length !== 5 ||
      query.f?.join() !== 'json' ||
      query.returnGeometry?.join() !== 'false' ||
      lookup.exceededTransferLimit ||
      requests.get('receptions').url !== requests.get('property-sales').url ||
      query.where?.join() !== where ||
      query.groupByFieldsForStatistics?.join() !== 'recptno' ||
      query.outStatistics?.join() !==
        JSON.stringify([
          {
            statisticType: 'count',
            onStatisticField: 'parcelnb',
            outStatisticFieldName: 'parcels',
          },
        ])
    )
      throw invalidSourceRecord;
    for (const { attributes: r } of lookup.features) {
      if (
        !r ||
        Object.keys(r).length !== 2 ||
        !docs.includes(r.recptno) ||
        counts.has(r.recptno) ||
        !Number.isSafeInteger(r.parcels) ||
        r.parcels < 1
      )
        throw invalidSourceRecord;
      counts.set(r.recptno, r.parcels);
    }
  }
  sales.sort((a, b) => b.saledt - a.saledt || (a.recptno < b.recptno ? 1 : -1));
  async function writeSale(r, index) {
    if (
      [r.book, r.page, r.deedtype].some((v) => v != null && typeof v !== 'string') ||
      !Number.isSafeInteger(r.saledt) ||
      !Number.isFinite(new Date(r.saledt).getTime()) ||
      (r.salep != null && (!Number.isFinite(r.salep) || r.salep < 0)) ||
      !counts.has(r.recptno)
    )
      throw invalidSourceRecord;
    const value = { ownership_transfer_date: new Date(r.saledt).toISOString().slice(0, 10) };
    if (counts.get(r.recptno) === 1 && Number.isFinite(r.salep) && r.salep >= 0)
      value.purchase_price_amount = r.salep;
    const name = 'sales_history_' + (index + 1);
    // The reception count only decides whether the price is written; the price is the sale row's.
    trace('property-sales', saleRow.get(r), 'saledt', name, 'ownership_transfer_date');
    if (value.purchase_price_amount != null)
      trace('property-sales', saleRow.get(r), 'salep', name, 'purchase_price_amount');
    await entity(name, value, 'property-sales', 'receptions');
    return name;
  }

  // A parcel without a sale still has a sales page. A page that nothing links to is not valid.
  trace('parcels', 0, 'PARCELNB', 'property', 'parcel_identifier');
  if (property.property_legal_description_text)
    trace('parcels', 0, 'LEGAL', 'property', 'property_legal_description_text');
  if (property.subdivision) trace('parcels', 0, 'SUBNAME', 'property', 'subdivision');
  await entity('property', property, 'parcels', ...(sales.length ? [] : ['property-sales']));
  await attachLocation();
  trace('parcels', 0, 'PARCELNB', 'parcel', 'parcel_identifier');
  await entity('parcel', { parcel_identifier: id }, 'parcels');
  await link('property_has_parcel', 'property', 'parcel');
  if (places.size === 1) {
    tracePlace('geometry');
    await entity('geometry', { latitude: y, longitude: x }, 'addresses');
    await link('normalized_address_has_geometry', 'normalized_address', 'geometry');
  }
  const rings = p.geometry?.rings;
  if (rings?.length === 1) {
    const polygon = rings[0].map(([longitude, latitude]) => ({ longitude, latitude }));
    trace('parcels', 0, ['geometry', 'rings', 0], 'geometry_1', 'polygon');
    await entity('geometry_1', { polygon }, 'parcels');
    await link('parcel_has_geometry', 'parcel', 'geometry_1');
  }
  for (const [i, r] of sales.entries()) {
    const sale = await writeSale(r, i);
    await link('property_has_sales_history', 'property', sale);
    const deed = {};
    const kind = {
      WD: 'Warranty Deed',
      SWD: 'Special Warranty Deed',
      QC: 'Quitclaim Deed',
      QCD: 'Quitclaim Deed',
      PTD: "Trustee's Deed",
    }[r.deedtype];
    if (kind) deed.deed_type = kind;
    if (r.recptno) deed.instrument_number = r.recptno;
    if (r.book) deed.book = r.book;
    if (r.page) deed.page = r.page;
    if (Object.keys(deed).length) {
      const key = 'deed_' + (i + 1);
      const fed = {
        deed_type: 'deedtype',
        instrument_number: 'recptno',
        book: 'book',
        page: 'page',
      };
      for (const field of Object.keys(deed))
        trace('property-sales', saleRow.get(r), fed[field], key, field);
      await entity(key, deed, 'property-sales');
      await link('sales_history_has_deed', sale, key);
    }
  }
}
const invalidSourceRecord = Symbol('invalidSourceRecord');

export async function handler(context) {
  const archive = context.input?.captures;
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT');
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE');
  if (
    archive.captures.some((c) => !c?.name || !c.request) ||
    new Set(archive.captures.map((c) => c.name)).size !== archive.captures.length
  ) {
    return context.reject('INVALID_CAPTURE_METADATA');
  }
  const input = context.input;

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = [];
  try {
    await mapPreparedRecord({
      ...context,
      input,
      writeJson: (...args) => {
        pending.push(['writeJson', args]);
      },
      writeRelationship: (...args) => {
        pending.push(['writeRelationship', args]);
      },
      map: (...args) => {
        pending.push(['map', args]);
      },
    });
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE');
    throw error;
  }
  for (const [method, args] of pending) await context[method](...args);
}
