// Adams County Eye on Adams. Only this permit feature supplies property facts.
const url =
  'https://services3.arcgis.com/4PNQOtAivErR7nbT/ArcGIS/rest/services/Building_Permits_Eye_On_Adams/FeatureServer/0/query';
const clean = (value) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
const upper = (value) => clean(value).toUpperCase();

// A finished permit was issued too. `Closed` alone does not say so, but the county's building records show that
// new houses with it were built as often as those with an issued permit (479 of 522 parcels, 2016 to 2023).
// For garages and barns they do not, so every other `Closed` permit is left out, like `Case Closed`.
// `Closed` does not say what became of the work.
const statuses = new Map([
  ['Permit Issued', 'Permitted'],
  ['Case Finaled', 'Completed'],
  ['C of O Issued', 'Completed'],
  ['CO Issued', 'Completed'],
  ['Closed', null],
]);

function work(row) {
  const text = upper([row.TypeOfWork, row.Description].join(' '));
  // Name the text attributes a pattern matched in.
  const matched = (pattern) =>
    ['TypeOfWork', 'Description'].filter((k) => pattern.test(upper(row[k])));
  const types = [
    [/\b(?:WATER HEATER|PLUMBING|SEWER)\b/, 'Plumbing'],
    [/\b(?:FURNACE|HVAC|AIR CONDITION(?:ER|ING))\b/, 'MechanicalHVAC'],
    [/\b(?:ROOFING|REROOF|SHINGLES)\b/, 'Roofing'],
    [/\b(?:ELECTRICAL|WIRE NEW SERVICE|ELECTRIC SERVICE)\b/, 'Electrical'],
    [/\b(?:DEMOLITION|DEMOLISH)\b/, 'Demolition'],
    [/\bSOLAR\b/, 'Solar'],
  ].filter(([pattern]) => pattern.test(text));
  const category = clean(row.ClassOfWork);
  const improvement_action = [
    'New',
    'Replacement',
    'Repair',
    'Alteration',
    'Addition',
    'Remove',
  ].includes(category)
    ? category
    : !category && /\b(?:REPLACE|REPLACEMENT|R&R)\b/.test(text)
      ? 'Replacement'
      : !category && /\bWIRE NEW SERVICE\b/.test(text)
        ? 'New'
        : null;
  const improvement_type =
    types.length === 1
      ? types[0][1]
      : category === 'Addition'
        ? 'BuildingAddition'
        : 'GeneralBuilding';
  const result = { improvement_action, improvement_type };
  // Keep the attributes each value was read from, hidden from the written entity.
  const sources = {
    improvement_action:
      improvement_action && improvement_action === category
        ? ['ClassOfWork']
        : improvement_action === 'Replacement'
          ? matched(/\b(?:REPLACE|REPLACEMENT|R&R)\b/)
          : improvement_action === 'New'
            ? matched(/\bWIRE NEW SERVICE\b/)
            : [],
    improvement_type:
      types.length === 1 ? matched(types[0][0]) : category === 'Addition' ? ['ClassOfWork'] : [],
  };
  Object.defineProperty(result, 'sources', { value: sources, enumerable: false });
  return result;
}

const types = {
  ...{ AV: 'AVE', AVENUE: 'AVE', BOULEVARD: 'BLVD', CIRCLE: 'CIR', COURT: 'CT', CRT: 'CT' },
  ...{ DRIVE: 'DR', LANE: 'LN', PLACE: 'PL', ROAD: 'RD', STREET: 'ST' },
};
for (const type of ['AVE', 'BLVD', 'CIR', 'CT', 'DR', 'LN', 'PKWY', 'PL', 'RD', 'ST', 'WAY'])
  types[type] = type;
