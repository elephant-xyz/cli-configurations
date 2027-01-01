import * as cheerio from 'cheerio';
const clean = (v) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ');
const upper = (v) => clean(v).toUpperCase();
const street = (v) => upper(v).replace(/ (?:STE |UNIT |APT |#\s*)/, ' #');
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
    parts.some((v) => /^(?:UNIT|APT|STE|SUITE)$/.test(v))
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
function amount(s) {
  const v = clean(s).replace(/^\$/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(v)) throw Error('Unexpected number ' + s);
  return Number(v.replace(/,/g, ''));
}
// Address fields read from the page, without the constants.
const present = (value, ...names) => names.filter((n) => value[n] != null);
// Without a bill last year, such as for an exempt parcel, that page has all its labels and prints
// only the PIN it was asked for. PaidTotal is its last label.
const noBill = (html) =>
  ['Payable', 'AIN', 'TaxRate', 'OrigTaxAmt', 'PaidTotal'].every(
    (k) => html('#ContentPlaceHolder1_lbl' + k).length === 1,
  ) &&
  html('[id^=ContentPlaceHolder1_lbl]')
    .toArray()
    .every((e) => /_lblPIN$/.test(html(e).attr('id')) || !clean(html(e).text()));
export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const captures = input.captures.captures;
  const noPrior =
    captures.some((c) => c.name === 'prior') && noBill(cheerio.load(await readCapture('prior')));
  const requests = new Map();
  let seq = 0;
  async function link(type, from, to) {
    await writeRelationship({ type, from, to, name: 'rel_' + ++seq });
  }
  for (const c of captures) {
    if (requests.has(c.name)) throw Error('Duplicate source');
    if (c.name === 'prior' && noPrior) continue;
    const key = 'source_http_request_' + requests.size;
    await writeJson(key, c.request);
    requests.set(c.name, key);
  }
  async function entity(type, name, data, ...keys) {
    await writeJson(name, data);
    for (const key of keys) {
      if (!requests.has(key)) throw Error('Missing source ' + key);
      await link(type + '_has_source_http_request', name, requests.get(key));
    }
  }
  const request = (key) => captures.find((c) => c.name === key)?.request;
  // Attribute entity fields to the bill label that supplied them.
  const cite = (key, label, entity, ...fields) => {
    for (const field of fields)
      map(key, '#ContentPlaceHolder1_lbl' + label, {
        entity,
        field,
        class: entity.replace(/_\d+$/, ''),
      });
  };

  if (captures.length !== 2) throw Error('Expected current and prior tax detail');
  const years = [];
  let pin, id;
  for (const [key, page] of [
    ['bill', 'ReReport.aspx'],
    ['prior', 'PrevYear.aspx'],
  ]) {
    const req = request(key);
    const html = cheerio.load(await readCapture(key));
    const field = (k) => {
      const node = html('#ContentPlaceHolder1_lbl' + k);
      if (node.length > 1) throw Error('Duplicate ' + k);
      return clean(node.text());
    };
    if (key === 'bill') {
      id = field('AIN');
      pin = field('PIN');
    }
    const empty = key === 'prior' && noPrior;
    const title = field('Payable').match(/^Property Taxes for (\d{4}) Payable (\d{4})$/);
    if (
      (!empty && (!title || +title[2] !== +title[1] + 1 || field('AIN') !== id)) ||
      !/^\d{4}-\d{2}-\d-\d{2}-\d{3}$/.test(id) ||
      !/^03\d{7}$/.test(pin) ||
      req?.url !== 'https://taxsearch.arapahoegov.com/' + page ||
      req.method !== 'GET' ||
      req.multiValueQueryString?.PIN?.length !== 1 ||
      req.multiValueQueryString.PIN[0] !== pin ||
      field('PIN') !== pin
    )
      throw Error('Treasurer parcel or year mismatch');
    if (empty) continue;
    if (key === 'bill') {
      const site = address(field('Address'), field('City'));
      await entity('normalized_address', 'normalized_address', site, key);
      cite(
        key,
        'Address',
        'normalized_address',
        ...present(
          site,
          'street_number',
          'street_pre_directional_text',
          'street_name',
          'street_suffix_type',
          'street_post_directional_text',
          'unit_identifier',
        ),
      );
      cite(key, 'City', 'normalized_address', 'city_name');
      await entity(
        'property',
        'property',
        {
          parcel_identifier: id,
          property_type: 'LandParcel',
          property_legal_description_text: null,
        },
        key,
      );
      cite(key, 'AIN', 'property', 'parcel_identifier');
      await link('property_has_address', 'property', 'normalized_address');
      // Tax requires a location link. Neither bill publishes plat or survey details,
      // so the all-null location cites no source; keep later relationship names stable.
      await entity('location', 'location', {
        block: null,
        section: null,
        township: null,
        range: null,
      });
      seq++;
      await link('property_has_location', 'property', 'location');
    } else if (field('Address') || field('City')) throw Error('Unexpected prior bill situs');
    // Use assessed tax before separate fees, payments, interest or assessments.
    const tax = {
      tax_year: +title[1],
      property_building_amount: null,
      monthly_tax_amount: null,
      period_start_date: null,
      period_end_date: null,
      // Some bills leave the assessed tax blank. It is unknown then, not zero.
      ...(field('OrigTaxAmt') ? { yearly_tax_amount: amount(field('OrigTaxAmt')) } : {}),
      millage_rate: Number(
        (1000 * amount(field(key === 'bill' ? 'Milllevy' : 'TaxRate'))).toFixed(6),
      ),
    };
    if (key === 'bill') {
      const first = field('FirstAssmtTax'),
        second = field('SecondAssmtTax');
      if (
        first &&
        second &&
        // Colorado takes a tax of up to $25 in one payment, so both installments are zero.
        !(amount(first) + amount(second) === 0 && tax.yearly_tax_amount <= 25) &&
        !(Math.abs(amount(first) + amount(second) - tax.yearly_tax_amount) <= 0.001)
      )
        throw Error('Assessed tax installments disagree');
      tax.property_taxable_value_amount = amount(field('TaxableValue'));
      if (field('TaxableSchoolValue'))
        tax.school_taxable_value_amount = amount(field('TaxableSchoolValue'));
    }

    years.push(tax.tax_year);
    const name = 'tax_' + tax.tax_year;
    await entity('tax', name, tax, key);
    cite(key, 'Payable', name, 'tax_year');
    if (tax.yearly_tax_amount != null) cite(key, 'OrigTaxAmt', name, 'yearly_tax_amount');
    cite(key, key === 'bill' ? 'Milllevy' : 'TaxRate', name, 'millage_rate');
    if (key === 'bill') cite(key, 'TaxableValue', name, 'property_taxable_value_amount');
    if (tax.school_taxable_value_amount != null)
      cite(key, 'TaxableSchoolValue', name, 'school_taxable_value_amount');
    await link('property_has_tax', 'property', name);
    const file = 'file_' + tax.tax_year;
    await entity(
      'file',
      file,
      { name: 'Arapahoe County tax detail ' + tax.tax_year, original_url: req.url + '?PIN=' + pin },
      key,
    );
    await link('property_has_file', 'property', file);
    await link('tax_has_file', name, file);
  }
  if (years.length === 2 && years[0] !== years[1] + 1) throw Error('Nonconsecutive tax bills');
}
