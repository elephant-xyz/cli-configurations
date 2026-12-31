const base = 'https://services1.arcgis.com/zdB7qR0BtYrg0Xpl/ArcGIS/rest/services/';
const layers = {
  RESCON: ['ODC_DEV_RESIDENTIALCONSTPERMIT_P/FeatureServer/316', 'ResidentialConstruction'],
  COMMCON: ['ODC_DEV_COMMERCIALCONSTPERMIT_P/FeatureServer/317', 'CommercialConstruction'],
  DEMO: ['ODC_DEV_DEMOLITIONPERMIT_P/FeatureServer/318', 'Demolition'],
};
// Some commercial permits of 2011 and 2012 have their address only as one text, 100 N SAMPLE ST 3,
// and the place in the building as building/floor/unit: /2/3. Read it when both name the same unit.
// A floor there (23RD) or a word (POND2) is not a unit.
function fromText(r) {
  const parts = ['NUMBER', 'STREETDIR', 'STREETNAME', 'STREETTYPE', 'UNITTYPE', 'UNIT'];
  if (parts.some((part) => r['ADDRESS_' + part] != null)) return r;
  const text = (s) => (s || '').trim().replace(/\s+/g, ' ');
  const [, number, dir, broadway, name, type, unit = ''] =
    text(r.ADDRESS).match(
      /^(\d+) (?:([NSEW]) )?(?:(BROADWAY)|(.+?) (AVE|BLVD|CIR|CT|DR|LN|PKWY|PL|RD|ST|WAY))(?: ([A-Z]|(?!\d+(?:ST|ND|RD|TH)$)[A-Z]{0,2}\d[A-Z0-9-]*))?$/i,
    ) || [];
  const place = (text(r.LOCATION) || '//').match(/^[^/]*\/[^/]*\/([^/]*)$/)?.[1].trim();
  if (!number || place !== unit || /^[NSEW]$/i.test(name)) return r;
  return {
    ...r,
    ADDRESS_NUMBER: Number(number),
    ADDRESS_STREETDIR: dir,
    ADDRESS_STREETNAME: broadway || name,
    ADDRESS_STREETTYPE: type,
    ADDRESS_UNIT: unit,
  };
}
function date(ms) {
  if (ms == null) return null;
  if (!Number.isSafeInteger(ms) || ms <= 0) throw Error('Invalid permit date');
  return new Date(ms).toISOString().slice(0, 10);
}
function address(r) {
  const clean = (s) => s?.trim().replace(/\s+/g, ' ') || null;
  const dir = clean(r.ADDRESS_STREETDIR),
    name = clean(r.ADDRESS_STREETNAME),
    suffix = clean(r.ADDRESS_STREETTYPE);
  const unitType = clean(r.ADDRESS_UNITTYPE),
    unit = clean(r.ADDRESS_UNIT);
  // Accela also publishes the unit before the designator.
  const street = [r.ADDRESS_NUMBER, dir, name, suffix];
  const forms = [
    [unitType, unit],
    [unit, unitType],
  ].map((parts) => street.concat(parts).filter(Boolean).join(' '));
  const locationUnit = clean(r.LOCATION)?.match(
    /(?:\b(?:APT|STE|UNIT|SUITE)\b\s*#?\s*|#)([A-Z0-9-]+)\b/i,
  );
  if (
    !Number.isInteger(r.ADDRESS_NUMBER) ||
    r.ADDRESS_NUMBER <= 0 ||
    !name ||
    !/[A-Z]/i.test(name) ||
    [name, unit].some(
      (x) =>
        x &&
        /^(?:UNKNOWN|UNASSIGNED|UNNAMED|NO ADDRESS|NONE|N\/?A|NULL|TBD|NOT ASSIGNED|VACANT|UNAVAILABLE)$/i.test(
          x,
        ),
    ) ||
    (unitType && !unit) ||
    (locationUnit && locationUnit[1].toUpperCase() !== unit?.toUpperCase()) ||
    !forms.includes(clean(r.ADDRESS))
  )
    throw Error('Invalid or conflicting permit address');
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
  const code = typeof id === 'string' && id.match(/^\d{4,6}-(RESCON|COMMCON|DEMO)-A?\d+$/)?.[1];
  const issued = date(r.DATE_ISSUED);
  const where = req.multiValueQueryString?.where?.[0];
  const next = issued && date(Date.parse(issued) + 86400000);
  if (
    !code ||
    !issued ||
    manifest.request_identifier !== id ||
    req.method !== 'GET' ||
    req.url !== base + layers[code][0] + '/query' ||
    req.multiValueQueryString?.where?.length !== 1 ||
    // Pages saved before the download asked for the whole day name the day alone.
    ![
      "PERMIT_NUM='" + id + "' AND DATE_ISSUED = DATE '" + issued + "'",
      `PERMIT_NUM='${id}' AND DATE_ISSUED >= DATE '${issued}' AND DATE_ISSUED < DATE '${next}'`,
    ].includes(where) ||
    req.multiValueQueryString.outFields?.[0] !== '*'
  )
    throw Error('Permit identifier or date mismatch');
  // In May 2015 the city stamped a few permits of 2002 to 2009 again. That is not their issue date.
  if (r.DATE_ISSUED % 86400000 && issued.slice(0, 4) - id.split('-')[0].slice(-4) >= 5)
    throw Error('Unlikely permit issue date');
  const typed = fromText(r);
  const site = address(typed);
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
  if (Number.isFinite(r.PERMIT_FEE)) improvement.fee = r.PERMIT_FEE;
  async function link(type, from, to) {
    await writeRelationship({ type, from, to, name: 'rel_' + from + '_' + to + '_' + type });
  }
  await writeJson('source_http_request_permit', req);
  async function emit(type, data) {
    await writeJson(type, data);
    await link(type + '_has_source_http_request', type, 'source_http_request_permit');
  }
  const column = (key) => (typed !== r && key.startsWith('ADDRESS_') ? 'ADDRESS' : key);
  // Record which permit attribute fed each written field. Map only written fields: a missing one fails the transform.
  const trace = (key, entity, fields) => {
    for (const field of [].concat(fields))
      map('permit', ['features', 0, 'attributes', column(key)], { entity, field });
  };
  for (const [key, field] of Object.entries({
    ADDRESS_NUMBER: 'street_number',
    ADDRESS_STREETDIR: 'street_pre_directional_text',
    ADDRESS_STREETNAME: 'street_name',
    ADDRESS_STREETTYPE: 'street_suffix_type',
    ADDRESS_UNIT: 'unit_identifier',
  }))
    if (site[field] != null) trace(key, 'normalized_address', field);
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
