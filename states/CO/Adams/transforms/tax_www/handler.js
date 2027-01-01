import * as cheerio from 'cheerio';
const clean = (v) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const upper = (v) => clean(v).toUpperCase();
// `S 1ST AVDR` is South 1st Avenue Drive, `SAMPLE RD TERC` is Sample Road Terrace.
const types =
  'ALY|AVDR|AVCT|AVE|BLVD|BND|CIR|CT|DR|HWY|LN|LOOP|LP|PKWY|PKY|PL|PT|RDG|RD(?! TERC\\b)|ROAD|STREET|ST|TERC|TER|TRL|WAY';
const typeNames = {
  AVDR: 'Dr',
  AVCT: 'Ct',
  LP: 'Loop',
  PKY: 'Pkwy',
  ROAD: 'Rd',
  STREET: 'St',
  TERC: 'Ter',
};
const situsLine = new RegExp(
  '^([1-9]\\d*) (?:(N|S|E|W|NE|NW|SE|SW) )?' +
    // These streets have no type.
    '(?:((?:HIGHWAY|HWY|INTERSTATE) \\d+|EXPLORADOR CALLE)|' +
    `([A-Z0-9][A-Z0-9 '-]*?) (?:(${types})|(CIR|CT|DR|PKY)([NSEW])))` +
    '(?: (N|S|E|W|NE|NW|SE|SW))?' +
    // `#7 A`, `#B 201` and `# B` are units, `#A & B` are two.
    '(?: #([A-Z0-9][A-Z0-9-]*(?: [A-Z])?|[A-Z] \\d+| [A-Z]| \\d+))?' +
    "(?: ([A-Z][A-Z '-]+))?$",
);
const typeInCity = new RegExp(`\\b(?:${types})\\b`);
export async function handler({ input, readCapture, writeJson, writeRelationship }) {
  const requests = new Map();
  for (const { name, request } of input.captures.captures) {
    if (requests.has(name)) throw Error('Repeated capture');
    requests.set(name, request);
    await writeJson('source_http_request_' + name.replace(/-/g, '_'), request);
  }
  async function link(type, from, to) {
    await writeRelationship({ name: 'rel_' + from + '_' + to, type, from, to });
  }
  async function entity(name, data, ...sources) {
    await writeJson(name, data);
    const kind = name.replace(/_\d+$/, '');
    for (const key of sources) {
      if (!requests.has(key)) throw Error('Missing ' + key);
      await link(
        kind + '_has_source_http_request',
        name,
        'source_http_request_' + key.replace(/-/g, '_'),
      );
    }
  }

  const search = requests.get('search');
  if (
    requests.size !== 4 ||
    search?.url !== 'https://www.adcotax.com/treasurer/treasurerweb/searchResults.jsp' ||
    !/^\d+$/.test(search.multiValueQueryString?.searchId?.join())
  )
    throw Error('Unexpected parcel search');
  const $ = cheerio.load(await readCapture('search'));
  const result = $('a[href^="account.jsp?account="]');
  const account = result.attr('href')?.match(/^account\.jsp\?account=(R\d+)$/)?.[1];
  const id = clean(result.find('font').text());
  if (
    !account ||
    result.length !== 1 ||
    !/^[A-Z0-9]{13}$/.test(id) ||
    !/One item found\./i.test($.root().text()) ||
    clean(result.closest('tr').children('td').first().text()).replace(/^ACCOUNT\s*/, '') !== account
  )
    throw Error('Ambiguous parcel search result');
  const cells = result.find('td');
  const situs = cells.eq(1).find('b');
  // The first line holds the street, then a unit and a city when the Treasurer has them.
  // The second line may repeat the city, with "_" between its words.
  const full = upper(situs.eq(0).text()),
    separateCity = upper(situs.eq(1).text().replace(/_/g, ' '));
  const [match, house, pre, plain, name, suffix, turned, turn, post, unit, city] =
    full.match(situsLine) ?? [];
  if (
    cells.length !== 4 ||
    situs.length !== 2 ||
    !match ||
    !/[A-Z]/.test(plain ?? name) ||
    (turn && post) ||
    // A street type is never a city: "100 SAMPLE RD CT" has no readable street.
    typeInCity.test(city ?? '') ||
    (separateCity && separateCity !== city) ||
    /\b(?:UNKNOWN|UNASSIGNED|UNAVAILABLE|VACANT|NONE|NULL|TBD|NO ADDRESS|UNNAMED|NOT ASSIGNED|N\/A|UNIT|APT|STE|SUITE|SPACE|LOT)\b/.test(
      full,
    )
  )
    throw Error('Incomplete or ambiguous Treasurer situs');
  const type = suffix || turned;
  const site = {
    country_code: 'US',
    state_code: 'CO',
    county_name: 'Adams',
    city_name: city || null,
    postal_code: null,
    plus_four_postal_code: null,
    street_number: house,
    street_name: plain ?? (/^AV(?:DR|CT)$/.test(type) ? name + ' AVE' : name),
    street_pre_directional_text: pre || null,
    street_post_directional_text: turn || post || null,
    street_suffix_type: type ? typeNames[type] || type[0] + type.slice(1).toLowerCase() : null,
    unit_identifier: unit?.trim() || null,
    route_number: null,
  };
  const base = 'https://www.adcotax.com/treasurer/treasurerweb/account.jsp';
  async function view(key) {
    const req = requests.get(key),
      q = req?.multiValueQueryString;
    if (
      req?.url !== base ||
      q?.account?.join() !== account ||
      (q.action?.join() ?? 'summary') !== key
    )
      throw Error('Tax request mismatch');
    const $ = cheerio.load(await readCapture(key));
    if (
      $('#accountLinks a[href*="account.jsp?account="]')
        .toArray()
        .some(
          (a) =>
            $(a).attr('href').split('&')[0] !== '../treasurerweb/account.jsp?account=' + account,
        ) ||
      !$('a')
        .toArray()
        .some((a) => $(a).attr('href') === '../treasurerweb/account.jsp?account=' + account)
    )
      throw Error('Account mismatch');
    return $;
  }
  function fields($) {
    const result = {};
    $('.d-table-row').each((_, r) => {
      const field = clean($(r).children('.label').text());
      if (!field) return;
      if (Object.hasOwn(result, field)) throw Error('Duplicate tax field ' + field);
      result[field] = clean($(r).find('fieldset').text());
    });
    return result;
  }
  function rows($) {
    return $('table.account tr')
      .toArray()
      .map((tr) =>
        $(tr)
          .children('td')
          .toArray()
          .map((td) => clean($(td).text())),
      )
      .filter((r) => r.length);
  }
  function number(v) {
    const s = clean(v).replace(/[$,]/g, '');
    if (!/^-?\d+(?:\.\d+)?$/.test(s)) throw Error('Invalid tax amount');
    return Number(s);
  }
  // The search page cuts a long legal description and ends it with "...".
  function sameLegal(listed, complete) {
    const short = upper(listed);
    return short.endsWith('...')
      ? short.length > 3 && upper(complete).startsWith(short.slice(0, -3).trimEnd())
      : short === upper(complete);
  }
  const overview = await view('summary');
  const summary = fields(overview);
  if (
    summary['Account Id'] !== account ||
    summary['Parcel Number'] !== id ||
    upper(summary['Situs Address']) !== full ||
    !sameLegal(cells.eq(3).text(), summary.Legal)
  )
    throw Error('Treasurer parcel or situs mismatch');
  await entity('normalized_address', site, 'search', 'summary');
  const legal = upper(summary.Legal);
  const property = {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: summary.Legal || null,
  };
  const subdivision =
    legal.match(/^SUB:(.+?)(?: FILING | BLK:| LOT:|$)/) || legal.match(/^(.+?) SUBD /);
  if (subdivision) property.subdivision = subdivision[1];
  await entity(
    'location',
    {
      lot: legal.match(/\bLOT[: ]+([\w-]+)/)?.[1] ?? null,
      block: legal.match(/\bBL(?:OC)?K[: ]+([\w-]+)/)?.[1] ?? null,
      township: null,
      section: null,
      range: null,
    },
    'summary',
  );
  const billing = await view('billing');
  if (fields(billing)['Account Number'] !== account) throw Error('Billing account mismatch');
  const bill = rows(billing);
  const totals = bill.find((r) => /^Taxes Billed \d{4}$/.test(r[0]));
  if (!totals || bill.filter((r) => /^Taxes Billed/.test(r[0])).length !== 1)
    throw Error('Missing or ambiguous annual billing row');
  const year = Number(totals[0].slice(-4));
  if (
    !Number.isInteger(year) ||
    !clean(billing('h2').text()).includes('Tax Billed at ' + year + ' Rates')
  )
    throw Error('Unexpected bill year');
  const years = new Map();
  const history = rows(await view('tx'));
  for (const [key, type, , value] of history) {
    if (type !== 'Tax Charge') continue;
    const y = Number(key);
    if (!/^\d{4}$/.test(key) || years.has(y)) throw Error('Ambiguous annual tax charge');
    years.set(y, number(value));
  }
  const charged = years.get(year);
  // The county may correct a tax later: a charge of $400.00, then an abatement of ($400.00) and
  // one of $300.00. The tax of that year is $300.00.
  const corrected = new Set();
  for (const [key, type, , value] of history) {
    const y = Number(key);
    if (!/^Tax (?:Abatement|Adjustment|Omission)$/.test(type) || !years.has(y)) continue;
    const [, minus, amount] = value.match(/^(\()?(\$[\d,.]+)\)?$/) ?? [];
    years.set(y, Math.round((years.get(y) + (minus ? -1 : 1) * number(amount)) * 100) / 100);
    corrected.add(y);
  }
  if ([...years.values()].some((tax) => tax < 0)) throw Error('Negative annual tax');
  const summaryTax = clean(overview('#middle').text()).match(
    /(?:Original Taxes|Total Billed)\s*(\$[\d,.]+)/,
  );
  // A senior or veteran exemption is taken off after the levies are added up.
  // The bill then prints the amount before it, the exemption and the net amount.
  const exemption = bill.filter((r) => r[0] === 'Exemptions ' + year);
  const net = bill.filter((r) => r[0] === 'Net Taxes Billed for ' + year);
  if (exemption.length > 1 || net.length !== exemption.length)
    throw Error('Missing or ambiguous tax exemption');
  let billed = number(totals[4]);
  if (net.length) {
    const less = exemption[0][4].match(/^\((\$[\d,.]+)\)/);
    if (!less || Math.abs(billed - number(less[1]) - number(net[0][4])) > 0.005)
      throw Error('Exemption and net taxes disagree');
    billed = number(net[0][4]);
  }
  // The bill shows the corrected tax, the summary still starts with the original one.
  if (!summaryTax || number(summaryTax[1]) !== (corrected.has(year) ? charged : billed))
    throw Error('Summary and billing disagree');
  // A property that owes nothing has a bill of $0.00 and no charge for that year.
  if (billed === 0 && !years.has(year)) years.set(year, 0);
  if (years.get(year) !== billed) throw Error('Billing and annual charge disagree');

  const normal = bill.find((r) => r[0] === 'Total' && r[1] === 'Non-School');
  const school = bill.find((r) => r[0] === 'Total' && r[1] === 'School');
  if (!normal || !school) throw Error('Missing school or non-school totals');
  for (const total of [normal, school]) {
    const basis = bill.filter((r) => r[1] === total[1]);
    const parts = basis.filter((r) => r[0] !== 'Total');
    if (
      basis.length !== parts.length + 1 ||
      !parts.length ||
      [2, 3].some(
        (i) => Math.abs(parts.reduce((n, r) => n + number(r[i]), 0) - number(total[i])) > 0.005,
      )
    )
      throw Error('Conflicting tax value breakdown');
  }
  const detail = bill.filter((r) => r[1] === 'Non-School' && r[0] !== 'Total');
  const land = detail.filter((r) => /\bLAND\b/.test(r[0]));
  const buildings = detail.filter((r) => /SINGLE FAMILY RES|RESIDENTIAL IMPROV/.test(r[0]));
  const sum = (rs) => (rs.length ? rs.reduce((n, r) => n + number(r[2]), 0) : null);
  if (buildings.length === 1 && buildings[0][0] === 'SINGLE FAMILY RES') {
    property.property_type = 'SingleFamily';
    property.property_usage_type = 'Residential';
    property.build_status = 'Improved';
  }
  await entity('property', property, 'summary', 'billing');
  await link('property_has_location', 'property', 'location');
  await link('property_has_address', 'property', 'normalized_address');
  const agencies = bill.filter((r) => r.length === 5 && /^\d+$/.test(r[1]));
  if (
    !agencies.length ||
    new Set(agencies.map((a) => a[1])).size !== agencies.length ||
    number(normal[2]) !== number(school[2]) ||
    Math.abs(agencies.reduce((n, a) => n + number(a[4]), 0) - number(totals[4])) > 0.005 ||
    Math.abs(
      agencies.reduce((n, a) => n + number(a[3].replace(/\*$/, '')), 0) - number(totals[3]),
    ) > 0.000001
  )
    throw Error('Conflicting assessment or authority totals');
  // Without the second line, the bill has to name the city.
  if (
    site.city_name &&
    !separateCity &&
    !agencies.some((r) => r[0].replace(/^(?:CITY|TOWN) OF /, '') === site.city_name)
  )
    throw Error('Incomplete or ambiguous Treasurer situs');
  const leviesFit = [normal, school].every((total) => {
    const levied = agencies.filter((a) => (a[2] === 'School') === (total === school));
    const rate = levied.reduce((n, a) => n + number(a[3].replace(/\*$/, '')), 0);
    const tax = levied.reduce((n, a) => n + number(a[4]), 0);
    return Math.abs((rate * number(total[3])) / 1000 - tax) < 1;
  });
  let i = 0;
  for (const [tax_year, yearly_tax_amount] of years) {
    const current = tax_year === year;
    const tax = {
      tax_year,
      yearly_tax_amount,
      monthly_tax_amount: null,
      period_start_date: null,
      period_end_date: null,
      property_building_amount: null,
    };
    // The billed roll has two assessment bases. Preserve each separately.
    if (current)
      Object.assign(tax, {
        millage_rate: number(totals[3]),
        property_market_value_amount: number(normal[2]),
        property_land_amount: sum(land),
        property_building_amount: sum(buildings),
        property_assessed_value_amount: number(normal[3]),
      });
    // The bill prints taxable values only as they were before an exemption. After a correction
    // they count only if the levies on them give the tax.
    if (current && !net.length && (!corrected.has(year) || leviesFit))
      Object.assign(tax, {
        county_taxable_value_amount: number(normal[3]),
        school_taxable_value_amount: number(school[3]),
        city_taxable_value_amount: agencies.some(
          (r) => /^CITY OF /.test(r[0]) || r[0] === site.city_name,
        )
          ? number(normal[3])
          : undefined,
        special_district_taxable_value_amount: agencies.some((r) => /DISTRICT|METRO/.test(r[0]))
          ? number(normal[3])
          : undefined,
      });
    const name = current ? 'tax' : 'tax_' + ++i;
    await entity(name, tax, ...(current ? ['billing', 'summary', 'tx'] : ['tx']));
    await link('property_has_tax', 'property', name);
  }
  const municipal = agencies.findIndex((r) => /^CITY OF /.test(r[0]) || r[0] === site.city_name);
  for (const [index, [authority_name, authority_account_identifier, type]] of agencies.entries()) {
    const authority_category =
      type === 'School'
        ? 'School District'
        : /^CITY OF /.test(authority_name) || authority_name === site.city_name
          ? 'Municipal'
          : /LIBRARY/.test(authority_name)
            ? 'Library District'
            : /FIRE DISTRICT/.test(authority_name)
              ? 'Fire District'
              : /WATER/.test(authority_name)
                ? 'Water District'
                : /METRO/.test(authority_name)
                  ? 'Special District'
                  : null;
    const name = 'tax_authority_' + (index + 1);
    await entity(
      name,
      { authority_name, authority_account_identifier, authority_category },
      'billing',
    );
    // The group permits only one authority relationship. Prefer the municipality.
    if (index !== Math.max(0, municipal)) continue;
    await link('tax_has_authority', 'tax', name);
    await link('property_has_tax_authority', 'property', name);
  }
  await entity(
    'file',
    {
      name: 'Adams County tax billing ' + year,
      original_url: base + '?account=' + account + '&action=billing',
    },
    'billing',
  );
  await link('property_has_file', 'property', 'file');
  await link('tax_has_file', 'tax', 'file');
  await entity(
    'file_1',
    {
      name: 'Adams County tax transactions ' + account,
      original_url: base + '?account=' + account + '&action=tx',
    },
    'tx',
  );
  await link('property_has_file', 'property', 'file_1');
  for (let j = 0; j <= i; j++) await link('tax_has_file', j ? 'tax_' + j : 'tax', 'file_1');
}
