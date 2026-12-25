// FloridaGIO publishes the tax roll of every county as one layer. Pasco is Department of Revenue
// county 61. Request no owner or mailing fields.
const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0'
const fields = 'OBJECTID,PARCELNO,PARCEL_ID,CO_NO,ASMNT_YR,FILE_T,S_LEGAL,PHY_ADDR1,PHY_ADDR2,PHY_CITY,PHY_ZIPCD,DOR_UC,NO_BULDNG,JV,AV_NSD,TV_NSD,TV_SD,LND_VAL,TWN,RNG,SEC,STATE_PAR_'

export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'state_roll') ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length)
    throw Error('Expected {} or the Pasco state_roll bulk selector')
  async function get(url, query = {}) {
    const response = await tools.http.request({
      method: 'GET', url, multiValueQueryString: { ...query, f: ['json'] },
    })
    if (response.status !== 200) throw Error('FloridaGIO HTTP ' + response.status)
    const data = response.json()
    if (!data || data.error) throw Error('FloridaGIO query failed')
    return { response, data }
  }
  async function revision() {
    const { data } = await get(layer)
    const version = data.editingInfo?.lastEditDate
    if (!Number.isSafeInteger(version)) throw Error('Missing roll revision')
    return version
  }
  const version = await revision()
  const { response, data: { count } } = await get(layer + '/query', {
    where: ['CO_NO = 61'], returnCountOnly: ['true'],
  })
  if (!Number.isSafeInteger(count) || count < 1) throw Error('Missing or empty parcel count')
  await tools.capture.save('count', response)
  // Bound every page by the exact IDs reported for this county. An open-ended
  // query on this statewide feature service can scan millions of unrelated rows.
  const catalog = await get(layer + '/query', {
    where: ['CO_NO = 61'], returnIdsOnly: ['true'],
  })
  const ids = catalog.data.objectIds
  if (!Array.isArray(ids) || ids.length !== count || !ids.every(id => Number.isSafeInteger(id) && id > 0))
    throw Error('Invalid Pasco object ID response')
  ids.sort((a, b) => a - b)
  if (ids.some((id, i) => i && id === ids[i - 1])) throw Error('Duplicate object ID')
  await tools.capture.save('ids', catalog.response)
  for (let start = 0; start < count; start += 10000) {
    const end = Math.min(start + 10000, count)
    const where = 'CO_NO = 61 AND OBJECTID BETWEEN ' + ids[start] + ' AND ' + ids[end - 1]
    const result = await get(layer + '/query', {
      where: [where], outFields: [fields], orderByFields: ['OBJECTID ASC'],
      resultType: ['standard'], resultRecordCount: ['10000'], returnGeometry: ['false'],
    })
    const { features, exceededTransferLimit } = result.data
    if (!Array.isArray(features) || features.length !== end - start || exceededTransferLimit === true ||
        features.some((f, i) => f?.attributes?.CO_NO !== 61 || f.attributes.OBJECTID !== ids[start + i]))
      throw Error('Incomplete or unordered Pasco parcel page')
    await tools.capture.save('page-' + String(start / 10000 + 1).padStart(6, '0'), result.response)
  }
  if (version !== await revision()) throw Error('Roll changed during export')
}
