// WCAD Building Permits repeats the same permit across ad hoc tax years.
// Return one source identity and capture every version together at fetch.
const endpoint = 'https://data.wcad.org/resource/fqhf-gyjx.json'
const identity = 'permitid,issuedate,permitnumber'
// Keep the source versions and the text needed for type and unit checks.
// Never request creator/updater IDs or any unrelated contact columns.
const fields = new Set([
  ...identity.split(','), 'adhoctaxyear', 'datadate', 'quickrefid', 'situsaddress',
  'permittypecode', 'permittypedescription', 'permitdesc', 'comment', 'issuingagencycode',
  'issuingagencydescription', 'permitstatuscode', 'permitstatusdescription', 'amount', 'percentcomplete',
])
const day = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  new Date(s).toISOString().slice(0, 10) === s

function listed(row) {
  if (typeof row.permitid !== 'string' || !/^\d+$/.test(row.permitid) ||
      typeof row.permitnumber !== 'string' || !row.permitnumber.trim() ||
      !day(row.issuedate?.slice(0, 10))) throw Error('Incomplete WCAD permit identity')
  return { request_identifier: row.permitid, issuedate: row.issuedate, permitnumber: row.permitnumber }
}

export async function list({ from, to, params, tools }) {
  if (Object.keys(params ?? {}).length || !day(from) || !day(to) || from > to)
    throw Error('Expected only permit issue dates')
  const next = new Date(Date.parse(to) + 86400000).toISOString().slice(0, 10)
  const filter = "issuedate >= '" + from + "' AND issuedate < '" + next + "'"
  const permits = new Map()
  const gaps = []
  // Group only identical selectors. Keep conflicting identities visible to the checks below.
  const pageSize = 10000
  for (let offset = 0; ; offset += pageSize) {
    if (offset) await new Promise(resolve => setTimeout(resolve, 1100))
    const reply = await tools.http.get(endpoint + '?$select=' + identity + '&$where=' +
      encodeURIComponent(filter) + '&$group=' + identity + '&$order=' + identity +
      '&$limit=' + pageSize + '&$offset=' + offset)
    if (reply.status !== 200) throw Error('Permit search HTTP ' + reply.status)
    const rows = reply.json()
    if (!Array.isArray(rows) || rows.length > pageSize) throw Error('Invalid WCAD permit page')
    for (const [i, row] of rows.entries()) {
      if (row.permitid == null || !row.permitnumber?.trim()) {
        gaps.push('Missing WCAD permit identity at position ' + (offset + i + 1))
        continue
      }
      const item = listed(row)
      const date = item.issuedate.slice(0, 10)
      if (date < from || date > to || permits.has(row.permitid))
        throw Error('Conflicting or repeated WCAD permit identity')
      permits.set(row.permitid, item)
    }
    if (rows.length < pageSize)
      return { rows: [...permits.values()], listed_count: permits.size, gaps }
  }
}

export async function fetch({ input, params, tools }) {
  if (Object.keys(params ?? {}).length ||
      Object.keys(input).sort().join() !== 'issuedate,permitnumber,request_identifier' ||
      typeof input.request_identifier !== 'string' || !/^\d+$/.test(input.request_identifier) ||
      typeof input.permitnumber !== 'string' || typeof input.issuedate !== 'string' ||
      !day(input.issuedate.slice(0, 10))) throw Error('Expected unchanged WCAD permit list row')
  const reply = await tools.http.get(endpoint + '?permitid=' + input.request_identifier +
    '&$select=' + [...fields].join(',') + '&$order=adhoctaxyear,:id&$limit=1000')
  if (reply.status !== 200) throw Error('Permit HTTP ' + reply.status)
  const rows = reply.json()
  if (!Array.isArray(rows) || !rows.length || rows.length >= 1000 ||
      rows.some(r => Object.entries(listed(r)).some(([k, v]) => v !== input[k])))
    throw Error('Missing, ambiguous or changed permit')
  if (rows.some(row => Object.keys(row).some(key => !fields.has(key))))
    throw Error('WCAD returned unexpected permit columns')
  await tools.capture.save('permit', reply)
}
