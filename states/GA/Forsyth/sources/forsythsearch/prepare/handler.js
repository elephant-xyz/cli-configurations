// One wide search of the tax site: every bill of one tax year whose parcel number starts with the prefix.
// A detail page costs one of the 120 requests an hour for each parcel; 38 searches return the whole county.
// List rows: prefix,tax_year. Prefixes with parcels: 00 to 32 and C0 to C4.
const url = 'https://forsythproperty.assurancegov.com/Property/Search'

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

export async function fetch({ input, params, tools }) {
  if (
    !input || Object.keys(input).join() !== 'prefix,tax_year' ||
    !/^[A-Z0-9]{2,3}$/.test(input.prefix) || !/^20\d\d$/.test(input.tax_year) || Object.keys(params ?? {}).length
  )
    throw Error('Expected the strings prefix and tax_year')
  const search = await tools.http.request({
    url,
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'PropertySearchYear=' + input.tax_year + '&PropertySearchType=parcel&SearchCriteria.Criteria1=' + input.prefix + '%25',
  })
  if (search.status !== 200) throw Error('HTTP ' + search.status)
  const rows = searchRows(search.body.toString())
  if (rows.some((r) => !r.ParcelNumber?.startsWith(input.prefix) || r.tyYEAR !== Number(input.tax_year)))
    throw Error('Search returned other parcels')
  await tools.capture.save('search', search)
}
