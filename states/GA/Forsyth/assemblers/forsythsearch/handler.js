// Split the wide searches into one record per parcel, with all its bills of the year.
// The owner stays out: the county's records do not state one.
const url = 'https://forsythproperty.assurancegov.com/Property/Search'
const PARCEL = /^[A-Z0-9]{3,5} +[A-Z0-9]{3,6}$/
const fields = [
  'ParcelNumber', 'ParcelID', 'ParcelInfoID', 'PhysAddress', 'Account', 'BillNum', 'tyYEAR', 'tyYEAR_BILLING',
  'TotalTax', 'BalanceDue', 'AmountPaid', 'PropertyType', 'TaxType', 'DueDate',
]

// The grid's data is one JSON object, {"Data": rows, "Total": n}, inside the page's script. An answer that ends early, reports
// an error or has another number of rows is refused. Messages never quote it: it has owner names.
function searchRows(page) {
  const data = /"data":(\{"Data":\[.*)/s.exec(page)?.[1] ?? ''
  let depth = 0
  for (const { 0: token, index } of data.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    depth += token === '{' ? 1 : token === '}' ? -1 : 0
    if (depth) continue
    let answer
    try {
      answer = JSON.parse(data.slice(0, index + 1))
    } catch {
      break
    }
    const { Data: rows, Total: total, ...other } = answer
    if (!Array.isArray(rows) || !rows.length || rows.length !== total || Object.values(other).some((v) => v !== null)) break
    return rows
  }
  throw Error('Incomplete or failed parcel search')
}

export async function assemble({ sources, params, tools, emit }) {
  // Parcels published before the publication priority existed. Their records link several pages of the site, so they have
  // no place in it, and the node refuses a publication with a new record for one of them.
  const { published_ids: published = [], ...other } = params ?? {}
  if (Object.keys(other).length || !Array.isArray(published) || !published.every((id) => typeof id === 'string' && PARCEL.test(id)))
    throw Error('Expected only an optional list of published_ids')
  const omitted = new Set(published)
  const stats = { searches: sources.forsythsearch.length, records: 0, omitted: 0 }
  for (const { captures } of sources.forsythsearch) {
    const [cap] = captures
    const [, year, prefix] =
      /^PropertySearchYear=(20\d\d)&PropertySearchType=parcel&SearchCriteria\.Criteria1=([A-Z0-9]{2,3})%25$/.exec(cap.request?.body) ?? []
    if (captures.length !== 1 || cap.name !== 'search' || cap.request.url !== url || !prefix) throw Error('Expected one wide search')
    const rows = searchRows(tools.readText(cap))
    const parcels = new Map()
    for (const row of rows) {
      const id = row.ParcelNumber
      if (!id.startsWith(prefix) || row.tyYEAR !== Number(year)) throw Error('Other parcels in search ' + prefix)
      const bill = Object.fromEntries(fields.map((f) => [f, row[f]]))
      parcels.set(id, [...(parcels.get(id) ?? []), bill])
    }
    for (const [id, json] of parcels) {
      if (omitted.has(id)) { stats.omitted++; continue }
      await emit({
        record_key: id, parcel: { parcel_identifier: id },
        captures: [{ name: 'search', type: 'json', json, provenance: { from: cap, selector: 'ParcelNumber=' + id } }],
      })
      stats.records++
    }
  }
  console.log(JSON.stringify(stats))
}
