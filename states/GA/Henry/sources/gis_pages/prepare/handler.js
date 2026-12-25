// Fetch the same attributes and WGS84 polygons as the single-parcel endpoint.
const layer = 'https://services1.arcgis.com/W8nsWsU3ZKxVPuk7/arcgis/rest/services/HenryCountyParcels/FeatureServer/0'

export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'gis_pages') ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length) throw Error('Expected a Henry bulk selector')
  const base = '1=1'
  async function get(url, query = {}) {
    const response = await tools.http.request({
      method: 'GET', url, multiValueQueryString: { ...query, f: ['json'] },
    })
    if (response.status !== 200) throw Error('Parcel layer HTTP ' + response.status)
    const data = response.json()
    if (!data || data.error) throw Error('Parcel layer error')
    return { response, data }
  }
  const revision = async () => {
    const { data } = await get(layer)
    if (!Number.isSafeInteger(data.editingInfo?.lastEditDate))
      throw Error('Missing parcel layer revision')
    return data.editingInfo.lastEditDate
  }
  const version = await revision()
  const { response, data: { count } } = await get(layer + '/query', {
    where: [base], returnCountOnly: ['true'],
  })
  if (!Number.isSafeInteger(count) || count < 1) throw Error('Missing or empty parcel count')
  await tools.capture.save('count', response)
  let last = 0, rows = 0
  for (let page = 1; rows < count; page++) {
    if (page > 2000) throw Error('Too many parcel pages')
    const where = !last ? base : 'OBJECTID > ' + last
    const { response, data } = await get(layer + '/query', {
      where: [where], outFields: ['*'], orderByFields: ['OBJECTID ASC'],
      resultType: ['standard'], resultRecordCount: ['2000'],
      returnGeometry: ['true'], geometryPrecision: ['7'], outSR: ['4326'],
    })
    if (!Array.isArray(data.features) || !data.features.length)
      throw Error('Truncated parcel export')
    for (const feature of data.features) {
      const oid = feature?.attributes?.OBJECTID
      if (!Number.isSafeInteger(oid) || oid <= last) throw Error('Missing or unordered OBJECTID')
      last = oid
    }
    rows += data.features.length
    if (rows > count || (rows === count && data.exceededTransferLimit === true))
      throw Error('Parcel count disagrees with the export')
    await tools.capture.save('page-' + String(page).padStart(6, '0'), response)
  }
  if (version !== await revision()) throw Error('Parcel layer changed during the export')
}
