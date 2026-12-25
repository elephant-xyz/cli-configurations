// MCAD Legacy 8.0.33 appraisal export layout, Property tab, November 2026 certified edition.
// Positions use the publisher's 1-based inclusive offsets. Keep only parcel, situs and
// valuation evidence. Never put owner, mailing, mortgage or exemption data in the record ZIP.
function isCertified(request) {
  const q = request?.multiValueQueryString
  const exact = (k, value) => Array.isArray(q[k]) && q[k].length === 1 && q[k][0] === value
  return request?.method === 'GET' && Object.keys(request).length === 3 && request.url === 'https://drive.usercontent.google.com/download' &&
    q && Object.keys(q).length === 3 && exact('id', '1lEns8GOonlUyrixsq4Wx2DfaslETwD8P') &&
    exact('export', 'download') && exact('confirm', 't')
}
const member = '2026-11-24_2026_APPRAISAL_INFO.TXT'
const expectedRows = 406133
const width = 9922

function extract(text) {
  const field = (a, b) => text.slice(a - 1, b).trim()
  return {
    prop_id: field(1, 12), prop_type_cd: field(13, 17), prop_val_yr: field(18, 22), sup_num: field(23, 34),
    situs_num: field(4460, 4474), situs_street_prefx: field(1040, 1049), situs_street: field(1050, 1099),
    situs_street_suffix: field(1100, 1109), situs_unit: field(4475, 4479), situs_city: field(1110, 1139),
    situs_zip: field(1140, 1149), legal_desc: field(1150, 1404), legal_desc2: field(1405, 1659),
    legal_acreage: field(1660, 1675), block: field(1696, 1745), tract_or_lot: field(1746, 1795),
    land_hstd_val: field(1796, 1810), land_non_hstd_val: field(1811, 1825),
    imprv_hstd_val: field(1826, 1840), imprv_non_hstd_val: field(1841, 1855),
    appraised_val: field(1916, 1930), market_value: field(4214, 4227),
  }
}

export async function assemble({ sources, params, tools, emit }) {
  const files = sources.certified_2026
  const cap = files?.[0]?.captures?.[0]
  if (files?.length !== 1 || files[0].captures.length !== 1 || cap?.name !== 'certified' ||
      !isCertified(cap.request))
    throw Error('Expected the certified Montgomery 2026 download')
  const matches = tools.listZipMembers(cap).filter(f => f.name === member)
  if (matches.length !== 1 || matches[0].is_dir || matches[0].size !== expectedRows * (width + 2))
    throw Error('Changed or incomplete Montgomery property table')
  const ids = params?.verification_ids
  if (Object.keys(params ?? {}).some(k => k !== 'verification_ids') ||
      (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
        ids.some(id => typeof id !== 'string' || !/^[1-9]\d{0,11}$/.test(id)) || new Set(ids).size !== ids.length)))
    throw Error('Expected up to 100 distinct Montgomery property IDs')
  const wanted = ids && new Set(ids)
  const stats = { rows: 0, repeated: 0, excluded: 0, emitted: 0 }
  let prior = null
  async function flush() {
    if (!prior) return
    const { pid, line, text, repeated } = prior
    if (repeated) { stats.repeated++; return }
    // Exclude any confidential or suppressed party, including prior January ownership.
    if (text.slice(12,17).trim() !== 'R' || text.slice(989,991) !== 'FF' ||
        text.slice(2568,2570) !== 'FF' || text.slice(4858,4860) !== 'FF') {
      stats.excluded++
      return
    }
    if (wanted && !wanted.has(pid)) return
    await emit({
      record_key: pid, parcel: { parcel_identifier: pid },
      captures: [{ name: 'certified', type: 'json', json: extract(text),
        provenance: { from: cap, member, lines: [line], selector: 'prop_id=' + pid } }],
    })
    stats.emitted++
  }
  // One pending account avoids holding the 4 GB table in memory. Exclude all
  // owners of a repeated PID rather than publishing the first owner's fraction.
  const reader = tools.openLines({ capture: cap, member }, { encoding: 'latin1', maxLineBytes: width + 2 })
  try {
    for (const {line, text} of reader) {
      const key = text.slice(0,12)
      if (line !== ++stats.rows || text.length !== width || !/^\d{12}$/.test(key) || /^0+$/.test(key) ||
          !/^020260{11}[0-5]$/.test(text.slice(17,34)) || (prior && key < prior.key))
        throw Error('Invalid or out-of-order Montgomery row ' + line)
      if (prior && key === prior.key) { prior.repeated = true; continue }
      await flush()
      prior = { key, pid: key.replace(/^0+/, ''), line, text }
    }
    if (stats.rows !== expectedRows) throw Error('Incomplete Montgomery download')
    await flush()
  } finally { reader.close() }
  if (!stats.emitted || (wanted && stats.emitted !== wanted.size)) throw Error('Missing or ambiguous Montgomery property')
  console.log(JSON.stringify(stats))
}
