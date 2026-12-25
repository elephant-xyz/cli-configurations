const url =
  'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/Stormwater%20Permits/FeatureServer/0/query'
// Include historical revisions, subplans and YCP series as printed.
const permitNumber =
  /^(?:\d{2,10}(?:-\d+)?|\d{2}-\d{5}(?:A|EXP|EXT|SP\d{2,3}|RO(?:SP\d{3}|EXP| ?\d)?)|YCP \d{2}-\d{2})$/
const listFields = 'OBJECTID,PermitNumber,DateApproved,STATUS'
const detailFields =
  listFields +
  ',RoadLocation,TaxmapIDVerified,DateReceived,FinGradPermit,FeeDue'

async function query(tools, where, fields) {
  const response = await tools.http.request({
    method: 'GET',
    url,
    multiValueQueryString: {
      where: [where],
      outFields: [fields],
      returnGeometry: ['false'],
      orderByFields: ['OBJECTID ASC'],
      f: ['json'],
    },
  })
  if (response.status !== 200)
    throw Error('Stormwater permit HTTP ' + response.status)
  const data = response.json()
  if (data.error || !Array.isArray(data.features))
    throw Error(
      'Invalid or truncated stormwater result. Narrow the date range.',
    )
  return {
    response,
    rows: data.features.map((f) => f.attributes),
    more: data.exceededTransferLimit === true,
  }
}
function key(row) {
  if (
    !Number.isSafeInteger(row.OBJECTID) ||
    row.OBJECTID <= 0 ||
    !Number.isSafeInteger(row.DateApproved) ||
    row.STATUS?.trim() !== 'APPROVED'
  )
    throw Error('Invalid approved permit')
  return {
    object_id: String(row.OBJECTID),
    // Do not put malformed text in the selector or interpolate it into a query.
    permit_number:
      typeof row.PermitNumber === 'string' &&
      permitNumber.test(row.PermitNumber)
        ? row.PermitNumber
        : null,
    approved: new Date(row.DateApproved).toISOString().slice(0, 10),
  }
}
export async function list({ from, to, params, tools }) {
  if (
    Object.keys(params || {}).length ||
    ![from, to].every(
      (s) =>
        typeof s === 'string' &&
        /^\d{4}-\d\d-\d\d$/.test(s) &&
        new Date(s).toISOString().slice(0, 10) === s,
    ) ||
    from > to
  )
    throw Error('Expected dates only')
  const end = new Date(Date.parse(to) + 86400000).toISOString().slice(0, 10)
  const dates =
    "DateApproved >= DATE '" +
    from +
    "' AND DateApproved < DATE '" +
    end +
    "' AND STATUS LIKE 'APPROVED%'"
  const keys = []
  const gaps = []
  let cursor = 0
  for (;;) {
    const { rows, more } = await query(
      tools,
      dates + ' AND OBJECTID>' + cursor,
      listFields,
    )
    if (more && !rows.length) throw Error('Incomplete York permit page')
    for (const row of rows) {
      if (!Number.isSafeInteger(row.OBJECTID) || row.OBJECTID <= cursor)
        throw Error('Unordered or duplicate York permit ID')
      cursor = row.OBJECTID
      if (row.STATUS.trim() !== 'APPROVED') continue
      const record = key(row)
      if (record.approved < from || record.approved > to)
        throw Error('Inconsistent York approval date')
      if (record.permit_number === null)
        gaps.push(
          'Missing or unsupported permit number at York OBJECTID ' +
            record.object_id,
        )
      keys.push(record)
    }
    if (!more) return { rows: keys, listed_count: keys.length, gaps }
  }
}
export async function fetch({ input, params, tools }) {
  if (
    Object.keys(params || {}).length ||
    !input ||
    Object.keys(input).sort().join() !== 'approved,object_id,permit_number' ||
    typeof input.object_id !== 'string' ||
    !/^[1-9]\d{0,9}$/.test(input.object_id) ||
    (input.permit_number !== null &&
      (typeof input.permit_number !== 'string' ||
        !permitNumber.test(input.permit_number))) ||
    typeof input.approved !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(input.approved) ||
    new Date(input.approved).toISOString().slice(0, 10) !== input.approved
  )
    throw Error('Expected unchanged York approval row')
  const { response, rows, more } = await query(
    tools,
    'OBJECTID=' +
      input.object_id +
      (input.permit_number === null
        ? ''
        : " AND PermitNumber='" + input.permit_number + "'") +
      " AND DateApproved >= DATE '" +
      input.approved +
      "' AND DateApproved < DATE '" +
      new Date(Date.parse(input.approved) + 86400000)
        .toISOString()
        .slice(0, 10) +
      "'",
    detailFields,
  )
  if (
    more ||
    rows.length !== 1 ||
    Object.entries(key(rows[0])).some(([k, v]) => input[k] !== v)
  )
    throw Error('York permit missing or inconsistent')
  await tools.capture.save('permit', response)
}
