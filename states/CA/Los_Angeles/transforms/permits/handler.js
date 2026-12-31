// `permits` and every `*_permit_rows` are the same file, so that a permit gets the same facts from the list and the pages.
const suffixes = Object.fromEntries(
  ('AVE Ave,AV Ave,AVENUE Ave,ST St,STREET St,BLVD Blvd,BOULEVARD Blvd,DR Dr,DRIVE Dr,RD Rd,ROAD Rd,CT Ct,COURT Ct,' +
    'WAY Way,WY Way,PL Pl,PLACE Pl,LN Ln,LANE Ln,CIR Cir,CIRCLE Cir,TER Ter,TERRACE Ter,HWY Hwy,HIGHWAY Hwy,' +
    'PKWY Pkwy,PARKWAY Pkwy,TRL Trl,TRAIL Trl,SQ Sq,SQUARE Sq,PLZ Plz,PLAZA Plz,ALY Aly,ALLEY Aly,LOOP Loop,WALK Walk')
    .split(',').map(s => s.split(' ')));
const directions = { N: 'N', S: 'S', E: 'E', W: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W',
  // The city cuts long lines.
  NORT: 'N', NOR: 'N', SOUT: 'S', SOU: 'S', EAS: 'E', EA: 'E', WES: 'W', WE: 'W' };

