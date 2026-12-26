const base = 'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/'
const tables = ['Parcels', 'PropMain', 'Ownership', 'Land', 'Buildings', 'BuildingSketchArea', 'Sfyi', 'DeedHistory']
function table(name) {
  const parcel = name === 'Parcels'
  const url = base + (parcel ? name : 'Patriot_YCGIS_' + name) + '/FeatureServer/0'
  const key = parcel ? 'AprAccNum' : name === 'DeedHistory' ? 'propertyid' :
    name === 'BuildingSketchArea' ? 'Propertyid' : 'PropertyID'
  return { url, key, parcel, label: name.toLowerCase() }
}

// Restart the next page at the final account when ArcGIS truncates a page.
// A group of buildings, owners or deeds must never be split between captures.
export async function fetch({ input, params = {}, tools }) {
  const ids = params.verification_ids
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier','run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'patriot_no_address') ||
      ('run' in input && !/^bulk-[a-f0-9]{40}$/.test(input.run)) ||
      Object.keys(params).some(k => k !== 'verification_ids') ||
      (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 50 ||
       new Set(ids).size !== ids.length || !ids.every(id => typeof id === 'string' && /^(?!0+$)\d{10}$/.test(id)))))
    throw Error('Expected York bulk selector or distinct verification IDs')
  async function get(url, args = {}) {
    const response = await tools.http.request({ method: 'GET', url,
      multiValueQueryString: Object.fromEntries(Object.entries({ f: 'json', ...args }).map(([k,v]) => [k,[String(v)]])) })
    if (response.status !== 200) throw Error('York GIS HTTP ' + response.status)
    const data = response.json()
    if (!data || data.error) throw Error('York GIS query error')
    return { data, response }
  }
  const versions = new Map()
  async function revision(url) {
    const n = (await get(url)).data.editingInfo?.lastEditDate
    if (!Number.isSafeInteger(n)) throw Error('Missing layer version')
    return n
  }
  const accounts = new Set()
  for (const name of tables) {
    const { url, key, parcel, label } = table(name)
    versions.set(url, await revision(url))
    const filter = !ids ? key + ' > 0' : parcel ? "TAXMAPID IN ('" + ids.join("','") + "')" :
      key + ' IN (' + [...accounts].join(',') + ')'
    const query = url + '/query'
    const { data: { count }, response } = await get(query, { where: filter, returnCountOnly: true })
    if (!Number.isSafeInteger(count) || count < 0 || (parcel && (!count || (ids && count !== ids.length))))
      throw Error('Invalid York count for ' + name)
    await tools.capture.save(label + '-count', response)
    let next = 0, total = 0
    for (let page = 1; ; page++) {
      if (page > 3000) throw Error('Too many pages')
      const where = next ? filter + ' AND ' + key + ' >= ' + next : filter
      const { data, response } = await get(query, {
        where, outFields: '*', returnGeometry: parcel, ...(parcel ? { outSR: 4326 } : {}),
        orderByFields: key + ' ASC,OBJECTID ASC', resultRecordCount: 2000,
      })
      const rows = data.features
      if (!Array.isArray(rows) || rows.length > 2000 || (!rows.length && count))
        throw Error('Incomplete ' + name)
      const more = total + rows.length < count
      const tail = rows.at(-1)?.attributes?.[key]
      let used = 0
      for (const { attributes: a } of rows) {
        if (!Number.isSafeInteger(a[key]) || a[key] <= 0 || a[key] < next)
          throw Error('Invalid York account')
        if (more && a[key] === tail) continue
        if (ids && parcel) accounts.add(a[key])
        used++
      }
      if ((more && !used) || total + used > count || (!more && data.exceededTransferLimit))
        throw Error('Incomplete or oversized account in ' + name)
      await tools.capture.save(label + '-' + page, response)
      total += used
      if (!more) break
      next = tail
    }
    if (ids && parcel && accounts.size !== ids.length) throw Error('Ambiguous York accounts')
  }
  for (const [url, version] of versions)
    if (await revision(url) !== version) throw Error('York GIS changed during export')
}
