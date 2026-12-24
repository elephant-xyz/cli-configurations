const root = 'https://acclaim.pinalcountyaz.gov/AcclaimWeb';
const notice =
  'Disclaimer Pinal County offers a Recording Notification Service, free to the public. click here for more information Disclaimer The County presents the information on this web site as a service to the public. We have tried to ensure that the information contained in this electronic search system is accurate. County makes no warranty or guarantee concerning the accuracy or reliability of the content at this site or at other sites to which we link. Assessing accuracy and reliability of information is the responsibility of the user. The user is advised to search on all possible spelling variations of proper names, in order to maximize search results. The County shall not be liable for errors contained herein or for any damages in connection with the use of the information contained herein. If you choose not to accept the conditions stated above please exit this search application.';
const grid = root + '/Search/GridResults';
const form = root + '/search/SearchType';

async function open(page, params, kind) {
  if (params?.disclaimerApproved !== true || Object.keys(params).length !== 1)
    throw Error('Explicit Pinal recorder disclaimer approval required');
  if (!page) throw Error('Camoucat session required');
  const res = await page.goto(root + '/');
  if (!res || res.status !== 200 || res.url !== root + '/')
    throw Error('Recorder landing HTTP ' + res?.status);
  const accepted = await page.evaluate(
    async (text, action) => {
      const panel = document.querySelector('#disclaimer');
      const button = panel?.querySelector('#btnButton');
      const approved =
        panel?.textContent.trim().replace(/\s+/g, ' ') === text &&
        button?.value === 'I accept the conditions above.' &&
        button.form.method === 'post' &&
        button.form.action === action &&
        button.form.elements.Disclaimer.value === 'true';
      if (!approved) return false;
      const form = button.form;
      const response = await fetch(form.action, {
        method: 'POST',
        mode: 'same-origin',
        body: new URLSearchParams(new FormData(form)),
      });
      return (
        response.ok &&
        !new DOMParser()
          .parseFromString(await response.text(), 'text/html')
          .querySelector('#disclaimer #btnButton')
      );
    },
    notice,
    root + '/search/Disclaimer',
  );
  if (!accepted) throw Error('Recorder terms changed or session unavailable, review required');
  const search = await page.goto(form + kind);
  if (
    search?.status !== 200 ||
    search.url !== form + kind ||
    !(await page.evaluate(
      (url) => document.querySelector('#schfrm')?.action === url,
      form + kind + '?Length=6',
    ))
  )
    throw Error('Unexpected recorder search page');
}

async function post(page, url, body) {
  const res = await page.fetch(url, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'x-requested-with': 'XMLHttpRequest',
    },
  });
  if (res.status !== 200 || res.url !== url) throw Error('Recorder POST failed ' + url + ' ' + res.status);
  return res;
}

