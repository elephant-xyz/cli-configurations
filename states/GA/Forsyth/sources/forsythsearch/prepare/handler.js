// One wide search of the tax site: every bill of one tax year whose parcel number starts with the prefix.
// A detail page costs one of the 120 requests an hour for each parcel; 38 searches return the whole county.
// List rows: prefix,tax_year. Prefixes with parcels: 00 to 32 and C0 to C4.
const url = 'https://forsythproperty.assurancegov.com/Property/Search'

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
  const [, data, total] = /"data":\{"Data":(\[.*?\]),"Total":(\d+)\s*[,}]/.exec(search.body.toString()) ?? []
  let rows
  try {
    rows = JSON.parse(data)
  } catch {
    // The parser's own message would quote the answer, with owner names.
    throw Error('Unreadable parcel search')
  }
  if (!rows.length || rows.length !== Number(total)) throw Error('Incomplete parcel search')
  if (rows.some((r) => !r.ParcelNumber?.startsWith(input.prefix) || r.tyYEAR !== Number(input.tax_year)))
    throw Error('Search returned other parcels')
  await tools.capture.save('search', search)
}
