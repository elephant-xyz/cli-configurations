const entities = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }
const clean = text => text?.replace(/&(?:#(\d+)|(amp|lt|gt|quot|nbsp));/g, (_, code, name) => name ? entities[name] : String.fromCharCode(code)).trim()

// Any other contractor may be a private person.
const business = new RegExp('\\b(?:LLC|PLLC|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LP|LLP|AIR|ALUMINUM|BUILDERS|CONSTRUCTION|' +
  'CONTRACTORS|DOORS?|ELECTRIC|ENERGY|ENTERPRISES|FENCE|FIRE|FIREWORKS|GROUP|HOMES|MECHANICAL|PLUMBING|POOLS|ROOFING|SCREENS?|SERVICES?|' +
  'SIGNS?|SOLAR|SOLUTIONS|SYSTEMS|WINDOWS?)\\b')

/** The facts of a permit page. Its contacts are private persons too, so that only a company is kept, without its address. */
export function facts(page) {
  const html = page.slice(page.indexOf('<span id="cplMain_lblPermitNo">'), page.indexOf('<div id="cplMain_RadPageViewFees"'))
  const label = id => clean(RegExp('<span id="cplMain_ctl\\d+_lbl' + id + '"[^>]*>([^<]*)</span>').exec(html)?.[1])
  const contractors = Array.from(html.matchAll(/<td[^>]*>CONTRACTOR<\/td><td[^>]*>([^<]*)<\/td>/g), m => clean(m[1]).toUpperCase().replace(/\s+/g, ' '))
  const description = label('PermitDesc') ?? ''
  return {
    number: clean(/<span id="cplMain_lblPermitNo">([^<]*)</.exec(html)?.[1]),
    type: label('PermitType'), subtype: label('PermitSubtype'),
    // The type ROOF/REROOF has repairs and first roofs too.
    reroof: /\bRE-? ?ROOF|REPLAC|TEAR ?OFF|REMOV/i.test(description) && !/REPAIR/i.test(description),
    status: label('PermitStatus'),
    applied: label('PermitAppliedDate'), issued: label('PermitIssuedDate'), finaled: label('PermitFinaledDate'),
    address: clean(/_hlSiteAddress"[^>]*>([^<]*)</.exec(html)?.[1]), place: label('SiteCityStateZip'),
    parcel: clean(/<a [^>]*href="parcel\.aspx\?[^>]*>([^<]*)</.exec(html)?.[1]),
    // The city adds license numbers and contact persons: SAMPLE INC- CGC1234567, SAMPLE HOMES (PAT)
    contractor: contractors.find(name => business.test(name) && !/\bINDIVIDUAL\b|\bOWNER\b/.test(name))
      ?.replace(/(?:\s*\([^)]*\)|\s*- ?[A-Z]{2,3}\d+)+$/, ''),
  }
}

/** The city names a parcel by its number or by the appraiser's alternate key. The county roll has the number of a key. */
export async function assemble({ sources, params, tools, emit }) {
  const [roll, ...others] = sources.gis_pages ?? []
  if (!roll || others.length || !sources.clermont_permits?.length || Object.keys(params ?? {}).length)
    throw Error('Expected Clermont permits and one Lake County roll')
  const permits = sources.clermont_permits.map(({ captures: [page, search] }) => {
    // Copied, because a piece of a text keeps the whole 1 MB page in memory.
    const json = JSON.parse(JSON.stringify(facts(tools.readText(page))))
    const row = search && /\n"([^"]*)","[^"]*","[^"]*","([^"]*)",/.exec(tools.readText(search))
    if (search && row?.[1] !== json.number) throw Error('The search found another permit than ' + json.number)
    return { page, json, search, key: json.parcel ?? row?.[2] ?? '' }
  })
  const keys = new Set(permits.map(p => p.key))
  const parcels = new Map()
  for (const from of roll.captures.filter(c => c.name.startsWith('page-'))) {
    for (const [row, { attributes: { ALT_KEY, PARCEL_ID } }] of JSON.parse(tools.readText(from)).features.entries())
      if (keys.has(ALT_KEY)) parcels.set(ALT_KEY, { json: { ALT_KEY, PARCEL_ID }, provenance: { from, row } })
  }
  for (const { page, json, search, key } of permits) {
    const parcel = parcels.get(key) ?? (search && key.length > 7 && { json: { PARCEL_ID: key }, provenance: { from: search, line: 2 } })
    await emit({
      record_key: json.number,
      captures: [
        { name: 'permit', type: 'json', json, provenance: { from: page, selector: '#cplMain_RadPageViewPermitInfo' } },
        ...(parcel ? [{ name: 'parcel', type: 'json', ...parcel }] : []),
      ],
    })
  }
}
