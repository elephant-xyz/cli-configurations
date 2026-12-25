// Permits of the City of Clermont, by issue date, from its public eTRAKiT search.
const url = 'https://etrakit.clermontfl.org/eTRAKiT3/Search/permit.aspx'

async function open(tools, request) {
  const response = await tools.http.request(request)
  if (response.status !== 200) throw Error('Clermont eTRAKiT HTTP ' + response.status)
  return response
}

/** A search gives the site's export of the rows it found, or null. */
async function searcher(tools) {
  const $ = tools.cheerio.load((await open(tools, { method: 'GET', url })).text())
  const hidden = Object.fromEntries($('input[type=hidden]').get().map(el => [$(el).attr('name'), $(el).attr('value') ?? '']))
  return async (field, operator, value) => {
    const post = button => open(tools, {
      method: 'POST', url, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: Object.entries({
        ...hidden, 'ctl00$cplMain$ddSearchBy': 'Permit_Main.' + field, 'ctl00$cplMain$ddSearchOper': operator,
        'ctl00$cplMain$txtSearchString': value, ...button,
      }).map(pair => pair.map(encodeURIComponent).join('=')).join('&'),
    })
    const page = (await post({ 'ctl00$cplMain$btnSearch': 'Search' })).text()
    if (page.includes('There were no results to match your search.')) return null
    // The export has all rows of the last search, up to 100 in the order of their numbers. The page shows 20 of them.
    const file = await post({ 'ctl00$cplMain$btnExportToExcel': 'Export To Excel' })
    const rows = Array.from(file.text().matchAll(/^"([^"\r\n]+)","(\d\d\/\d\d\/\d{4})?",/gm), ([, number, issued]) => ({ number, issued }))
    const shown = Array.from(page.matchAll(/<tr class="rg(?:Alt)?Row"[^>]*>\s*<td>([^<]*)</g), match => match[1])
    if (!rows.length || rows.slice(0, 20).map(row => row.number).join() !== shown.join() ||
        Math.ceil(rows.length / 20) !== Number(/\bpage 1 of (\d+)/.exec(page)?.[1] ?? 1))
      throw Error('The export of ' + value + ' differs from the search result')
    return { file, rows }
  }
}

export async function list({ from, to, params, tools }) {
  if (Object.keys(params ?? {}).length) throw Error('Unexpected parameters')
  const search = await searcher(tools)
  const numbers = []
  for (let at = Date.parse(from); at <= Date.parse(to); at += 86400000) {
    const [year, month, day] = new Date(at).toISOString().slice(0, 10).split('-')
    const issued = [month, day, year].join('/')
    let rows = (await search('ISSUED', 'EQUALS', issued))?.rows ?? []
    if (rows.some(row => row.issued !== issued)) throw Error('Wrong issue date in the export of ' + issued)
    numbers.push(...rows.map(row => row.number))
    // ponytail: only 2008-03-28 has more than 100 permits, with numbers side by side. Go on by number until 99 others in a row.
    while (rows.length === 100) {
      const next = (await search('PERMIT_NO', 'AT LEAST', rows.at(-1).number)).rows
      const more = next.slice(1).filter(row => row.issued === issued)
      numbers.push(...more.map(row => row.number))
      rows = more.length ? next : []
    }
  }
  return numbers.map(request_identifier => ({ request_identifier }))
}

export async function fetch({ input, params, tools }) {
  const number = input?.request_identifier
  if (typeof number !== 'string' || !/^\S+$/.test(number) || Object.keys(params ?? {}).length)
    throw Error('Expected a Clermont permit number as request_identifier')
  const page = await open(tools, { method: 'GET', url, multiValueQueryString: { activityNo: [number] } })
  const $ = tools.cheerio.load(page.text())
  // Now and then the site sends the page without the permit.
  if ($('#cplMain_lblPermitNo').text().trim() !== number || !$('[id$=_lblPermitType]').length)
    throw Error('Clermont eTRAKiT did not return the permit ' + number)
  await tools.capture.save('permit', page)
  if ($('a[href^="parcel.aspx?"]').length) return
  // Only the search shows the parcel number of a permit without a link to its parcel, as most have until 2014.
  const { file, rows } = await (await searcher(tools))('PERMIT_NO', 'EQUALS', number) ?? { rows: [] }
  if (rows.length !== 1 || rows[0].number !== number) throw Error('The search did not find the permit ' + number)
  // The hidden fields of the page (320 KB) are of no use later, and the assembler would hold them all in memory.
  const body = file.request.body.split('&').filter(field => /^ctl00%24cplMain%24(?:dd|txt|btn)/.test(field)).join('&')
  await tools.capture.save('search', { ...file, request: { ...file.request, body } })
}