const directions = { N: 'N', S: 'S', E: 'E', W: 'W', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' };
// The county gives these streets no type.
const typeless =
  /^(?:(?:HIGHWAY|HWY|INTERSTATE) (?:\d+|E-470)|I-\d+|VALLEY HIGHWAY|EXPLORADOR CALLE)$/;
// Some permits have the whole street in its name: `E. 1st Ave #2` with no direction and no type.
function streetOf(row) {
  let direction = upper(row.StreetDirection);
  let type = upper(row.StreetSuffix);
  // `PKYN` is Parkway North.
  const post = /^PKY([NS])$/.exec(type)?.[1] ?? null;
  if (post) type = 'PKWY';
  const [, text, numbered, plain] =
    /^(.+?)(?: ?# ?([A-Z0-9]+(?:-[A-Z0-9]+)*)| (\d+-\d+|[A-Z]\d{3}))?$/.exec(
      upper(row.StreetName),
    ) ?? [];
  if (!text) return;
  const words = text
    .replace(/^([NSEW])\. ?/, '$1 ')
    .replace(/\.(?= |$)/g, '')
    .split(' ');
  const last = types[words.at(-1)];
  if (last && words.length > 1 && (!type || type === last)) {
    type = last;
    words.pop();
  }
  // `East St` is a street with the name East.
  const first = directions[words[0]];
  if (first && words.length > 1) {
    if (direction && direction !== first) return;
    direction = first;
    words.shift();
  }
  // `1st Ave` with the type `St` is neither.
  if (words.length > 1 && types[words.at(-1)] === 'AVE') return;
  const name = words.join(' ');
  if (!type && !typeless.test(name)) return;
  return { direction, name, type, post, unit: numbered ?? plain ?? null };
}

export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures;
  const request = captures[0]?.request;
  if (
    captures.length !== 1 ||
    captures[0].name !== 'permit' ||
    request?.url !== url ||
    request.method !== 'GET'
  )
    throw Error('Expected a single Adams permit capture');
  const data = JSON.parse(await readCapture('permit'));
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1)
    throw Error('Missing or ambiguous permit');
  const row = data.features[0].attributes;
  const id = row.RecordID_;
  if (
    !/^BDP\d{2}-\d+$/.test(id) ||
    id !== input.captures.request_identifier ||
    request.multiValueQueryString?.where?.join() !== "RecordID_='" + id + "'" ||
    !statuses.has(row.ApplicationStatus) ||
    row.REC_STATUS !== 'A' ||
    !Number.isSafeInteger(row.CaseOpened) ||
    new Date(row.CaseOpened).toISOString().slice(0, 4) !== row.Year
  )
    throw Error('Permit identity, date or status mismatch');
  if (
    row.ApplicationStatus === 'Closed' &&
    !(
      row.ClassOfWork === 'New' &&
      ['Single Family Dwelling', 'Modular Home'].includes(row.TypeOfWork)
    )
  )
    throw Error('Closed permit that is not for a new house');
  const status = statuses.get(row.ApplicationStatus);
  // The county also closes permits without work, and says so in the text.
  if (
    status !== 'Permitted' &&
    /^\W*VOID\b|\b(?:WITHDRAWN|PERMIT CANCELL?ED|DUPLICATE PERMIT)\b/.test(upper(row.Description))
  )
    throw Error('Finished permit without work');
  const number = String(row.HouseNumber),
    street = streetOf(row);
  const line = upper(
    [number, row.StreetDirection, row.StreetName, row.StreetSuffix].map(clean).join(' '),
  );
  if (
    !/^[1-9]\d*$/.test(number) ||
    !street ||
    !/[A-Z]/.test(street.name) ||
    !/^[A-Z0-9 '-]+$/.test(street.name) ||
    !/^[A-Z]*$/.test(street.type) ||
    (street.direction && !/^(?:[NS]?[EW]|N|S)$/.test(street.direction)) ||
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|VACANT|NONE|NULL|TBD|NO ADDRESS|UNNAMED|NOT ASSIGNED|UNIT|APT|STE|SUITE|SPACE|LOT|BUILDING|BLDG)\b/.test(
      line,
    ) ||
    line !== upper(row.CombinedAddress)
  )
    throw Error('Missing or conflicting permit situs');
  const source = 'source_http_request_permit';
  await writeJson(source, request);
  async function link(type, from, to) {
    await writeRelationship({ name: 'rel_' + from + '_' + to, type, from, to });
  }
  async function entity(key, data) {
    await writeJson(key, data);
    await link(key + '_has_source_http_request', key, source);
  }
  // Record which permit attribute fed each written field. Map only written fields: a missing one fails the transform.
  const trace = (key, entity, fields) => {
    for (const field of [].concat(fields))
      map('permit', ['features', 0, 'attributes', key], { entity, field });
  };
  const item = 'property_improvement';
  const kind = work(row);
  trace('RecordID_', item, 'permit_number');
  if (status) trace('ApplicationStatus', item, 'improvement_status');
  for (const [field, keys] of Object.entries(kind.sources))
    if (kind[field] != null) for (const key of keys) trace(key, item, field);
  // CaseOpened identifies the search day. There is no issuance or completion date.
  await entity(item, {
    permit_number: id,
    improvement_status: status,
    ...kind,
    completion_date: null,
    contractor_type: null,
  });
  trace('HouseNumber', 'normalized_address', 'street_number');
  trace('StreetName', 'normalized_address', 'street_name');
  // A blank column means that the direction or the type was read from the street name.
  if (street.direction)
    trace(
      clean(row.StreetDirection) ? 'StreetDirection' : 'StreetName',
      'normalized_address',
      'street_pre_directional_text',
    );
  if (street.type)
    trace(
      clean(row.StreetSuffix) ? 'StreetSuffix' : 'StreetName',
      'normalized_address',
      'street_suffix_type',
    );
  if (street.post) trace('StreetSuffix', 'normalized_address', 'street_post_directional_text');
  if (street.unit) trace('StreetName', 'normalized_address', 'unit_identifier');
  await entity('normalized_address', {
    country_code: 'US',
    state_code: 'CO',
    county_name: 'Adams',
    city_name: null,
    postal_code: null,
    plus_four_postal_code: null,
    street_number: number,
    street_name: street.name,
    street_pre_directional_text: street.direction || null,
    street_post_directional_text: street.post,
    street_suffix_type: street.type ? street.type[0] + street.type.slice(1).toLowerCase() : null,
    unit_identifier: street.unit,
    route_number: null,
  });
  await link('property_improvement_has_address', item, 'normalized_address');
  // M0000001 is the account of a mobile home, not a parcel.
  const parcel = upper(row.Parcel_);
  if (parcel && !/^(?:M\d{7}|N\/?A|TBD)$/.test(parcel)) {
    if (typeof row.Parcel_ !== 'string' || !/^(?!0{13})[A-Z0-9]{13}$/.test(parcel))
      throw Error('Invalid permit parcel');
    await entity('parcel', { parcel_identifier: parcel });
    await link('parcel_has_property_improvement', 'parcel', item);
    const property = {
      parcel_identifier: parcel,
      property_type: 'LandParcel',
      property_legal_description_text: null,
      subdivision: clean(row.Subdivision) || null,
    };
    if (row.BuildingUse === 'Single Family') property.property_type = 'SingleFamily';
    if (
      ['Single Family', 'Residential'].includes(row.BuildingUse) ||
      /^34 - Res\./.test(row.CensusCode)
    )
      property.property_usage_type = 'Residential';
    trace('Parcel_', 'parcel', 'parcel_identifier');
    trace('Parcel_', 'property', 'parcel_identifier');
    if (property.subdivision) trace('Subdivision', 'property', 'subdivision');
    if (property.property_type === 'SingleFamily')
      trace('BuildingUse', 'property', 'property_type');
    if (property.property_usage_type)
      trace(
        ['Single Family', 'Residential'].includes(row.BuildingUse) ? 'BuildingUse' : 'CensusCode',
        'property',
        'property_usage_type',
      );
    await entity('property', property);
    await link('property_has_property_improvement', 'property', item);
  }
  if (row.LinkToAccela) {
    // The link holds a number of the permit site, which often differs from the permit number. The
    // site cannot be checked, so only a link with the same number is published.
    const expected =
      'https://aca-prod.accela.com/ADAMSCO/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=' +
      id.slice(3, 5) +
      'BDP&capID2=00000&capID3=' +
      id.slice(6).padStart(5, '0');
    if (row.LinkToAccela !== expected) return;
    await entity('file', {
      document_type: 'BuildingPermit',
      name: 'Adams County building permit ' + id,
      original_url: row.LinkToAccela,
    });
    await link('property_improvement_has_file', item, 'file');
  }
}
