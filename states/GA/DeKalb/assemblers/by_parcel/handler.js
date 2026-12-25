const fields = 'OBJECTID,PARCELID,SITEADDRESS,ADDRESS_NUMBER,CITY,FULL_STREET_NAME,STATE,UNIT_NO,UNIT_TYPE,ZIP,ZIP_EXTENSION,ACREAGE,LEGAL_LOT_NUMBER,ZONING'
function selection(ids) {
  if (ids === undefined) return '1=1'
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || new Set(ids).size !== ids.length ||
      !ids.every(id => typeof id === 'string' && /^\d{2} \d{3} \d{2} \d{3}$/.test(id)))
    throw Error('Invalid DeKalb verification IDs')
  return "PARCELID IN ('" + ids.join("','") + "')"
}
const endpoint = 'https://services2.arcgis.com/IxVN2oUE9EYLSnPE/arcgis/rest/services/TaxParcelsOD/FeatureServer/0/query'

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
  if (countCapture.name !== 'count') throw Error('Missing DeKalb parcel count')
  const { verification_ids: ids, ...rest } = params ?? {}
  if (Object.keys(rest).length) throw Error('Unexpected assembler parameters')
  const base = selection(ids)
  const { count } = read(countCapture, base, { returnCountOnly: 'true' }, tools)
  if (!Number.isSafeInteger(count) || count < 1) throw Error('Invalid parcel count')

  // The assessor and GIS use the same exact PIN, including all spaces. Detect duplicates across
  // pages before emitting anything, including when they are not adjacent.
  const seen = new Map()
  const stats = { rows: 0, records: 0, invalid_apn: 0, duplicate_apn_rows: 0 }
  let last = 0
  for (const [index, page] of pages.entries()) {
    if (page.name !== 'page-' + String(index + 1).padStart(6, '0'))
      throw Error('Missing or out-of-order parcel page')
    const where = !last ? base : base + ' AND OBJECTID > ' + last
    const data = read(page, where, {
      outFields: fields, orderByFields: 'OBJECTID ASC', resultType: 'standard',
      resultRecordCount: '2000', returnGeometry: 'true', geometryPrecision: '7', outSR: '4326',
    }, tools)
    if (!Array.isArray(data.features) || !data.features.length || data.features.length > 2000 ||
        data.spatialReference?.wkid !== 4326 ||
        (index === pages.length - 1 && data.exceededTransferLimit === true))
      throw Error('Invalid or truncated parcel page')
    for (const feature of data.features) {
      const { OBJECTID: oid, PARCELID: apn } = feature?.attributes ?? {}
      if (!Number.isSafeInteger(oid) || oid <= last) throw Error('Invalid parcel ordering')
      stats.rows++
      last = oid
      if (typeof apn === 'string' && /^\d{2} \d{3} \d{2} \d{3}$/.test(apn)) seen.set(apn, !seen.has(apn))
      else stats.invalid_apn++
    }
  }
  if (stats.rows !== count) throw Error('Incomplete parcel export')
  if (ids && (count !== ids.length || !ids.every(id => seen.get(id) === true)))
    throw Error('Unmatched verification parcels')
  for (const page of pages) {
    const { features, ...layer } = JSON.parse(tools.readText(page))
    delete layer.exceededTransferLimit
    for (const [row, feature] of features.entries()) {
      const key = feature.attributes.PARCELID
      if (!seen.has(key)) continue
      if (!seen.get(key)) {
        stats.duplicate_apn_rows++
        continue
      }
      await emit({
        record_key: key,
        parcel: { parcel_identifier: key },
        captures: [{
          name: 'parcel', type: 'json',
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
