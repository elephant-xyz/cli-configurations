// These City of Tucson layers have disjoint permit numbers. The multifamily
// layer overlaps commercial permits and can disagree on parcel and issue date.
const root = 'https://services3.arcgis.com/9coHY2fvuFjG9HQX/arcgis/rest/services/'
const layers = {
  residential: 'Residential_HFL/FeatureServer/85/query',
  commercial: 'Commercial_HFL/FeatureServer/81/query',
}
const numberPattern = /^[A-Z0-9][A-Z0-9-]*$/i

async function query(tools, layer, where, listing) {
  const response = await tools.http.request({
    method: 'GET',
    url: root + layers[layer],
    multiValueQueryString: {
      where: [where],
      outFields: [listing ? 'NUMBER,ISSUEDATE' : '*'],
      returnGeometry: ['false'],
      f: ['json'],
      ...(listing ? { orderByFields: ['ISSUEDATE,NUMBER'] } : {}),
    },
  })
  if (response.status !== 200) throw Error('Tucson permits HTTP ' + response.status)
  const data = response.json()
  if (data.error || data.exceededTransferLimit || !Array.isArray(data.features))
    throw Error('Incomplete Tucson permit results. Narrow the date range.')
  return { response, features: data.features }
}

export async function list({ from, to, tools, params }) {
  const valid = (s) =>
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  if (!valid(from) || !valid(to) || from > to || Object.keys(params ?? {}).length)
    throw Error('Expected ordered Tucson issue dates only')
  const start = Date.parse(from)
  const end = Date.parse(to) + 86400000
  const until = new Date(end).toISOString().slice(0, 10)
  const where = "ISSUEDATE >= DATE '" + from + "' AND ISSUEDATE < DATE '" + until + "'"
  const rows = []
  const seen = new Set()
  for (const layer of Object.keys(layers)) {
    const { features } = await query(tools, layer, where, true)
    for (const { attributes: row } of features) {
      const id = row.NUMBER
      const at = row.ISSUEDATE
      if (
        typeof id !== 'string' ||
        !numberPattern.test(id) ||
        seen.has(id) ||
        !Number.isSafeInteger(at) ||
        at < start ||
        at >= end
      )
        throw Error('Invalid, stale or duplicate Tucson permit')
      seen.add(id)
      rows.push({ request_identifier: id, layer, issued_at: at })
    }
  }
  return { rows, portalTotal: rows.length, truncated: false }
}

export async function fetch({ input, tools, params }) {
  const { request_identifier: id, layer, issued_at: at } = input
  if (
    Object.keys(params ?? {}).length ||
    Object.keys(input).length !== 3 ||
    typeof id !== 'string' ||
    !numberPattern.test(id) ||
    typeof layer !== 'string' ||
    !Object.hasOwn(layers, layer) ||
    !Number.isSafeInteger(at) ||
    at <= 0
  )
    throw Error('Expected an unchanged Tucson permit list row')
  const { response, features } = await query(tools, layer, "NUMBER='" + id + "'", false)
  const row = features[0]?.attributes
  if (features.length !== 1 || row?.NUMBER !== id || row.ISSUEDATE !== at)
    throw Error('Tucson permit number or issue date changed')
  await tools.capture.save('permits', response)
}
