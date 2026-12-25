// Housing units that cities and counties report to the State of California each year (APR Table A2).
// https://data.ca.gov/dataset/housing-element-annual-progress-report-apr-data-by-jurisdiction-and-year (CC0)
// Applicant names, project names and notes are not requested.
const url = 'https://data.ca.gov/api/3/action/datastore_search'
const county = 'San Bernardino'
const fields = '_id,JURIS_NAME,CNTY_NAME,YEAR,APN,STREET_ADDRESS,JURS_TRACKING_ID,UNIT_CAT,BP_ISSUE_DT1,NO_BUILDING_PERMITS,CO_ISSUE_DT1'

export async function fetch({ tools }) {
  let rows = 0, last = 0, total
  for (let page = 1; total === undefined || rows < total; page++) {
    const response = await tools.http.request({
      url, method: 'GET',
      multiValueQueryString: {
        resource_id: ['fe505d9b-8c36-42ba-ba30-08bc4f34e022'], filters: [JSON.stringify({ CNTY_NAME: county })],
        fields: [fields], sort: ['_id'], limit: ['10000'], offset: [String(rows)],
      },
    })
    if (response.status !== 200) throw Error('State housing table HTTP ' + response.status)
    const { success, result } = response.json()
    if (!success || !result.records.length || result.total !== (total ??= result.total))
      throw Error('The state housing table is incomplete or changed while it was read')
    for (const row of result.records) {
      if (row._id <= last || fields.split(',').some((name) => !(name in row))) throw Error('Unexpected row in the state housing table')
      last = row._id
    }
    rows += result.records.length
    await tools.capture.save('page-' + String(page).padStart(3, '0'), response)
  }
  if (rows !== total) throw Error('The state housing table is incomplete')
}