function usDate(day) {
  if (
    typeof day !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    throw Error('Invalid recorder day');
  return day.slice(5, 7) + '/' + day.slice(-2) + '/' + day.slice(0, 4);
}

async function search(page, kind, fields) {
  const body = Object.entries(fields)
    .map(([k, v]) => k + '=' + encodeURIComponent(v))
    .join('&');
  const html = (
    await post(page, form + kind + '?Length=6', body + '&X-Requested-With=XMLHttpRequest')
  ).body.toString();
  if (!/GridResults/i.test(html) || /exceeded the maximum limit/i.test(html))
    throw Error('Incomplete recorder search');
  const response = await post(page, grid, 'page=1&pageSize=5000&sort=&group=&filter=');
  const result = JSON.parse(response.body.toString());
  const rows = result.Data ?? result.data;
  const total = result.Total ?? result.total;
  if (result.Errors || result.errors || !Array.isArray(rows) || rows.length !== total)
    throw Error('Incomplete recording index');
  return { rows };
}

export async function list({ from, to, params, tools: { page } }) {
  if (from > to) throw Error('Invalid date range');
  const fields = {
    DocTypes: '55,306,82',
    DocTypesDisplay_input: '',
    DocTypesDisplay: '',
    DateRangeList: ' ',
    RecordDateFrom: usDate(from),
    RecordDateTo: usDate(to),
  };
  await open(page, params, 'DocType');
  const { rows } = await search(page, 'DocType', fields);
  const ids = new Set();
  const listed = rows.map((r) => {
    const row = indexRow(r);
    if (ids.has(row.request_identifier) || row.recorded < from || row.recorded > to)
      throw Error('Duplicate instrument or stale recorder session');
    ids.add(row.request_identifier);
    return row;
  });
  return { rows: listed, portal_total: listed.length, listed_count: listed.length, truncated: false };
}

function indexRow(r) {
  const recorded = r.RecordDate?.replace(/\//g, '-');
  usDate(recorded);
  if (
    typeof r.InstrumentNumber !== 'string' ||
    !/^\d{4}-\d{6,7}$/.test(r.InstrumentNumber) ||
    !['DOT', 'MTG', 'DOT S'].includes(r.DocType)
  )
    throw Error('Unexpected recording');
  return { request_identifier: r.InstrumentNumber, recorded, type: r.DocType };
}

export async function fetch({ input, params, tools: { page, capture, cheerio } }) {
  const id = input.request_identifier;
  if (
    Object.keys(input).sort().join() !== 'recorded,request_identifier,type' ||
    typeof id !== 'string' ||
    !/^\d{4}-\d{6,7}$/.test(id) ||
    !['DOT', 'MTG', 'DOT S'].includes(input.type)
  )
    throw Error('Expected a recorder list row');
  usDate(input.recorded);
  await open(page, params, 'InstrumentNumber');
  const { rows } = await search(page, 'InstrumentNumber', {
    InstrumentNumber: id,
    BookTypesDisplay: 'All',
    BookTypes: 'All',
  });
  if (rows.filter((r) => r.InstrumentNumber === id).length !== 1) throw Error('Ambiguous fee number');
  const row = indexRow(rows[0]);
  if (row.request_identifier !== id || row.recorded !== input.recorded || row.type !== input.type)
    throw Error('Stale recorder row');
  // Fee search returns a window beginning with the requested instrument. Keep
  // only its first row as evidence and discard neighboring recordings.
  const index = await post(page, grid, 'page=1&pageSize=1&sort=&group=&filter=');
  const result = index.json();
  const first = result.Data;
  if (
    result.Errors ||
    result.Total !== rows.length ||
    first?.length !== 1 ||
    first[0].TransactionItemId !== rows[0].TransactionItemId
  )
    throw Error('Single row conflict');
  const item = first[0];
  if (
    !Number.isSafeInteger(item.TransactionItemId) ||
    item.TransactionItemId <= 0 ||
    !/^[a-z0-9-]{1,64}$/i.test(String(item.GUID)) ||
    item.GUID == null ||
    JSON.stringify(indexRow(item)) !== JSON.stringify(row)
  )
    throw Error('Unverified recorder item');

  // Acclaim opens the first page of its viewer from the selected grid item.
  const path = root + '/Details/documentdetails/' + item.TransactionItemId + '/' + item.GUID + '/1/1';
  const detail = await page.fetch(path);
  if (detail.status !== 200 || detail.url !== path) throw Error('Recorder detail unavailable');
  const $ = cheerio.load(detail.body.toString());
  const token = $('#hdnTransactionItemId').val();
  if ($('#hdnInstrumentNumber').val() !== id || typeof token !== 'string' || !token)
    throw Error('Unverified recorder detail');
  const tokenPath = encodeURIComponent(token);
  const image = await page.fetch(root + '/Image/StartImageRetrieval/' + tokenPath + '/0');
  if (image.status !== 200) throw Error('Recorder image unavailable ' + image.status);
  const url = root + '/Image/DocumentPdfAllPages/' + tokenPath;
  const pdf = await page.fetch(url);
  if (pdf.status !== 200 || pdf.url !== url || pdf.body.subarray(0, 5).toString() !== '%PDF-')
    throw Error('Expected an original recorder PDF, HTTP ' + pdf.status);
  await capture.save('record', index);
  await capture.save('detail', detail);
  await capture.save('document', pdf);
}
