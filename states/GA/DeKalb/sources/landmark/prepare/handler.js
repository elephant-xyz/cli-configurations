import { createHash } from 'node:crypto'
const base = 'https://deeds.dekalbcountyga.gov/LandmarkWeb/'
const dateOK = (s) =>
  typeof s === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s
const us = (s) => s.slice(5, 7) + '/' + s.slice(8) + '/' + s.slice(0, 4)
async function visit(tools, path, form) {
  const r = await tools.http.request({
    url: base + path,
    ...(form
      ? {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'x-requested-with': 'XMLHttpRequest',
          },
          body: Object.entries(form)
            .map(([k, v]) => k + '=' + encodeURIComponent(v))
            .join('&'),
        }
      : {}),
  })
  if (r.status !== 200) throw Error('DeKalb recorder HTTP ' + r.status)
  if (
    r.type !== 'image/png' &&
    /^\s*invalid captcha|verify you are human|access denied|login required|session expired|purchase required/i.test(
      r.text(),
    )
  )
    throw Error('Recorder access unavailable')
  return r
}
async function open(tools, params) {
  if (params?.accept_disclaimer !== true || Object.keys(params).length !== 1)
    throw Error('Review and accept the DeKalb records notice')
  const home = (await visit(tools, '')).text()
  const body = /id="disclaimer"[^>]*>([\s\S]*?)<div class="modal-footer"/.exec(home)?.[1]
  if (
    !body ||
    createHash('sha256').update(body.replace(/\s+/g, ' ').trim()).digest('hex') !==
      'f3333b9a71ce66bd6d5120d33a8e1203b66229fecf56eb26c943f32b8ac6e4b8' ||
    !home.includes('onclick="SetDisclaimer();"')
  )
    throw Error('Review changed recorder notice')
  await visit(tools, 'Search/SetDisclaimer', {})
  await visit(
    tools,
    'search/index?theme=.blue&section=searchCriteriaRecordDate&quickSearchSelection=',
  )
}
async function dayIndex(tools, date) {
  const day = us(date)
  const view = (
    await visit(tools, 'Search/RecordDateSearch', {
      beginDate: day,
      endDate: day,
      recordCount: '5000',
      exclude: 'false',
      ReturnIndexGroups: 'false',
      townName: '',
      mobileHomesOnly: 'false',
    })
  ).text()
  // Landmark supplies an HTTP base inside the HTTPS page. Keep requests on HTTPS.
  const count = /records of ([\d,]+)<\/b>/.exec(view)
  if (!count || !view.includes('Search/GetSearchResults'))
    throw Error('Unexpected filing date response')
  const n = Number(count[1].replace(/,/g, ''))
  if (!Number.isSafeInteger(n) || n >= 5000) throw Error('Daily recording limit reached')
  const result = (
    await visit(tools, 'Search/GetSearchResults', { draw: 1, start: 0, length: -1 })
  ).json()
  if (
    !Array.isArray(result.data) ||
    result.data.length !== n ||
    result.recordsTotal !== n ||
    result.recordsFiltered !== n
  )
    throw Error('Incomplete recording date')
  const rows = [],
    ids = new Set(),
    numbers = new Set()
  for (const r of result.data) {
    if (r[7] !== 'nobreak_' + day || !/^nobreak_\S/.test(r[8]))
      throw Error('Unverified date or type')
    if (r[8].slice(8).trim() !== 'SECURITY DEED') continue
    const match = /^doc_(\d+)_(\d+)$/.exec(r.DT_RowId)
    const number = /^nobreak_(\d+)$/.exec(r[12])?.[1]
    if (
      !match ||
      !number ||
      r[9] !== 'D' ||
      !/^\d+$/.test(r[10]) ||
      !/^\d+$/.test(r[11]) ||
      ids.has(match[1]) ||
      numbers.has(number)
    )
      throw Error('Invalid or duplicate deed')
    ids.add(match[1])
    numbers.add(number)
    rows.push({ date, id: match[1], number, book: r[10], page: r[11] })
  }
  return rows
}
export async function list({ tools, params, from, to }) {
  if (!dateOK(from) || !dateOK(to) || from > to) throw Error('Invalid recording window')
  await open(tools, params)
  const rows = []
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000)
    rows.push(...(await dayIndex(tools, new Date(t).toISOString().slice(0, 10))))
  return { rows, listed_count: rows.length, portal_total: rows.length }
}
// Reload the date in the same guest session that opens the viewer. Landmark
// redirects a fresh session without search results away from the requested deed.
export async function fetch({ input, params, tools }) {
  if (
    !input ||
    Object.keys(input).sort().join() !== 'book,date,id,number,page' ||
    !dateOK(input.date) ||
    ![input.book, input.page, input.id, input.number].every(
      (v) => typeof v === 'string' && /^\d{1,18}$/.test(v),
    )
  )
    throw Error('Expected an unchanged DeKalb index row')
  await open(tools, params)
  const items = await dayIndex(tools, input.date)
  const item = items.find((r) => r.id === input.id)
  if (!item || Object.keys(input).some((k) => input[k] !== item[k]))
    throw Error('Deed no longer matches the index')
  const v = (
    await visit(tools, 'Document/Index', { id: item.id, row: '1', navigationType: '' })
  ).text()
  const total = Number(/var imageCount = (\d+);/.exec(v)?.[1])
  if (
    !v.includes("var docId = '" + item.id + "'") ||
    !v.includes('Unofficial Copy') ||
    !v.includes('GetDocumentImage/?documentId=' + item.id + '&') ||
    !Number.isSafeInteger(total) ||
    total < 1 ||
    total > 1000
  )
    throw Error('Missing or conflicting public image viewer')
  for (let p = 1; p <= Math.min(total, 4); p++) {
    const image = await visit(
      tools,
      'Document/GetDocumentImage/?documentId=' +
        item.id +
        '&index=0&pageNum=' +
        p +
        '&type=normal&rotate=0',
    )
    if (
      image.type !== 'image/png' ||
      image.body.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      image.body.subarray(-12).toString('hex') !== '0000000049454e44ae426082'
    )
      throw Error('Missing or truncated deed page')
    await tools.capture.save(
      'sd-' +
        [item.number, item.book, item.page, item.date.replaceAll('-', ''), total, p].join('-'),
      image,
    )
  }
}
