const root = 'https://selfservice.gastongov.com/energov_prod/selfservice/api/energov/'
const tenant = {
  tenantId: '1',
  tenantName: 'Gaston County, NC',
  'Tyler-TenantUrl': 'home',
  'Tyler-Tenant-Culture': 'en-US',
}
const guid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
// Records that are no work on a property: alcohol permits, complaints, emergency requests, daycare and care
// home reviews, zoning, erosion control, flood, watershed and temporary buildings.
const otherRecords = /^(?:ABC|COMP|DC|EC|ER|FLD|RGH|SFEC|TB|WSR|ZON|ZONC|ZONR)-/i
// The services6 source holds the new homes issued in 2025, with their contractors.
const newHomes = /^(?:New Single-Family Home|New Multi-Family Home|Modular Home) \(Residential\)$/
const inScope = (row) =>
  !otherRecords.test(row.CaseNumber) &&
  !(row.IssueDate.startsWith('2025-') && newHomes.test(row.CaseType.trim()))
const day = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
const addDays = (value, days) => new Date(Date.parse(value) + days * 86400000).toISOString().slice(0, 10)

function check(row) {
  if (
    !row ||
    Object.keys(row).sort().join() !== 'CaseId,CaseNumber,IssueDate' ||
    typeof row.CaseId !== 'string' ||
    !guid.test(row.CaseId) ||
    typeof row.CaseNumber !== 'string' ||
    !/^[A-Z]+-\d\d-\d\d-\d\d-\d+$/i.test(row.CaseNumber) ||
    typeof row.IssueDate !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?$/.test(row.IssueDate) ||
    !Number.isFinite(Date.parse(row.IssueDate + 'Z'))
  )
    throw Error('Expected one issued permit row')
}
async function request(tools, route, json) {
  const response = await tools.http.request({
    method: json ? 'POST' : 'GET',
    url: root + route,
    headers: json ? { ...tenant, 'content-type': 'application/json' } : tenant,
    ...(json ? { json } : {}),
  })
  if (response.status !== 200) throw Error('Permit HTTP ' + response.status)
  const data = response.json()
  if (!data.Success || !data.Result) throw Error('Permit request failed for ' + route)
  return { response, result: data.Result }
}

export async function list({ from, to, params = {}, tools }) {
  if (Object.keys(params).length || !day(from) || !day(to) || from > to) throw Error('Use issue dates only')
  const { result: criteria } = await request(tools, 'search/criteria')
  const rows = []
  const seen = new Set()
  // The portal shows at most 10,000 results. A month has about 1,000.
  for (let start = from; start <= to; start = addDays(start, 31)) {
    const end = addDays(start, 30) < to ? addDays(start, 30) : to
    let count
    let read = 0
    for (let page = 1; ; page++) {
      const paging = { PageNumber: page, PageSize: 100, SortBy: 'PermitNumber.keyword', SortAscending: true }
      const { result: r } = await request(tools, 'search/search', {
        ...criteria,
        ...paging,
        Keyword: '',
        ExactMatch: true,
        SearchModule: 2,
        FilterModule: 1,
        SearchMainAddress: false,
        PermitCriteria: {
          ...criteria.PermitCriteria,
          ...paging,
          PermitTypeId: 'none',
          PermitStatusId: 'none',
          IssueDateFrom: start + 'T00:00:00',
          IssueDateTo: end + 'T23:59:59.999',
        },
      })
      if (
        !Number.isInteger(r.TotalFound) ||
        r.TotalFound < 0 ||
        r.TotalFound >= 10000 ||
        (page > 1 && r.TotalFound !== count) ||
        !Array.isArray(r.EntityResults)
      )
        throw Error('Unexpected permit count')
      count = r.TotalFound
      for (const { CaseId, CaseNumber, CaseType, IssueDate } of r.EntityResults) {
        const row = { CaseId, CaseNumber, IssueDate }
        check(row)
        const issued = IssueDate.slice(0, 10)
        if (issued < start || issued > end || typeof CaseType !== 'string' || seen.has(CaseId.toLowerCase()))
          throw Error('Out-of-range or duplicate permit')
        seen.add(CaseId.toLowerCase())
        read++
        if (inScope({ ...row, CaseType })) rows.push(row)
      }
      if (read === count) break
      if (!r.EntityResults.length || page >= r.TotalPages || read > count) throw Error('Incomplete permit results')
    }
  }
  // Both totals count only the permits in scope. Every result of the portal was read to get them.
  return { rows, portal_total: rows.length, listed_count: rows.length, truncated: false, gaps: [] }
}

// List times are Gaston local time. Detail times are UTC.
function localTime(value) {
  const t = Date.parse(value)
  const y = new Date(t).getUTCFullYear()
  if (!Number.isFinite(t) || !/Z$/.test(value) || y < 2007) throw Error('Unsupported permit time')
  const sunday = (m, d, h) => Date.UTC(y, m, d + ((7 - new Date(Date.UTC(y, m, d)).getUTCDay()) % 7), h)
  return t - (t >= sunday(2, 8, 7) && t < sunday(10, 1, 6) ? 4 : 5) * 3600000
}

export async function fetch({ input, params = {}, tools }) {
  if (Object.keys(params).length) throw Error('Only permit list rows accepted')
  check(input)
  // Fees, contacts and inspections are shown only to people on the permit, so they are not requested.
  const detail = () => request(tools, 'permits/permitdetail', { EntityId: input.CaseId, ModuleId: 1 })
  // The portal lists a few permits whose detail page is empty. Ask twice, in case it is only a hiccup.
  const blank = ({ result: r }) => !r.PermitId && !r.PermitNumber && !r.IssueDate && !r.MainAddressInfo
  let answer = await detail()
  if (blank(answer)) answer = await detail()
  const { response, result: r } = answer
  // Save the empty page as it is. The transform rejects this permit, so it does not hold up the others.
  if (blank(answer)) return tools.capture.save('permit', response)
  if (
    r.PermitId?.toLowerCase() !== input.CaseId.toLowerCase() ||
    r.PermitNumber !== input.CaseNumber ||
    localTime(r.IssueDate) !== Date.parse(input.IssueDate + 'Z')
  )
    throw Error('Conflicting permit')
  if (r.MainAddressInfo?.AddressProtected) throw Error('Protected permit address')
  // The transform decides whether the address and type can be used.
  await tools.capture.save('permit', response)
}
