const fields = 'OBJECTID,PARCELID,PROPCARD,SITEADDRES,STREETNO,STREETNAME,SITECITY,SITEZIP5,UNIT,LOT,ZONE,ACERAGE,YEARBUILT,LANDUSED,LANDUSEC'
function selection(ids) {
  if (ids === undefined) return '1=1'
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || new Set(ids).size !== ids.length ||
      !ids.every(id => typeof id === 'string' && /^\d{5}[A-Z]? [A-Z0-9]{4,7}$/.test(id)))
    throw Error('Invalid Clayton verification IDs')
  return "PARCELID IN ('" + ids.join("','") + "')"
}
// Historical snapshot. Request site evidence only. No contact, tax or sale fields.
const layer = 'https://services5.arcgis.com/m528W8U8YDYeMPrQ/ArcGIS/rest/services/Clayton_GIS_SD_TAXPARCELS/FeatureServer/0'

export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'gis_pages') ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).some(k => k !== 'verification_ids')) throw Error('Expected a Clayton bulk selector')
  const base = selection(params?.verification_ids)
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
  if (!Number.isSafeInteger(count) || count < 1 || (params?.verification_ids && count !== params.verification_ids.length)) throw Error('Missing or empty parcel count')
  await tools.capture.save('count', response)
  const requested = params?.verification_ids && new Set(params.verification_ids)
  let last = 0, rows = 0
  for (let page = 1; rows < count; page++) {
    if (page > 2000) throw Error('Too many parcel pages')
    const where = !last ? base : base + ' AND OBJECTID > ' + last
    const { response, data } = await get(layer + '/query', {
      where: [where], outFields: [fields], orderByFields: ['OBJECTID ASC'],
      resultType: ['standard'], resultRecordCount: ['2000'],
      returnGeometry: ['true'], geometryPrecision: ['7'], outSR: ['4326'],
    })
    if (!Array.isArray(data.features) || !data.features.length)
      throw Error('Truncated parcel export')
    for (const feature of data.features) {
      const oid = feature?.attributes?.OBJECTID
      if (!Number.isSafeInteger(oid) || oid <= last) throw Error('Missing or unordered OBJECTID')
      if (requested && !requested.delete(feature.attributes.PARCELID))
        throw Error('Unexpected or repeated PIN')
      last = oid
    }
    rows += data.features.length
    if (rows > count || (rows === count && data.exceededTransferLimit === true))
      throw Error('Parcel count disagrees with the export')
    await tools.capture.save('page-' + String(page).padStart(6, '0'), response)
  }
  if (version !== await revision()) throw Error('Parcel layer changed during the export')
}
