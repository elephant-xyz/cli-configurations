// The building permits that the source permits does not read day by day: it has October 1, 2016 to May 15, 2024,
// and everything from December 23, 2026.
const url = 'https://maps.pprbd.org/server/rest/services/Permits_Full_B_WM/MapServer/0/query'
const where = "PermitDept='B' AND EPC_BOCC_DistrictNum>0 AND StreetState='CO' AND " +
  "(PermitDate < DATE '2016-10-01' OR (PermitDate >= DATE '2024-05-16' AND PermitDate < DATE '2026-12-23'))"
const fields = 'OBJECTID,parcel,EPC_BOCC_DistrictNum,AddressLow,AddressHigh,StreetDir,StreetName,StreetType,StreetCity,StreetState,StreetZip,AddressSuite,PermitNum,PermitDate,PermitStatus,PermitDept,ProjectCode,ProjectDesc,IsResidential'

export async function fetch({ tools, params }) {
  if (Object.keys(params ?? {}).length) throw Error('Unexpected parameters')
  const query = async (options) => {
    const response = await tools.http.request({ method: 'GET', url, multiValueQueryString: { ...options, returnGeometry: ['false'], f: ['json'] } })
    if (response.status !== 200) throw Error('PPRBD HTTP ' + response.status)
    const data = response.json()
    if (data.error) throw Error('PPRBD ' + data.error.message)
    return { response, data }
  }
  const { data: { count } } = await query({ where: [where], returnCountOnly: ['true'] })
  if (!Number.isSafeInteger(count) || count < 1) throw Error('Missing permit count')
  const firsts = []
  let rows = 0, last = 0
  for (let page = 1; rows < count; page++) {
    const { response, data: { features } } = await query({
      where: [where + ' AND OBJECTID > ' + last], outFields: [fields], orderByFields: ['OBJECTID'], resultRecordCount: ['10000'],
    })
    if (!features?.length) throw Error('Incomplete permit layer')
    for (const { attributes } of features) {
      if (!(attributes.OBJECTID > last)) throw Error('Unordered permit rows')
      last = attributes.OBJECTID
    }
    firsts.push(features[0].attributes)
    rows += features.length
    await tools.capture.save('page-' + String(page).padStart(3, '0'), response)
  }
  // The city loads the layer again from time to time, with new row numbers. The first row of every page must still be there.
  const { data: { features } } = await query({ where: ['OBJECTID IN (' + firsts.map((row) => row.OBJECTID) + ')'], outFields: ['OBJECTID,PermitNum,PermitDate'] })
  const now = new Map(features?.map(({ attributes }) => [attributes.OBJECTID, attributes]))
  if (rows !== count || firsts.some((row) => ['PermitNum', 'PermitDate'].some((name) => row[name] !== now.get(row.OBJECTID)?.[name])))
    throw Error('The permit layer changed while it was read')
}
