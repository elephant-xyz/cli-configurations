// Fort Bend County Clerk deeds of trust (Aumentum Recorder, the same software as in Travis, TX). `list` searches
// one filing day at a time. `fetch` saves the first four pages of one deed's free unofficial copy.
const host = 'https://ccweb.co.fort-bend.tx.us'
const entry = host + '/RealEstate/SearchEntry.aspx'
const results = host + '/RealEstate/SearchResults.aspx'
const viewer = host + '/Controls/LTViewer.aspx'

const clean = value => (value || '').trim().replace(/\s+/g, ' ')
const encode = value => encodeURIComponent(value).replace(/%20/g, '+')
const validDay = day => typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day

async function request(tools, url, form, redirect) {
  const response = await tools.http.request({
    url, method: form ? 'POST' : 'GET',
    ...(form ? {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: host, Referer: entry },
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
      throw Error('Unexpected Fort Bend clerk redirect: HTTP ' + response.status + ' to ' +
        (response.headers?.location ?? 'nowhere').split('?')[0] + ' instead of ' + path)
    return request(tools, redirect)
  }
  if (response.status !== 200) throw Error('Fort Bend clerk HTTP ' + response.status)
  return response
}

async function html(tools, ...args) {
  const $ = tools.cheerio.load((await request(tools, ...args)).text())
  $('script, style').remove()
  if ($('iframe[src*=captcha], .g-recaptcha, .cf-turnstile').length ||
      /verify you are human|access denied|payment required/i.test($('body').text()))
    throw Error('Fort Bend clerk access restricted')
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

// The first visit is sent on once, to the same form with a new session.
const begin = tools => html(tools, entry, null, entry + '?e=newSession')

async function firstPage(tools, day) {
  const $ = await html(tools, entry)
  const box = $('input[type=checkbox][value=DTRUST]')
  const button = $('#cphNoMargin_SearchButtons1_btnSearch').attr('name')
  if (box.length !== 1 || !box.attr('name') || box.attr('disabled') !== undefined ||
      clean($('label[for="' + box.attr('id') + '"]').text()) !== 'DEED OF TRUST' ||
      !button || !/^\.\/SearchEntry\.aspx(?:\?e=newSession)?$/.test($('form').attr('action')))
    throw Error('Missing deed of trust search')
  const data = fields($, true)
  data[box.attr('name')] = 'DTRUST'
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
  const criteria = 'Date Filed between ' + date + ' and ' + date + ';Document Type is is DEED OF TRUST;'
  const count = clean($('[id$="_TotalRows"]').text())
  if (!text.includes(criteria) || !/^\d+$/.test(count) || $('[id$="_TotalRows"]').length !== 1)
    throw Error('Unconfirmed Fort Bend clerk search criteria or count')
  const total = +count
  if (!Number.isSafeInteger(total) || (expected !== undefined && expected !== total))
    throw Error('Fort Bend clerk result count changed')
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
        value(3) !== number || value(5) !== number || value(8) !== date ||
        // Older deeds also have a book and page, "2003000001 4584-1188", or an empty one, "2007000001 0-".
        value(4).replace(/ (?:\d+-\d+|0-)$/, '') !== number ||
        value(9) !== 'DEED OF TRUST' || value(10) !== 'DEED OF TRUST')
      throw Error('Conflicting Fort Bend deed row')
    rows.push({ recording_date: day, instrument_number: number, global_id: id,
      request_identifier: 'fort-bend-or:' + number })
  }
  if (rows.length !== last - first + 1) throw Error('Incomplete Fort Bend clerk page')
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

export async function list({ from, to, tools }) {
  if (!validDay(from) || !validDay(to) || from > to) throw Error('Invalid recording date range')
  await begin(tools)
  const rows = []
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000)
    rows.push(...await search(tools, new Date(t).toISOString().slice(0, 10)))
  for (const key of ['instrument_number', 'global_id'])
    if (new Set(rows.map(r => r[key])).size !== rows.length) throw Error('Duplicate Fort Bend deed')
  return { rows, listed_count: rows.length, portal_total: rows.length, truncated: false }
}

export async function fetch({ input, tools }) {
  const { instrument_number: number, global_id: id, recording_date: day } = input
  if (!validDay(day) || typeof number !== 'string' || !/^\d{10}$/.test(number) ||
      typeof id !== 'string' || !/^OPR\d+$/.test(id) ||
      input.request_identifier !== 'fort-bend-or:' + number || Object.keys(input).length !== 4)
    throw Error('Expected an unchanged Fort Bend deed selector')
  await begin(tools)
  const rows = await search(tools, day, id)
  const matches = rows.filter(r => r.global_id === id || r.instrument_number === number)
  if (matches.length !== 1 || matches[0].instrument_number !== number || matches[0].global_id !== id)
    throw Error('Fort Bend list and image selector disagree')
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
