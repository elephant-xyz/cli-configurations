import * as cheerio from 'cheerio';
const clean = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ');
const upper = (v) => clean(v).toUpperCase();
// The treasurer prints the assessor's `Bldg 1-102` as `#1-102`.
const street = (v) =>
  upper(v).replace(/ (?:STE |SUITE |UNIT |APT |BLDG (?=[A-Z0-9]+-[A-Z0-9]+$)|#\s*)/, ' #');
function validSite(site, city) {
  return (
    /^[1-9]\d*[A-Z]? [A-Z0-9 #.'-]+$/.test(site) &&
    /^[A-Z][A-Z '-]*$/.test(city) &&
    !/\b(?:UNKNOWN|UNASSIGNED|NONE|NULL|VACANT|TBD|UNAVAILABLE|UNDETERMINED|PENDING|NA|NOT ASSIGNED|NO (?:SITUS|ADDRESS)|ADDRESS UNKNOWN)\b/.test(
      site + ' ' + city,
    ) &&
    !/\b(?:PO BOX|P O BOX)\b/.test(site) &&
    (!site.includes('#') ||
      (/ #([A-Z0-9-]+)$/.test(site) && site.indexOf('#') === site.lastIndexOf('#')))
  );
}
function address(site, city, zip, state = 'CO', county = 'Arapahoe') {
  const parts = street(site).split(' ');
  const number = parts.shift();
  const unit = parts.at(-1)?.startsWith('#') ? parts.pop().slice(1) : null;
  const dir = /^(?:N|E|S|W|NE|NW|SE|SW)$/;
  const pre = dir.test(parts[0]) ? parts.shift() : null;
  const post = dir.test(parts.at(-1)) ? parts.pop() : null;
  const suffix =
    'Aly Ave Blvd Cir Ct Dr Hwy Ln Loop Pkwy Pl Rd St Ter Trl Way Path Pass Pt Run Vw Xing Grv Sq Cv Cres'
      .split(' ')
      .find((x) => x.toUpperCase() === parts.at(-1));
  if (suffix) parts.pop();
  if (
    /\b(?:NOT AVAILABLE|NOT APPLICABLE|UNDEVELOPED|NO NAME|UNNAMED|UNDETERMINED|MULTIPLE|VARIOUS|TBA|TBD|UNADDRESSED|NO STREET|NO ADDRESS|NOT ASSIGNED|TO BE DETERMINED|UNDEFINED|REDACTED|WITHHELD)\b/.test(
      upper(site) + ' ' + upper(city),
    ) ||
    parts.some((v) => /^(?:UNIT|APT|STE|SUITE|BLDG)$/.test(v))
  )
    throw Error('Ambiguous street address');
  const postal = clean(zip).match(/^(\d{5})(?:-(\d{4}))?$/);
  if (
    !/^\d+[A-Z]?$/.test(number) ||
    !validSite(street(site), upper(city)) ||
    !parts.length ||
    !/[A-Z]/.test(parts.join(' ')) ||
    parts.some((v) => dir.test(v) || v.includes('#')) ||
    (zip != null && !postal)
  )
    throw Error('Ambiguous street address');
  return {
    country_code: 'US',
    state_code: state,
    ...(county ? { county_name: county } : {}),
    city_name: upper(city),
    postal_code: postal?.[1] ?? null,
    plus_four_postal_code: postal?.[2] ?? null,
    street_number: number,
    street_pre_directional_text: pre,
    street_name: parts.join(' '),
    street_suffix_type: suffix ?? null,
    street_post_directional_text: post,
    unit_identifier: unit,
    route_number: null,
  };
}
function date(s) {
  const m = clean(s).match(/^(\d\d)[\/-](\d\d)[\/-](\d{4})$/);
  if (!m) throw Error('Invalid date');
  const iso = [m[3], m[1], m[2]].join('-');
  if (new Date(iso).toISOString().slice(0, 10) !== iso) throw Error('Invalid calendar date');
  return iso;
}
function amount(s) {
  const v = clean(s).replace(/^\$/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(v)) throw Error('Unexpected number ' + s);
  return Number(v.replace(/,/g, ''));
}
// The cells each table row came from, so map() can attribute values to them.
const nodesOf = Symbol('nodes');
// CSS path from the nearest uniquely-identified ancestor to node, in the form map() resolves directly.
function selectorOf($, node) {
  const steps = [];
  for (let el = node; el && el.type === 'tag'; el = el.parent) {
    const id = el.attribs?.id;
    if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && $('[id="' + id + '"]').length === 1)
      return ['#' + id, ...steps].join(' > ');
    if (el.name === 'html') return ['html', ...steps].join(' > ');
    steps.unshift(el.name + ':nth-child(' + ($(el).prevAll().length + 1) + ')');
  }
  return ['html', ...steps].join(' > ');
}
// Address fields read from the page, without the constants.
const present = (value, ...names) => names.filter((n) => value[n] != null);
const streetFields = [
  'street_number',
  'street_pre_directional_text',
  'street_name',
  'street_suffix_type',
  'street_post_directional_text',
  'unit_identifier',
];
async function context({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures;
  const requests = new Map();
  let seq = 0;
  async function link(type, from, to) {
    await writeRelationship({ type, from, to, name: 'rel_' + ++seq });
  }
  for (const c of captures) {
    if (requests.has(c.name)) throw Error('Duplicate source');
    const key = 'source_http_request_' + requests.size;
    await writeJson(key, c.request);
    requests.set(c.name, key);
  }
  const classes = {};
  async function entity(type, name, data, ...keys) {
    classes[name] = type;
    await writeJson(name, data);
    for (const key of keys) {
      if (!requests.has(key)) throw Error('Missing source ' + key);
      await link(type + '_has_source_http_request', name, requests.get(key));
    }
  }
  // Keep later relationship names stable when an entity is not cited.
  const skip = () => seq++;
  const request = (key) => captures.find((c) => c.name === key)?.request;
  const $ = cheerio.load(await readCapture('card'));
  // Attribute entity fields to the page nodes (or #id selectors) that supplied them.
  function cite(nodes, name, ...fields) {
    for (const node of [nodes].flat()) {
      if (!node) throw Error('Missing source node for ' + name);
      const selector = typeof node === 'string' ? node : selectorOf($, node);
      for (const field of fields)
        map('card', selector, { entity: name, field, class: classes[name] });
    }
  }
  const at = (k) => '#ucParcelHeader_lbl' + k + 'Txt';
  const field = (k) => {
    const node = $('#ucParcelHeader_lbl' + k + 'Txt');
    if (node.length > 1) throw Error('Duplicate ' + k);
    return clean(node.text());
  };
  const id = field('Ain'),
    pin = field('Pin'),
    site = street(field('SitusAddress')),
    city = upper(field('SitusCity')),
    legal = field('LegalDesc');
  const req = request('card');
  if (
    captures.length !== 1 ||
    !/^\d{4}-\d{2}-\d-\d{2}-\d{3}$/.test(id) ||
    !/^03\d{7}$/.test(pin) ||
    req?.url !== 'https://parcelsearch.arapahoegov.com/PPINum.aspx' ||
    req.method !== 'GET' ||
    req.multiValueQueryString?.PPINum?.length !== 1 ||
    req.multiValueQueryString.PPINum[0] !== id
  )
    throw Error('Assessor parcel mismatch');
  const situs = address(site, city);
  await entity('normalized_address', 'normalized_address', situs, 'card');
  cite(at('SitusAddress'), 'normalized_address', ...present(situs, ...streetFields));
  cite(at('SitusCity'), 'normalized_address', 'city_name');
  return { $, field, id, legal, entity, link, request, situs, cite, at, skip };
}

function table($, selector) {
  const rows = [];
  $(selector)
    .first()
    .closest('table')
    .find('tr')
    .each((_, tr) => {
      const cells = [];
      cells[nodesOf] = $(tr).children('td').toArray();
      for (const td of cells[nodesOf]) cells.push(clean($(td).text()));
      if (cells.some(Boolean)) rows.push(cells);
    });
  return rows;
}
async function property(c) {
  const { $, legal, field, link, entity, id, cite, at, skip } = c;
  const buildings = [];
  for (const row of table($, '[id*="rptrResdBuild_lblQualityGradeTitle_"]')) {
    const [_, number, key, value] = row;
    if (number) buildings.push({ number: amount(number), [nodesOf]: { number: row[nodesOf][1] } });
    if (key && buildings.length) {
      buildings.at(-1)[key] = value;
      buildings.at(-1)[nodesOf][key] = row[nodesOf][3];
    }
  }
  const data = {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: legal || null,
  };
  const sub = legal.match(/^Lot \w+ Bl(?:oc)?k \w+ (.+?) Sub\b/i);
  if (sub) data.subdivision = sub[1];
  const uses = table($, 'th:contains("Land Line")').filter((r) => r.length === 4);
  const condo =
    /^Condos, Res:/i.test(field('LandUse')) && /^Unit .+\bCondo Declaration\b/i.test(legal);
  if (condo) {
    data.property_usage_type = 'Residential';
    // The lexicon takes a condo only with its unit number, which some addresses leave out.
    const { unit_identifier: unit, street_suffix_type: type, street_name: name } = c.situs;
    // `CIR UPPR D-116` names a unit in a way this script cannot read.
    if (!unit && !type && / (?:AVE|BLVD|CIR|CT|DR|LN|LOOP|PKWY|PL|RD|ST|TER|TRL|WAY)\b/.test(name))
      throw Error('Ambiguous street address');
    if (unit) {
      data.property_type = 'Unit';
      data.ownership_estate_type = 'Condominium';
    }
  } else if (field('OwnershipType') === 'Fee Simple Ownership')
    data.ownership_estate_type = 'FeeSimple';
  if (uses.length && uses.every((r) => r[3] === 'Single Family Residential'))
    data.property_usage_type = 'Residential';
  if (buildings.length) data.build_status = 'Improved';
  if (buildings.length === 1 && /^\d{4}$/.test(buildings[0]['Year Built']))
    data.property_structure_built_year = Number(buildings[0]['Year Built']);
  await entity('property', 'property', data, 'card');
  cite(at('Ain'), 'property', 'parcel_identifier');
  cite(
    at('LegalDesc'),
    'property',
    ...present(data, 'property_legal_description_text', 'subdivision'),
  );
  if (condo)
    cite(
      [at('LandUse'), at('LegalDesc')],
      'property',
      ...present(data, 'property_type', 'property_usage_type', 'ownership_estate_type'),
    );
  else {
    // LandParcel: the land use and legal description, read above, do not describe a condo unit.
    cite(
      ['LandUse', 'LegalDesc'].filter((k) => $(at(k)).length).map(at),
      'property',
      'property_type',
    );
    if (data.ownership_estate_type)
      cite(at('OwnershipType'), 'property', 'ownership_estate_type');
  }
  if (uses.length && uses.every((r) => r[3] === 'Single Family Residential'))
    cite(
      uses.map((r) => r[nodesOf][3]),
      'property',
      'property_usage_type',
    );
  if (data.property_structure_built_year)
    cite(buildings[0][nodesOf]['Year Built'], 'property', 'property_structure_built_year');
  if (data.build_status)
    cite(
      buildings.map((b) => b[nodesOf].number),
      'property',
      'build_status',
    );

  await link('property_has_address', 'property', 'normalized_address');
  const location = {
    lot: legal.match(/^LOT (\w+)\b/i)?.[1] ?? null,
    block: legal.match(/\bBL(?:OC)?K (\w+)\b/i)?.[1] ?? null,
    township: null,
    range: null,
    section: null,
  };
  // An all-null location is required filler, not a value read from the page.
  if (location.lot || location.block) {
    await entity('location', 'location', location, 'card');
    cite(at('LegalDesc'), 'location', ...present(location, 'lot', 'block'));
  } else {
    await entity('location', 'location', location);
    skip();
  }
  await link('property_has_location', 'property', 'location');
  return buildings;
}

function transfers($) {
  const records = [];
  const seen = new Set();
  const selector = '#ucParcelSale_rptrSale_lblBookPageTitle';
  if ($(selector).length > 1) throw Error('Ambiguous transfer history');
  const rows = table($, selector);
  const refs = $(selector).closest('table').find('tr').slice(1);
  for (const [i, cells] of rows.slice(1).entries()) {
    const nodes = cells[nodesOf];
    if (cells.length !== 5) throw Error('Unexpected transfer row');
    const [, ref, day, price] = cells;
    const parts = ref.match(/^([A-Z0-9]+) (\d+(?:[A-Z]|-\d)?)(?: \*Multi Sched)?$/i);
    if (!parts) throw Error('Unexpected assessor book/page');
    const href = $(refs[i]).find('a').attr('href');
    const search = href?.match(/[?&]searchValue=([A-Z0-9-]+)(?:&|$)/i)?.[1];
    if (href && search !== parts[1] + parts[2]) throw Error('Inconsistent transfer reference');
    const key = parts[1] + ' ' + parts[2];
    if (seen.has(key)) throw Error('Duplicate transfer reference');
    seen.add(key);
    const sale = { ownership_transfer_date: date(day) };
    // A multi-schedule transaction has no parcel-specific price.
    if (price && !/Multi Sched/i.test(ref)) sale.purchase_price_amount = amount(price);
    const deed = { book: parts[1], page: parts[2] };
    if (search && /^[A-Z]\d{7}$/.test(search)) deed.instrument_number = deed.book + deed.page;
    records.push({ sale, deed, nodes: { ref: nodes[1], day: nodes[2], price: nodes[3] } });
  }
  return records.sort((a, b) =>
    b.sale.ownership_transfer_date.localeCompare(a.sale.ownership_transfer_date),
  );
}

export async function handler(args) {
  const c = await context(args);
  const { entity, link, id, $, request, cite } = c;
  await property(c);
  const sales = transfers($);
  if (!sales.length) throw Error('No assessor transfers');
  await entity(
    'file',
    'file',
    {
      name: 'Arapahoe County assessor transfer history',
      original_url: request('card').url + '?PPINum=' + id,
    },
    'card',
  );
  await link('property_has_file', 'property', 'file');
  // County also attaches the deed of every sale.
  for (const [i, { sale, nodes }] of sales.entries()) {
    const key = 'sales_history_' + i;
    await entity('sales_history', key, sale, 'card');
    cite(nodes.day, key, 'ownership_transfer_date');
    if (sale.purchase_price_amount != null) cite(nodes.price, key, 'purchase_price_amount');
    await link('property_has_sales_history', 'property', key);
    await link('sales_history_has_file', key, 'file');
  }
}
