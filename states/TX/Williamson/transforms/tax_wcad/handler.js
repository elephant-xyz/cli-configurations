// Williamson County, TX, from the bulk download (sources/wcad): one account's rows, split out of pages of
// the whole table by assemblers/by_account. The facts are read exactly as for a single account.
// Williamson Central Appraisal District open data, "Property - Certified" (Socrata ai3c-c9pf).
// One parcel per prepared ZIP: the district's certified roll row for one quick reference id.
// The row states the tax year, the property's own site address, its legal description, and the certified
// market value (total, land, improvements), assessed value and agricultural-use value. It states no taxable
// value, exemption amount, tax rate or tax bill, so none are written. Taxable values differ by taxing unit
// in Texas and this dataset does not list them. The property is placed by the block and lot the row gives
// and by a point inside the parcel boundary that the district's "Parcels" layer (Socrata an3x-cnmw) gives
// for the same quick reference id.

const DIRECTIONS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW']);
const DIRECTION_WORDS = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW',
  SOUTHEAST: 'SE', SOUTHWEST: 'SW' };
// USPS Publication 28 street suffixes: common spelling -> standard abbreviation in lexicon casing.
const SUFFIX_FORMS = {
  Aly: 'ALLEY ALLY ALY', Ave: 'AVENUE AVE AV AVEN AVENU AVN AVNUE', Blvd: 'BOULEVARD BLVD BOUL BOULV',
  Bnd: 'BEND BND', Cir: 'CIRCLE CIR CIRC CIRCL CRCL CRCLE', Ct: 'COURT CT CRT', Cts: 'COURTS CTS',
  Cv: 'COVE CV', Cres: 'CRESCENT CRES CRSENT CRSNT', Crk: 'CREEK CRK', Xing: 'CROSSING XING CRSSNG',
  Dr: 'DRIVE DR DRIV DRV', Expy: 'EXPRESSWAY EXPY EXP EXPR EXPRESS EXPW', Fwy: 'FREEWAY FWY FREEWY FRWAY FRWY',
  Gln: 'GLEN GLN', Grn: 'GREEN GRN', Grv: 'GROVE GRV GROV', Hbr: 'HARBOR HBR HARB HARBR HRBOR',
  Hts: 'HEIGHTS HTS HT', Hwy: 'HIGHWAY HWY HIGHWY HIWAY HIWY HWAY', Hl: 'HILL HL', Hls: 'HILLS HLS',
  Holw: 'HOLLOW HOLW HLLW HOLLOWS HOLWS', Is: 'ISLAND IS ISLND', Jct: 'JUNCTION JCT JCTION JCTN JUNCTN JUNCTON',
  Knl: 'KNOLL KNL KNOL', Lk: 'LAKE LK', Lks: 'LAKES LKS', Lndg: 'LANDING LNDG LNDNG', Ln: 'LANE LN',
  Loop: 'LOOP LOOPS', Mdw: 'MEADOW MDW', Mdws: 'MEADOWS MDWS MEDOWS', Mews: 'MEWS', Ml: 'MILL ML',
  Mnr: 'MANOR MNR', Oval: 'OVAL OVL', Park: 'PARK PRK', Pkwy: 'PARKWAY PKWY PARKWY PKWAY PKY', Pass: 'PASS',
  Path: 'PATH PATHS', Pike: 'PIKE PIKES', Pl: 'PLACE PL', Plz: 'PLAZA PLZ PLZA', Pt: 'POINT PT',
  Rd: 'ROAD RD', Rdg: 'RIDGE RDG RDGE', Riv: 'RIVER RIV RVR RIVR', Row: 'ROW', Run: 'RUN',
  Shr: 'SHORE SHR SHOAR', Shrs: 'SHORES SHRS SHOARS', Spg: 'SPRING SPG SPNG SPRNG', Spur: 'SPUR',
  Spgs: 'SPRINGS SPGS SPNGS SPRNGS', Sq: 'SQUARE SQ SQR SQRE SQU', St: 'STREET ST STRT STR',
  Ter: 'TERRACE TER TERR', Trce: 'TRACE TRCE TRACES', Trl: 'TRAIL TRL TRAILS TRLS',
  Vw: 'VIEW VW', Vis: 'VISTA VIS VIST VST VSTA', Vlg: 'VILLAGE VLG VILL VILLAG VILLG VILLIAGE',
  Vly: 'VALLEY VLY VALLY VLLY', Walk: 'WALK WALKS', Way: 'WAY WY', Xrd: 'CROSSROAD XRD',
  Cswy: 'CAUSEWAY CSWY CAUSWA', Ctr: 'CENTER CTR CEN CENT CENTR CNTER CNTR', Est: 'ESTATE EST',
  Ests: 'ESTATES ESTS', Fls: 'FALLS FLS', Frst: 'FOREST FRST FORESTS', Gdns: 'GARDENS GDNS GARDNS',
  Gdn: 'GARDEN GDN GARDN GRDEN GRDN', Isle: 'ISLE ISLES', Cyn: 'CANYON CYN CANYN CNYN',
  Br: 'BRANCH BR BRNCH', Brg: 'BRIDGE BRG BRDGE', Cmn: 'COMMON CMN', Crse: 'COURSE CRSE',
  Cor: 'CORNER COR', Frk: 'FORK FRK', Byp: 'BYPASS BYP BYPA BYPAS BYPS',
};
const SUFFIX = new Map();
for (const [standard, forms] of Object.entries(SUFFIX_FORMS))
  for (const form of forms.split(' ')) SUFFIX.set(form, standard);
