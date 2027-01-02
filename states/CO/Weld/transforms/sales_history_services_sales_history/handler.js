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
export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures;
  const expected = ['sales', 'ledger'];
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
      !rows?.length ||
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
    if (name === 'sales') {
      if (
        data.spatialReference?.wkid !== 4326 ||
        req.multiValueQueryString?.outSR?.join() !== '4326'
      )
        throw Error('Missing WGS84 coordinates');
      return data.features.map((f) => ({ ...f.attributes, geometry: f.geometry }));
    }
    return rows;
  }

  const points = await layer('sales', 'Sales_Point_open_data/FeatureServer/1', 'PARCELNO');
  const p = points.reduce((a, b) => (a.SALEDATE > b.SALEDATE ? a : b));
  const id = p.PARCELNO;
  const street = clean(p.PROPERTYADDRESS);
  const address = addressOf(street, clean(p.PROPERTYCITY));
  const stable = ['SUBDIVISIONNAME', 'BLOCK', 'LOT', 'TOWNSHIP', 'RANGE', 'SECTION'];
  if (
    typeof id !== 'string' ||
    !/^(?!0{12})\d{12}$/.test(id) ||
    !/^R\d+$/.test(p.ACCOUNTNO) ||
    [input.parcel?.parcel_identifier, input.captures.request_identifier, input.parcel_id].some(
      (x) => x != null && x !== id,
    ) ||
    points.some((r) => stable.some((k) => clean(r[k]) !== clean(p[k])))
  )
    throw Error('Conflicting sales parcel');
  // Record which sale point attribute fed each written field. Map only written fields: a missing one fails the transform.
  const fromPoint = (row, key, entity, fields) => {
    const selector = ['features', points.indexOf(row), ...(Array.isArray(key) ? key : ['attributes', key])];
    for (const field of [].concat(fields)) map('sales', selector, { entity, field });
  };
  for (const [key, fields] of Object.entries({
    PROPERTYADDRESS: [
      'street_number',
      'street_pre_directional_text',
      'street_name',
      'street_suffix_type',
      'street_post_directional_text',
      'unit_identifier',
      'route_number',
    ],
    PROPERTYCITY: ['city_name'],
  }))
    for (const field of fields)
      if (address[field] != null) fromPoint(p, key, 'normalized_address', field);
  await add('normalized_address', 'normalized_address', address, 'sales');
  const property = {
    parcel_identifier: id,
    property_legal_description_text: null,
    property_type: 'LandParcel',
  };
  if (clean(p.SUBDIVISIONNAME)) property.subdivision = clean(p.SUBDIVISIONNAME);
  if (p.PROPERTYTYPE === 'Residential') property.property_usage_type = 'Residential';
  if (p.IMPCOUNT === 1 && p.BLTASYEARBUILT > 0) {
    property.property_structure_built_year = p.BLTASYEARBUILT;
    property.build_status = 'Improved';
  }
  fromPoint(p, 'PARCELNO', 'property', 'parcel_identifier');
  if (property.subdivision) fromPoint(p, 'SUBDIVISIONNAME', 'property', 'subdivision');
  if (property.property_usage_type) fromPoint(p, 'PROPERTYTYPE', 'property', 'property_usage_type');
  if (property.property_structure_built_year)
    fromPoint(p, 'BLTASYEARBUILT', 'property', ['property_structure_built_year', 'build_status']);
  await add('property', 'property', property, 'sales');
  const value = (v) => (clean(v) && clean(v) !== 'NONE' ? clean(v) : null);
  const location = {
    lot: value(p.LOT),
    block: value(p.BLOCK),
    township: value(p.TOWNSHIP),
    range: value(p.RANGE),
    section: value(p.SECTION),
    latitude: p.geometry?.y,
    longitude: p.geometry?.x,
  };
  const locationKeys = {
    lot: 'LOT',
    block: 'BLOCK',
    township: 'TOWNSHIP',
    range: 'RANGE',
    section: 'SECTION',
    latitude: ['geometry', 'y'],
    longitude: ['geometry', 'x'],
  };
  const located = Object.keys(locationKeys).filter((field) => location[field] != null);
  for (const field of located) fromPoint(p, locationKeys[field], 'location', field);
  // A location with no source value cites no request.
  if (located.length) await add('location', 'location', location, 'sales');
  else await writeJson('location', location);
  await link('property_has_address', 'property', 'normalized_address');
  await link('property_has_location', 'property', 'location');
  const ledger = await layer('ledger', 'Sales2/FeatureServer/18', 'accountno');
  const transfers = new Map();
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  for (const r of points) {
    if (
      r.PARCELNO !== id ||
      r.ACCOUNTNO !== p.ACCOUNTNO ||
      clean(r.PROPERTYADDRESS) !== street ||
      clean(r.PROPERTYCITY) !== clean(p.PROPERTYCITY) ||
      typeof r.RECEPTIONNO !== 'string' ||
      !/^\d+$/.test(r.RECEPTIONNO) ||
      transfers.has(r.RECEPTIONNO) ||
      !Number.isFinite(r.SALEDATE) ||
      r.SALEDATE <= Date.UTC(1900, 0, 1)
    )
      throw Error('Mismatched or duplicate sale');
    transfers.set(r.RECEPTIONNO, { ...r, origin: 'sales', sources: ['sales'], point: r });
  }
  // Sales2 includes pre-map history and no-consideration deeds. Join by
  // reception, not date. Ignore placeholder sale dates and papers that are no
  // deed: plats, affidavits, death certificates, and unpriced papers with the
  // same name on both sides, such as a survey. Title can pass by a death, but
  // that is not published as a transfer.
  // The county explains no code. Its rows show that N marks a deed without a
  // fee and that E does not change the kind of deed. A code can have both.
  const deed = /^(?:SWD|WD|SPWD|QC|QCD|BSD|PRD|PTD|TRU|D)N?E?$/;
  const isNoDeed = (r) =>
    r.deedtype === 'PLT' ||
    (!r.salep &&
      (/^(?:AFFD|DTHC)N?E?$/.test(r.deedtype) ||
        (!deed.test(r.deedtype) && clean(r.grantor) && clean(r.grantor) === clean(r.grantee))));
  const seen = new Set();
  for (const r of ledger) {
    if (
      r.accountno !== p.ACCOUNTNO ||
      typeof r.recptno !== 'string' ||
      !/^\d+$/.test(r.recptno) ||
      seen.has(r.recptno)
    )
      throw Error('Conflicting account ledger');
    if (
      transfers.has(r.recptno) &&
      (isNoDeed(r) || !Number.isFinite(r.saledt) || day(r.saledt) === '1900-01-01')
    )
      throw Error('Conflicting sale date');
    seen.add(r.recptno);
    if (isNoDeed(r)) continue;
    if (!Number.isFinite(r.saledt) || day(r.saledt) === '1900-01-01') {
      if (r.salep || r.grantor || r.grantee) throw Error('Missing transfer date');
      continue;
    }
    const point = transfers.get(r.recptno);
    if (point) {
      if (
        day(point.SALEDATE) !== day(r.saledt) ||
        point.SALEPRICE !== r.salep ||
        clean(point.DEEDCODE) !== clean(r.deedtype)
      )
        throw Error('Sales sources disagree');
      point.sources.push('ledger');
      point.row = ledger.indexOf(r);
    } else {
      if (!deed.test(r.deedtype)) throw Error('Unrecognized ledger instrument');
      transfers.set(r.recptno, {
        RECEPTIONNO: r.recptno,
        SALEDATE: r.saledt,
        SALEPRICE: r.salep,
        DEEDCODE: r.deedtype,
        origin: 'ledger',
        sources: ['ledger'],
        excluded: r.excludereason,
        row: ledger.indexOf(r),
      });
    }
  }
  if (points.some((r) => !seen.has(r.RECEPTIONNO)))
    throw Error('Missing mapped reception in sales history');
  const ordered = [...transfers.values()].sort(
    (x, y) => y.SALEDATE - x.SALEDATE || Number(y.RECEPTIONNO) - Number(x.RECEPTIONNO),
  );
  for (const [i, row] of ordered.entries()) {
    const sale = { ownership_transfer_date: day(row.SALEDATE) };
    // Multi-account consideration belongs to the transaction as a whole.
    if (
      (row.AccountsInSale === 1 || (row.origin === 'ledger' && !row.excluded)) &&
      Number.isFinite(row.SALEPRICE) &&
      row.SALEPRICE > 0
    )
      sale.purchase_price_amount = row.SALEPRICE;
    const key = i === 0 ? 'sales_history' : 'sales_history_' + i;
    // Map the sale to its point and its ledger row, whichever printed it.
    if (row.point) {
      fromPoint(row.point, 'SALEDATE', key, 'ownership_transfer_date');
      if (sale.purchase_price_amount) fromPoint(row.point, 'SALEPRICE', key, 'purchase_price_amount');
    }
    if (row.row != null) {
      const at = ['features', row.row, 'attributes'];
      map('ledger', [...at, 'saledt'], { entity: key, field: 'ownership_transfer_date' });
      if (sale.purchase_price_amount)
        map('ledger', [...at, 'salep'], { entity: key, field: 'purchase_price_amount' });
    }
    await add('sales_history', key, sale, ...row.sources);
    await link('property_has_sales_history', 'property', key);
  }
  for (const source of ['sales', 'ledger']) {
    const request = captures.find((c) => c.name === source).request;
    const url =
      request.url +
      '?where=' +
      encodeURIComponent(request.multiValueQueryString.where[0]).replace(/'/g, '%27') +
      '&outFields=%2A&returnGeometry=' +
      (source === 'sales' ? 'true' : 'false') +
      '&outSR=4326&f=json';
    const name = 'file_' + source;
    await add(
      'file',
      name,
      { name: 'Weld ' + source + ' for parcel ' + id, original_url: url },
      source,
    );
    await link('property_has_file', 'property', name);
    // A sale cites the file of the source it was read from.
    for (const [i, { origin }] of ordered.entries())
      if (source === origin) await link('sales_history_has_file', i === 0 ? 'sales_history' : 'sales_history_' + i, name);
  }
}
