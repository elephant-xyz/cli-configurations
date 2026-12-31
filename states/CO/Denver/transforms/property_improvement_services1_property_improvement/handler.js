const base = 'https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/ArcGIS/rest/services/';
const layers = {
  RESCON: ['ODC_DEV_RESIDENTIALCONSTPERMIT_P/FeatureServer/316', 'ResidentialConstruction'],
  COMMCON: ['ODC_DEV_COMMERCIALCONSTPERMIT_P/FeatureServer/317', 'CommercialConstruction'],
  DEMO: ['ODC_DEV_DEMOLITIONPERMIT_P/FeatureServer/318', 'Demolition'],
};
function date(ms) {
  if (ms == null) return null;
  if (!Number.isSafeInteger(ms) || ms <= 0) throw Error('Invalid permit date');
  return new Date(ms).toISOString().slice(0, 10);
}
const types = {
  ST: 'STREET',
  AVE: 'AVENUE',
  PL: 'PLACE',
  CT: 'COURT',
  DR: 'DRIVE',
  WAY: 'WAY',
  BLVD: 'BOULEVARD',
  PKWY: 'PARKWAY',
  RD: 'ROAD',
  LN: 'LANE',
  CIR: 'CIRCLE',
  TER: 'TERRACE',
  TRL: 'TRAIL',
  CRES: 'CRESCENT',
  HWY: 'HIGHWAY',
};
const typeOf = (word) =>
  word === 'AV' ? 'AVE' : Object.keys(types).find((t) => word === t || word === types[t]);
const compass = { N: 'NORTH', S: 'SOUTH', E: 'EAST', W: 'WEST' };
const placeholder =
  /^(?:UNKNOWN|UNASSIGNED|UNNAMED|NO ADDRESS|NONE|N\/?A|NULL|TBD|NOT ASSIGNED|VACANT|UNAVAILABLE)$/i;
