// Real property file (PARCEL, layout in 50 IAC 26-20-4), Marion County, assessment 2025, payable 2026.
// Positions use the layout's 1-based inclusive offsets.
const url = 'https://gateway.ifionline.org/public/download.aspx'
const member = 'RealParcel_Marion_49_2025P2026.txt'
const width = 1286

function extract(text) {
  const field = (a, b) => text.slice(a - 1, b).trim()
  return {
    parcel: field(1, 25), local_parcel: field(26, 50),
    street: field(94, 153), city: field(154, 183), zip: field(184, 193), property_class: field(194, 196),
    owner: field(224, 303), owner_street: field(304, 363), owner_city: field(364, 393), owner_state: field(394, 423),
    owner_zip: field(424, 433), owner_country: field(434, 436), transferred: field(437, 446),
    land: field(469, 480), improvements: field(481, 492), total: field(493, 504), acreage: field(697, 708),
    legal: field(750, 1249), current_land: field(1251, 1262), current_improvements: field(1263, 1274), current_total: field(1275, 1286),
  }
}

export async function assemble({ sources, params, tools, emit }) {
  const files = sources.gateway_real
  const cap = files?.[0]?.captures?.[0]
  if (files?.length !== 1 || files[0].captures.length !== 1 || cap?.name !== 'parcel' ||
      cap.request?.method !== 'POST' || cap.request.url !== url)
    throw Error('Expected the Marion real property download')
  const matches = tools.listZipMembers(cap).filter(f => f.name === member)
  if (matches.length !== 1 || matches[0].is_dir) throw Error('Missing Marion parcel table')
  const ids = params?.verification_ids
  if (Object.keys(params ?? {}).some(k => k !== 'verification_ids') ||
      (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
        ids.some(id => !/^49-\d\d-\d\d-\d{3}-\d{3}\.\d{3}-\d{3}$/.test(id)) || new Set(ids).size !== ids.length)))
    throw Error('Expected up to 100 distinct Marion parcel numbers')
  const wanted = ids && new Set(ids)
  const seen = new Set()
  const stats = { rows: 0, excluded: 0, emitted: 0 }
  let part, trailer
  const reader = tools.openLines({ capture: cap, member }, { encoding: 'latin1', maxLineBytes: width + 2 })
  try {
    for (const { line, text } of reader) {
      if (trailer !== undefined) throw Error('Rows after the Marion trailer')
      if (line === 1) {
        if (!text.startsWith('PARCEL    49MARION') || text.slice(109, 117) !== '20252026') throw Error('Other Marion edition')
        continue
      }
      if (!part && /^TRAILER +\d+$/.test(text)) { trailer = Number(text.slice(10)); continue }
      // A legal description can contain a line break, which cuts its row in two.
      const row = part ? part.text + ' ' + text : text
      const lines = part ? [...part.lines, line] : [line]
      part = row.length < width ? { text: row, lines } : undefined
      if (part) continue
      const digits = row.slice(0, 25).trim()
      if (row.length !== width || !/^49\d{16}$/.test(digits) || seen.has(digits)) throw Error('Invalid Marion row ' + line)
      seen.add(digits)
      stats.rows++
      const id = digits.replace(/^(..)(..)(..)(...)(...)(...)(...)$/, '$1-$2-$3-$4-$5.$6-$7')
      if (wanted && !wanted.has(id)) continue
      // The owner asked the county not to be named in public.
      if (row[1249] !== 'N') { stats.excluded++; continue }
      await emit({
        record_key: id, parcel: { parcel_identifier: id },
        captures: [{ name: 'parcel', type: 'json', json: extract(row),
          provenance: { from: cap, member, lines, selector: 'parcel=' + digits } }],
      })
      stats.emitted++
    }
    // The trailer counts the header, or both parts of the cut row, as well.
    if (part || !(stats.rows >= trailer - 1)) throw Error('Incomplete Marion parcel table')
  } finally { reader.close() }
  if (!stats.emitted || (wanted && stats.emitted + stats.excluded !== wanted.size)) throw Error('Missing Marion parcel')
  console.log(JSON.stringify(stats))
}
