export const config = { timeoutMs: 120000 };

async function acquireParcel({ input, tools }) {
  if (!input || Object.keys(input).length !== 1 || typeof input.parcel_id !== 'string' ||
      !/^(?!0000000)\d{7}$/.test(input.parcel_id)) {
    throw Error('Expected only parcel_id, the seven-digit Marion County parcel number');
  }
  // These are the assessor's desktop downloads for a single local parcel.
  const home = 'https://maps.indy.gov/AssessorPropertyCards/';
  async function download(name, kind) {
    const url = home + 'handler/proxy.ashx?https://maps.indy.gov/AssessorPropertyCards.Reports.Service/Service.svc/' + kind + '/' + input.parcel_id;
    let pdf = await tools.http.request({ url, headers: { Referer: home } });
    // The proxy can return transient 404s or an error page with HTTP 200, at
    // random: the same card comes a few seconds later. Not after a refusal.
    for (let n = 1; n < 3 && (pdf.status === 404 || (pdf.status === 200 && pdf.type !== 'application/pdf')); n++) {
      await new Promise((resolve) => setTimeout(resolve, 5000 * n));
      pdf = await tools.http.request({ url, headers: { Referer: home } });
    }
    // Both desktop reports use a classic cross-reference table. Check its
    // byte offset before capturing the response or requesting another report.
    if (pdf.status !== 200 || pdf.type !== 'application/pdf') {
      // Say what came instead: a refusal for pace and a missing card look alike.
      const said = pdf.text().replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
      throw Error(kind + ' download unavailable, HTTP ' + pdf.status + ' ' + pdf.type + ': ' + said);
    }
    const body = pdf.body;
    const trailer = typeof body?.subarray === 'function' &&
      body.subarray(-1024).toString().match(/startxref\s+(\d+)\s+%%EOF\s*$/);
    const offset = Number(trailer?.[1]);
    if (!trailer || !/^%PDF-\d\.\d/.test(body.subarray(0, 8).toString()) ||
        body.subarray(offset, offset + 4).toString() !== 'xref') {
      throw Error(kind + ' download is not a complete assessor PDF');
    }
    await tools.capture.save(name, pdf);
  }
  await download('report', 'PropertyCard');
  await download('history', 'TaxHistoryReport');
}

// Direct CSV selectors remain strings, including padding and leading zeroes.
export async function fetch(context) {
  const row = context.input
  const keys = row && typeof row === 'object' && !Array.isArray(row) ? Object.keys(row) : []
  if (keys.length !== 1 || !['request_identifier', 'parcel_id'].includes(keys[0]) ||
      typeof row[keys[0]] !== 'string' || !row[keys[0]].trim()) {
    throw Error('INVALID_PARCEL_SELECTOR')
  }
  return acquireParcel({ ...context, input: { parcel_id: row[keys[0]] } })
}
