// One backfill day per catalog run. The dated directory selects a whole cumulative
// snapshot. The existing catalog source downloads the actual ZIPs just once.
const url = 'https://www.pcpao.gov/tools-data/data-downloads/raw-database-files'
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
function day(v) {
  if (typeof v !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(v) || !Number.isFinite(Date.parse(v)) ||
      new Date(v).toISOString().slice(0,10) !== v) throw Error('Expected ISO date')
  return v
}

async function directory(tools) {
  // The site answers 403 to clients that do not name themselves like this.
  const page = await tools.http.request({ url, method: 'GET',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; elephant-cli; +https://github.com/elephant-xyz/elephant-cli)' } })
  if (page.status !== 200 || page.url !== url) throw Error('Unexpected Pinellas directory HTTP ' + page.status)
  const served = Date.parse(page.headers.date)
  if (!Number.isFinite(served)) throw Error('Missing HTTP date')
  const $ = tools.cheerio.load(page.text())
  const dates = ['RP_PERMITS','RP_PROPERTY_INFO'].map(name => {
    const label = $('i[fname="' + name + '"][ftype="csv"]').closest('li').find('.sp-updated-date')
    const stamp = /^([A-Z][a-z]{2}) (\d{1,2}), \d{2}:\d{2} [AP]M$/.exec(label.text().trim())
    if (label.length !== 1 || !stamp) throw Error('Missing catalog release stamp')
    // The label omits year. Only accept a recent publication near the HTTP date.
    const year = new Date(served).getUTCFullYear()
    const md = '-' + String(months.indexOf(stamp[1])+1).padStart(2,'0') + '-' + stamp[2].padStart(2,'0')
    const recent = [year,year-1].map(y=>y+md).find(d => Date.parse(d)<=served && served-Date.parse(d)<3*86400000)
    return day(recent)
  })
  if (dates[0] !== dates[1]) throw Error('Permit and parcel snapshots have different dates')
  return { page, release: dates[0] }
}
export async function list({ from, to, tools, params }) {
  if (Object.keys(params || {}).length || day(from) > day(to)) throw Error('Expected inclusive release dates')
  const { release } = await directory(tools)
  if (release < from || release > to) throw Error('Requested release unavailable, only the current snapshot is retained')
  return [{ request_identifier: release }]
}
export async function fetch({ input, params, tools }) {
  if (Object.keys(params || {}).length || Object.keys(input || {}).join() !== 'request_identifier')
    throw Error('Expected an unchanged release row')
  const expected = day(input.request_identifier)
  const { page, release } = await directory(tools)
  if (expected !== release) throw Error('Pinellas release changed')
  await tools.capture.save('release',page)
}
