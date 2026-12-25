// The public permit list of the City of Eustis, https://app.govwell.com/eustis/public-records/67d19e3e-1422-419e-a82a-ec296e20124d.
// Its columns of owners and applicants are not asked for.
const url = 'https://app.govwell.com/api/graphql'
const query = `query ($inputs: [GetViewDashboardViewDataInput!]!) {
  getViewsDataForViewDashboard(dashboardId: 16, inputs: $inputs) {
    totalCount
    rows {
      columns { ... on ViewDataElementDateTime { dateTime } }
      record {
        uuid issuedIdentifier isTest closedAt status { name } recordTemplate { name }
        mainBackwardsCompatibleLocationInformation { parcelDisplayName address { str } }
      }
    }
  }
}`

export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'eustis_permits') ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length)
    throw Error('Expected {} or the Eustis permits bulk selector')
  async function open(limit, offset, filters) {
    const response = await tools.http.request({
      method: 'POST', url, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { inputs: [{ viewId: 118090, limit, offset, searchQuery: '', filters }] } }),
    })
    if (response.status !== 200) throw Error('Eustis permits HTTP ' + response.status)
    const { data, errors } = JSON.parse(response.text())
    const list = data?.getViewsDataForViewDashboard?.[0]
    if (errors || !Number.isInteger(list?.totalCount) || !Array.isArray(list.rows)) throw Error('Unexpected answer of the Eustis permit list')
    return { response, ...list }
  }
  const issued = date => [{ columnTemplateGeneratedId: 'RecordIssuedDate', date }]
  const between = (exactStart, exactEnd) => issued({ type: 'Exact', exactStart, exactEnd })
  const { totalCount: all } = await open(1, 0, [])
  // The list ends after 10,000 rows, so that every year of issue is asked for alone.
  // Those not issued come first: one that is issued meanwhile is found twice and not missed.
  const parts = [['not-issued', issued({ type: 'IsNull' })], ['until-1989', between('1900-01-01', '1989-12-31')]]
  const last = new Date().getUTCFullYear()
  for (let year = 1990; year <= last; year++) parts.push([year, between(year + '-01-01', (year === last ? 2099 : year) + '-12-31')])
  const found = new Set()
  for (const [name, filters] of parts) {
    const part = new Set()
    for (let offset = 0, total; offset < (total ?? 1);) {
      const page = await open(1000, offset, filters)
      if (page.totalCount !== (total ??= page.totalCount)) throw Error(name + ': the list changed during the download')
      if (total >= 10000) throw Error(name + ': more permits than the list shows')
      if (!page.rows.length && offset < total) throw Error(name + ': the list ends after ' + offset + ' of ' + total + ' permits')
      if (page.rows.length) await tools.capture.save('permits-' + name + '-' + offset, page.response)
      for (const { record } of page.rows) part.add(record.uuid)
      offset += page.rows.length
      if (offset >= total && part.size !== total) throw Error(name + ': the list has a permit twice')
    }
    for (const uuid of part) found.add(uuid)
  }
  if (!all || found.size < all) throw Error('The city counts ' + all + ' permits, its list has ' + found.size)
}
