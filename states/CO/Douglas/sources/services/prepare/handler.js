function clean(v) {
  return String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}
function present(v) {
  return (
    typeof v === 'string' &&
    !!clean(v) &&
    !/\b(?:UNASSIGNED|UNAVAILABLE|UNKNOWN|UNK|NO NAME|NOT APPLICABLE|UNDEFINED|UNDEVELOPED|NOT PROVIDED|TBD|UNDETERMINED|NONE|NULL|N\/?A|PENDING|VACANT|NOT ASSIGNED|NO ADDRESS|NOT AVAILABLE|NO SITUS|UNNAMED|PO BOX|PLACEHOLDER|REDACTED|WITHHELD)\b/.test(
      clean(v),
    )
  );
}
function normalized({ number, pre, name, suffix, post, unit, city, zip }) {
  if (
    !/^[1-9]\d*[A-Z]?$/.test(number) ||
    !present(name) ||
    /\b(?:APT|UNIT|SUITE|STE|BLDG|P O BOX)\b/.test(name) ||
    !/[A-Z]/.test(name) ||
    !present(city) ||
    !/^[A-Z '-]+$/.test(city) ||
    typeof zip !== 'string' ||
    !/^8[01]\d{3}(?:\d{4})?$/.test(zip) ||
    (unit && (!present(unit) || !/^(?!0+$)[A-Z0-9-]+$/.test(unit)))
  )
    throw Error('Missing or invalid Colorado address');
  return {
    county_name: 'Douglas',
    country_code: 'US',
    state_code: 'CO',
    city_name: city,
    postal_code: zip.slice(0, 5),
    plus_four_postal_code: zip.length === 9 && !zip.endsWith('0000') ? zip.slice(5) : null,
    street_number: number,
    street_name: name,
    street_suffix_type: suffix ? suffix[0] + suffix.slice(1).toLowerCase() : null,
    street_pre_directional_text: pre || null,
    street_post_directional_text: post || null,
    unit_identifier: unit || null,
    route_number: null,
  };
}
// Douglas County OpenData, All_Permits. OBJECTID can change when the table refreshes.
const endpoint =
  'https://services.arcgis.com/seTexOicoRXDvRsJ/arcgis/rest/services/OpenData/FeatureServer/3/query';
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const valid = (d) =>
  typeof d === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  day(Date.parse(d)) === d;
const numberOk = (v) =>
  typeof v === 'string' && /^[A-Z0-9]+(?:[-.][A-Z0-9]+)*$/.test(v) && /\d/.test(v);
function selection(date, number) {
  const tomorrow = day(Date.parse(date) + 86400000);
  return (
    "ISSUED_DATE >= DATE '" +
    date +
    "' AND ISSUED_DATE < DATE '" +
    tomorrow +
    "'" +
    (number ? " AND PERMIT_NUMBER = '" + number + "'" : '')
  );
}
function rows(data) {
  if (data.error || data.exceededTransferLimit || !Array.isArray(data.features))
    throw Error('Incomplete Douglas permit query');
  return data.features.map((x) => x.attributes);
}
function identity(p) {
  if (
    !numberOk(p.PERMIT_NUMBER) ||
    !Number.isSafeInteger(p.ISSUED_DATE) ||
    p.ISSUED_DATE % 86400000 !== 0
  )
    throw Error('Invalid Douglas permit identity');
  return { request_identifier: p.PERMIT_NUMBER, issue_date: day(p.ISSUED_DATE) };
}
// The county's street table has 16 street types. A street such as TIGER RUN or 100 BROADWAY has none.
function streetOf(line) {
  const types = {
    AVENUE: 'AVE',
    BOULEVARD: 'BLVD',
    CIRCLE: 'CIR',
    COURT: 'CT',
    DRIVE: 'DR',
    LANE: 'LN',
    PARKWAY: 'PKWY',
    PLACE: 'PL',
    ROAD: 'RD',
    STREET: 'ST',
    TRAIL: 'TRL',
  };
  const short = 'AVE|BLVD|CIR|CT|DR|HWY|LN|LOOP|PKWY|PL|PT|RD|ST|TER|TRL|WAY';
  const type = short + '|' + Object.keys(types).join('|');
  const written = 'NORTH|SOUTH|EAST|WEST';
  // The county writes a letter behind the house number: 100 A SAMPLE RD. N, S, E and W are directions.
  const m =
    /^([1-9]\d*[A-Z]?) (?:([A-DF-MO-RT-VX-Z]) (?!CAMP RD$|MORGAN BLVD$))?([A-Z0-9 '-]+?)(?: (?:UNIT |APT |STE |SUITE |# ?)([A-Z0-9-]+))?$/.exec(
      line,
    );
  if (!m) return null;
  // 100 E SOUTH SAMPLE DR SOUTH: the direction is written out, so E belongs to the number.
  const twice = RegExp(`^([NSEW]) (?=(${written}) .+ (?:${type}) \\2$)`).exec(m[3]);
  if (twice) {
    if (m[2]) return null;
    m[2] = twice[1];
    m[3] = m[3].slice(2);
  }
  // 100 5A SAMPLE ST: 5A is a unit, 5TH is a street.
  if (/^(?!\d*(?:1ST|2ND|3RD|\dTH) |9J RD$)\S*\d\S* /.test(m[3])) return null;
  const place = { number: m[1] + (m[2] ?? ''), unit: m[4] };
  // The permits repeat a last direction in front of the street: SOUTH SAMPLE DR SOUTH.
  const rest = m[3].replace(RegExp(`^(${written}) (?=.+ (?:${type}) \\1$)`), '');
  const typed = RegExp(
    `^(?:([NSEW]|[NS][EW]) )?(.+?) (${type})(?: ([NSEW]|[NS][EW]|${written}))?$`,
  ).exec(rest);
  // 100 PB SOUTH SAMPLE DR SOUTH and 100 COUNTY ROAD do not name a street.
  if (
    typed &&
    (typed[2] === 'COUNTY' || (RegExp(` ${typed[4]} `).test(typed[2]) && typed[4]?.length > 2))
  )
    return null;
  if (typed && typed[2] !== 'MILKY')
    return {
      ...place,
      pre: typed[1],
      name: typed[2],
      suffix: types[typed[3]] ?? typed[3],
      post: typed[4]?.length > 2 ? typed[4][0] : typed[4],
    };
  const [, pre, name] = /^(?:([NSEW]|[NS][EW]) )?(.+)$/.exec(rest);
  if (
    /^(?:(?:US |STATE |COUNTY )?HIGHWAY|INTERSTATE) \d+$|^HIGHWAY [CE]470$|^MILKY WAY$|^COUNTY ROAD \d+[A-Z]?$/.test(
      name,
    )
  )
    // 100 E STATE HIGHWAY 1: E can be a direction or a letter of the number.
    return pre ? null : { ...place, name };
  // A type inside the name, a last number or letter, or a last direction can be a unit or a second street.
  if (
    /\d/.test(name.split(' ').at(-1)) ||
    RegExp(`.\\b(?:${type})\\b|(?:^| )(?:[A-Z]|[NS][EW]|ROAD|HIGHWAY|${written})$`).test(name)
  )
    return null;
  return { ...place, pre, name };
}
function validate(p) {
  const issued = p.ISSUED_DATE;
  for (const t of [p.APPLIED_DATE, p.COMPLETED_DATE])
    if (t != null && (!Number.isSafeInteger(t) || t % 86400000 !== 0))
      throw Error('Invalid permit date');
  if (
    (p.APPLIED_DATE != null && p.APPLIED_DATE > issued) ||
    (p.COMPLETED_DATE != null && p.COMPLETED_DATE < issued) ||
    (p.COMPLETED_DATE != null && p.STATUS_CURRENT !== 'COMP')
  )
    throw Error('Conflicting permit timeline');
  if (
    clean(p.JURISDICTION) !== 'DOUGLAS COUNTY' ||
    p.ORIGINAL_STATE !== 'CO' ||
    !present(p.ORIGINAL_ADDRESS_1) ||
    !present(p.ORIGINAL_CITY)
  )
    throw Error('Missing Douglas permit situs');
  const street = streetOf(clean(p.ORIGINAL_ADDRESS_1));
  const second = clean(p.ORIGINAL_ADDRESS_2);
  const unit = second.match(/^(?:UNIT |APT |STE |SUITE |# ?)([A-Z0-9-]+)$/)?.[1];
  if (
    !street ||
    /\b(?:UNIT|BLDG|APT|STE|SUITE|LOT|P O BOX)\b/.test(street.name) ||
    (second && !unit) ||
    (unit && street.unit && unit !== street.unit)
  )
    throw Error('Ambiguous street or unit');
  return normalized({
    ...street,
    unit: street.unit || unit,
    city: clean(p.ORIGINAL_CITY),
    zip: clean(p.ORIGINAL_ZIP).replace(/^(\d{5})-(\d{4})$/, '$1$2'),
  });
}
async function query(tools, where, fields) {
  const response = await tools.http.request({
    method: 'GET',
    url: endpoint,
    multiValueQueryString: {
      where: [where],
      outFields: [fields],
      returnGeometry: ['false'],
      f: ['json'],
    },
  });
  if (response.status !== 200) throw Error('Douglas permit HTTP ' + response.status);
  return { response, permits: rows(response.json()) };
}
export async function list({ from, to, tools, params = {} }) {
  if (!valid(from) || !valid(to) || from > to || Object.keys(params).length)
    throw Error('Expected only an inclusive issue date range');
  const result = [],
    seen = new Set();
  for (let ms = Date.parse(from); ms <= Date.parse(to); ms += 86400000) {
    const date = day(ms);
    const { permits } = await query(tools, selection(date), 'PERMIT_NUMBER,ISSUED_DATE');
    for (const p of permits) {
      const row = identity(p);
      if (row.issue_date !== date || seen.has(row.request_identifier))
        throw Error('Duplicate or out-of-range permit number');
      seen.add(row.request_identifier);
      result.push(row);
    }
  }
  return result;
}
export async function fetch({ input, tools, params = {} }) {
  if (
    !input ||
    Object.keys(input).sort().join() !== 'issue_date,request_identifier' ||
    !numberOk(input.request_identifier) ||
    !valid(input.issue_date) ||
    Object.keys(params).length
  )
    throw Error('Expected unchanged permit list row');
  const { response, permits } = await query(
    tools,
    selection(input.issue_date, input.request_identifier),
    '*',
  );
  if (permits.length !== 1) throw Error('Missing or duplicate permit');
  const p = permits[0],
    row = identity(p);
  if (row.request_identifier !== input.request_identifier || row.issue_date !== input.issue_date)
    throw Error('Permit differs from listed row');
  validate(p);
  await tools.capture.save('permit', response);
}
