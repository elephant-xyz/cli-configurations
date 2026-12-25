const endpoint = 'https://services1.arcgis.com/W8nsWsU3ZKxVPuk7/arcgis/rest/services/HenryCountyParcels/FeatureServer/0/query'

function read(capture, where, options, tools) {
  const { method, url, multiValueQueryString: query } = capture.request ?? {}
  const expected = { f: 'json', where, ...options }
  if (url !== endpoint || method !== 'GET' ||
      Object.keys(query ?? {}).length !== Object.keys(expected).length ||
      !Object.entries(expected).every(([k, v]) =>
        Array.isArray(query[k]) && query[k].length === 1 && query[k][0] === v))
    throw Error('Unexpected parcel query for ' + capture.name)
  const data = JSON.parse(tools.readText(capture))
  if (!data || data.error) throw Error('Parcel export error')
  return data
}

export async function assemble({ sources, params, tools, emit }) {
  const inputs = sources.gis_pages
  if (inputs?.length !== 1 || !(inputs[0].captures?.length > 1))
    throw Error('Expected a parcel count and pages from one export')
  const [countCapture, ...pages] = inputs[0].captures
  const base = '1=1'
  if (countCapture.name !== 'count') throw Error('Missing Henry parcel count')
  const { verification_ids: ids, ...rest } = params ?? {}
  if (Object.keys(rest).length || (ids !== undefined && (
    !Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length ||
    !ids.every(id => typeof id === 'string' && /^[A-Z0-9]{3}[A-Z0-9-][0-9]{8}$/.test(id))
  ))) throw Error('Invalid Henry verification parcel IDs')
  const { count } = read(countCapture, base, { returnCountOnly: 'true' }, tools)
  if (!Number.isSafeInteger(count) || count < 1) throw Error('Invalid parcel count')

  // The direct query requires one feature per PARCEL_ID. Detect duplicates across
  // pages before emitting anything, including when they are not adjacent.
  const seen = new Map()
  const stats = { rows: 0, records: 0, invalid_apn: 0, duplicate_apn_rows: 0 }
  let last = 0
  for (const [index, page] of pages.entries()) {
    if (page.name !== 'page-' + String(index + 1).padStart(6, '0'))
      throw Error('Missing or out-of-order parcel page')
    const where = !last ? base : 'OBJECTID > ' + last
    const data = read(page, where, {
      outFields: '*', orderByFields: 'OBJECTID ASC', resultType: 'standard',
      resultRecordCount: '2000', returnGeometry: 'true', geometryPrecision: '7', outSR: '4326',
    }, tools)
    if (!Array.isArray(data.features) || !data.features.length || data.features.length > 2000 ||
        data.spatialReference?.wkid !== 4326 ||
        (index === pages.length - 1 && data.exceededTransferLimit === true))
      throw Error('Invalid or truncated parcel page')
    for (const feature of data.features) {
      const { OBJECTID: oid, PARCEL_ID: apn } = feature?.attributes ?? {}
      if (!Number.isSafeInteger(oid) || oid <= last) throw Error('Invalid parcel ordering')
      stats.rows++
      last = oid
      if (typeof apn === 'string' && /^[A-Z0-9]{3}[A-Z0-9-][0-9]{8}$/.test(apn)) seen.set(apn, !seen.has(apn))
      else stats.invalid_apn++
    }
  }
  if (stats.rows !== count) throw Error('Incomplete parcel export')
  for (const page of pages) {
    const { features, ...layer } = JSON.parse(tools.readText(page))
    delete layer.exceededTransferLimit
    for (const [row, feature] of features.entries()) {
      const key = feature.attributes.PARCEL_ID
      if (!seen.has(key)) continue
      if (!seen.get(key)) {
        stats.duplicate_apn_rows++
        continue
      }
      if (ids && !ids.includes(key)) continue
      await emit({
        record_key: key,
        parcel: { parcel_identifier: key },
        captures: [{
          name: 'county', type: 'json',
          json: { ...layer, features: [feature] },
          provenance: { from: page, row },
        }],
      })
      stats.records++
    }
  }
  if (!stats.records || (ids && stats.records !== ids.length)) throw Error('No unambiguous parcels')
  console.log(JSON.stringify(stats))
}
