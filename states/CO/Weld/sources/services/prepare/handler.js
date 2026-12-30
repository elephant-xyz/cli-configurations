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
  if (
    !clean(p.STREETNO) ||
    !clean(p.STREETNAME) ||
    post === undefined ||
    /[A-Z1-9]/.test(clean(p.MHSPACE)) ||
    clean(p.AddressPre) ||
    ((account.join('') || a.IMPCOUNT !== 0) && (account[0] !== line || account[1] !== town))
  )
    throw Error('Missing or ambiguous situs');
  return addressOf(line, town);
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
  async function layer(name, path, key, value = id) {
    const reply = await tools.http.request({
      url: base + path + '/query',
      method: 'GET',
      multiValueQueryString: {
        where: [key + "='" + value + "'"],
        outFields: ['*'],
        returnGeometry: [name === 'parcel' ? 'true' : 'false'],
        outSR: ['4326'],
        f: ['json'],
      },
    });
    if (reply.status !== 200) throw Error(name + ' HTTP ' + reply.status);
    const data = reply.json();
    if (
      data.error ||
      data.exceededTransferLimit ||
      !Array.isArray(data.features) ||
      // Land without a building has no inventory.
      (!data.features.length && name !== 'inventory') ||
      data.features.some((f) => f.attributes[key] !== value)
    )
      throw Error('Incomplete or mismatched ' + name);
    await tools.capture.save(name, reply);
    return data.features.map((f) => f.attributes);
  }
  const rows = await layer('parcel', 'Parcels_open_data/FeatureServer/0', 'PARCEL');
  if (rows.length !== 1 || !/^R\d+$/.test(rows[0].ACCOUNTNO))
    throw Error('Ambiguous parcel or missing real property account');
  const p = rows[0];
  // A mobile home on the parcel has an account of its own (M...).
  const accounts = (
    await layer('account', 'Account_Point_open_data/FeatureServer/0', 'PARCELNO')
  ).filter((a) => !/^M\d+$/.test(a.ACCOUNTNO));
  if (accounts.length !== 1 || accounts[0].ACCOUNTNO !== p.ACCOUNTNO)
    throw Error('Missing or ambiguous account');
  situsOf(p, accounts[0]);
  await layer('owners', 'Mobile_Parcel_View/FeatureServer/0', 'PARCEL');
  await layer('inventory', 'Imps_CurrentInvntry/FeatureServer/14', 'ACCOUNTNO', p.ACCOUNTNO);
}
