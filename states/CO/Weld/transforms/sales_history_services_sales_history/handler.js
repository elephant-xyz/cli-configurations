const clean = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
function addressOf(situs, city) {
  const suffixes =
    'Blvd Pike Vw Cv Hwy Est Ave Rdg Cir Trl Way Aly Pkwy Cmn Dr Pt Hts Rd Ter Bnd Cres St Ln Park Gdns Gln Pl Path Vis Run Xing Pass Mnr Sq Ct Loop Grv'.split(
      ' ',
    );

  const placeholder =
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|NONE|NULL|TBD|PENDING|UNNAMED|VACANT|NO ADDRESS|NOT ASSIGNED|NO SITUS|NO LOCATION|UNINCORPORATED|N A|NA|UNIT|APT|SUITE|STE|LOT|SPACE|BOX)\b/;
  const [line, unit = null] = clean(situs).split(/ UNIT (?=[A-Z0-9]+(?:-[A-Z0-9]+)*$)/);
  const parts = line.split(' ');
  const number = parts.shift();
  const dir = /^(?:N|E|W|S|NE|NW|SE|SW)$/.test(parts[0]) ? parts.shift() : null;
  const suffixFor = (code) => suffixes.find((s) => s.toUpperCase() === code);
  const town = clean(city);

  // A numbered road has no type: COUNTY ROAD 18 1/2, HIGHWAY 52.
  const route = /^(?:COUNTY ROAD|HIGHWAY) (\d+[A-Z]?(?: [13]\/[24])?)$/.exec(parts.join(' '))?.[1];
  const post =
    !route && /^[NEWS]$/.test(parts.at(-1)) && suffixFor(parts.at(-2)) ? parts.pop() : null;
  const suffix = route ? null : suffixFor(parts.pop());
  const name = parts.join(' ');
  if (
    !/^[1-9]\d*$/.test(number) ||
    (!route && (!suffix || !/^[A-Z0-9][A-Z0-9' -]*$/.test(name))) ||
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
export async function handler({ input, readCapture, writeJson, writeRelationship, map, skip }) {
  const captures = input.captures.captures;
  // Without a sale on the map the account gives the address.
  const mapped = captures.some((c) => c.name === 'sales');
  const site = mapped ? 'sales' : 'account';
  const expected = [site, 'ledger'];
  if (captures.some((c) => c.name === 'receptions') && !mapped) expected.push('receptions');
  if (
    captures.length !== expected.length ||
    expected.some((name) => !captures.some((c) => c.name === name && c.request?.method === 'GET'))
  )
    throw Error('Unexpected or missing captures');
  const requests = {};
  let serial = 0;
  async function link(type, from, to) {
    await writeRelationship({ type, from, to, name: 'rel_' + ++serial });
  }
  async function add(type, name, data, ...sources) {
    await writeJson(name, data);
    for (const key of sources) await link(type + '_has_source_http_request', name, requests[key]);
  }
  async function layer(name, path, field, optional = false) {
    const req = captures.find((c) => c.name === name)?.request;
    const data = JSON.parse(await readCapture(name));
    const rows = data.features?.map((f) => f.attributes);
    if (
      !rows ||
      (!rows.length && !optional) ||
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
    if (name === site) {
      if (
        data.spatialReference?.wkid !== 4326 ||
        req.multiValueQueryString?.outSR?.join() !== '4326'
      )
        throw Error('Missing WGS84 coordinates');
      return data.features.map((f) => ({ ...f.attributes, geometry: f.geometry }));
    }
    return rows;
  }

  const path = mapped
    ? 'Sales_Point_open_data/FeatureServer/1'
    : 'Account_Point_open_data/FeatureServer/0';
  const siteRows = await layer(site, path, 'PARCELNO');
  // A mobile home on the parcel has an account and sales of its own (M...).
  const own = siteRows.filter((r) => !/^M\d+$/.test(r.ACCOUNTNO));
  const homes = mapped ? siteRows.filter((r) => !own.includes(r)) : [];
  const points = mapped ? own : [];
  const accounts = mapped ? [] : own;
  if (mapped ? !own.length : own.length !== 1) throw Error('Missing or ambiguous account');
  const p = mapped ? points.reduce((a, b) => (a.SALEDATE > b.SALEDATE ? a : b)) : accounts[0];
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
  const ledger = await layer('ledger', 'Sales2/FeatureServer/18', 'accountno', !mapped);
  const ask = captures.find((c) => c.name === 'ledger').request.multiValueQueryString.where[0];
  if (ask !== "accountno='" + p.ACCOUNTNO + "'") throw Error('Ledger of another account');
  // How many accounts a reception covers, asked only without the map.
  const covered = new Map();
  const priced = ledger.filter((r) => r.salep > 0 && !/^X/.test(r.recptno)).map((r) => r.recptno);
  if (expected.includes('receptions')) {
    const { url, multiValueQueryString: q } = captures.find((c) => c.name === 'receptions').request;
    const data = JSON.parse(await readCapture('receptions'));
    const counts = data.features?.map((f) => f.attributes) ?? [];
    if (
      data.error ||
      data.exceededTransferLimit ||
      url !== captures.find((c) => c.name === 'ledger').request.url ||
      q?.where?.join() !== "recptno IN ('" + priced.join("','") + "')" ||
      q.groupByFieldsForStatistics?.join() !== 'recptno' ||
      !/"statisticType":"count","onStatisticField":"accountno"/.test(q.outStatistics?.join()) ||
      new Set(counts.map((r) => r.recptno)).size !== counts.length
    )
      throw Error('Incomplete receptions');
    for (const r of counts) covered.set(r.recptno, r.accounts);
  }
  if (!mapped && priced.some((r) => !(covered.get(r) > 0))) throw Error('Incomplete receptions');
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
      // The county numbers old deeds without a reception itself: X0000001.
      !/^X?\d+$/.test(r.recptno) ||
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
        sources: covered.has(r.recptno) ? ['ledger', 'receptions'] : ['ledger'],
        excluded: r.excludereason,
        row: ledger.indexOf(r),
      });
    }
  }
  if (points.some((r) => !seen.has(r.RECEPTIONNO)))
    throw Error('Missing mapped reception in sales history');
  const serialOf = (r) => Number(r.RECEPTIONNO.replace('X', ''));
  const ordered = [...transfers.values()].sort(
    (x, y) => y.SALEDATE - x.SALEDATE || serialOf(y) - serialOf(x),
  );
  // Neither the map nor the ledger has a deed.
  if (!ordered.length) return skip('NO_QUALIFYING_SALE');

  for (const capture of captures) {
    const key = 'source_http_request_' + ++serial;
    requests[capture.name] = key;
    await writeJson(key, capture.request);
  }
  // Record which attribute of the sale point or the account fed each written field. Map only written fields: a missing one fails the transform.
  const fromPoint = (row, key, entity, fields) => {
    const selector = [
      'features',
      siteRows.indexOf(row),
      ...(Array.isArray(key) ? key : ['attributes', key]),
    ];
    for (const field of [].concat(fields)) map(site, selector, { entity, field });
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
  await add('normalized_address', 'normalized_address', address, site);
  const property = {
    parcel_identifier: id,
    property_legal_description_text: null,
    property_type: 'LandParcel',
  };
  if (clean(p.SUBDIVISIONNAME)) property.subdivision = clean(p.SUBDIVISIONNAME);
  if (p.PROPERTYTYPE === 'Residential') property.property_usage_type = 'Residential';
  // The account of today does not say which building a sale was about.
  if (mapped && p.IMPCOUNT === 1 && p.BLTASYEARBUILT > 0) {
    property.property_structure_built_year = p.BLTASYEARBUILT;
    property.build_status = 'Improved';
  }
  fromPoint(p, 'PARCELNO', 'property', 'parcel_identifier');
  if (property.subdivision) fromPoint(p, 'SUBDIVISIONNAME', 'property', 'subdivision');
  if (property.property_usage_type) fromPoint(p, 'PROPERTYTYPE', 'property', 'property_usage_type');
  if (property.property_structure_built_year)
    fromPoint(p, 'BLTASYEARBUILT', 'property', ['property_structure_built_year', 'build_status']);
  await add('property', 'property', property, site);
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
  if (located.length) await add('location', 'location', location, site);
  else await writeJson('location', location);
  await link('property_has_address', 'property', 'normalized_address');
  await link('property_has_location', 'property', 'location');
  for (const [i, row] of ordered.entries()) {
    const sale = { ownership_transfer_date: day(row.SALEDATE) };
    // Multi-account consideration belongs to the transaction as a whole. The county's own numbers
    // (X0000001) do not tell whether a sale covers more accounts. Land and home sold together have
    // two receptions with the same price, the price of both. A home on the map says that such deals
    // exist here, so a price that only the ledger has is left out too: nothing counts its accounts.
    const withHome = homes.some(
      (h) => h.SALEPRICE === row.SALEPRICE && Math.abs(h.SALEDATE - row.SALEDATE) <= 60 * 864e5,
    );
    if (
      !withHome &&
      (row.AccountsInSale === 1 ||
        (row.origin === 'ledger' &&
          !row.excluded &&
          !row.RECEPTIONNO.startsWith('X') &&
          (covered.get(row.RECEPTIONNO) ?? (homes.length ? 0 : 1)) === 1)) &&
      Number.isFinite(row.SALEPRICE) &&
      row.SALEPRICE > 0
    )
      sale.purchase_price_amount = row.SALEPRICE;
    const key = i === 0 ? 'sales_history' : 'sales_history_' + i;
    // Map the sale to its point and its ledger row, whichever printed it.
    if (row.point) {
      fromPoint(row.point, 'SALEDATE', key, 'ownership_transfer_date');
      if (sale.purchase_price_amount)
        fromPoint(row.point, 'SALEPRICE', key, 'purchase_price_amount');
    }
    if (row.row != null) {
      const at = ['features', row.row, 'attributes'];
      map('ledger', [...at, 'saledt'], { entity: key, field: 'ownership_transfer_date' });
      if (sale.purchase_price_amount)
        map('ledger', [...at, 'salep'], { entity: key, field: 'purchase_price_amount' });
    }
    await add('sales_history', key, sale, ...row.sources);
    // Only the latest transfer can take the singular direct relationship.
    if (i === 0) await link('property_has_sales_history', 'property', key);
  }
  for (const source of mapped ? ['sales', 'ledger'] : ['ledger']) {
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
    if (source === ordered[0].origin) await link('sales_history_has_file', 'sales_history', name);
  }
}
