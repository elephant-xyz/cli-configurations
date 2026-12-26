const host = 'https://www.tccsearch.org'
const home = host + '/'
const entry = host + '/RealEstate/SearchEntry.aspx'
const results = host + '/RealEstate/SearchResults.aspx'
const viewer = host + '/Controls/LTViewer.aspx'
const notice = "The County Clerk's Office, Travis County, Texas provides this web site as a public service. " +
  "Information available on this web site is collected, maintained, and provided solely for the convenience of the public users. " +
  "While every effort is made to assure that this information is accurate the County Clerk does not certify the authenticity of the information contained herein. " +
  "The County Clerk shall under no circumstance be responsible for any error or omission which may occur in these records, nor liable for any actions taken as a result of reliance upon any information contained within this web site from whatever source, or any other consequence from such reliance. " +
  "Images may be unavailable while system backups are in progress."

const clean = value => (value || '').trim().replace(/\s+/g, ' ')
const encode = value => encodeURIComponent(value).replace(/%20/g, '+')
const validDay = day => typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day

function consent(params) {
  if (params?.accept_disclaimer !== true || Object.keys(params).length !== 1)
    throw Error('Review the Travis County public records notice and set accept_disclaimer to true')
}

async function request(tools, url, form, redirect) {
  const response = await tools.http.request({
    url, method: form ? 'POST' : 'GET',
    ...(form ? {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: host, Referer: home },
      body: Object.entries(form).map(([k, v]) => encode(k) + '=' + encode(v)).join('&'),
    } : {}),
  })
  if (redirect) {
    const path = redirect.slice(host.length)
    const file = path.split('/').pop()
    if (response.status !== 302 ||
        ![redirect, path, './' + file, file].includes(response.headers?.location) ||
        !response.headers.location)
      // The answer tells a deed without an image yet from a refused visitor.
      throw Error('Unexpected Travis clerk redirect: HTTP ' + response.status + ' to ' +
        (response.headers?.location ?? 'nowhere').split('?')[0] + ' instead of ' + path)
    return request(tools, redirect)
  }
  if (response.status !== 200) throw Error('Travis clerk HTTP ' + response.status)
  return response
}

async function html(tools, ...args) {
  const $ = tools.cheerio.load((await request(tools, ...args)).text())
  $('script, style').remove()
  if ($('iframe[src*=captcha], .g-recaptcha, .cf-turnstile').length ||
      /verify you are human|access denied|payment required/i.test($('body').text()))
    throw Error('Travis clerk access restricted')
  return $
}

function fields($, search) {
  const data = {}
  $('input[name]').each((_, el) => {
    const name = $(el).attr('name')
    if (!/login/i.test(name) && ($(el).attr('type') === 'hidden' ||
      (search && ($(el).attr('type') === 'text' || $(el).attr('checked') !== undefined))))
      data[name] = $(el).attr('value') || ''
  })
  if (!data.__VIEWSTATE || !data.__EVENTVALIDATION) throw Error('Missing clerk form state')
  return data
}

async function begin(tools) {
  const $ = await html(tools, home)
  if ($('#cph1_pnlCustom').length !== 1 || clean($('#cph1_pnlCustom').text()) !== notice ||
      $('form').attr('action') !== './' || !$('#cph1_lnkAccept').attr('href')?.includes('"ctl00$cph1$lnkAccept"'))
    throw Error('Review changed Travis County public records notice')
  const welcome = await html(tools, home, {
    ...fields($, false), __EVENTTARGET: 'ctl00$cph1$lnkAccept', __EVENTARGUMENT: '',
  }, home)
  if (welcome('a[href="/RealEstate/SearchEntry.aspx"]').length !== 1)
    throw Error('Missing Travis real estate search')
}

async function firstPage(tools, day) {
  const $ = await html(tools, entry)
  const box = $('input[type=checkbox][value=DT]')
  const button = $('#cphNoMargin_SearchButtons1_btnSearch').attr('name')
  if (box.length !== 1 || !box.attr('name') || box.attr('disabled') !== undefined ||
      clean($('label[for="' + box.attr('id') + '"]').text()) !== 'DEED OF TRUST' ||
      !button || $('form').attr('action') !== './SearchEntry.aspx')
    throw Error('Missing deed of trust search')
  const data = fields($, true)
  data[box.attr('name')] = 'DT'
  data.__EVENTTARGET = button
  data.__EVENTARGUMENT = '0'
  // The two Infragistics date widgets submit year, month and day in their client state.
  const stamp = '01' + day.split('-').map(Number).join('-') + '-0-0-0-0'
  for (const k of Object.keys(data)) {
    if (!k.startsWith('cphNoMargin_f_') || !k.endsWith('_clientState')) continue
    const value = /ddcDateFiled(From|To)_clientState$/.test(k) ? stamp : '01'
    data[k] = '|0|' + value + '||[[[],[],[]],[[],[]],"' + value + '"]'
  }
  return html(tools, entry, data, results)
}

