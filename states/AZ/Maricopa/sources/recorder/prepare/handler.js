// Search the public DT index. Fetch independently verifies each selector against the recorder.
const api = 'https://publicapi.recorder.maricopa.gov/documents/'
const legacy = 'https://legacy.recorder.maricopa.gov'

function recordingDate(value) {
  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(value)
  if (!match) throw new Error('Invalid Maricopa recording date')
  const [, month, day, year] = match
  const iso = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-')
  if (!Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso)
    throw new Error('Invalid Maricopa recording date')
  return iso
}

/** Form-encode fields as a browser does; the CLI's engine has no URLSearchParams. @param {Record<string,string>} fields */
function formBody(fields) {
  /** @param {string} s */
  const encode = (s) =>
    encodeURIComponent(s)
      .replace(/%20/g, '+')
      .replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return Object.entries(fields)
    .map(([k, v]) => encode(k) + '=' + encode(v))
    .join('&')
}

/** @param {MaricopaRecord} item @param {string} capturedAt */
function indexRow(item, capturedAt) {
  if (!/^\d{8,11}[A-Z]?$/.test(String(item.recordingNumber ?? '') + (item.recordingSuffix ?? '')) ||
      !['DEED TRST', 'DEED TRST+'].includes(item.documentCode))
    throw new Error('Invalid Maricopa deed of trust')
  const instrumentNumber = String(item.recordingNumber) + (item.recordingSuffix ?? '')
  return {
    schemaVersion: 'elephant.mortgage-index.v1',
    state: 'AZ',
    county: 'maricopa',
    instrumentNumber,
    requestIdentifier: `maricopa-or:${instrumentNumber}`,
    request_identifier: `maricopa-or:${instrumentNumber}`,
    recordDate: recordingDate(item.recordingDate),
    book: item.docketBook ? String(item.docketBook) : null,
    page: item.pageMap ? String(item.pageMap) : null,
    docTypeCode: 'DT',
    docType: item.documentCode ?? null,
    names: [],
    grantors: [],
    grantees: [],
    legalDescriptions: [],
    source: {
      vendor: 'maricopa-recorder-api',
      detailUrl: api + encodeURIComponent(instrumentNumber),
      namesFetched: false,
      capturedAt,
    },
  }
}

/** @param {{from:string;to:string}} window @param {number} pageNumber @param {number} pageSize */
function searchUrl(window, pageNumber, pageSize) {
  const query = formBody({
    documentCode: 'DT',
    beginDate: window.from,
    endDate: window.to,
    pageNumber: String(pageNumber),
    pageSize: String(pageSize),
  })
  return api + 'search?' + query
}

/** @param {CliTools} tools @param {string} url */
async function search(tools, url) {
  const { status, body } = await tools.http.request({
    url,
    headers: { accept: 'application/json' },
  })
  if (status === 500) return null
  if (status !== 200) throw new Error(`Maricopa search HTTP ${status}`)
  /** @type {{searchResults:MaricopaRecord[]}} */
  const { searchResults } = JSON.parse(body.toString())
  if (!Array.isArray(searchResults)) throw new Error('Invalid Maricopa search results')
  return searchResults
}

/** @param {CliListInput} input */
export async function list({ from, to, params, tools }) {
  if (Object.keys(params ?? {}).length) throw Error('Unexpected workflow parameters')
  const window = { from, to }
  const size = 50
  const rows = []
  const seenPages = new Set()
  let consecutiveFailures = 0
  const missing = []
  const capturedAt = new Date().toISOString()
  // The API can answer with a deed of another date. That is never a record of this search, and its
  // place is searched again alone.
  /** @param {MaricopaRecord[] | null} page */
  const toRows = (page) => {
    const batch = page?.map((item) => indexRow(item, capturedAt))
    return batch?.every((row) => row.recordDate >= from && row.recordDate <= to) ? batch : null
  }
  // totalResults is unreliable. Keep paging until the recorder returns a short page.
  for (let n = 1; ; n++) {
    const batch = toRows(await search(tools, searchUrl(window, n, size)))
    if (batch) {
      consecutiveFailures = 0
      const key = JSON.stringify(batch.map((row) => row.instrumentNumber))
      if (seenPages.has(key)) throw new Error('Maricopa returned a repeated page')
      seenPages.add(key)
      rows.push(...batch)
      if (batch.length < size) break
      continue
    }
    // A single bad record can break its whole page. Probe just that range.
    for (let position = (n - 1) * size + 1; position <= n * size; position++) {
      const singleUrl = searchUrl(window, position, 1)
      let single = null
      for (let attempt = 0; attempt < 3 && !single; attempt++)
        single = toRows(await search(tools, singleUrl))
      if (!single) {
        if (++consecutiveFailures >= 3)
          throw new Error('Maricopa did not return three consecutive positions')
        missing.push(position)
      } else if (!single.length) {
        return finish()
      } else {
        consecutiveFailures = 0
        rows.push(single[0])
      }
    }
  }
  return finish()

  // The recorder never returns some deeds. One of them must not hold back its whole day, and the
  // node lists a day with gaps again without using its rows. So up to 1 deed in 100 is only logged.
  function finish() {
    const gaps = missing.map((position) => `Maricopa DT position ${position} is not returned by the recorder`)
    if (missing.length > Math.max(1, Math.floor(rows.length / 100)))
      return { rows, portalTotal: null, truncated: false, gaps }
    for (const gap of gaps) tools.logger?.warn?.(`${from} to ${to}: ${gap}`)
    return { rows, portalTotal: null, truncated: false, gaps: [] }
  }
}

