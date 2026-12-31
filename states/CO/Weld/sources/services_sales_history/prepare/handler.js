const base = 'https://services.arcgis.com/ewjSqmSyHJnkfBLL/ArcGIS/rest/services/';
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
export async function fetch({ input, tools }) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    !Object.hasOwn(input, 'parcel_id') ||
    typeof input.parcel_id !== 'string' ||
    !/^(?!0{12})\d{12}$/.test(input.parcel_id)
  )
    throw Error('Expected only parcel_id as a twelve-digit Weld parcel string');
  const id = input.parcel_id;
  async function query(name, path, options) {
    const reply = await tools.http.request({
      url: base + path + '/query',
      method: 'GET',
      multiValueQueryString: { ...options, f: ['json'] },
    });
    if (reply.status !== 200) throw Error(name + ' HTTP ' + reply.status);
    const data = reply.json();
    if (data.error || data.exceededTransferLimit || !Array.isArray(data.features))
      throw Error('Incomplete or mismatched ' + name);
    return { reply, rows: data.features.map((f) => f.attributes) };
  }
  async function layer(name, path, key, value = id, optional = false) {
    const { reply, rows } = await query(name, path, {
      where: [key + "='" + value + "'"],
      outFields: ['*'],
      returnGeometry: [/^(?:sales|account)$/.test(name) ? 'true' : 'false'],
      outSR: ['4326'],
    });
    if ((!rows.length && !optional) || rows.some((r) => r[key] !== value))
      throw Error('Incomplete or mismatched ' + name);
    // A mobile home on the parcel has an account of its own (M...). Ledger rows have no ACCOUNTNO.
    const own = rows.filter((r) => !/^M\d+$/.test(r.ACCOUNTNO));
    if (own.length || name === 'ledger') await tools.capture.save(name, reply);
    return own;
  }

  const points = await layer(
    'sales',
    'Sales_Point_open_data/FeatureServer/1',
    'PARCELNO',
    id,
    true,
  );
  if (!points.length) return ledgerOnly();
  const { ACCOUNTNO, PROPERTYADDRESS, PROPERTYCITY } = points[0];
  addressOf(PROPERTYADDRESS, clean(PROPERTYCITY));
  if (
    !/^R\d+$/.test(ACCOUNTNO) ||
    points.some(
      (r) =>
        r.ACCOUNTNO !== ACCOUNTNO ||
        clean(r.PROPERTYADDRESS) !== clean(PROPERTYADDRESS) ||
        clean(r.PROPERTYCITY) !== clean(PROPERTYCITY),
    )
  )
    throw Error('Ambiguous sales account or property address');
  // The Weld assessor sales table is indexed by the account printed on the sale points.
  await layer('ledger', 'Sales2/FeatureServer/18', 'accountno', ACCOUNTNO);

  // The sales map leaves out older sales and deeds without a price, the ledger has them. The account
  // then gives the address. The ledger does not say how many accounts a price covers, so count the
  // accounts of each priced reception.
  async function ledgerOnly() {
    const accounts = await layer('account', 'Account_Point_open_data/FeatureServer/0', 'PARCELNO');
    const [a] = accounts;
    if (accounts.length !== 1 || !/^R\d+$/.test(a.ACCOUNTNO))
      throw Error('Missing or ambiguous account');
    addressOf(a.PROPERTYADDRESS, a.PROPERTYCITY);
    const path = 'Sales2/FeatureServer/18';
    const ledger = await layer('ledger', path, 'accountno', a.ACCOUNTNO, true);
    // The county numbers old deeds without a reception itself: X0000001. One sale can have such a
    // number for each account, so a count says nothing and the transform leaves the price out.
    const priced = ledger
      .filter((r) => r.salep > 0 && !/^X\d+$/.test(r.recptno))
      .map((r) => r.recptno);
    if (!priced.length) return;
    if (priced.some((r) => !/^\d+$/.test(r))) throw Error('Conflicting account ledger');
    const { reply, rows } = await query('receptions', path, {
      where: ["recptno IN ('" + priced.join("','") + "')"],
      groupByFieldsForStatistics: ['recptno'],
      outStatistics: [
        JSON.stringify([
          {
            statisticType: 'count',
            onStatisticField: 'accountno',
            outStatisticFieldName: 'accounts',
          },
        ]),
      ],
    });
    if (priced.some((r) => !rows.some((x) => x.recptno === r)))
      throw Error('Incomplete or mismatched receptions');
    await tools.capture.save('receptions', reply);
  }
}
