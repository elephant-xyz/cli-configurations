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
    url: root + 'PDSD_PermitsPlans_All/FeatureServer/0/query',
    where: "MODULE='PERMIT' AND ISSUEDATE IS NOT NULL",
    outFields: fields + ',CITY,POSTALCODE,MAINADDRESS',
  },
  residential: {
    url: root + 'Residential_HFL/FeatureServer/85/query',
    where: 'ISSUEDATE IS NOT NULL',
    outFields: fields,
  },
  commercial: {
    url: root + 'Commercial_HFL/FeatureServer/81/query',
    where: 'ISSUEDATE IS NOT NULL',
    outFields: fields + ',CITY,POSTALCODE',
  },
}

export async function fetch({ params, tools }) {
  // verification_ids limits a supervised run to a few permits.
  const { verification_ids: ids, ...rest } = params ?? {}
  if (
    Object.keys(rest).length ||
    (ids !== undefined &&
      (!Array.isArray(ids) ||
        !ids.length ||
        ids.length > 25 ||
        !ids.every((id) => typeof id === 'string' && /^[A-Z0-9][A-Z0-9-]*$/.test(id))))
  )
    throw Error('Expected no parameters or 1 to 25 permit numbers')
  for (const [name, layer] of Object.entries(layers)) {
    const base = layer.where + (ids ? " AND NUMBER IN ('" + ids.join("','") + "')" : '')
    const query = async (options) => {
      const response = await tools.http.request({
        method: 'GET',
        url: layer.url,
        multiValueQueryString: { returnGeometry: ['false'], f: ['json'], ...options },
      })
      if (response.status !== 200) throw Error('Tucson permits HTTP ' + response.status)
      const data = response.json()
      if (!data || data.error) throw Error('Tucson permit layer error: ' + name)
      return { response, data }
    }
    const { response, data } = await query({ where: [base], returnCountOnly: ['true'] })
    if (!Number.isSafeInteger(data.count) || (!data.count && !ids))
      throw Error('Missing or empty Tucson permit count: ' + name)
    await tools.capture.save(name + '-count', response)
    let last = 0
    let rows = 0
    for (let page = 1; rows < data.count; page++) {
      const { response, data: { features } } = await query({
        where: [base + ' AND OBJECTID > ' + last],
        outFields: [layer.outFields],
        orderByFields: ['OBJECTID ASC'],
        resultRecordCount: ['2000'],
      })
      if (!Array.isArray(features) || !features.length) throw Error('Truncated Tucson permits: ' + name)
      for (const { attributes } of features) {
        if (!Number.isSafeInteger(attributes?.OBJECTID) || attributes.OBJECTID <= last)
          throw Error('Missing or unordered OBJECTID: ' + name)
        last = attributes.OBJECTID
      }
      rows += features.length
      await tools.capture.save(name + '-' + String(page).padStart(6, '0'), response)
    }
    if (rows !== data.count || (await query({ where: [base], returnCountOnly: ['true'] })).data.count !== rows)
      throw Error('The Tucson permit layer changed while it was read: ' + name)
  }
}