// The viewer sometimes serves the PDF directly. Only follow a redirect for this exact instrument.
export async function fetch({ input: row, params, tools }) {
  if (Object.keys(params ?? {}).length) throw Error('Unexpected workflow parameters')
  const id = row?.instrumentNumber
  const parts = typeof id === 'string' && /^(\d{8,11})([A-Z]?)$/.exec(id)
  if (!parts || row.schemaVersion !== 'elephant.mortgage-index.v1' ||
      Object.keys(row).some(k => !['schemaVersion','state','county','instrumentNumber','requestIdentifier','request_identifier',
        'recordDate','book','page','docTypeCode','docType','names','grantors',
        'grantees','legalDescriptions','source'].includes(k)) ||
      row.source?.vendor !== 'maricopa-recorder-api' ||
      Object.keys(row.source).some(k => !['vendor', 'detailUrl', 'namesFetched', 'capturedAt'].includes(k)) ||
      row.source.detailUrl !== api + id || row.source.namesFetched !== false ||
      row.county !== 'maricopa' || row.state !== 'AZ' ||
      row.docTypeCode !== 'DT' || !['DEED TRST', 'DEED TRST+'].includes(row.docType) ||
      row.requestIdentifier !== 'maricopa-or:' + id || row.request_identifier !== row.requestIdentifier ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.recordDate) ||
      row.parcel || row.address || row.property)
    throw new Error('Expected a Maricopa DT list row')

  // Resolve the instrument directly with the recorder, using only the listed identifier.
  const detail = await tools.http.get(api + id)
  if (detail.status !== 200) throw new Error('Recorder detail HTTP ' + detail.status)
  const item = JSON.parse(detail.body.toString())
  if (String(item.recordingNumber) + (item.recordingSuffix ?? '') !== id ||
      recordingDate(item.recordingDate) !== row.recordDate ||
      !Array.isArray(item.documentCodes) || !item.documentCodes.includes('DEED TRST') ||
      item.restricted !== false || !Number.isInteger(item.pageAmount) || item.pageAmount < 1)
    throw new Error('Recorder detail does not confirm a public Maricopa DT list record')

  const query = formBody({
    rec: parts[1], suf: parts[2], pg: '1', isAffidavit: 'false', cls: 'RecorderDocuments',
  })
  let pdf = await tools.http.get(legacy + '/recdocdata/unofficialpdfdocs.aspx?' + query)
  if ([301, 302, 303, 307, 308].includes(pdf.status)) {
    const path = '/UnOfficialDocs/pdf/' + id + '.pdf'
    if (pdf.headers.location !== legacy + path && pdf.headers.location !== path)
      throw new Error('Recorder redirect does not identify this document')
    pdf = await tools.http.get(legacy + path)
  }
  if (pdf.status === 404 || pdf.status === 410)
    throw new Error('missing: Recorder PDF HTTP ' + pdf.status)
  if (pdf.status !== 200 || pdf.body.subarray(0, 5).toString() !== '%PDF-')
    throw new Error('Expected recorder PDF, got HTTP ' + pdf.status)
  await tools.capture.save('index-record', detail)
  await tools.capture.save('document', pdf)
}