// A street name has a letter and is not a placeholder.
const named = (name) => /[A-Z]/i.test(name || '') && !placeholder.test(name);
// The clerk can type the direction and the street type into the name too: "S" + "S SAMPLE ST" + "ST",
// or only there: "S SAMPLE ST". Each is read once. Any other direction or type is a conflict.
function split(dir, name, suffix) {
  const words = name.toUpperCase().replace(/\./g, '').split(' ');
  if (/^[NSEW]$/.test(words[0]) && words.length > 1) {
    const first = words.shift();
    if (dir && dir.toUpperCase() !== first) return null;
    dir = first;
  } else if (dir && words.length > 1 && words[0] === compass[dir.toUpperCase()]) words.shift();
  const typed = words.length > 1 && typeOf(words.at(-1));
  if (typed) {
    if (suffix && typeOf(suffix.toUpperCase()) !== typed) return null;
    words.pop();
    suffix ||= typed;
  }
  const street = words.join(' ');
  // Anything left over is not a street name. Before its own type a name can have a saint (ST SAMPLE),
  // the avenue of a parkway (6TH AVE), or another type in full (CIRCLE, WAGON TRAIL).
  const inner = typed === 'PKWY' ? / AVE(?:NUE)?$/ : /^(?:COURT|CIRCLE)$| TRAIL$/;
  const plain = street
    .replace(/^ST (?=.)/, '')
    .replace(typed ? inner : /$^/, (word) => (typeOf(word.trim()) === typed ? word : ''));
  const rest =
    /^(?:[NSEW]|[NS][EW]|APPRX|APPROX|BLDG|UNIT|APT|STE|SUITE|LOT|REAR|LOWR|UPPR|GAR|GARAGE|FL|FLR|FLOOR|\d+)$/;
  // Gar Way is a street.
  const fine = (word, i) =>
    /^[A-Z0-9'-]*$/.test(word) && !typeOf(word) && (!rest.test(word) || (i === 0 && word === 'GAR'));
  return named(plain || street) && plain.split(' ').every(fine)
    ? [dir, street, suffix]
    : null;
}
function address(r) {
  const clean = (s) => s?.trim().replace(/\s+/g, ' ') || null;
  let dir = clean(r.ADDRESS_STREETDIR),
    name = clean(r.ADDRESS_STREETNAME),
    suffix = clean(r.ADDRESS_STREETTYPE);
  const unitType = clean(r.ADDRESS_UNITTYPE),
    unit = clean(r.ADDRESS_UNIT);
  // Accela also publishes the unit before the designator.
  const written = (name) =>
    [
      [unitType, unit],
      [unit, unitType],
    ].map((parts) => [r.ADDRESS_NUMBER, dir, name, suffix, ...parts].filter(Boolean).join(' '));
  // The county's line can leave out a street type that is in both columns: "Sample Street" + "ST".
  const words = name?.toUpperCase().split(' ') || [];
  const twice =
    words.length > 1 && suffix && typeOf(words.at(-1)) === (typeOf(suffix.toUpperCase()) || null);
  const forms = written(name).concat(twice ? written(name.replace(/ \S+$/, '')) : []);
  const locationUnit = clean(r.LOCATION)?.match(
    /(?:\b(?:APT|STE|UNIT|SUITE)\b\s*#?\s*|#)([A-Z0-9-]+)\b/i,
  );
  if (
    !Number.isInteger(r.ADDRESS_NUMBER) ||
    r.ADDRESS_NUMBER <= 0 ||
    !named(name) ||
    placeholder.test(unit || '') ||
    (unitType && !unit) ||
    (locationUnit && locationUnit[1].toUpperCase() !== unit?.toUpperCase().replace(/^# ?/, '')) ||
    !forms.includes(clean(r.ADDRESS))
  )
    throw Error('Invalid or conflicting permit address');
  if (/^[NSEW]\.? /i.test(name) || twice || (dir && words[0] === compass[dir.toUpperCase()])) {
    const parts = split(dir, name, suffix);
    if (!parts) throw Error('Invalid or conflicting permit address');
    [dir, name, suffix] = parts;
  }
  // Denver's permit publication has no situs city or postal fields.
  return {
    country_code: 'US',
    state_code: 'CO',
    county_name: 'Denver',
    city_name: null,
    postal_code: null,
    plus_four_postal_code: null,
    street_number: String(r.ADDRESS_NUMBER),
    street_pre_directional_text: dir,
    street_name: name.toUpperCase(),
    street_suffix_type: suffix ? suffix[0].toUpperCase() + suffix.slice(1).toLowerCase() : null,
    street_post_directional_text: null,
    unit_identifier: unit,
    route_number: null,
  };
}
export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const manifest = input.captures;
  if (manifest.captures.length !== 1 || manifest.captures[0].name !== 'permit')
    throw Error('Expected one permit capture');
  const req = manifest.captures[0].request;
  const data = JSON.parse(await readCapture('permit'));
  if (data.error || data.exceededTransferLimit || data.features?.length !== 1)
    throw Error('Missing or ambiguous permit');
  const r = data.features[0].attributes;
  const id = r.PERMIT_NUM;
  const code = typeof id === 'string' && id.match(/^\d{4}-(RESCON|COMMCON|DEMO)-\d+$/)?.[1];
  const issued = date(r.DATE_ISSUED);
  const where = "PERMIT_NUM='" + id + "' AND DATE_ISSUED = DATE '" + issued + "'";
  if (
    !code ||
    !issued ||
    manifest.request_identifier !== id ||
    req.method !== 'GET' ||
    req.url !== base + layers[code][0] + '/query' ||
    req.multiValueQueryString?.where?.length !== 1 ||
    req.multiValueQueryString.where[0] !== where ||
    req.multiValueQueryString.outFields?.[0] !== '*'
  )
    throw Error('Permit identifier or date mismatch');
  const site = address(r);
  const schedule = r.SCHEDNUM;
  if (
    schedule &&
    (typeof schedule !== 'string' || !/^\d{13}$/.test(schedule) || /^0+$/.test(schedule))
  )
    throw Error('Invalid permit schedule');
  const action =
    code === 'DEMO'
      ? 'Remove'
      : { 'NEW BUILDING': 'New', ADDITION: 'Addition', 'ALTERATION/TENANT FINISH': 'Alteration' }[
          r.CLASS?.trim().toUpperCase()
        ] || null;
  const contractor = r.CONTRACTOR_NAME?.trim();
  const owner = /^HOME OWNER$/i.test(contractor);
  const closed = date(r.FINAL_DATE),
    received = date(r.DATE_RECEIVED),
    cancelled = date(r.CANCEL);
  if (
    (received && received > issued) ||
    (closed && closed < issued) ||
    (cancelled && cancelled < issued) ||
    (closed && cancelled)
  )
    throw Error('Conflicting permit dates');
  const improvement = {
    permit_number: id,
    improvement_type: action === 'Addition' ? 'BuildingAddition' : layers[code][1],
    improvement_action: action,
    application_received_date: received,
    permit_issue_date: issued,
    permit_close_date: closed,
    improvement_status: cancelled ? 'Cancelled' : closed ? 'Completed' : 'Permitted',
    completion_date: null,
    contractor_type: owner ? 'DIY' : null,
  };
  if (owner) improvement.is_owner_builder = true;
  // A negative amount is money given back, not a fee.
  if (Number.isFinite(r.PERMIT_FEE) && r.PERMIT_FEE >= 0) improvement.fee = r.PERMIT_FEE;
  async function link(type, from, to) {
    await writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to + '_' + type });
  }
  await writeJson('source_http_request_permit', req);
  async function emit(type, data) {
    await writeJson(type, data);
    await link(type + '_has_source_http_request', type, 'source_http_request_permit');
  }
  // Record which permit attribute fed each written field. Map only written fields: a missing one fails the transform.
  const trace = (key, entity, fields) => {
    for (const field of [].concat(fields))
      map('permit', ['features', 0, 'attributes', key], { entity, field });
  };
  // A direction or a type that is only in the name comes from there.
  for (const [key, field] of Object.entries({
    ADDRESS_NUMBER: 'street_number',
    ADDRESS_STREETDIR: 'street_pre_directional_text',
    ADDRESS_STREETNAME: 'street_name',
    ADDRESS_STREETTYPE: 'street_suffix_type',
    ADDRESS_UNIT: 'unit_identifier',
  }))
    if (site[field] != null)
      trace(String(r[key] ?? '').trim() ? key : 'ADDRESS_STREETNAME', 'normalized_address', field);
  await emit('normalized_address', site);
  trace('PERMIT_NUM', 'property_improvement', ['permit_number', 'improvement_type']);
  if (action === 'Addition') trace('CLASS', 'property_improvement', 'improvement_type');
  if (action)
    trace(code === 'DEMO' ? 'PERMIT_NUM' : 'CLASS', 'property_improvement', 'improvement_action');
  if (received) trace('DATE_RECEIVED', 'property_improvement', 'application_received_date');
  trace('DATE_ISSUED', 'property_improvement', 'permit_issue_date');
  if (closed) trace('FINAL_DATE', 'property_improvement', 'permit_close_date');
  // The status reads the cancel date, else the final date, else the issue date alone.
  const status = cancelled ? 'CANCEL' : closed ? 'FINAL_DATE' : 'DATE_ISSUED';
  trace(status, 'property_improvement', 'improvement_status');
  if (owner) trace('CONTRACTOR_NAME', 'property_improvement', ['contractor_type', 'is_owner_builder']);
  if (improvement.fee != null) trace('PERMIT_FEE', 'property_improvement', 'fee');
  await emit('property_improvement', improvement);
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address');
  if (schedule) {
    trace('SCHEDNUM', 'parcel', 'parcel_identifier');
    trace('SCHEDNUM', 'property', 'parcel_identifier');
    await emit('parcel', { parcel_identifier: schedule });
    await emit('property', {
      parcel_identifier: schedule,
      property_legal_description_text: null,
      property_type: 'LandParcel',
    });
    await link('parcel_has_property_improvement', 'parcel', 'property_improvement');
    await link('property_has_property_improvement', 'property', 'property_improvement');
  }
  if (/\b(?:INC|LLC|CORP|CORPORATION|COMPANY|LTD)\b/i.test(contractor)) {
    trace('CONTRACTOR_NAME', 'company', 'name');
    await emit('company', { name: contractor, sunbiz_document_number: null });
    await link('property_improvement_has_contractor', 'property_improvement', 'company');
  }
  await emit('file', {
    name: 'Denver permit ' + id,
    original_url:
      req.url +
      '?where=' +
      encodeURIComponent(where).replace(/'/g, '%27') +
      '&outFields=%2A&returnGeometry=true&outSR=4326&f=json',
  });
  await link('property_improvement_has_file', 'property_improvement', 'file');
}
