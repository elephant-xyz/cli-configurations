// Public City of Tucson permit layers in the city's own ArcGIS organization.
// "history" is a copy of June 2026 with every permit module. The city refreshes the
// two building layers. Attribution and terms published with the city's permit layers:
// "The City of Tucson provides the data for use "as is." ... it is not guaranteed to be
// accurate, correct or complete". The history copy itself states no terms.
// Only the fields the transform needs are read: no staff, project or description text.
const root = 'https://services3.arcgis.com/9coHY2fvuFjG9HQX/arcgis/rest/services/'
const fields =
  'OBJECTID,NUMBER,ADDRESS,UNITORSUITE,PARCEL,STATUS,TYPE,WORKCLASS,APPLYDATE,ISSUEDATE,COMPLETEDATE,PRO_URL'
const layers = {
  history: {
    url: root + 'PDSD_PermitsPlans_All/FeatureServer/0',
    where: "MODULE='PERMIT' AND ISSUEDATE IS NOT NULL",
    outFields: fields + ',CITY,POSTALCODE,MAINADDRESS',
  },
  residential: {
    url: root + 'Residential_HFL/FeatureServer/85',
    where: 'ISSUEDATE IS NOT NULL',
    outFields: fields,
  },
  commercial: {
    url: root + 'Commercial_HFL/FeatureServer/81',
    where: 'ISSUEDATE IS NOT NULL',
    outFields: fields + ',CITY,POSTALCODE',
  },
}

export async function fetch({ params, tools }) {
  if (Object.keys(params ?? {}).length) throw Error('Expected no parameters')
  for (const [name, { url, where, outFields }] of Object.entries(layers)) {
    const get = async (path, query) => {
      const response = await tools.http.request({
        method: 'GET',
        url: url + path,
        multiValueQueryString: { ...query, f: ['json'] },
      })
      if (response.status !== 200) throw Error('Tucson permits HTTP ' + response.status)
      const data = response.json()
      if (!data || data.error) throw Error('Tucson permit layer error: ' + name)
      return { response, data }
    }
    const revision = async () => (await get('', {})).data.editingInfo?.lastEditDate
    const version = await revision()
    if (!Number.isSafeInteger(version)) throw Error('Missing Tucson layer revision: ' + name)
    const { response, data: { count } } = await get('/query', { where: [where], returnCountOnly: ['true'] })
    if (!Number.isSafeInteger(count) || count < 1) throw Error('Missing or empty Tucson layer: ' + name)
    await tools.capture.save(name + '-count', response)
    const names = outFields.split(',')
    let last = 0
    let rows = 0
    for (let page = 1; rows < count; page++) {
      const { response, data } = await get('/query', {
        where: [where + ' AND OBJECTID > ' + last],
        outFields: [outFields],
        orderByFields: ['OBJECTID ASC'],
        resultRecordCount: ['2000'],
        returnGeometry: ['false'],
      })
      if (!Array.isArray(data.features) || !data.features.length)
        throw Error('Truncated Tucson permits: ' + name)
      for (const { attributes } of data.features) {
        if (!names.every((field) => Object.hasOwn(attributes ?? {}, field)))
          throw Error('Missing Tucson permit field: ' + name)
        if (!Number.isSafeInteger(attributes.OBJECTID) || attributes.OBJECTID <= last)
          throw Error('Unordered Tucson permits: ' + name)
        last = attributes.OBJECTID
      }
      rows += data.features.length
      if (rows > count || (rows === count && data.exceededTransferLimit))
        throw Error('Tucson permit count disagrees with the rows: ' + name)
      await tools.capture.save(name + '-' + String(page).padStart(6, '0'), response)
    }
    if ((await revision()) !== version) throw Error('The Tucson layer changed while it was read: ' + name)
  }
}
