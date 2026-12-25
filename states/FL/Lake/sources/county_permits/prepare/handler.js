// "Permits Issued By Type" of the Lake County Office of Building Services: the permits of the unincorporated county and
// of Montverde. A search by application date also finds the permits that were never issued. "Export To CSV" gives all of its rows.
const url = 'https://c.lakecountyfl.gov/offices/building_services/permit_activity_reports/permits_issued_by_type.aspx?mylakefl=true'

export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'county_permits') ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length)
    throw Error('Expected {} or the Lake county_permits bulk selector')
  async function open(form) {
    const response = await tools.http.request(form ? {
      method: 'POST', url, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: Object.entries(form).map(pair => pair.map(encodeURIComponent).join('=')).join('&'),
    } : { method: 'GET', url })
    if (response.status !== 200) throw Error('Lake County permits HTTP ' + response.status)
    return response
  }
  function hidden(page) {
    const $ = tools.cheerio.load(page.text())
    return Object.fromEntries($('input[type=hidden]').get().map(el => [$(el).attr('name'), $(el).attr('value') ?? '']))
  }
  const last = new Date().getUTCFullYear()
  for (let year = 1996; year <= last; year++) {
    // The end counts only until its midnight, so that December 31 needs the next day. No permit is older than 1995.
    const search = {
      listPermitType: 'All', rblSearchBy: 'Application Date',
      txtStartDate: year === 1996 ? '01/01/1900' : '01/01/' + year, txtEndDate: '01/01/' + (year + 1),
    }
    const results = await open({ ...hidden(await open()), ...search, btnSearch: 'Search' })
    const count = tools.cheerio.load(results.text())('#lblNumResults').text().trim().replace(/,/g, '')
    if (!/^\d+$/.test(count)) throw Error('Missing result count of ' + year)
    if (count === '0') continue
    const file = await open({ ...hidden(results), ...search, __EVENTTARGET: 'lbExcelExport', __EVENTARGUMENT: '' })
    const lines = file.text().split('\r\n').length - 2
    if (lines !== Number(count)) throw Error(year + ': the site counts ' + count + ' permits, its file has ' + lines)
    await tools.capture.save('permits-' + year, file)
  }
}
