// The Alameda County Assessor publishes the parcel map and the secured rolls as layers of one
// ArcGIS organization. County reads the map and Tax reads the rolls for the same APN, so the
// nine responses are downloaded once and shared.
const root = 'https://services5.arcgis.com/ROBnTHSNjoZ2Wm1P/arcgis/rest/services/'
const parcels = root + 'Parcels/FeatureServer/0/query'
function roll(year) {
  return (
    root +
    'Assessor_Office_Secured_Tax_Roll_' +
    year +
    '_to_' +
    (year + 1) +
    '/FeatureServer/' +
    (year === 2026 ? 6 : year === 2021 ? 1 : 0) +
    '/query'
  )
}

export async function fetch({ input, params, tools }) {
  const id = input?.parcel_id
  if (
    Object.keys(params ?? {}).length ||
    typeof id !== 'string' ||
    Object.keys(input).length !== 1 ||
    !Object.hasOwn(input, 'parcel_id') ||
    !/^\d{1,3}[A-Z]?-\d{1,4}-\d{1,3}(?:-\d{1,2})?$/.test(id)
  )
    throw Error('Expected only parcel_id with a string Alameda print APN')
  let count = 0
  // The layers name the APN differently. A layer without the APN is saved as it answered: the
  // group that reads it refuses the record in its own transform, and the other group goes on.
  async function save(name, url, field, geometry) {
    const response = await tools.http.request({
      url,
      method: 'GET',
      multiValueQueryString: {
        where: [field + "='" + id + "'"],
        outFields: ['*'],
        ...geometry,
        f: ['json'],
      },
    })
    if (response.status !== 200) throw Error(name + ' HTTP ' + response.status)
    const data = response.json()
    if (
      data.error ||
      data.exceededTransferLimit ||
      !Array.isArray(data.features) ||
      data.features.some((f) => f.attributes?.[field]?.trim() !== id)
    )
      throw Error('Incomplete or mismatched ' + name)
    count += data.features.length
    await tools.capture.save(name, response)
  }
  await save('parcel', parcels, 'APN', {
    returnGeometry: ['true'],
    returnCentroid: ['true'],
    outSR: ['4326'],
  })
  for (let year = 2019; year <= 2026; year++)
    await save('roll' + year, roll(year), 'Print_Parcel', { returnGeometry: ['false'] })
  if (!count) throw Error('No Alameda assessor records for APN')
}
