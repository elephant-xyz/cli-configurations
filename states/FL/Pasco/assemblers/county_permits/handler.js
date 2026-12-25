const entities = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }
const clean = text => text?.replace(/<[^>]*>/g, ' ').replace(/&(?:#(\d+)|(amp|lt|gt|quot|nbsp));/g, (_, code, name) => name ? entities[name] : String.fromCharCode(code)).replace(/\s+/g, ' ').trim()

// Any other contractor may be a private person.
const business = new RegExp('\\b(?:LLC|PLLC|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LP|LLP|AC|AIR|ALUMINUM|BUILDERS|CONSTRUCTION|' +
  'CONTRACTORS|COOLING|DOORS?|ELECTRIC|ENERGY|ENTERPRISES|FENCE|FIRE|GAS|GROUP|HEATING|HOMES|LANDSCAPING|MECHANICAL|PLUMBING|POOLS|PROPANE|' +
  'ROOFING|SCREENS?|SERVICES?|SIGNS?|SOLAR|SOLUTIONS|SYSTEMS|WINDOWS?)\\b')

/** The facts of a permit page. It also has names, phone numbers and emails of private persons, so that only these and companies are kept. */
export function facts(html) {
  const label = id => clean(RegExp('<span id="ctl00_PlaceHolderMain_lbl' + id + '"[^>]*>([^<]*)<').exec(html)?.[1])
  const field = name => clean(RegExp('MoreDetail_ItemCol1[^>]*>(?:\\s|<[^>]*>)*' + name + ':?(?:\\s|<[^>]*>)*</div>\\s*<div[^>]*MoreDetail_ItemCol2[^>]*>([\\s\\S]*?)</div>').exec(html)?.[1])
  // Street, a unit for some, city, and the position. Ends with a "*".
  const site = /<td class='NotBreakWord'>([\s\S]*?)<\/td>/.exec(html)?.[1].replace(/<Span[\s\S]*?<\/Span>/g, '').split('<br/>').map(clean) ?? []
  // Licensed professionals: person and email, company, street, phones, license. A line that is a street or has a phone or email is no company.
  const professionals = html.split("id='tbl_licensedps'")[1]?.split('<h1')[0] ?? ''
  const companies = Array.from(professionals.matchAll(/<td class='td_child_left'>[^<]*<\/td><td>[^<]*<br\/>([^<]*)<br\/>([\s\S]*?)(?=<td class='td_child_left'|$)/g))
    .filter(([, , rest]) => !/PRIVATE PROVIDER|ARCHITECT|ENGINEER/.test(rest)).map(([, name]) => clean(name).toUpperCase())
    .filter(name => business.test(name) && !/@|&#?\w+;|\b(?:ATTN|C\/O|CONTACT)\b|(?:\d[^A-Z\d]*){7}/.test(name) && (!/^\d+ /.test(name) || /\b(?:LLC|INC|CORP|LTD)\b/.test(name)))
  return {
    number: label('PermitNumber'), type: label('PermitType'), status: label('RecordStatus'),
    street: site[0], unit: site.slice(1, -1).find(line => !/^LATITUDE|^LONGITUDE|\bFL\b/.test(line)), place: site.find(line => /\bFL\b/.test(line)),
    parcels: [...new Set(Array.from(html.matchAll(/>Parcel Number:\s*([\w ]*\w)/g), m => m[1]))],
    work: field('Type of Work'), residence: field('Type of Residence'), group: field('Group Type'),
    change: field('(?:Installation Type|New Installation or Reinstallation|Is this a New or Existing Fire System|New or Existing|New or Replacement Refrigeration)\\??'),
    storm: field('Is this Permit for Reconstruction as a Result of Storm Damage\\?'),
    replacement: field('Is this a [Rr]eplacement [Ss]tructure\\?'),
    outsourced_inspections: field('Inspections (?:Outsourced|- Private Provider)'), outsourced_review: field('Plans Review(?:ed Outsourced| - Private Provider)'),
    owner_builder: /OIC Owner is Contractor/.test(professionals), companies: [...new Set(companies)],
  }
}

/** The dates of a permit's processing status, which names the staff too: "Marked as Permit Issued on 05/14/2024 by ...". */
export function dates(html) {
  let stage
  const steps = []
  for (const [, title, result, month, day, year] of html.matchAll(
    /<td class='ACA_ALeft' width='770px' >([^<]*)<|Marked as <span[^>]*>([^<]*)<\/span> on <span[^>]*>(\d\d)\/(\d\d)\/(\d{4})</g)) {
    if (title !== undefined) stage = title.trim()
    else steps.push({ stage, result, day: [year, month, day].join('-') })
  }
  const days = (stages, results) =>
    [...new Set(steps.filter(step => stages.test(step.stage) && results.test(step.result)).map(step => step.day))].sort()
  const finals = days(/^Inspection$/, /^(?:Final )?Inspection Complete$/)
  const closed = days(/^Closed$/, /^Closed$/)
  return {
    // A simple permit of 2020 was issued with its application. An expired permit is issued again.
    issued: days(/^(?:Permit Issuance|Application Submittal)$/, /^(?:Permit Issued|Issue Permit$)/)[0] ?? null,
    // Of two different days of the others neither is proven.
    finaled: finals.length === 1 ? finals[0] : null,
    closed: closed.length === 1 ? closed[0] : null,
  }
}

export async function assemble({ sources, params, tools, emit }) {
  if (!sources.county_permits?.length || Object.keys(params ?? {}).length) throw Error('Expected Pasco County permits')
  for (const { captures } of sources.county_permits) {
    const [page, progress] = ['permit', 'progress'].map(name => captures.find(capture => capture.name === name))
    // Copied, because a piece of a text keeps the whole page in memory.
    const json = JSON.parse(JSON.stringify(facts(tools.readText(page))))
    await emit({
      record_key: json.number,
      captures: [
        { name: 'permit', type: 'json', json, provenance: { from: page, selector: '#ctl00_PlaceHolderMain_dvContent' } },
        { name: 'progress', type: 'json', json: dates(JSON.parse(tools.readText(progress)).d), provenance: { from: progress } },
      ],
    })
  }
}
