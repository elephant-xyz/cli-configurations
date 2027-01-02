const base = 'https://services.arcgis.com/ewjSqmSyHJnkfBLL/ArcGIS/rest/services/';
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
