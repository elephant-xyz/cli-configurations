const base = 'https://search.yorkdeeds.com/'
function date(s) {
  if (
    typeof s !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s ||
    s < '1997-01-01'
  )
    throw Error('Expected a York recording date from 1997 onward')
  return s
}
async function post(tools, path, form) {
  let r = await tools.http.request({
    url: base + path,
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: Object.entries(form)
      .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v))
      .join('&'),
  })
  if (r.status === 302 && r.headers.location === path)
    r = await tools.http.get(base + path)
  if (r.status !== 200)
    throw Error(
      path +
        ' York index HTTP ' +
        r.status +
        ' ' +
        r.headers.location?.split('?')[0],
    )
  return tools.cheerio.load(r.text())
}
// Public indexing is restricted. These flags attest to separate operator
// authorization for automation and consent to the registry's current notice.
function authorize(params) {
  if (params?.automated_access_authorized !== true)
    throw Error(
      'York requires separate authorization for automated search and image retrieval',
    )
  if (params.accept_disclaimer !== true || Object.keys(params).length !== 2)
    throw Error(
      'Review the current York registry notice and confirm accept_disclaimer',
    )
}

export async function list({ from, to, params, tools }) {
  authorize(params)
  if (date(from) > date(to)) throw Error('Invalid date range')
  const form = await post(tools, 'NameSearch.php?Accept=Accept', {
    Accept: 'Accept',
  })
  if (!form('form[action="NamePick.php"]').length)
    throw Error('York search unavailable')
  const out = new Map()
  const references = new Map()
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000) {
    const [year, month, day] = new Date(t).toISOString().slice(0, 10).split('-')
    const printed = month + '/' + day + '/' + year
    const pick = await post(tools, 'NamePick.php', {
      search_type: 'Standard',
      sort_type: 'Date',
      'instType[MORTGAGE   ]': 'MORTGAGE   ',
      entity_type: 'Both',
      tor_last_name: '',
      search_each: 'on',
      tee_last_name: '',
      start_date: printed,
      end_date: printed,
    })
    const n = pick('body')
      .text()
      .match(/(\d+)\s+Names? Found/i)
    const fields = Object.create(null)
    pick('input[type="checkbox"]').each((_, el) => {
      const k = pick(el).attr('name'),
        v = pick(el).attr('value')
      if (k?.startsWith('entityID[')) {
        if (!v || k !== 'entityID[' + v + ']' || k in fields)
          throw Error('Ambiguous York name selector')
        fields[k] = v
      }
    })
    if (
      !n ||
      +n[1] !== Object.keys(fields).length ||
      !pick('body')
        .text()
        .includes(printed + ' - ' + printed)
    )
      throw Error('Incomplete York name listing')
    if (!+n[1]) continue
    const $ = await post(tools, 'NameDisplay.php', {
      ...fields,
      displaybutton: 'Display Detail Listing',
    })
    // The detail table repeats instruments under multiple named parties.
    // Every mortgage row needs an original. Do not silently omit missing links.
    const before = out.size
    const mortgageRows = $('tr').filter(
      (_, el) => $(el).children('td').eq(2).text().trim() === 'MORTGAGE',
    )
    if (
      !mortgageRows.length ||
      mortgageRows
        .toArray()
        .some(
          (el) =>
            $(el).find('a[href*="view_image.php"][href*="type=pdf"]').length !==
            1,
        )
    )
      throw Error('Missing York mortgage PDF link')
    $('a[href*="view_image.php"][href*="type=pdf"]').each((_, el) => {
      const cells = $(el).closest('tr').children('td')
      const href = $(el).attr('href')
      const instrument = cells
        .eq(0)
        .find('a')
        .attr('href')
        ?.match(/^DetailScreen\.php\?inst_num=(\d{10}|\d{12})$/)?.[1]
      const pos = cells
        .eq(1)
        .text()
        .trim()
        .match(/^RECORD BOOK-(\d+)-(\d+)$/)
      if (
        !instrument ||
        !instrument.startsWith(year) ||
        !pos ||
        !pos.slice(1).every((x) => /^[1-9]\d{0,7}$/.test(x)) ||
        cells.eq(0).text().trim() !== printed ||
        cells.eq(2).text().trim() !== 'MORTGAGE' ||
        href !==
          'view_image.php?file=' +
            year +
            '/' +
            month +
            day +
            '/' +
            instrument +
            '.tif&type=pdf'
      )
        throw Error('York index row mismatch')
      const row = {
        file: href.split('file=')[1].split('&')[0],
        book: pos[1],
        page: pos[2],
      }
      if (
        out.has(instrument) &&
        JSON.stringify(out.get(instrument)) !== JSON.stringify(row)
      )
        throw Error('Conflicting York index rows')
      const ref = row.book + '/' + row.page
      if (references.has(ref) && references.get(ref) !== instrument)
        throw Error('Multiple York instruments at one book and page')
      references.set(ref, instrument)
      out.set(instrument, row)
    })
    if (out.size === before)
      throw Error('No downloadable York mortgages in nonempty listing')
  }
  // The name count is not the document count. Never report it as a portal total.
  return {
    rows: [...out.values()],
    listed_count: out.size,
    truncated: false,
    gaps: [],
  }
}
export async function fetch({ input, params, tools }) {
  authorize(params)
  if (
    !input ||
    Object.keys(input).sort().join() !== 'book,file,page' ||
    ![input.book, input.page].every(
      (x) => typeof x === 'string' && /^[1-9]\d{0,7}$/.test(x),
    )
  )
    throw Error('Expected one unchanged York mortgage row')
  const m =
    typeof input.file === 'string' &&
    input.file.match(/^(\d{4})\/(\d\d)(\d\d)\/(\d{10}|\d{12})\.tif$/)
  if (!m || !m[4].startsWith(m[1])) throw Error('Invalid York scan path')
  date([m[1], m[2], m[3]].join('-'))
  const pdf = await tools.http.request({
    method: 'GET',
    url: base + 'view_image.php',
    multiValueQueryString: { file: [input.file], type: ['pdf'] },
  })
  if (
    pdf.status !== 200 ||
    pdf.body.subarray(0, 5).toString() !== '%PDF-' ||
    !pdf.body.subarray(-1024).toString().trimEnd().endsWith('%%EOF')
  )
    throw Error('Missing York mortgage scan')
  await tools.capture.save('mortgage-b' + input.book + '-p' + input.page, pdf)
}