const UNIT_DESIGNATOR = /^(APT|APARTMENT|UNIT|STE|SUITE|#|LOT|LT|TRLR|BLDG|HNGR|RM|ROOM|SPC|SPACE|FL|FLOOR|PH|DEPT)$/;
const UNIT_VALUE = /^[A-Z0-9]+(?:[- ][A-Z0-9]+)*$/;
const TRAILING_UNIT = /^(?=[A-Z0-9-]*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*$|^[A-Z]$/;
const HOUSE = /^(\d+[A-Z]?|\d+-\d+[A-Z]?|\d+-[A-Z]|[A-Z]?\d+)$/;
const PLACEHOLDER = /\b(?:UNKNOWN|UNASSIGNED|UNNAMED|NONE|NULL|TBD|TBA|N\/A|NO ADDRESS|NO SITUS|NOT ASSIGNED|VACANT)\b/;

// A designator that names something other than a unit stays in front of its value ("BLDG 4").
function unitText(designator, value) {
  return /^(BLDG|HNGR|LOT|LT|SPC|SPACE|TRLR|RM|ROOM|FL|FLOOR|DEPT)$/.test(designator ?? '') ? designator + ' ' + value : value;
}

// The district prints two streets in two ways: "RONALD W REAGAN" and "RONALD REAGAN", "A W GRIMES" and "AW GRIMES". The
// records published first have the short form, so the short form is the street's one name.
const spellInitials = (text) => text.replace(/\bRONALD W REAGAN\b/, 'RONALD REAGAN').replace(/\bA W GRIMES\b/, 'AW GRIMES');
const CUT_SUFFIX = { CI: 'CIR', LA: 'LN', LP: 'LOOP', VIL: 'VLG' };

// A duplex is one parcel with two house numbers ("101/103 MAPLE ST") or two units ("#A/B"). The numbers are
// written as a range. Both units belong to the parcel, so neither is its unit.
const duplex = (text) => text
  .replace(/^(\d+)\/(\d+) (?=[^,]+,[^,]+,)/, (all, a, b) => (Math.abs(a - b) < 100 ? Math.min(a, b) + '-' + Math.max(a, b) + ' ' : all))
  .replace(/^(\d+) [A-Z]\/[A-Z] /, '$1 ')
  .replace(/ #([A-Z]|\d+) ?[/&] ?([A-Z]|\d+)(?=,)/, '');

// The district prints a situs as "<number> <street>[, <unit>], <CITY>, TX  <ZIP>". Returns the lexicon fields,
// or null when the line does not state one street address in Texas (a list, a placeholder). Land often has
// no house number ("CR 466, COUPLAND, TX  78615"): with numberless set, such a street is returned with a
// null street number (the lexicon allows that for a LandParcel only).
function parseSitus(text, { numberless = false } = {}) {
  if (typeof text !== 'string') return null;
  text = spellInitials(duplex(text.trim().toUpperCase().replace(/ \(\d[A-Z]{2} FL\)/, '')));
  if (/[()&;/]/.test(text.replace(/\b\d\/\d\b/g, ''))) return null;
  const parts = text.replace(/[.]/g, '').replace(/\s+/g, ' ').trim().split(',').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 4 || parts.some((p) => !p)) return null;
  const tail = /^TX(?: (7\d{4})(?:-?(\d{4}))?)?$/.exec(parts[parts.length - 1]);
  const city = parts.length >= 3 ? parts[parts.length - 2] : null;
  if (!tail || (city != null && (!/^[A-Z][A-Z '-]*$/.test(city) || PLACEHOLDER.test(city))) ||
      PLACEHOLDER.test(parts[0])) return null;
  let unit = null;
  if (parts.length === 4) {
    const segment = /^(?:([A-Z]+) )?#{0,2} ?([A-Z0-9]+(?:-[A-Z0-9]+)*(?: UNIT [A-Z0-9]+)?)$/.exec(parts[1]);
    if (!segment || (segment[1] && !UNIT_DESIGNATOR.test(segment[1]))) return null;
    unit = unitText(segment[1], segment[2]);
  }
  let tokens = parts[0].replace(/'/g, '').replace(/\bU S\b/g, 'US').split(' ').filter(Boolean);
  let number = null;
  if (tokens.length >= 2 && HOUSE.test(tokens[0]) && !/^0+$/.test(tokens[0])) {
    number = tokens.shift();
    if (/^\d\/\d$/.test(tokens[0] ?? '')) number += ' ' + tokens.shift();
  } else if (!numberless || !tokens.length || /^0+$/.test(tokens[0])) return null;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    let found = null;
    // "100 N RM 620 RD": a road, not a room.
    if (token === 'RM' && i === 1 && DIRECTIONS.has(tokens[0]) && /^\d{3,4}$/.test(tokens[2])) continue;
    if (token.startsWith('#') && token.length > 1 && (i === tokens.length - 1 || tokens.slice(i + 1).join() === 'GARAGE'))
      found = tokens.slice(i).join(' ').slice(1);
    else if (UNIT_DESIGNATOR.test(token) && i + 1 < tokens.length && i > 0)
      found = unitText(token, tokens.slice(i + 1).join(' ').replace(/^# ?/, ''));
    if (found == null) continue;
    if (unit != null) return null; // two unit statements
    unit = found;
    tokens = tokens.slice(0, i);
    break;
  }
  // "EXAMPLE AIRPORT, HNGR #D-10" has no street.
  if (!tokens.length || (number == null && /^HNGR/.test(unit))) return null;
  const isSuffix = (i) => SUFFIX.has(tokens[i]);
  // "MAPLE PARK CI": the suffix is cut to two or three letters.
  const end = tokens.length - 1;
  if (end >= 2 && isSuffix(end - 1) && CUT_SUFFIX[tokens[end]]) tokens[end] = CUT_SUFFIX[tokens[end]];
  let pre = null;
  const first = DIRECTION_WORDS[tokens[0]] ?? tokens[0];
  const directionIsName = tokens[0] in DIRECTION_WORDS && isSuffix(1) && !tokens.slice(2).some((_, j) => isSuffix(j + 2));
  if (DIRECTIONS.has(first) && tokens.length >= 2 && !directionIsName) { pre = first; tokens.shift(); }
  // Numbered routes ("FM 1460", "COUNTY ROAD 110", "IH 35", "HWY 29"): the whole text is the street name.
  const ROUTE = /^((US|STATE|COUNTY|SH|SR|CR|FM|RM|RR|IH|I|INTERSTATE|OLD) )*(HIGHWAY|HWY|ROAD|RD|ROUTE|RTE|FM|RM|RR|SH|SR|CR|IH|US)\s+\d+[A-Z]?$/;
  const lastToken = DIRECTION_WORDS[tokens[tokens.length - 1]] ?? tokens[tokens.length - 1];
  const routeTokens = tokens.length >= 2 && DIRECTIONS.has(lastToken) ? tokens.slice(0, -1) : tokens;
  const isRoute = ROUTE.test(routeTokens.join(' '));
  let at = -1;
  // A last TR can be a trail or a trace, so it stays in the name.
  if (!isRoute && tokens[end] !== 'TR') for (let i = tokens.length - 1; i >= 1; i--) if (isSuffix(i)) { at = i; break; }
  let suffix = null, post = null, nameTokens = tokens;
  if (at >= 1) {
    suffix = SUFFIX.get(tokens[at]);
    nameTokens = tokens.slice(0, at);
    let rest = tokens.slice(at + 1);
    const next = DIRECTION_WORDS[rest[0]] ?? rest[0];
    if (rest.length && DIRECTIONS.has(next)) { post = next; rest = rest.slice(1); }
    if (rest.length && unit == null && rest.length === 1 && TRAILING_UNIT.test(rest[0])) { unit = rest[0]; rest = []; }
    if (rest.length) return null;
  } else if (tokens.length >= 2 && DIRECTIONS.has(lastToken)) {
    post = lastToken;
    nameTokens = tokens.slice(0, -1);
  }
  const name = nameTokens.join(' ');
  if (!name || (!/[A-Z]/.test(name) && suffix !== 'St') || (unit != null && !UNIT_VALUE.test(unit))) return null;
  // Initials are part of a name ("JOHN S SAMPLE", "J E SAMPLE"). Any other lone direction leaves the name unclear
  // ("100 FM N SAMPLE"), and the lexicon rejects one at an end.
  if (!/^(?:[A-Z]{3,}|[F-MO-RT-VX-Z]) [NSEW] [A-Z]{3,}$/.test(name) && /\b(?:E|N|NE|NW|S|SE|SW|W)\b/.test(name)) return null;
  return {
    street_number: number,
    street_pre_directional_text: pre,
    street_name: name,
    street_suffix_type: suffix,
    street_post_directional_text: post,
    unit_identifier: unit,
    route_number: null,
    city_name: city,
    county_name: 'Williamson',
    state_code: 'TX',
    country_code: 'US',
    postal_code: tail[1] ?? null,
    plus_four_postal_code: tail[2] && tail[2] !== '0000' ? tail[2] : null,
  };
}

// The towns in the district's address lines. In some lines the town stands behind the street without a comma.
const TOWN = /,? (AUSTIN|BARTLETT|BERTRAM|BURNET|CEDAR PARK|COUPLAND|ELGIN|FLORENCE|GEORGETOWN|GRANGER|HUTTO|JARRELL|LEANDER|LEXINGTON|LIBERTY HILL|MANOR|PFLUGERVILLE|ROUND ROCK|SCHWERTNER|TAYLOR|THORNDALE|THRALL|WALBURG|WEIR)$/;

// "195 HWY", "243 FM N", "286 CR SPUR": only a road, its number first. It is no house number.
const ROAD_ONLY = /^(\d{1,4}) (HWY|CR|FM|IH|PR|RM|LP|SH|US)(?=,| [NSEW],| SPUR,)/;

// "RM 620 RD RD": a suffix printed twice.
const TWICE = / (RD|AVE|TRL|ST|DR|LN|CT|CV|BLVD) \1\b/i;

// Rewrites the district's other ways to print a line into the usual one, without a new fact.
function usualForm(text) {
  const [, line, zip] = /^(.*?)(?:,? TX(?: .*?)??)?(?: (7\d{4}(?:-?\d{4})?))?$/.exec(text.toUpperCase().replace(/\s+/g, ' ').trim().replace(/,+$/, ''));
  return line.replace(TOWN, ', $1')
    .replace(/^0+ /, '')
    // "206A/B MAPLE ST", "901 MAPLE ST A&B": a duplex.
    .replace(/^(\d+) ?[A-D][/&][A-D] /, '$1 ').replace(/ [A-D][/&][A-D](?=,|$)/, '')
    .replace(ROAD_ONLY, '$2 $1')
    // "100 243 FM N", "100 17TH W ST": the parts of the street in another order.
    .replace(/^([\d/]+) (\d{1,4}) (HWY|CR|FM)\b(?! \d)/, '$1 $3 $2')
    .replace(/ (\d+(?:ST|ND|RD|TH)) ([NSEW]) (ST|AVE)(?=,|$)/, ' $1 $3 $2')
    // "UNIT #233, DRIVE B": the drive inside the complex.
    .replace(/(, UNIT #\d+), (?:DRIVE [A-Z]|[A-Z] DR)(?=,)/, '$1') + ', TX' + (zip ? ' ' + zip : '');
}

// The address with every part that the line states. A part that cannot be read stays null.
function situs(text) {
  text = (typeof text === 'string' ? text : '').replace(TWICE, ' $1');
  const line = usualForm(text);
  // "458/459 CR" are roads, not house numbers. "MAPLE RD WEST OF OAK RD" is no address.
  const roads = /^\d+(?:\/\d+)? (?:CR|FM|RM|HWY|IH|LP|SPUR)\b(?! \d)|\b(?:OF|BETWEEN)\b/.test(line);
  // "100 CR 437 TAYLOR, TX": without its comma the town would end up in the street.
  const glued = /^[^,]+, *TX\b/i.test(text.trim()) && line.split(',').length > 2;
  const address = (!roads && (glued || ROAD_ONLY.test(text)) ? parseSitus(line, { numberless: true }) : null) ?? parseSitus(text, { numberless: true }) ?? (roads ? null : parseSitus(line, { numberless: true }) ??
    parseSitus(line.replace(/, (?:APT|UNIT|STE|SUITE|BLDG)\b[^,]*(?=,[^,]+, TX)/, ''), { numberless: true }));
  if (address) return address;
  const [, hangar, city, zip, plus] = /(?:, HNGR #*([A-Z0-9-]+))?(?:, ([A-Z][A-Z '-]*))?, TX(?: (7\d{4})(?:-?(\d{4}))?)?$/.exec(line);
  return {
    street_number: /^(\d+[A-Z]?) (?!(?:CR|FM|RM|HWY|IH|LP|SPUR)\b)[A-Z][^/]*$/.exec(line)?.[1] ?? null,
    street_pre_directional_text: null,
    street_name: null,
    street_suffix_type: null,
    street_post_directional_text: null,
    unit_identifier: hangar ? unitText('HNGR', hangar) : null,
    route_number: null,
    city_name: city && !PLACEHOLDER.test(city) ? city : null,
    county_name: 'Williamson',
    state_code: 'TX',
    country_code: 'US',
    postal_code: zip ?? null,
    plus_four_postal_code: plus && plus !== '0000' ? plus : null,
  };
}

function clean(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text === '' || /^(N\/A|NA|NULL|NONE|-+|\.|UNKNOWN)$/i.test(text) ? null : text;
}

// Rings of a GeoJSON MultiPolygon as [[lon, lat], ...] lists, first ring of each polygon is its outline.
// Null when the row gives no usable boundary; the property then has no point.
function polygons(geometry) {
  if (geometry?.type !== 'MultiPolygon' || !Array.isArray(geometry.coordinates) || !geometry.coordinates.length)
    return null;
  for (const polygon of geometry.coordinates) {
    if (!Array.isArray(polygon) || !polygon.length) return null;
    for (const ring of polygon)
      if (!Array.isArray(ring) || ring.length < 4 || ring.some((point) => !Array.isArray(point) ||
          !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
          point[0] < -98.3 || point[0] > -97.0 || point[1] < 30.3 || point[1] > 31.1))
        return null;
  }
  return geometry.coordinates;
}

function ringArea(ring) {
  let twice = 0;
  for (let i = 0; i + 1 < ring.length; i++) twice += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return twice / 2;
}

function inside(polygon, x, y) {
  let within = false;
  for (const ring of polygon)
    for (let i = 0; i + 1 < ring.length; i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
      if ((y1 > y) !== (y2 > y) && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) within = !within;
    }
  return within;
}

// A point inside the largest part of the parcel: the centroid of its outline when that lies inside the
// part, otherwise the middle of the widest stretch of the part along the centroid's latitude.
function interiorPoint(parts) {
  const part = parts.reduce((a, b) => (Math.abs(ringArea(b[0])) > Math.abs(ringArea(a[0])) ? b : a));
  const ring = part[0];
  const area = ringArea(ring);
  if (!area) return null;
  // Sums are taken relative to the first vertex so that small parcels keep their precision.
  const [ox, oy] = ring[0];
  let cx = 0, cy = 0, twice = 0;
  for (let i = 0; i + 1 < ring.length; i++) {
    const x1 = ring[i][0] - ox, y1 = ring[i][1] - oy, x2 = ring[i + 1][0] - ox, y2 = ring[i + 1][1] - oy;
    const cross = x1 * y2 - x2 * y1;
    twice += cross; cx += (x1 + x2) * cross; cy += (y1 + y2) * cross;
  }
  if (!twice) return null;
  let x = ox + cx / (3 * twice);
  const y = oy + cy / (3 * twice);
  if (!inside(part, x, y)) {
    const crossings = [];
    for (const each of part)
      for (let i = 0; i + 1 < each.length; i++) {
        const [x1, y1] = each[i], [x2, y2] = each[i + 1];
        if ((y1 > y) !== (y2 > y)) crossings.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
      }
    crossings.sort((a, b) => a - b);
    let widest = 0;
    for (let i = 0; i + 1 < crossings.length; i += 2)
      if (crossings[i + 1] - crossings[i] > widest) {
        widest = crossings[i + 1] - crossings[i];
        x = (crossings[i] + crossings[i + 1]) / 2;
      }
    if (!widest || !inside(part, x, y)) return null;
  }
  const round = (value) => Math.round(value * 1e7) / 1e7;
  return { latitude: round(y), longitude: round(x) };
}

// The district's block and lot columns hold ten characters and sometimes carry spilled legal text instead of
// a block or lot ("UNDIVIDED", "AKA PECAN", "GRANGER LA", "27(PT), AK"). Such a value states no block or lot
// and is left out. So does a value that names several ("1-4", "9, 9A", "A & B"). A value that reads as one ("11", "1 (PT)",
// "GG") is written exactly as printed.
function designation(value) {
  const text = clean(value);
  if (!text || /[,&]|\b(?:[AN]KA|AND|THRU)\b|^\(|PTS/i.test(text)) return null;
  const range = /^(\d+) ?- ?(\d+)/.exec(text);
  if (range && Number(range[1]) < Number(range[2])) return null;
  if (/\d/.test(text)) return text;
  const tokens = text.replace(/\s*\([^)]*\)$/, '').split(/[\s\/&()-]+/).filter(Boolean);
  const reads = (token) => /^(?:[A-Z]{1,2}|([A-Z])\1+|PTS?|CTR)$/i.test(token);
  return tokens.length && tokens.every(reads) ? text : null;
}

// "3200000.000000" -> 3200000. Null when the column is absent or is not a dollar amount.
function dollars(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  return Math.round(Number(value) * 100) / 100;
}

// The request behind a capture is the page of the whole table that the row came from.
function pageOf(input, name, url, key) {
  const found = (input.captures?.captures ?? []).filter((each) => each.name === name);
  const request = found[0]?.request, where = request?.multiValueQueryString?.$where;
  const id = input.parcel?.parcel_identifier;
  if (found.length !== 1 || request?.method !== 'GET' || request.url !== url || typeof id !== 'string' ||
      !/^R\d{6}$/.test(id) || !Array.isArray(where) || where.length !== 1 ||
      !(where[0] === key + " like 'R______'" || new RegExp('^' + key + " in \\('R\\d{6}'(,'R\\d{6}')*\\)$").test(where[0])))
    throw new Refused('Expected one WCAD ' + name + ' page');
  return { request, id };
}

// Fields of the address that the situs line states; county, state and country are constants.
const STATED = ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type',
  'street_post_directional_text', 'unit_identifier', 'city_name', 'postal_code', 'plus_four_postal_code'];

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const endpoint = 'https://data.wcad.org/resource/ai3c-c9pf.json';
  const parcels = 'https://data.wcad.org/resource/an3x-cnmw.json';
  const captures = input.captures?.captures ?? [];
  // The parcel table may hold no row for an account; the record then has no 'parcel' part.
  const shape = 'parcel', placed = captures.some((capture) => capture.name === shape);
  // An account that is not on the certified roll has no certified value.
  if (!captures.some((capture) => capture.name === 'certified')) throw new NoAppraisal();
  const { request, id } = pageOf(input, 'certified', endpoint, 'quickrefid');
  const boundaryRequest = placed ? pageOf(input, shape, parcels, 'parcelid').request : null;
  const asked = [id];
  const document = input.capture_documents?.certified;
  const boundaryDocument = input.capture_documents?.[shape];
  if (!document || (placed && !boundaryDocument)) throw new Refused('Need the embedded WCAD certified property and boundary captures');
  const rows = JSON.parse(await readCapture('certified'));
  const row = rows?.[0];
  if (!Array.isArray(rows) || rows.length !== 1 || row?.quickrefid !== asked[0] ||
      (input.captures.request_identifier != null && input.captures.request_identifier !== row.quickrefid) ||
      (input.parcel && input.parcel.parcel_identifier !== row.quickrefid))
    throw new Refused('Missing, ambiguous or mismatched WCAD certified property row');
  const shapes = placed ? JSON.parse(await readCapture(shape)) : [];
  if (!Array.isArray(shapes) || shapes.length > 1 || (shapes.length === 1 && shapes[0]?.parcelid !== row.quickrefid))
    throw new Refused('Ambiguous or mismatched WCAD parcel boundary');
  if (row.propertytypekey !== 'RP') throw new Refused('WCAD account is not real property');
  if (row.propertystatuscode !== 'A') throw new Refused('WCAD account is not active on the certified roll');
  // Record that a column of a capture's row fed the written fields of an entity; null fields are left out. Returns how many.
  const from = (capture, column, entity, record, ...fields) => {
    const written = fields.filter((field) => record[field] != null);
    for (const field of written) map(capture, [0, column], { entity, field });
    return written.length;
  };

  // The Tax group requires the property's own address; the row prints it and also gives its parts.
  // The property is a LandParcel, so a situs without a house number ("CR 466", "CHANDLER RD") is written
  // with a null street number.
  const address = situs(row.situsaddress);
  const number = clean(row.streetnumber), city = clean(row.city)?.toUpperCase(), zip = clean(row.zip);
  // A part that the row states in two ways stays unknown.
  if (number && !clean(row.situsaddress)?.startsWith(number + ' '))
    for (const part of ['street_number', 'street_pre_directional_text', 'street_name', 'street_suffix_type', 'street_post_directional_text', 'unit_identifier'])
      address[part] = null;
  if (city && city !== address.city_name) address.city_name = null;
  if (clean(row.state) && clean(row.state).toUpperCase() !== 'TX') address.state_code = null;
  if (zip && zip.slice(0, 5) !== address.postal_code) address.postal_code = address.plus_four_postal_code = null;

  const year = /^(?:19|20)\d{2}$/.test(row.tax_year ?? '') ? Number(row.tax_year) : null;
  const market = dollars(row.totalpropmktvalue);
  let land = dollars(row.totallandmktvalue), building = dollars(row.totalimpmktvalue);
  const assessed = dollars(row.totalassessedvalue);
  const agUse = dollars(row.totalagusevalue);
  // Parts that do not add up to the total are not certain.
  if (market != null && land != null && building != null && land + building !== market) land = building = null;

  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to });
  const source = 'source_http_request';
  await writeJson(source, request);
  await link('source_http_request_has_source_document', source, document);
  const cite = (name) => link(name + '_has_source_http_request', name, source);

  // "S13735 - WICKER PLACE PH 2": a subdivision. Abstracts and other legal locations are not subdivisions.
  const subdivision = row.propertylegaltype === 'S'
    ? /^S\d{3,6} - (\S.*)$/.exec(clean(row.legallocationdesc) ?? '')?.[1] ?? null : null;
  const property = {
    parcel_identifier: row.quickrefid,
    property_type: 'LandParcel',
    property_legal_description_text: clean(row.legaldescription),
    subdivision,
  };
  // An account of legal type C (condominium) with a unit number is a Unit. The regime's reference account has no
  // unit number and stays a LandParcel.
  if (row.propertylegaltype === 'C' && address.unit_identifier) {
    property.property_type = 'Unit';
    from('certified', 'propertylegaltype', 'property', property, 'property_type');
    from('certified', 'situsaddress', 'property', property, 'property_type');
  }
  from('certified', 'quickrefid', 'property', property, 'parcel_identifier');
  from('certified', 'legaldescription', 'property', property, 'property_legal_description_text');
  from('certified', 'legallocationdesc', 'property', property, 'subdivision');
  await writeJson('property', property);
  await cite('property');
  await writeJson('normalized_address', address);
  // The situs line states the address; the number, city and zip columns confirm the parts they repeat.
  from('certified', 'streetnumber', 'normalized_address', number ? address : {}, 'street_number');
  from('certified', 'city', 'normalized_address', city ? address : {}, 'city_name');
  from('certified', 'zip', 'normalized_address', zip ? address : {}, 'postal_code');
  // An address that states nothing but constants cites no source.
  if (from('certified', 'situsaddress', 'normalized_address', address, ...STATED)) await cite('normalized_address');
  await link('property_has_address', 'property', 'normalized_address');

  // The certified row places the property by its subdivision block and lot when it has them; the parcel
  // layer places it by a point inside its boundary when it holds the parcel. Some rural accounts have neither.
  const block = designation(row.subblock), lot = designation(row.sublot);
  const parts = shapes.length ? polygons(shapes[0].geometry) : null;
  const point = parts && interiorPoint(parts);
  const location = { township: null, range: null, section: null, block, lot, ...(point ?? {}) };
  from('certified', 'subblock', 'location', location, 'block');
  from('certified', 'sublot', 'location', location, 'lot');
  from(shape, 'geometry', 'location', location, 'latitude', 'longitude');
  await writeJson('location', location);
  await link('property_has_location', 'property', 'location');
  // A location with neither a block, a lot nor a point holds nothing read from the row and cites no source.
  if (block || lot) await cite('location');
  const boundarySource = 'source_http_request_boundary';
  if (placed) {
    await writeJson(boundarySource, boundaryRequest);
    await link('source_http_request_has_source_document', boundarySource, boundaryDocument);
    if (point) await link('location_has_source_http_request', 'location', boundarySource);
  }

  // The certified row itself is the public record this group cites: the same query prepare asked.
  await writeJson('file', {
    name: 'Williamson Central Appraisal District certified property record ' + row.quickrefid + (year ? ', tax year ' + year : ''),
    original_url: endpoint + '?quickrefid=' + row.quickrefid,
  });
  await cite('file');
  await link('property_has_file', 'property', 'file');

  const tax = {
    tax_year: year,
    period_start_date: null,
    period_end_date: null,
    monthly_tax_amount: null,
    // The schema has no null for the market and the assessed value.
    property_market_value_amount: market ?? undefined,
    property_land_amount: land,
    property_building_amount: building,
    property_assessed_value_amount: assessed ?? undefined,
  };
  if (agUse) tax.agricultural_valuation_amount = agUse;
  from('certified', 'tax_year', 'tax', tax, 'tax_year');
  from('certified', 'totalpropmktvalue', 'tax', tax, 'property_market_value_amount');
  from('certified', 'totallandmktvalue', 'tax', tax, 'property_land_amount');
  from('certified', 'totalimpmktvalue', 'tax', tax, 'property_building_amount');
  from('certified', 'totalassessedvalue', 'tax', tax, 'property_assessed_value_amount');
  from('certified', 'totalagusevalue', 'tax', tax, 'agricultural_valuation_amount');
  await writeJson('tax', tax);
  await cite('tax');
  await link('property_has_tax', 'property', 'tax');
  await link('tax_has_file', 'tax', 'file');
}

// A record the source itself makes unusable is refused, not retried: only what the checks above say.
class Refused extends Error {}
// The account is not on the certified roll. The record is fine, there is no value to publish.
class NoAppraisal extends Error {}

export async function handler(context) {
  const archive = context.input?.captures;
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT');
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE');
  if (archive.captures.some((c) => !c?.name || !c.request) ||
      new Set(archive.captures.map((c) => c.name)).size !== archive.captures.length)
    return context.reject('INVALID_CAPTURE_METADATA');
  // Check the whole record before anything is written. Failures of the host itself pass through.
  const pending = [];
  try {
    await mapPreparedRecord({
      ...context,
      writeJson: (...args) => { pending.push(['writeJson', args]); },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]); },
      map: (...args) => { pending.push(['map', args]); },
    });
  } catch (error) {
    if (error instanceof NoAppraisal) return context.skip('NO_APPRAISAL');
    if (error instanceof Refused) return context.reject('INVALID_SOURCE_EVIDENCE');
    throw error;
  }
  for (const [method, args] of pending) await context[method](...args);
}