function address(line, zip) {
  // "100", "100 1/2", "100-102", "100-100 1/2" and "100 1/4-1/2" are house numbers as the city prints them.
  const [, number, rest] = /^([1-9]\d*[A-Z]?(?: \d\/\d)?(?:-(?:\d+[A-Z]?(?: \d\/\d)?|\d\/\d))?) (.+)$/
    .exec((line ?? '').toUpperCase().replace(/[."()]/g, '').replace(/'(\w)'|'(?=S\b)/g, '$1').replace(/,/g, ' ')
      .replace(/\s+/g, ' ').trim().replace(/^(\d+) -+(?=\d)/, '$1-')) ?? [];
  if (!number) return null;
  // "100 #4 N SAMPLE PL" and "100 1-5 W SAMPLE AVE" have the unit before the street. "AVE 41" is Avenue 41.
  // "TEMP" or "TPP" at the end is a temporary power pole.
  const street = rest.replace(/ (?:TE?MP|TEMPORARY|TPP)(?: (?:CONSTRUCTION|POWER|POLE|SERVICE|GENERATOR|OVERHEAD))*(?: ?#? ?\d+)?$/, '').replace(/^(#\S+|\d\S*(?= [NSEW] )) (.+)$/, '$2 $1').replace(/^((?:[NSEW] )?)AVE? (?=\d)/, '$1AVENUE ');
  const label = street.search(/ (?:UNIT|APT|APARTMENT|STE|SUITE|BLDG|BUILDING|SPACE|LOT|FLOOR|FLR|LEVEL|NO(?= \d))(?![A-Z])| ?#/);
  let unit = label < 0 ? '' : street.slice(label);
  const parts = (label < 0 ? street : street.slice(0, label)).split(' ');
  // "WEST BLVD" is a street name.
  const pre = parts.length > 1 && !(parts[0].length > 1 && suffixes[parts[1]]) && directions[parts[0]] || null;
  if (pre) parts.shift();
  // The unit follows the suffix and its direction. One letter after "N SAMPLE AVE" is a unit, not a second direction.
  // "9 ST" in "GRAND AVE 9 ST FL" is not a street with a suffix.
  const end = parts.findLastIndex((s, i) => i && suffixes[s] && !/^\d+$/.test(parts[i - 1]));
  const named = /^(?:AVENUE (?:\d+|OF THE STARS)|BROADWAY)(?= |$)/.exec(parts.join(' '))?.[0].split(' ').length;
  // Without a suffix, a unit starts with a digit ("CENTURY PARK EAST 1200").
  const from = end > 0 ? end + 1 + (parts[end + 1] in directions && parts[end + 1].length > (pre ? 1 : 0)) :
    named ?? parts.findIndex((s, i) => i && /^\d/.test(s));
  if (from > 0) unit = parts.splice(from).join(' ') + unit;
  const post = parts.length > 1 && directions[parts.at(-1)] || null;
  if (post) parts.pop();
  const suffix = parts.length > 1 && suffixes[parts.at(-1)] || null;
  if (suffix) parts.pop();
  const name = parts.join(' ');
  if (/^(?:[^A-Z\d]|UNKNOWN\b)/.test(name) || !suffix && (!/[A-Z]/.test(name) || directions[name])) return null;
  unit = unit.replace(/#/g, ' ').replace(/^ *(?:UNIT|APT|APARTMENT|STE|SUITE|NO(?= [A-Z]?-?\d))(?![A-Z])[ -]*/, '').replace(/\s+/g, ' ').trim();
  const postal = /^(\d{5})(?:-(\d{4}))?$/.exec(zip);
  return {
    street_number: number, street_pre_directional_text: pre,
    // The schema refuses a street that is named like a direction, such as "E ST".
    street_name: /\b(?:NE|NW|SE|SW)\b|^[ENSW]\b(?! [A-Z]\b)|^[NS] [EW]\b|\b[ENSW]$/.test(name) ? null : name,
    street_suffix_type: suffix, street_post_directional_text: post,
    unit_identifier: /^(?:N\/?A|NONE|TBD|VACANT)?$/.test(unit) ? null : unit,
    route_number: null, city_name: null, county_name: 'Los Angeles', state_code: 'CA', country_code: 'US',
    postal_code: postal?.[1] ?? null, plus_four_postal_code: postal?.[2] ?? null,
  };
}

// Leaves out what the permit does not do ("no foundation replacement"), auto repair shops and doors inside the building.
const work = (text = '') => text
  .replace(/\b(?:no|not|without) (?:(?:(?!permits?\b)[a-z-]+ ){0,3}(?:replacement|change[- ]?outs?|repairs?|alterations?|remodel(?:ing)?|re-?roofing|roofing|revisions?)|replac(?:ed?|ing)|re-?roof)\b/gi, '')
  .replace(/\b(?:auto(?:motive|mobile)?|vehicle|car|truck|tire|body)s? repairs?\b|\brepair (?:shop|garage|facility|station|center|bays?)\b/gi, '')
  .replace(/\bint(?:erior|\.)? (?:\w+ )?doors?\b/gi, '');

// The trade decides. Only a building permit for work on an existing building gets its type from the description.
function category({ permit_type: type = '', permit_group: group, work_desc, solar }) {
  if (/solar/i.test(type) || solar === 'Y') return 'Solar';
  if (/pool|spa\b/i.test(type)) return 'PoolSpaInstallation';
  if (/^Bldg-Addition/i.test(type)) return 'BuildingAddition';
  if (/demolition/i.test(type)) return 'Demolition';
  if (/plumb/i.test(type)) return 'Plumbing';
  if (/electrical/i.test(type)) return 'Electrical';
  if (/mechanical|hvac/i.test(type)) return 'MechanicalHVAC';
  if (/fire sprinkler/i.test(type)) return 'FireProtectionSystem';
  if (/grading/i.test(type)) return 'SiteDevelopment';
  if (group !== 'Building') return null;
  if (/relocation/i.test(type)) return 'StructureMove';
  if (!/alter|repair/i.test(type)) return 'GeneralBuilding';
  if (/\b(?:re-?roof|roofing)/i.test(work(work_desc))) return 'Roofing';
  return /\breplace\b[^.;]*\b(?:windows?|doors?)\b|\b(?:windows?|doors?)(?: *\(\d+\))?\s*change[- ]?out\b/i.test(work(work_desc)) ? 'ExteriorOpeningsAndFinishes' : 'GeneralBuilding';
}

// The row keys that decided category(): the trade, the solar flag, the group and for alterations the description.
function categoryKeys({ permit_type: type = '', permit_group: group, solar }) {
  if (/solar/i.test(type)) return ['permit_type'];
  if (solar === 'Y') return ['solar'];
  if (/pool|spa\b|^Bldg-Addition|demolition|plumb|electrical|mechanical|hvac|fire sprinkler|grading/i.test(type)) return ['permit_type'];
  return /alter|repair/i.test(type) && !/relocation/i.test(type) ?
    ['permit_group', 'permit_type', 'work_desc'] : ['permit_group', 'permit_type'];
}

function action(row) {
  const text = work(row.work_desc);
  if (/\bnew\b/i.test(row.permit_type)) return 'New';
  if (/addition/i.test(row.permit_type)) return 'Addition';
  if (/demolition/i.test(row.permit_type)) return 'Remove';
  if (/re-?plaster|repair/i.test(text)) return 'Repair';
  if (/\breplace(?!ment (?:cost|value))|re-?roof|\bchange[- ]?out\b/i.test(text)) return 'Replacement';
  if (/alteration|remodel|revise/i.test(text)) return 'Alteration';
  return null;
}

const today = new Date().toISOString().slice(0, 10);
// A date that is before the issue date or in the future is left out.
const day = (value, from = '') => {
  const date = value?.slice(0, 10);
  return date && date >= from && date <= today ? date : null;
};

export async function handler({ input, readCapture, writeJson, writeRelationship, reject, map }) {
  const capture = input.captures.captures[0];
  // The list saves the city's answer for one permit, an array. The pages give the row itself.
  const parsed = JSON.parse(await readCapture(capture.name));
  const [row, ...others] = [parsed].flat();
  if (!row?.permit_nbr || others.length) return reject('INVALID_PERMIT_RECORD');
  // Record which row key fed each written field. Map only written fields: a mapped field missing fails the transform.
  const from = (key, entity, ...fields) => {
    if (row[key] == null || row[key] === '') return;
    for (const field of fields)
      map(capture.name, [...(Array.isArray(parsed) ? [0] : []), key], { entity, field,
        ...({ permit: { class: 'property_improvement' }, address: { class: 'normalized_address' } })[entity] });
  };
  // LADBS gives a primary street and ZIP. Planning districts do not establish a postal city.
  const normalized = address(row.primary_address, row.zip_code);
  if (!normalized) return reject('INVALID_PERMIT_ADDRESS');
  const issued = day(row.issue_date);
  const submitted = day(row.submitted_date);
  const finaled = row.status_desc === 'Permit Finaled';
  // There are millions of permits. Short file names keep most of their ZIPs within one disk block of 4 KB.
  let links = 0;
  const link = (type, from, to) => writeRelationship({ type, name: 'r' + ++links, from, to });
  const name = 'permit', source = 'source', place = 'address';
  await writeJson(source, capture.request);
  const document = input.capture_documents?.[capture.name];
  if (document) await link('source_http_request_has_source_document', source, document);
  await writeJson(place, normalized);
  from('primary_address', place, ...['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type',
    'street_post_directional_text', 'unit_identifier'].filter(field => normalized[field]));
  from('zip_code', place, ...['postal_code', 'plus_four_postal_code'].filter(field => normalized[field]));
  await link('normalized_address_has_source_http_request', place, source);
  const permit = {
    permit_number: row.permit_nbr, permit_issue_date: issued,
    application_received_date: submitted && submitted <= issued ? submitted : null,
    improvement_type: category(row), improvement_action: action(row),
    improvement_status: finaled || /^Cof[CO] (?:Issued|Corrected)$/.test(row.status_desc) ? 'Completed' :
      row.status_desc === 'Issued' ? 'Permitted' : null,
    permit_close_date: finaled || row.status_desc === 'Permit Closed' ? day(row.status_date, issued) : null,
    completion_date: null, contractor_type: null,
  };
  await writeJson(name, permit);
  from('permit_nbr', name, 'permit_number');
  if (permit.permit_issue_date) from('issue_date', name, 'permit_issue_date');
  if (permit.application_received_date) from('submitted_date', name, 'application_received_date');
  if (permit.improvement_type) for (const key of categoryKeys(row)) from(key, name, 'improvement_type');
  if (permit.improvement_action)
    from(/\bnew\b|addition|demolition/i.test(row.permit_type) ? 'permit_type' : 'work_desc', name, 'improvement_action');
  if (permit.improvement_status) from('status_desc', name, 'improvement_status');
  if (permit.permit_close_date) for (const key of ['status_desc', 'status_date']) from(key, name, 'permit_close_date');
  await link('property_improvement_has_source_http_request', name, source);
  await link('property_improvement_has_address', name, place);
  if (/^(?!(\d)\1{9})\d{10}$/.test(row.apn)) {
    await writeJson('parcel', { parcel_identifier: row.apn });
    from('apn', 'parcel', 'parcel_identifier');
    await link('parcel_has_property_improvement', 'parcel', name);
    await link('parcel_has_source_http_request', 'parcel', source);
  }
  // Scope construction facts to the work described by this permit.
  const stories = /\b(\d+)[- ]story dwelling\b/i.exec(row.work_desc)?.[1];
  // Old shingles can be removed or stay below the new roof. The last word before them tells.
  const composition = (row.work_desc ?? '').split(/composition shingles/i).slice(0, -1).some(text =>
    /^(?:with|install|apply|new|re-?roof)/i.test(text.match(/\b(?:with|install|apply|new|re-?roof|over|remov|exist|replac|tear|strip|old)/gi)?.at(-1)));
  if (stories || composition) {
    const structure = {
      architectural_style_type: null,
      attachment_type: null,
      exterior_wall_material_primary: null,
      exterior_wall_material_secondary: null,
      exterior_wall_condition: null,
      exterior_wall_insulation_type: null,
      flooring_material_primary: null,
      flooring_material_secondary: null,
      subfloor_material: null,
      flooring_condition: null,
      interior_wall_structure_material: null,
      interior_wall_surface_material_primary: null,
      interior_wall_surface_material_secondary: null,
      interior_wall_finish_primary: null,
      interior_wall_finish_secondary: null,
      interior_wall_condition: null,
      roof_covering_material: null,
      roof_underlayment_type: null,
      roof_structure_material: null,
      roof_design_type: null,
      roof_condition: null,
      roof_age_years: null,
      gutters_material: null,
      gutters_condition: null,
      roof_material_type: null,
      foundation_type: null,
      foundation_material: null,
      foundation_waterproofing: null,
      foundation_condition: null,
      ceiling_structure_material: null,
      ceiling_surface_material: null,
      ceiling_insulation_type: null,
      ceiling_height_average: null,
      ceiling_condition: null,
      exterior_door_material: null,
      interior_door_material: null,
      window_frame_material: null,
      window_glazing_type: null,
      window_operation_type: null,
      window_screen_material: null,
      primary_framing_material: null,
      secondary_framing_material: null,
      structural_damage_indicators: null,
    };
    if (stories) structure.number_of_stories = Number(stories);
    if (composition) structure.roof_material_type = 'Composition';
    const building = 'structure';
    await writeJson(building, structure);
    from('work_desc', building, ...['number_of_stories', 'roof_material_type'].filter(field => structure[field]));
    await link('property_improvement_has_structure', name, building);
    await link('structure_has_source_http_request', building, source);
  }
}
