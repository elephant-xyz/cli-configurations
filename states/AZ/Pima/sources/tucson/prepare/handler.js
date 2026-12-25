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
  async function get(url, query) {
    const response = await tools.http.request({
      method: 'GET',
      url,
      multiValueQueryString: { ...query, f: ['json'] },
    })
    if (response.status !== 200) throw Error('Tucson permits HTTP ' + response.status)
    const data = response.json()
    if (!data || data.error) throw Error('Tucson permit layer error: ' + url)
    return { response, data }
  }
  // One revision for all layers: a permit can move between them.
  async function revision() {
    const edits = []
    for (const { url } of Object.values(layers)) edits.push((await get(url)).data.editingInfo?.lastEditDate)
    if (!edits.every(Number.isSafeInteger)) throw Error('Missing Tucson layer revision')
    return edits.join()
  }
  const version = await revision()
  for (const [name, { url, where, outFields }] of Object.entries(layers)) {
    const { response, data: { count } } = await get(url + '/query', { where: [where], returnCountOnly: ['true'] })
    if (!Number.isSafeInteger(count) || count < 1) throw Error('Missing or empty Tucson layer: ' + name)
    await tools.capture.save(name + '-count', response)
    const names = outFields.split(',')
    let last = 0
    let rows = 0
    for (let page = 1; rows < count; page++) {
      const { response, data } = await get(url + '/query', {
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
  }
  if ((await revision()) !== version) throw Error('A Tucson layer changed while it was read')
}