function readPage($, day, page, expected) {
  const date = day.slice(5, 7) + '/' + day.slice(8) + '/' + day.slice(0, 4)
  const text = clean($('body').text())
  const criteria = 'Date Filed on ' + date + ' and ' + date + ';Act Type is DEED OF TRUST;'
  const count = clean($('[id$="_TotalRows"]').text())
  if (!text.includes(criteria) || !/^\d+$/.test(count) || $('[id$="_TotalRows"]').length !== 1)
    throw Error('Unconfirmed Travis clerk search criteria or count')
  const total = +count
  if (!Number.isSafeInteger(total) || (expected !== undefined && expected !== total))
    throw Error('Travis clerk result count changed')
  const first = (page - 1) * 20 + 1
  const last = Math.min(page * 20, total)
  if (total && (first > last || !text.includes('Showing Records ' + first + ' through ' + last + ' (') ||
      $('select[id$=ItemList]').val() !== String(page)))
    throw Error('Missing or unexpected clerk page')

  const rows = []
  for (const a of $('a[href*="global_id="][href*="type=dtl"]').toArray()) {
    const cells = $(a).closest('tr').children('td')
    const value = i => clean(cells.eq(i).text())
    const number = clean($(a).text())
    const id = value(23)
    if (!/^\d{10}$/.test(number) || !/^OPR\d+$/.test(id) ||
        $(a).attr('href') !== './SearchResults.aspx?global_id=' + id + '&type=dtl' ||
        ![3, 4, 5].every(i => value(i) === number) || value(8) !== date ||
        value(9) !== 'DEED OF TRUST' || value(10) !== 'DEED OF TRUST')
      throw Error('Conflicting Travis deed row')
    rows.push({ recording_date: day, instrument_number: number, global_id: id,
      request_identifier: 'travis-or:' + number })
  }
  if (rows.length !== last - first + 1) throw Error('Incomplete Travis clerk page')
  return { rows, total }
}

// Keep the selected results page in the clerk session when fetching an image.
// Never use a position as an instrument identifier.
async function search(tools, day, wanted) {
  const rows = []
  let total
  for (let n = 1; ; n++) {
    const $ = n === 1 ? await firstPage(tools, day) : await html(tools, results + '?pg=' + n)
    const page = readPage($, day, n, total)
    total = page.total
    rows.push(...page.rows)
    if (rows.length === total || page.rows.some(r => r.global_id === wanted)) break
  }
  return rows
}

export async function list({ from, to, params, tools }) {
  consent(params)
  if (!validDay(from) || !validDay(to) || from > to) throw Error('Invalid recording date range')
  await begin(tools)
  const rows = []
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000)
    rows.push(...await search(tools, new Date(t).toISOString().slice(0, 10)))
  for (const key of ['instrument_number', 'global_id'])
    if (new Set(rows.map(r => r[key])).size !== rows.length) throw Error('Duplicate Travis deed')
  return { rows, listed_count: rows.length, portal_total: rows.length, truncated: false }
}

export async function fetch({ input, params, tools }) {
  consent(params)
  const { instrument_number: number, global_id: id, recording_date: day } = input
  if (!validDay(day) || typeof number !== 'string' || !/^\d{10}$/.test(number) ||
      typeof id !== 'string' || !/^OPR\d+$/.test(id) ||
      input.request_identifier !== 'travis-or:' + number || Object.keys(input).length !== 4)
    throw Error('Expected an unchanged Travis deed selector')
  await begin(tools)
  const rows = await search(tools, day, id)
  const matches = rows.filter(r => r.global_id === id || r.instrument_number === number)
  if (matches.length !== 1 || matches[0].instrument_number !== number || matches[0].global_id !== id)
    throw Error('Travis list and image selector disagree')
  const screen = await html(tools, results + '?global_id=' + id + '&type=img', null,
    host + '/RealEstate/SearchImage.aspx')
  if (screen('iframe[src="/Controls/LTViewer.aspx"]').length !== 1)
    throw Error('No clerk image viewer')
  const $ = await html(tools, viewer)
  const count = $('#pageList input[type=checkbox]').length
  if (!count || count > 1000 || clean($('#lblInstNum').text()) !== number ||
      $('#ddlItems option[selected]').length !== 1 || $('#ddlItems option[selected]').val() !== id ||
      $('#rdoDld[value="I"][checked]:not([disabled])').length !== 1 ||
      clean($('#lblFreePrint').text()) !== 'Free Unofficial copy' ||
      $('#rdoPnt[checked], #chkCertCopy[checked]').length ||
      $('#rdoSpecPages:not([disabled])').length !== 1)
    throw Error('Missing verified free unofficial deed copy')

  const pages = count === 1 ? '1' : '1%20-%20' + Math.min(count, 4)
  const options = '?t=I&id=' + id + '&pgs=' + pages + ($('#chkCertCopy').length ? '&c=false' : '') +
    '&rnd=' + Math.random()
  const job = await request(tools, viewer, { requestType: 'I', selectedItems: options })
  const path = /^OK:(\/Controls\/PrintHelper\.aspx\?t=ond&id=\d+)$/.exec(job.text().trim())?.[1]
  if (!path) throw Error('Missing clerk print job')
  const helper = await html(tools, host + path)
  const link = helper('object[type="application/pdf"]').attr('data')
  if (!/^printHelper\.aspx\?r=0\.\d+$/.test(link)) throw Error('Missing unofficial PDF link')
  const pdf = await request(tools, host + '/Controls/' + link)
  if (pdf.type !== 'application/pdf' || pdf.body.subarray(0, 5).toString() !== '%PDF-' ||
      !pdf.body.subarray(-1024).toString().trimEnd().endsWith('%%EOF'))
    throw Error('Missing or incomplete recorded deed PDF')
  await tools.capture.save(['deed', number, day, count].join('-'), pdf)
}
