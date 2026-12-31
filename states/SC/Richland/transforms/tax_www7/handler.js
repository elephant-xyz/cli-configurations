import { load } from 'cheerio'

const clean = (s) => s.trim().toUpperCase().replace(/\s+/g, ' ')
function street(s) {
  const words = {
    STREET: 'ST',
    ROAD: 'RD',
    AVENUE: 'AVE',
    DRIVE: 'DR',
    LANE: 'LN',
    COURT: 'CT',
    BOULEVARD: 'BLVD',
    CIRCLE: 'CIR',
    TRAIL: 'TRL',
    PLACE: 'PL',
  }
  return clean(s)
    .replace(/\./g, '')
    .replace(/\b[A-Z]+$/, (w) => words[w] || w)
}
// The name of a lot or a block. A part of one ("LOT PT 5") or several ("LOT 6 & 7", "LOT 6 7") give none.
function onlyOne(legal, word) {
  const [, name, rest] = legal?.match(new RegExp(word + '\\s+([\\w-]+)(.*)', 'i')) ?? []
  const range = /^([1-9]\d*)-(\d+)$/.exec(name)
  return name && /^(?!(?:PT|NO|OF|TO)$)(?:[A-Z]{1,2}|[A-Z]-[A-Z]|(?=.*\d)[\w-]+)$/i.test(name) && !(range && +range[1] < +range[2]) &&
    !/^\s*(?:(?:PT|PART|THRU)\b|(?:[&,]|(?:AND|TO)\b)\s*(?:(?:PT|PART|LOT) |\d{1,3}[A-Z]?\b(?!\s*X)|[A-Z]\b)|(?:\d{1,3}[A-Z]?|[A-Z])(?=[\s,&])(?!\s*X))/i.test(rest) ? name : null
}
// The number is null for land that has only a street, such as "E/S KINGVILLE RD"
// (east side). Returns null when the line has no clear street.
function address(line) {
  // A unit has a digit or is one or two letters. Other text stays in the name, which is then refused.
  // "KEY RD LOT 32" is lot 32 on KEY RD.
  const [, whole, lot] = /^(?!PO BOX)(.+?)(?: (LOT [A-Z]?\d\S*))?$/.exec(clean(line)) ?? [null, clean(line)]
  const [, base, unit = lot] = whole.match(
    /^(.*?)(?:(?: (?:APT|STE|UNIT|SUITE)(?![A-Z])| ?#)(?: ?(\d[A-Z0-9-]*|[A-Z]{1,2}(?:-?\d[A-Z0-9-]*)?))?)?$/,
  )
  const parts = street(base).split(' ')
  const number = /^0*[1-9]\d*(?:[A-Z]|-[A-Z0-9]+)?$/.test(parts[0]) ? parts.shift() : null
  if (/^(?:0+|(?:N|S|E|W|NE|NW|SE|SW)\/S)$/.test(parts[0])) parts.shift()
  const direction = /^(N|S|E|W|NE|NW|SE|SW)$/
  const pre = parts.length > 2 && direction.test(parts[0]) ? parts.shift() : null
  const post = parts.length > 1 && direction.test(parts.at(-1)) ? parts.pop() : null
  const suffix =
    'St Ave Way Ln Ct Dr Rd Hwy Blvd Cir Ter Trl Pl Pt Path Run Loop Pkwy Sq Aly Xing Cv Rdg Pass Bnd Grv Ext Walk Gln Hts'
      .split(' ')
      .find((v) => v.toUpperCase() === parts.at(-1))
  if (suffix) parts.pop()
  const name = parts.join(' ')
  if (
    !/[A-Z]/.test(name) ||
    !/^[A-Z0-9 '\-]+$/.test(name) ||
    /^(?:N|S|E|W)\b|\b(?:N|S|E|W)$|\b(?:NE|NW|SE|SW)\b/.test(name) ||
    (number === null && /^(?:\d+(?!\d*(?:ST|ND|RD|TH)\b)|(?:OFF|REAR|NEAR|END|CORNER|COR)\b)|\b(?:LOT|TRACT|PARCEL|BLK|BLOCK|BOX) [A-Z]?\d/.test(name)) ||
    /^(?:LOT|TRACT|PARCEL|BLK|BLOCK|(?:PO )?BOX)(?: [A-Z]?\d\S*)?$/.test(name) ||
    /\b(?:APT|STE|UNIT|SUITE|UNNAMED|NA|NO SITUS|NO NAME|REDACTED|WITHHELD|NOT ASSIGNED|UNKNOWN|UNASSIGNED|UNAVAILABLE|NONE|NULL|TBD|VACANT|NO ADDRESS|NOT AVAILABLE)\b/.test(
      name,
    )
  )
    return null
  return {
    country_code: 'US',
    state_code: 'SC',
    county_name: 'Richland',
    city_name: null,
    street_number: number,
    street_name: name,
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix ?? null,
    route_number: null,
    unit_identifier: unit ?? null,
    postal_code: null,
    plus_four_postal_code: null,
  }
}

// CSS path from the nearest uniquely-identified ancestor to node, in the form map() resolves directly.
function selectorOf($, node) {
  const steps = []
  for (let el = node; el && el.type === 'tag'; el = el.parent) {
    const id = el.attribs?.id
    if (id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(id) && $('[id="' + id + '"]').length === 1)
      return ['#' + id, ...steps].join(' > ')
    if (el.name === 'html') return ['html', ...steps].join(' > ')
    steps.unshift(el.name + ':nth-child(' + ($(el).prevAll().length + 1) + ')')
  }
  return ['html', ...steps].join(' > ')
}

async function mapPreparedRecord({ input, readCapture, writeJson, writeRelationship, map }) {
  const request = (name) => input.captures.captures.find((c) => c.name === name).request
  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  async function source(name) {
    const key = 'source_http_request_' + name.replace(/-/g, '_')
    await writeJson(key, request(name))
    await link('source_http_request_has_source_document', key, input.capture_documents[name])
    return key
  }
  async function emit(type, key, entity, src) {
    await writeJson(key, entity)
    await link(type + '_has_source_http_request', key, src)
  }
  // Location is the property street. The receipt's city and ZIP belong to the owner.
  // The newest bill with a clear street gives the address. Older bills can spell it differently.
  let id, situs
  const unclear = []
  const bills = input.captures.captures.filter((c) => c.name.startsWith('bill-'))
  if (!bills.length || bills.length !== input.captures.captures.length)
    throw invalidSourceRecord;
  const amount = (text) => {
    const value = text.trim().replace(/,/g, '')
    if (!/^-?\d+(?:\.\d+)?$/.test(value)) throw Error('Missing or invalid tax detail')
    return Number(value)
  }
  // The authority holds only constants: it cites no receipt.
  const authority = 'tax_authority'
  await writeJson(authority, {
    authority_name: 'Richland County',
    authority_account_identifier: null,
    authority_category: 'County',
  })
  const seen = new Set()
  bills.sort((a, b) => b.name.localeCompare(a.name))
  let firstExemption = true
  for (const [i, capture] of bills.entries()) {
    const doc = load(await readCapture(capture.name))
    const labelled = (name) => {
      const el = doc('strong').filter((_, e) => doc(e).text().trim() === name)
      if (el.length !== 1) throw Error('Missing receipt ' + name)
      return el.parent().next()
    }
    const label = (name) => labelled(name).text().trim()
    // Record which receipt element fed each written field. A mapped field missing from its output fails the transform.
    const from = (els, entity, value, ...fields) => {
      for (const field of fields)
        if (value[field] != null) for (const el of [].concat(els)) map(capture.name, selectorOf(doc, el[0]), { entity, field })
    }
    const notice = label('Notice #'),
      year = label('Tax Year')
    const tms = label('Tax Map #')
    const r = capture.request
    if (
      !/^R-\d{4}-\d+$/.test(notice) ||
      notice.slice(2, 6) !== year ||
      capture.name !== 'bill-' + notice.toLowerCase() ||
      seen.has(notice) ||
      !/^\d{5}-\d{2}-\d{2}[A-Z]?$/.test(tms) ||
      !doc.text().includes('Real Estate Property Tax Receipt') ||
      !doc.text().includes('Richland County') ||
      tms === '00000-00-00' ||
      (id && tms !== id.slice(1)) ||
      r.url !== 'https://www7.richlandcountysc.gov/TreasurerTaxInfoPayment/Main' ||
      r.multiValueQueryString.handler.join() !== 'GetRealEstate' ||
      r.method !== 'POST' ||
      r.body !== 'noticeNumber=' + notice + '&viewType=_PrintRealEstateReceipt&year=' + year
    )
      throw invalidSourceRecord;
    id = 'R' + tms
    seen.add(notice)
    const table = doc('table').filter((_, e) => doc(e).text().includes('Total Assessment'))
    const cells = table.find('tbody td')
    if (cells.length !== 3 || !table.text().includes('Millage')) throw Error('Unexpected assessment table')
    const tax = {
      tax_year: Number(year),
      property_assessed_value_amount: amount(cells.eq(1).text()),
      millage_rate: amount(cells.eq(2).text()),
      property_building_amount: null,
      monthly_tax_amount: null,
      period_start_date: null,
      period_end_date: null,
    }
    const charge = (name) => {
      const el = doc('div.col-6').filter((_, e) => doc(e).text().trim() === name)
      if (el.length !== 1) throw Error('Unexpected receipt charge: ' + name)
      return el.next()
    }
    const cents = (name) => Math.round(100 * amount(charge(name).text()))
    // Check against the printed total before removing non-tax charges.
    // City Sales-Cr is displayed separately but already reflected in the
    // combined credit. Do not deduct it again or use the unpaid balance.
    const homestead = cents('Homestead')
    const net =
      cents('County Tax') + cents('City Tax') + cents('County Sales-Cr') + homestead + cents('County Relief')
    const billed = cents('Current Payment') - cents('Solid Waste') - cents('City Pen') - cents('Pen/Cost')
    if (billed >= 0 && Math.abs(net - billed) <= 2) tax.yearly_tax_amount = billed / 100
    const key = 'tax_' + (i + 1),
      file = 'file_' + (i + 1)
    from(labelled('Tax Year'), key, tax, 'tax_year')
    from(cells.eq(1), key, tax, 'property_assessed_value_amount')
    from(cells.eq(2), key, tax, 'millage_rate')
    from(['Current Payment', 'Solid Waste', 'City Pen', 'Pen/Cost'].map(charge), key, tax, 'yearly_tax_amount')
    const src = await source(capture.name)
    if (i === 0) {
      const legalEl = doc('strong')
        .filter((_, e) => doc(e).text().trim() === 'Location')
        .parent()
        .next()
        .next()
        .next('.col-md-9')
      const legal = legalEl.text().trim()
      const property = {
        parcel_identifier: id,
        property_type: 'LandParcel',
        property_legal_description_text: legal || null,
      }
      from(labelled('Tax Map #'), 'property', property, 'parcel_identifier')
      from(legalEl, 'property', property, 'property_legal_description_text')
      await emit('property', 'property', property, src)
      await link('property_has_tax_authority', 'property', authority)
      const location = {
        lot: onlyOne(legal, '^LOT'),
        block: onlyOne(legal, '\\b(?:BLOCK|BLK)'),
        township: null,
        section: null,
        range: null,
      }
      from(legalEl, 'location', location, 'lot', 'block')
      // A location without a lot or a block holds nothing read from the receipt: do not cite it.
      if (location.lot || location.block) await emit('location', 'location', location, src)
      else await writeJson('location', location)
      await link('property_has_location', 'property', 'location')
    }
    if (!situs) {
      const situsEl = labelled('Location')
      const line = clean(situsEl.text())
      situs = address(line)
      // Without a house number: the side ("S/W WALLACE DR"), the block ("1000BK") or the rear of a street.
      const rest = address(line.replace(/^(?:\/?[A-Z&]{1,3}\/[A-Z]{1,2}|\d+ ?BL?K|REAR) /, ''))
      // "S/W OF BLUFF RD" names a street where the parcel is not.
      if (!situs && rest && !/^(?:OF|OFF|NEAR)\b/.test(rest.street_name)) unclear.push([rest, src, () => fields(rest)])
      const fields = (value) =>
        from(situsEl, 'normalized_address', value, 'street_number', 'street_name', 'street_pre_directional_text',
          'street_post_directional_text', 'street_suffix_type', 'unit_identifier')
      if (situs) {
        fields(situs)
        await emit('normalized_address', 'normalized_address', situs, src)
        await link('property_has_address', 'property', 'normalized_address')
      }
    }
    await emit('tax', key, tax, src)
    await link('property_has_tax', 'property', key)
    await emit(
      'file',
      file,
      {
        name: 'Richland County real estate tax receipt ' + notice,
        original_url: r.url + '?handler=GetRealEstate',
      },
      src,
    )
    await link('property_has_file', 'property', file)
    await link('tax_has_file', key, file)
    // These two relationships are singletons in the Tax lexicon.
    if (i === 0) await link('tax_has_authority', key, authority)
    if (homestead < 0) {
      const exemption = 'tax_exemption_' + (i + 1)
      const value = { exemption_type: 'Homestead', exemption_value: -homestead / 100, tax_year: Number(year) }
      from(charge('Homestead').prev(), exemption, value, 'exemption_type')
      from(charge('Homestead'), exemption, value, 'exemption_value')
      from(labelled('Tax Year'), exemption, value, 'tax_year')
      await emit('tax_exemption', exemption, value, src)
      if (firstExemption) await link('tax_has_exemptions', key, exemption)
      firstExemption = false
    }
  }
  if (!situs) {
    // Some bills cut the street off ("CARRIAGE HOUSE R"): prefer one with its type.
    const [address, src, fields] = unclear.find(([a]) => a.street_suffix_type) ?? unclear[0] ?? [
      {
        country_code: 'US',
        state_code: 'SC',
        county_name: 'Richland',
        city_name: null,
        street_number: null,
        street_name: null,
        street_pre_directional_text: null,
        street_post_directional_text: null,
        street_suffix_type: null,
        route_number: null,
        unit_identifier: null,
        postal_code: null,
        plus_four_postal_code: null,
      },
      null,
    ]
    // An address with no street holds only constants: do not cite it.
    if (fields) {
      fields()
      await emit('normalized_address', 'normalized_address', address, src)
    } else await writeJson('normalized_address', address)
    await link('property_has_address', 'property', 'normalized_address')
  }
}

const invalidSourceRecord = Symbol("invalidSourceRecord")


export async function handler(context) {
  const archive = context.input?.captures
  if (!Array.isArray(archive?.captures)) return context.block('UNSUPPORTED_CAPTURE_FORMAT')
  if (!archive.captures.length) return context.reject('MISSING_CAPTURE')
  if (archive.captures.some(c => !c?.name || !c.request) ||
      new Set(archive.captures.map(c => c.name)).size !== archive.captures.length) {
    return context.reject('INVALID_CAPTURE_METADATA')
  }
  const input = context.input

  // Validate the complete record before any host writes. Host failures propagate.
  const pending = []
  try {
    await mapPreparedRecord({
      ...context, input,
      writeJson: (...args) => { pending.push(['writeJson', args]) },
      writeRelationship: (...args) => { pending.push(['writeRelationship', args]) },
      map: (...args) => { pending.push(['map', args]) },
    })
  } catch (error) {
    if (error === invalidSourceRecord) return context.reject('INVALID_SOURCE_EVIDENCE')
    throw error
  }
  for (const [method, args] of pending) await context[method](...args)
}
