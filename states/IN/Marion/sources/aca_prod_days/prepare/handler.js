// All cases of one day, as the site's own CSV export. `aca_prod` loads the same export again for every permit.
const origin = 'https://aca-prod.accela.com'
const url = origin + '/INDY/Cap/CapHome.aspx?module=Permits&TabName=Permits'
const main = 'ctl00$PlaceHolderMain$'
const field = main + 'generalSearchForm$txtGS'
const header = 'Date,Case Number,Case Type,Status,Address,Short Notes,'
const plain = (day) => new Date(day).toISOString().slice(0, 10)
const validDate = (date) =>
  typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && plain(date) === date

// The site gets one request at a time, at least two seconds after the last one.
async function send(tools, request) {
  await new Promise((resolve) => setTimeout(resolve, 2000))
  return tools.http.request(request)
}
function submit(tools, page, event, values = {}) {
  const $ = tools.cheerio.load(page.text())
  const form = {}
  $('input[name]').each((_, el) => {
    const item = $(el)
    if (!/^(button|submit|image|checkbox|radio)$/i.test(item.attr('type')))
      form[item.attr('name')] = item.val() || ''
  })
  $('select[name]').each((_, el) => {
    form[$(el).attr('name')] = $(el).val() || ''
  })
  if (!form.ACA_CS_FIELD || !form.__VIEWSTATE) throw Error('Indy form unavailable')
  Object.assign(form, values, { __EVENTTARGET: main + event, __EVENTARGUMENT: '' })
  return send(tools, {
    url,
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', Referer: url, Origin: origin },
    body: Object.entries(form)
      .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v))
      .join('&'),
  })
}
// The dates of the exported cases. Each line has six fields, a comma after each, and an end: a cut one fails.
function readDates(text) {
  const lines = text.match(/(?:(?:"[^"]*(?:""[^"]*)*"|[^",\r\n]*),){6}\r?\n/g) || []
  if (lines.join('') !== text || lines[0]?.replaceAll('"', '').trim() !== header)
    throw Error('Unexpected or truncated Indy CSV')
  return lines.slice(1).map((line) => /^("?)(\d\d\/\d\d\/\d{4})\1,/.exec(line)?.[2])
}

// Needs no request: every day is one record.
export async function list({ from, to, params }) {
  if (!validDate(from) || !validDate(to) || from > to || Object.keys(params || {}).length)
    throw Error('Expected only an inclusive date range')
  const rows = []
  for (let day = Date.parse(from); day <= Date.parse(to); day += 86400000) rows.push({ request_identifier: plain(day) })
  return rows
}

export async function fetch({ input, params, tools }) {
  const date = input?.request_identifier
  if (!validDate(date) || Object.keys(input).length !== 1 || Object.keys(params || {}).length)
    throw Error('Expected the unchanged row of a day')
  // The site opens the page of a single result instead of a list. Then the days around it are searched too.
  for (const more of [0, 1, 3, 7, 31]) {
    const home = await send(tools, { url })
    if (home.status !== 200) throw Error('Indy HTTP ' + home.status)
    const [start, target, end] = [-more, 0, more].map((days) =>
      plain(Date.parse(date) + days * 86400000).replace(/(....)-(..)-(..)/, '$2/$3/$1'))
    const found = await submit(tools, home, 'btnNewSearch', {
      [field + 'StartDate']: start,
      [field + 'EndDate']: end,
      [field + 'PermitNumber']: '',
    })
    if (found.status === 302 && /CapDetail\.aspx/i.test(found.headers.location)) continue
    if (found.status !== 200) throw Error('Indy form HTTP ' + found.status)
    const $ = tools.cheerio.load(found.text())
    const table = $('body').text().replace(/\s+/g, ' ')
    const count = table.match(/Showing 1-\d+ of (\d+)(\+?)/i)
    const button = $('[id$="top4btnExport"]').length
    // A day is only empty when the page itself says so, not a script, and shows no sign of a case.
    $('script, style').remove()
    // A case inside noscript or template counts too, the message there does not.
    const all = tools.cheerio.load($.html().replace(/<\/?(?:noscript|template)\b[^>]*>/gi, ''))
    const row = all('[id="RecordId"], [id$="_hlPermitNumber"], a[href*="CapDetail" i]').length || /\d\d/.test(all('[id*="gdvPermitList"]').text())
    $('noscript, template').remove()
    const none = $('body').text().replace(/\s+/g, ' ').includes('Your search returned no results. Please modify your search criteria')
    if (none && !more && !count && !button && !row)
      return tools.capture.save('none', found)
    if (!count || !button || none) throw Error('No confirmed permit results')
    const ready = await submit(tools, found, 'dgvPermitList$gdvPermitList$gdvPermitListtop4btnExport')
    if (ready.status !== 200) throw Error('Indy form HTTP ' + ready.status)
    const now = new Date()
    const res = await send(tools, {
      url: origin + '/INDY/Export2CSV.ashx?flag=' + now.getSeconds() + now.getMinutes(),
      headers: { Referer: url },
    })
    if (res.status !== 200 || res.type !== 'text/csv') throw Error('Indy export unavailable: HTTP ' + res.status)
    const dates = readDates(res.text())
    const [from, to] = [start, end].map(Date.parse)
    const own = dates.filter((day) => day === target).length
    if (more ? own !== 1 || !dates.every((day) => Date.parse(day) >= from && Date.parse(day) <= to) : own !== dates.length)
      throw Error('Export of other days')
    // The grid stops at "150+" on busy days. The export has all of them, unless it stops at a limit of its own.
    if (count[2] ? dates.length <= Number(count[1]) || dates.length % 500 === 0 : dates.length !== Number(count[1]))
      throw Error('Truncated or conflicting permit export')
    return tools.capture.save('permits', res)
  }
  throw Error('A single case in two months')
}
