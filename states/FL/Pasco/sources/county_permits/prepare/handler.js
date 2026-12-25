// Building permits of Pasco County, by the day they were opened, from its public Accela site.
const site = 'https://aca-prod.accela.com/PASCO/Cap/'
// "Permits" has the permits until 2021 and some later ones, "Building" the permits since the fall of 2020.
const modules = ['Building', 'Permits']
const homeOf = module => site + 'CapHome.aspx?module=' + module + '&TabName=' + module
const detail = (module, key) => site + 'CapDetail.aspx?Module=' + module + '&TabName=' + module + '&' +
  key.split('-').map((part, i) => 'capID' + (i + 1) + '=' + part).join('&') + '&agencyCode=PASCO'

// Records of the building department that permit no work: requests for a permit that has its own record, reviews and events.
const skipped = /^(?:Add (?:Contractor|Field Contact) to a Permit.*|Request CO\/TCO\/CC|.* Plans Revisions|Plans on File|Temporary Event|Non Construction - (?!Dock).*|Zoning Intake|Security Alarm Label|Converted Receipts)$/

async function open(tools, request) {
  const response = await tools.http.request(request)
  if (response.status !== 200) throw Error('Pasco Accela HTTP ' + response.status)
  return response
}

/** The number and type on a permit's own page. */
function head($) {
  const [number, type] = ['Number', 'Type'].map(name => $('#ctl00_PlaceHolderMain_lblPermit' + name).text().trim())
  if (!number || !type) throw Error('Missing Accela record')
  return { number, type }
}

/** All records opened on one day, as 06/11/2025. */
async function search(tools, module, day) {
  const home = homeOf(module)
  const records = new Map()
  let known
  let $ = tools.cheerio.load((await open(tools, { method: 'GET', url: home })).text())
  for (let target = 'ctl00$PlaceHolderMain$btnNewSearch', argument = ''; ;) {
    const fields = Object.fromEntries($('input[type="hidden"][name]').get().map(el => [$(el).attr('name'), $(el).attr('value') ?? '']))
    Object.assign(fields, {
      __EVENTTARGET: target, __EVENTARGUMENT: argument,
      'ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate': day, 'ctl00$PlaceHolderMain$generalSearchForm$txtGSEndDate': day,
    })
    const response = await tools.http.request({
      method: 'POST', url: home, headers: { referer: home, 'content-type': 'application/x-www-form-urlencoded' },
      body: Object.entries(fields).map(pair => pair.map(encodeURIComponent).join('=')).join('&'),
    })
    // The site opens the page of a single result.
    if (response.status === 302 && !records.size) {
      const [, ...ids] = /\bcapID1=(\w+)&capID2=(\w+)&capID3=(\w+)&/.exec(response.headers.location) ?? []
      if (!ids.length) throw Error('Unexpected Accela redirect')
      const key = ids.join('-')
      return [{ key, ...head(tools.cheerio.load((await open(tools, { method: 'GET', url: detail(module, key), headers: { referer: home } })).text())) }]
    }
    if (response.status !== 200) throw Error('Pasco Accela HTTP ' + response.status)
    $ = tools.cheerio.load(response.text())
    const rows = $('input[id="RecordId"]').get().map(el => [$(el).attr('value'), $(el).closest('tr')])
    if (!rows.length && !records.size && $.text().includes('Your search returned no results')) return []
    for (const [key, row] of rows) {
      const cell = name => row.find('[id$="_lbl' + name + '"]').text().trim()
      if (records.has(key) || cell('UpdatedTime') !== day) throw Error('Repeated or wrong Accela result for ' + module + ' ' + day)
      const linked = row.find('a[id$="_hlPermitNumber"]').length
      // An application that was never sent in has a temporary number and no link.
      if (!linked && !/^\d+TMP-/.test(cell('PermitNumber'))) throw Error('No link to the permit ' + cell('PermitNumber'))
      records.set(key, linked ? { key, number: cell('PermitNumber1'), type: cell('Type') } : null)
    }
    // "100+" on the first pages of a long list
    const total = /Showing \d+-\d+ of (\d+\+?)/.exec($.text())?.[1]
    if (known && (known.endsWith('+') ? parseInt(total) < parseInt(known) : total !== known)) throw Error('The Accela result changed for ' + module + ' ' + day)
    known = total
    const next = $('a').get().find(el => /^Next\b/.test($(el).text().trim()))
    const post = /__doPostBack\('([^']+)','([^']*)'\)/.exec($(next).attr('href') ?? '')
    if (!rows.length || !post) {
      if (String(records.size) !== total) throw Error('Incomplete Accela result for ' + module + ' ' + day)
      return [...records.values()].filter(Boolean)
    }
    [, target, argument] = post
  }
}

export async function list({ from, to, params, tools }) {
  if (Object.keys(params ?? {}).length) throw Error('Unexpected parameters')
  const rows = []
  for (let at = Date.parse(from); at <= Date.parse(to); at += 86400000) {
    const [year, month, day] = new Date(at).toISOString().slice(0, 10).split('-')
    for (const module of modules)
      for (const { key, number, type } of await search(tools, module, [month, day, year].join('/')))
        if (!skipped.test(type)) rows.push({ request_identifier: number, module, record_key: key })
  }
  return rows
}

export async function fetch({ input, params, tools }) {
  const { request_identifier: number, module, record_key: key } = input ?? {}
  if (typeof number !== 'string' || !modules.includes(module) || !/^\w+-\w+-\w+$/.test(key) || Object.keys(params ?? {}).length)
    throw Error('Expected an unchanged row of the permit list')
  const url = detail(module, key)
  const page = await open(tools, { method: 'GET', url, headers: { referer: homeOf(module) } })
  if (head(tools.cheerio.load(page.text())).number !== number) throw Error('Accela returned another permit than ' + number)
  // The page loads its dates afterwards. This request names no permit: it answers for the one this session opened last.
  const progress = await open(tools, {
    method: 'POST', url: site + 'CapDetail.aspx/GetProcessingData', headers: { referer: url, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ agencyCode: 'PASCO', moduleName: module }),
  })
  if (!progress.json().d?.startsWith('<table')) throw Error('No processing status for ' + number)
  await tools.capture.save('permit', page)
  await tools.capture.save('progress', progress)
}
