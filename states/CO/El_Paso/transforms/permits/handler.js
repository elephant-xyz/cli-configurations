// ArcGIS returns epoch milliseconds. Use Denver's local calendar date at issuance.
function issueDate(ms) {
  if (!Number.isSafeInteger(ms) || !Number.isFinite(new Date(ms).getTime()))
    return null;
  const year = new Date(ms).getUTCFullYear();
  const sunday = (month, day, hour) => {
    const start = Date.UTC(year, month, day, hour);
    return start + ((7 - new Date(start).getUTCDay()) % 7) * 86400000;
  };
  const start = year >= 2007 ? sunday(2, 8, 9) : sunday(3, year >= 1987 ? 1 : 24, 9);
  const end = year >= 2007 ? sunday(10, 1, 8) : sunday(9, 25, 8);
  const offset = ms >= start && ms < end ? 6 : 7;
  return new Date(ms - offset * 3600000).toISOString().slice(0, 10);
}

// Record which layer attributes fed each written permit field in the work ledger. Call it only for written
// fields: a mapped field missing from its output fails the transform.
function mapPermit(from, p, address, improvement, half) {
  from('StreetState', 'normalized_address', 'state_code');
  if (address.city_name) from('StreetCity', 'normalized_address', 'city_name');
  if (address.postal_code) from('StreetZip', 'normalized_address', 'postal_code');
  if (address.plus_four_postal_code) from('StreetZip', 'normalized_address', 'plus_four_postal_code');
  from('AddressLow', 'normalized_address', 'street_number');
  if (p.AddressHigh > p.AddressLow) from('AddressHigh', 'normalized_address', 'street_number');
  if (half) from('AddressSuite', 'normalized_address', 'street_number');
  from('StreetName', 'normalized_address', 'street_name');
  if (address.street_pre_directional_text) from('StreetDir', 'normalized_address', 'street_pre_directional_text');
  if (address.street_suffix_type) from('StreetType', 'normalized_address', 'street_suffix_type');
  if (address.unit_identifier) from('AddressSuite', 'normalized_address', 'unit_identifier');
  from('PermitNum', 'property_improvement', 'permit_number');
  from('PermitDate', 'property_improvement', 'permit_issue_date');
  if (improvement.improvement_type) from('ProjectDesc', 'property_improvement', 'improvement_type');
  if (improvement.improvement_action) from('ProjectDesc', 'property_improvement', 'improvement_action');
  if (improvement.improvement_action === 'New') from('ProjectCode', 'property_improvement', 'improvement_action');
  if (improvement.improvement_status) from('PermitStatus', 'property_improvement', 'improvement_status');
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, skip, map }) {
  const { captures, request_identifier: number } = input.captures;
  const capture = captures[0];
  const request = capture?.request;
  const query = request?.multiValueQueryString?.where;
  if (captures.length !== 1 || !['permit', 'repeat'].includes(capture.name) || request?.method !== 'GET' ||
      request.url !== 'https://maps.pprbd.org/server/rest/services/Permits_Full_B_WM/MapServer/0/query' ||
      typeof number !== 'string' || !/^[A-Z0-9]+$/.test(number) || query?.length !== 1 ||
      query[0] !== "PermitNum='" + number + "'") throw Error('Expected one PPRBD permit request');
  const data = JSON.parse(await readCapture(capture.name));
  // The layer repeats some permits with a later date. The first entry is the permit.
  const entries = (data.features ?? []).map(f => f.attributes).sort((a, b) => a.PermitDate - b.PermitDate);
  const p = entries[0];
  const facts = ({ OBJECTID, PermitDate, ...rest }) => JSON.stringify(rest);
  if (entries.some(entry => facts(entry) !== facts(p))) return reject('CONFLICTING_PERMIT_RECORDS');
  if (capture.name === 'repeat') return skip('REPEATED_PERMIT');
  if (data.error || data.exceededTransferLimit ||
      !Number.isInteger(p?.OBJECTID) || p.PermitNum !== number || p.PermitDept !== 'B' ||
      !(p.EPC_BOCC_DistrictNum > 0) || p.StreetState !== 'CO')
    return reject('INVALID_PERMIT_RECORD');
  if (/\(TEST\)/i.test(p.ProjectDesc)) return reject('TEST_PERMIT');

  const field = value => String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  const street = field(p.StreetName);
  const direction = field(p.StreetDir);
  const zip = /^(8[01]\d{3})(?:-(\d{4}))?$/.exec(field(p.StreetZip));
  const suffix = 'Blvd Pike Vw Cv Hwy Est Ave Rdg Cir Trl Way Aly Pkwy Cmn Dr Pt Hts Rd Ter Bnd Cres St Ln Park Gdns Gln Pl Path Vis Run Xing Pass Mnr Sq Ct Loop Grv Expy Plz'
    .split(' ').find(s => s.toUpperCase() === field(p.StreetType));
  const city = field(p.StreetCity);
  const suite = field(p.AddressSuite).replace(/^(?:#|UNIT |APT |STE |SUITE )\s*/, '')
    .replace(/^(?:(?:UNIT|APT|STE|SUITE)\. ?#?|#)(?=[A-Z0-9])/, '')
    .replace(/^(?:BLDG|BLD|BUILDING)(?:\. ?| )#?(?=[A-Z0-9]+(?:-[A-Z0-9]+)*$)/, 'BLDG ');
  // "100 OAK ST [FTN]" names the permit's own town, Fountain, sometimes cut off: "(FOUN".
  const tag = /^[[(]([A-Z .]+)[\])]?$/.exec(suite)?.[1].replace(/\./g, '');
  const town = tag && ((tag.length > 2 && city.startsWith(tag)) || tag === city.replace(/\B[A-Z]| /g, '') || (tag === 'FTN' && city === 'FOUNTAIN'));
  // "1/2" belongs to the house number.
  const half = suite === '1/2' && p.AddressHigh === p.AddressLow;
  // Some suites repeat another part of the address or say nothing.
  const unit = town || half || [field(p.StreetType), zip?.[1], 'CO', 'COLORADO', '0', 'NA', 'SAME'].includes(suite) ? '' : suite;
  if (!Number.isInteger(p.AddressLow) || p.AddressLow < 1 || !(Number.isInteger(p.AddressHigh) && p.AddressHigh >= p.AddressLow) ||
      !/^[A-Z0-9 .'-]+$/.test(street) || !/[A-Z]/.test(street) ||
      /^(?:N|S|E|W|NE|NW|SE|SW)\b|\b(?:N|S|E|W|NE|NW|SE|SW)$/.test(street) ||
      /\b(?:UNIT|APT|STE|SUITE|BLDG|UNKNOWN|NULL|UNASSIGNED|NONE|TBD|NO ADDRESS)\b/.test(street) ||
      (direction && !/^(N|S|E|W|NE|NW|SE|SW)$/.test(direction)) ||
      (field(p.StreetType) && !suffix) ||
      (unit && (!/^(?:BLDG )?[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(unit) || /^(UNKNOWN|TBD|NONE)$/.test(unit))))
    return reject('INVALID_PERMIT_SITUS');
  // The layer writes the county, or zeros, where it has no city, ZIP or parcel.
  const normalized = {
    country_code: 'US', state_code: p.StreetState, county_name: 'El Paso',
    city_name: city === 'EL PASO COUNTY' ? null : city || null, postal_code: zip?.[1] || null,
    plus_four_postal_code: zip?.[2] || null,
    street_number: p.AddressLow + (p.AddressHigh > p.AddressLow ? '-' + p.AddressHigh : '') + (half ? ' 1/2' : ''),
    street_name: street, street_pre_directional_text: direction || null,
    street_post_directional_text: null, street_suffix_type: suffix || null,
    unit_identifier: unit || null, route_number: null,
  };
  const issued = issueDate(p.PermitDate);
  if (!issued) return reject('INVALID_PERMIT_DATE');
  const at = data.features.findIndex((f) => f.attributes === p);
  const from = (key, entity, field) => map(capture.name, ['features', at, 'attributes', key], { entity, field });
  async function link(type, from, to) {
    await writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to });
  }
  const name = 'property_improvement';
  const source = 'source_http_request';
  await writeJson(source, request);
  const document = input.capture_documents?.[capture.name];
  if (document) await link('source_http_request_has_source_document', source, document);
  await writeJson('normalized_address', normalized);
  await link('normalized_address_has_source_http_request', 'normalized_address', source);
  const description = p.ProjectDesc?.toUpperCase() || '';
  const roof = /\bRE[ -]?ROOF\b/.test(description);
  const residential = /^(RESIDENCE|RES-MODULAR)$/.test(description);
  const type = roof
    ? 'Roofing'
    : /\bSOLAR\b/.test(description)
      ? 'Solar'
      : residential
        ? 'ResidentialConstruction'
        : null;
  // F is Finaled. Locked and Pending do not establish a project phase.
  const status = { F: 'Completed', O: 'Permitted' };
  const improvement = {
    permit_number: p.PermitNum,
    permit_issue_date: issued,
    improvement_type: type,
    improvement_action:
      roof && /REPLACE|TEAR OFF/.test(description)
        ? 'Replacement'
        : residential && p.ProjectCode === '101'
          ? 'New'
          : null,
    improvement_status: status[p.PermitStatus] ?? null,
    completion_date: null,
    contractor_type: null,
  };
  mapPermit(from, p, normalized, improvement, half);
  await writeJson(name, improvement);
  const parcel = p.parcel;
  await link('property_improvement_has_source_http_request', name, source);
  await link('property_improvement_has_address', name, 'normalized_address');
  if (typeof parcel === 'string' && /^(?!0+$)\d{10}$/.test(parcel)) {
    from('parcel', 'parcel', 'parcel_identifier');
    await writeJson('parcel', { parcel_identifier: parcel });
    await link('parcel_has_property_improvement', 'parcel', name);
    await link('parcel_has_source_http_request', 'parcel', source);
  }
}
