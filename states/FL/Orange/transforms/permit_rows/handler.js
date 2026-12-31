const suffixes = Object.fromEntries(
  'Blvd Pike Ldg Cv Hwy Ave Row Cir Trl Way Aly Pkwy Dr Pt Lndg Rd Ter Bnd Plz St Ln Trce Gln Pl Path Run Xing Pass Mnr Sq Ct Loop Walk Grv'
    .split(' ')
    .map((s) => [s.toUpperCase(), s])
    .concat(
      'AV Ave,AVENUE Ave,BV Blvd,BOULEVARD Blvd,PY Pkwy,PARKWAY Pkwy,TL Trl,TRAIL Trl,CIRCLE Cir,TERRACE Ter,STREET St,STR St,DRIVE Dr,ROAD Rd,LANE Ln,COURT Ct,PLACE Pl,CROSSING Xing,WY Way,LP Loop,GLEN Gln,PZ Plz,PLAZA Plz,BL Blvd,BLV Blvd,COVE Cv,CR Cir,AL Aly,RN Run,RW Row,VLG Vlg,VILLAGE Vlg'
        .split(',')
        .map((s) => s.split(' ')),
    ),
);
const direction = /^[NS][EW]?$|^[EW]$/;

// The same form as transform `permits`. It also reads a unit without a label, a range, and a street without a number.
function address(line) {
  let text = line
    .toUpperCase()
    .replace(/(?:, *[A-Z ]+|[ ,]+ORLANDO),? FL(?: \d{5}.*)?$/, '')
    .replace(/\.(?= |$)/g, '')
    .replace(/(\d) (ST|ND|RD|TH)(?= (?:ST|AVE?)\b)/, '$1$2');
  let unit = null;
  text = text.replace(
    /[ ,]+(?:(?:#|(?:APT|UNIT|STE|SUITE)\b)[\s#-]*(.*)|((?:\d+[A-Z]* & )?\d+(?:ST|ND|RD|TH) FL(?:R|OOR)?\b.*))$/,
    (_, id, floor) => ((unit = (id ?? floor).trim() || null), ''),
  );
  const [, number = null, street] = /^(?:([1-9]\d*(?:-?[A-Z]| [A-DF-MO-RT-VX-Z](?=  )|\s*[-&/+]\s*\d+| 1\/2)?) +)?(.*)$/.exec(text.replace(/^[^A-Z1-9]+/, '').trim());
  const parts = street.split(/\s+/);
  // What follows the street's suffix and direction is a unit if it has a digit or is one letter.
  const end = parts.findLastIndex((s, i) => i && suffixes[s]);
  const from = end + 1 + (end > 0 && direction.test(parts[end + 1]));
  const rest = parts.slice(from).join(' ');
  if (
    number &&
    end > 0 &&
    !unit &&
    !/^(?:STATE|COUNTY)$/.test(parts[end - 1]) &&
    /^(?!\d\d-\d\d-\d\d-)[A-Z0-9][A-Z0-9 &+\/-]*$/.test(rest) &&
    (/\d/.test(rest) || rest.length === 1)
  ) {
    unit = rest;
    parts.splice(from);
  }
  const pre = parts.length > 1 && direction.test(parts[0]) ? parts.shift() : null;
  const post = parts.length > 1 && direction.test(parts.at(-1)) ? parts.pop() : null;
  const suffix = parts.length > 1 ? suffixes[parts.at(-1)] : null;
  if (suffix) parts.pop();
  const name = parts.join(' ');
  if (!(suffix ? /\w/ : /[A-Z]/).test(name) || (!number && (!suffix || /[&+/]| (?:TO|AND|COR) /.test(street)))) return null;
  return {
    street_number: number?.replace(/ (?!1\/)|\s{2,}/g, '') ?? null,
    street_name: name,
    street_suffix_type: suffix ?? null,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    unit_identifier: unit,
    route_number: null,
    city_name: null,
    state_code: 'FL',
    country_code: 'US',
    county_name: 'Orange',
    postal_code: null,
    plus_four_postal_code: null,
  };
}

// The city gives these to permits all over the city, the second one to 20,800 addresses on 5,500 streets.
const placeholders = ['000000000000000', '312130317400021'];
const types = {
  'Building Permit': 'GeneralBuilding',
  'Demolition Permit': 'Demolition',
  'Mechanical Permit': 'MechanicalHVAC',
  'Fire Permit': 'FireProtectionSystem',
  Electrical: 'Electrical',
  'Low Voltage Stickers': 'Electrical',
  Plumbing: 'Plumbing',
  GAS: 'GasInstallation',
  History: null,
  Engineering: null,
  'Move Permit': null,
};
const worktypes = {
  'Building Permit': {
    Sign: null,
    Tent: null,
    Dumpster: null,
    Roof: 'Roofing',
    Fence: 'Fencing',
    SFR: 'ResidentialConstruction',
    Pool: 'PoolSpaInstallation',
    Addition: 'BuildingAddition',
    Solar: 'Solar',
  },
  // Tanks, and the fire department's permits for events, burns and materials.
  'Fire Permit': {
    TankIns: null,
    TankRem: null,
    'FD-TPA': null,
    'FD-SEP': null,
    'FD-DCF': null,
    'FD-HazMat': null,
    'FD-OB': null,
  },
  Electrical: { Solar: 'Solar' },
  Plumbing: { Solar: 'Solar', Irrigation: 'LandscapeIrrigation' },
  History: {
    RESB: 'ResidentialConstruction',
    Comm: 'CommercialConstruction',
    ELE: 'Electrical',
    MEC: 'MechanicalHVAC',
    FIR: 'FireProtectionSystem',
    PLM: 'Plumbing',
    GAS: 'GasInstallation',
    MOV: 'StructureMove',
    DEM: 'Demolition',
  },
  Engineering: { SiteWO: 'SiteDevelopment', MassG: 'SiteDevelopment', Paving: 'SiteDevelopment' },
};
const actions = {
  New: 'New',
  Alt: 'Alteration',
  Alteration: 'Alteration',
  Repair: 'Repair',
  Addition: 'Addition',
};
const statuses = {
  Finaled: 'Completed',
  Completed: 'Completed',
  Hold: 'OnHold',
  HardHold: 'OnHold',
  Hardhold: 'OnHold',
  'Stop Work': 'OnHold',
};
const day = (value) => (value ? /^\d{4}-\d\d-\d\d(?=T00:00:00\.000$)/.exec(value)[0] : null);

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const row = JSON.parse(await readCapture('permit'));
  const source = input.captures.captures[0].request;
  const doc = input.capture_documents.permit;
  if (!(row.application_type in types)) return reject('INVALID_PERMIT_TYPE');
  const lines = row.permit_address.split('\n').map(address);
  const situs = lines.find((line) => line?.street_number) ?? lines.find(Boolean);
  if (!situs) return reject('NO_USABLE_ADDRESS');
  const issued = day(row.issue_permit_date);
  const final = day(row.final_date);
  const byWork = worktypes[row.application_type] ?? {};
  const permit = {
    permit_number: row.permit_number,
    permit_issue_date: issued,
    final_inspection_date: final && issued && final < issued ? null : final,
    improvement_type:
      row.worktype in byWork ? byWork[row.worktype] : types[row.application_type],
    improvement_action: actions[row.worktype] ?? null,
    improvement_status:
      statuses[row.application_status] ??
      (row.application_status === 'Open' && issued ? 'Permitted' : null),
    completion_date: null,
    contractor_type: null,
  };
  // A permit can name several parcels. The schema links it to one, so take the first. The document has them all.
  const parcel = row.parcel_number
    .split(' * ')
    .find((id) => /^\d{6}[A-Z0-9]{9}$/.test(id) && !placeholders.includes(id));
  const link = (type, from, to, name = type) => writeRelationship({ type, name, from, to });
  await writeJson('source_http_request', source);
  await link(
    'source_http_request_has_source_document',
    'source_http_request',
    doc,
    'source_http_request_has_source_document_source_http_request',
  );
  await writeJson('property_improvement', permit);
  await link('property_improvement_has_source_http_request', 'property_improvement', 'source_http_request');
  await writeJson('normalized_address', situs);
  await link('normalized_address_has_source_http_request', 'normalized_address', 'source_http_request');
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address');
  // Each field comes from the permit row's column. A null field maps nothing.
  const cell = (column, entity, field) => map('permit', [column], { entity, field });
  const fields = [
    ['permit_number', 'permit_number'],
    ['issue_permit_date', 'permit_issue_date'],
    ['final_date', 'final_inspection_date'],
    ['application_type', 'improvement_type'],
    ['worktype', 'improvement_type', row.worktype in byWork],
    ['worktype', 'improvement_action'],
    ['application_status', 'improvement_status'],
  ];
  for (const [column, field, used = true] of fields)
    if (permit[field] != null && used) cell(column, 'property_improvement', field);
  for (const [field, value] of Object.entries(situs))
    if (value != null && (field.startsWith('street_') || field === 'unit_identifier'))
      cell('permit_address', 'normalized_address', field);
  if (parcel) {
    await writeJson('parcel', { parcel_identifier: parcel });
    cell('parcel_number', 'parcel', 'parcel_identifier');
    await link('parcel_has_source_http_request', 'parcel', 'source_http_request');
    await link('parcel_has_property_improvement', 'parcel', 'property_improvement');
  }
}
