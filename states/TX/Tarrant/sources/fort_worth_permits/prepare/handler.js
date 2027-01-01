// City of Fort Worth development permits (public ArcGIS layer), listed by filing date.
const url =
  'https://services5.arcgis.com/3ddLCBXe1bRt7mzj/arcgis/rest/services/CFW_Open_Data_Development_Permits_View/FeatureServer/0/query'
// Fort Worth reaches into Denton, Johnson, Parker and Wise counties and the layer names no county.
// These are its ZIP codes whose whole area is in Tarrant County (Census 2020 ZCTA to county file).
const zips =
  '76012,76040,76053,76102,76103,76104,76105,76106,76107,76109,76110,76111,76112,76114,76115,76116,76117,76118,76119,76120,76131,76132,76133,76134,76135,76137,76140,76155,76164,76179'
// No owner, applicant or free text. Repeated rows (one per lot of the same permit) collapse to one.
const fields =
  'Permit_No,Permit_Type,Permit_SubType,File_Date,Current_Status,Status_Date,Addr_No,Direction,Street_Name,Street_Suffix,Street_Suffix_Dir,Zip_Code'
const number = /^[A-Z]{2,4}\d\d-\d{3,6}$/
const pageSize = 1000
const day = (s) =>
  typeof s === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s

async function query(tools, values) {
  const reply = await tools.http.request({
    url,
    method: 'GET',
    multiValueQueryString: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, [v]])),
  })
  if (reply.status !== 200) throw Error('Fort Worth permits HTTP ' + reply.status)
  const data = reply.json()
  if (data?.error) throw Error('Fort Worth permits error ' + data.error.code)
  return { reply, data }
}

export async function list({ from, to, params, tools }) {
  if (Object.keys(params ?? {}).length || !day(from) || !day(to) || from > to)
    throw Error('Expected only filing dates')
  const next = new Date(Date.parse(to) + 86400000).toISOString().slice(0, 10)
  // Design Review rows are not permits. TMP and EST numbers are applications never submitted.
  const where =
    "File_Date >= DATE '" + from + "' AND File_Date < DATE '" + next + "' AND Zip_Code IN (" + zips +
    ") AND Permit_Type <> 'Design Review' AND Permit_No NOT LIKE '%TMP-%' AND Permit_No NOT LIKE '%EST-%'"
  const distinct = { where, outFields: 'Permit_No', returnDistinctValues: 'true', returnGeometry: 'false', f: 'json' }
  const total = (await query(tools, { ...distinct, returnCountOnly: 'true' })).data.count
  if (!Number.isInteger(total)) throw Error('Missing Fort Worth permit count')
  const seen = new Set()
  const gaps = []
  for (let offset = 0; offset < total; offset += pageSize) {
    const { data } = await query(tools, {
      ...distinct,
      orderByFields: 'Permit_No',
      resultOffset: String(offset),
      resultRecordCount: String(pageSize),
    })
    if (data.features?.length !== Math.min(pageSize, total - offset)) throw Error('Incomplete Fort Worth permit page')
    for (const { attributes } of data.features) {
      const id = attributes.Permit_No
      if (seen.has(id)) throw Error('Repeated Fort Worth permit number')
      seen.add(id)
      if (typeof id !== 'string' || !number.test(id)) gaps.push('Unexpected permit number ' + id)
    }
  }
  const rows = [...seen].filter((id) => number.test(id ?? '')).map((id) => ({ request_identifier: id }))
  return { rows, portal_total: total, listed_count: rows.length, truncated: false, gaps }
}

export async function fetch({ input, params, tools }) {
  const id = input?.request_identifier
  if (
    Object.keys(params ?? {}).length ||
    Object.keys(input ?? {}).join() !== 'request_identifier' ||
    typeof id !== 'string' ||
    !number.test(id)
  )
    throw Error('Expected unchanged Fort Worth permit list row')
  const { reply, data } = await query(tools, {
    where: "Permit_No='" + id + "'",
    outFields: fields,
    returnDistinctValues: 'true',
    returnGeometry: 'false',
    f: 'json',
  })
  if (!data.features?.length || data.exceededTransferLimit || data.features.some((f) => f.attributes?.Permit_No !== id))
    throw Error('Missing or incomplete Fort Worth permit')
  await tools.capture.save('permit', reply)
}
