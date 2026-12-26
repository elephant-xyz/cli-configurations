// The assessor's real property file of Marion County (49), assessment year 2025, tax payable
// in 2026. The county sends it to the state once a year. Later years are separate editions.
const url = 'https://gateway.ifionline.org/public/download.aspx'
const choice = { DropDownList1: '5', DropDownList2: '2025', DropDownList3: '49', button2: 'Download' }

export async function fetch({ input, params, tools }) {
  if (!input || input.request_identifier !== 'gateway_real' ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length) throw Error('Expected the Marion gateway_real bulk selector')
  const page = await tools.http.get(url)
  if (page.status !== 200) throw Error('Gateway download page HTTP ' + page.status)
  const $ = tools.cheerio.load(page.text())
  // The page accepts a choice only together with its own public form state.
  const form = {}
  for (const name of ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION']) {
    form[name] = $('input[name="' + name + '"]').val()
    if (!form[name]) throw Error('Changed Gateway download form')
  }
  for (const [name, value] of Object.entries(choice)) form['ctl00$ContentPlaceHolder1$' + name] = value
  const file = await tools.http.request({
    url, method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: Object.entries(form).map(pair => pair.map(encodeURIComponent).join('=')).join('&'),
  })
  if (file.status !== 200 || file.type !== 'application/octet-stream' ||
      !String(file.headers['content-disposition']).includes('realparcel_Marion_49_2025p2026.zip'))
    throw Error('Gateway did not return the Marion file: HTTP ' + file.status + ' ' + file.type)
  await tools.capture.save('parcel', file)
}
