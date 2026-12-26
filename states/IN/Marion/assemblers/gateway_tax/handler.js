// Tax billing file (TAXDATA, layout in 50 IAC 26-20-8), Marion County, assessment 2025, payable 2026.
// Positions use the layout's 1-based inclusive offsets. The taxpayer's name and address are not
// taken over: the real property file states the owner.
const url = 'https://gateway.ifionline.org/public/download.aspx'
const member = 'TAXDATA_MARION_49_2025p2026.txt'
const width = 779

function extract(text) {
  const field = (a, b) => text.slice(a - 1, b).trim()
  return {
    parcel: field(1, 25), local_parcel: field(26, 50), type: field(51, 51),
    street: field(265, 324), city: field(325, 354), zip: field(355, 364),
    land: field(449, 460), improvements: field(461, 472), total: field(473, 484), gross: field(665, 676),
    due: field(737, 750),
  }
}

export async function assemble({ sources, params, tools, emit }) {
  const files = sources.gateway_tax
  const cap = files?.[0]?.captures?.[0]
  if (files?.length !== 1 || files[0].captures.length !== 1 || cap?.name !== 'bills' ||
      cap.request?.method !== 'POST' || cap.request.url !== url)
    throw Error('Expected the Marion tax billing download')
  const matches = tools.listZipMembers(cap).filter(f => f.name === member)
  if (matches.length !== 1 || matches[0].is_dir) throw Error('Missing Marion billing table')
  const ids = params?.verification_ids
  if (Object.keys(params ?? {}).some(k => k !== 'verification_ids') ||
      (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
        ids.some(id => !/^49-\d\d-\d\d-\d{3}-\d{3}\.\d{3}-\d{3}$/.test(id)) || new Set(ids).size !== ids.length)))
    throw Error('Expected up to 100 distinct Marion parcel numbers')
  const wanted = ids && new Set(ids)
  const stats = { rows: 0, other: 0, excluded: 0, emitted: 0 }
  let prior = '', trailer
  const reader = tools.openLines({ capture: cap, member }, { encoding: 'latin1', maxLineBytes: width + 2 })
  try {
    for (const { line, text: raw } of reader) {
      const text = raw.replace(/\r$/, '')
      if (trailer) throw Error('Rows after the Marion trailer')
      if (line === 1) {
        if (!text.startsWith('TAXDATA   49MARION') || text.slice(109, 117) !== '20252026') throw Error('Other Marion edition')
        continue
      }
      // The trailer counts more rows than the file has, so it proves only the end.
      if (/^TRAILER +\d+$/.test(text)) { trailer = true; continue }
      const key = text.slice(0, 25)
      if (text.length !== width || key <= prior) throw Error('Invalid or out-of-order Marion row ' + line)
      prior = key
      stats.rows++
      // Bills for equipment and mobile homes are not bills of a parcel.
      if (text[50] !== 'R') { stats.other++; continue }
      const digits = key.trim()
      if (!/^49\d{16}$/.test(digits)) throw Error('Invalid Marion parcel in row ' + line)
      const id = digits.replace(/^(..)(..)(..)(...)(...)(...)(...)$/, '$1-$2-$3-$4-$5.$6-$7')
      if (wanted && !wanted.has(id)) continue
      if (text[778] !== 'N') { stats.excluded++; continue }
      await emit({
        record_key: id, parcel: { parcel_identifier: id },
        captures: [{ name: 'bill', type: 'json', json: extract(text),
          provenance: { from: cap, member, lines: [line], selector: 'parcel=' + digits } }],
      })
      stats.emitted++
    }
    if (!trailer) throw Error('Incomplete Marion billing table')
  } finally { reader.close() }
  if (!stats.emitted || (wanted && stats.emitted + stats.excluded !== wanted.size)) throw Error('Missing Marion parcel')
  console.log(JSON.stringify(stats))
}
