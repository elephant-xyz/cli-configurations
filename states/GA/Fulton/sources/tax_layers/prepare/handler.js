// Fulton County GIS publishes the 2026 digest, the yearly values before it and the address points as layers of one
// ArcGIS account. Each is read in the order of its row number, 2000 rows a page (the server's limit).
const base = 'https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/'
const layers = [
  ['digest', 'Tax_Parcels_2026/FeatureServer/1', 'OBJECTID', '1=1',
    'ParcelID,TaxYear,Address,AddrNumber,AddrPreDir,AddrStreet,AddrSuffix,AddrPosDir,AddrUntTyp,AddrUnit,TotAppr,LandAppr,ImprAppr,TotAssess'],
  ['points', 'Address_Points/FeatureServer/0', 'OBJECTID', "Status = 'Active' AND ParcelID <> ''", 'ParcelID,PrefCity,City,Zip'],
  ['history', 'Sync_GlobalSearch_view/FeatureServer/2', 'ID', '1=1', 'ParcelID,TaxYear,ApprValue,ApprLand,ApprImpr,Assessed'],
]

export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.request_identifier !== 'tax_layers' ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      ('run' in input && !/^bulk-[a-f0-9]{40}$/.test(input.run))) throw Error('Expected a Fulton bulk selector')
  // A check of named parcels reads only their rows. A full run passes no parameters.
  const { verification_ids: ids, ...extra } = params ?? {}
  if (Object.keys(extra).length || (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 60 ||
      new Set(ids).size !== ids.length || !ids.every(id => typeof id === 'string' && /^[A-Z0-9][A-Z0-9 -]{5,30}$/.test(id)))))
    throw Error('Expected up to 60 distinct Fulton verification identifiers')

  async function get(url, query = {}) {
    for (let attempt = 1; ; attempt++) {
      const response = await tools.http.request({ method: 'GET', url, multiValueQueryString: { ...query, f: ['json'] } })
      const data = response.status === 200 ? response.json() : null
      if (data && !data.error) return { response, data }
      // A full read is about 3,400 requests. The server now and then answers one of them with an error.
      if (attempt === 4 || (response.status !== 200 && response.status < 500))
        throw Error('Fulton layer HTTP ' + response.status + ' error ' + data?.error?.code)
      await new Promise(resolve => setTimeout(resolve, attempt * 3000))
    }
  }

  for (const [name, path, oid, all, fields] of layers) {
    const revision = async () => {
      const { data } = await get(base + path)
      if (!Number.isSafeInteger(data.editingInfo?.lastEditDate)) throw Error('Missing ' + name + ' revision')
      return data.editingInfo.lastEditDate
    }
    const version = await revision()
    const where = ids ? '(' + all + ') AND ParcelID IN (' + ids.map(id => "'" + id + "'").join(',') + ')' : all
    const count = await get(base + path + '/query', { where: [where], returnCountOnly: ['true'] })
    const expected = count.data.count
    if (!Number.isSafeInteger(expected) || expected < 0 || (!expected && (!ids || name === 'digest')))
      throw Error('Invalid ' + name + ' count')
    await tools.capture.save(name + '-count', count.response)
    let last = -1, rows = 0, page = 0
    while (rows < expected) {
      const { response, data } = await get(base + path + '/query', {
        where: [page ? '(' + where + ') AND ' + oid + ' > ' + last : where], outFields: [oid + ',' + fields],
        orderByFields: [oid + ' ASC'], resultRecordCount: ['2000'], returnGeometry: ['false'],
      })
      if (!Array.isArray(data.features) || !data.features.length) throw Error('Incomplete ' + name + ' layer')
      for (const { attributes } of data.features) {
        const row = attributes?.[oid]
        if (!Number.isSafeInteger(row) || row <= last || (ids && !ids.includes(attributes.ParcelID)))
          throw Error('Unexpected or unordered ' + name + ' row')
        last = row
      }
      rows += data.features.length
      if (rows > expected || (rows === expected && data.exceededTransferLimit)) throw Error('Changed ' + name + ' count')
      await tools.capture.save(name + '-' + String(++page).padStart(6, '0'), response)
    }
    if (version !== await revision()) throw Error('Fulton ' + name + ' layer changed during the read')
  }
}
