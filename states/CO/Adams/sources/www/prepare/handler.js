// Treasurer EagleWeb guest search. Do not capture the guest session.
export async function fetch({ input, tools, params = {} }) {
  if (
    Object.keys(params).length ||
    !input ||
    Object.keys(input).join() !== 'parcel_id' ||
    typeof input.parcel_id !== 'string' ||
    !/^[A-Z0-9]{13}$/.test(input.parcel_id)
  )
    throw Error('Expected only a 13-character Adams parcel_id as text');
  const id = input.parcel_id;
  const base = 'https://www.adcotax.com/treasurer/';
  const login = await tools.http.get(base + 'web/login.jsp');
  if (
    login.status !== 200 ||
    !tools.cheerio.load(login.text())('input[name="guest"][value="true"]').length
  )
    throw Error('Public search unavailable');
  const guest = await tools.http.request({
    method: 'POST',
    url: base + 'web/loginPOST.jsp',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'guest=true',
  });
  if (![200, 302, 303].includes(guest.status)) throw Error('Guest search unavailable');
  const lookup = await tools.http.request({
    method: 'POST',
    url: base + 'treasurerweb/searchPOST.jsp',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'TaxAParcelID=' + id,
  });
  const resultUrl = new URL(lookup.headers.location, base + 'treasurerweb/searchPOST.jsp');
  if (
    lookup.status !== 302 ||
    !/^https:\/\/www\.adcotax\.com\/treasurer\/treasurerweb\/searchResults\.jsp\?searchId=\d+$/.test(
      resultUrl.href,
    )
  )
    throw Error('Unexpected search redirect');
  const search = await tools.http.get(resultUrl.href);
  if (search.status !== 200 || /jsessionid=/i.test(search.text()))
    throw Error('Unexpected Treasurer search HTTP ' + search.status);
  const $ = tools.cheerio.load(search.text());
  // One parcel can have several accounts: the real property (R0000001) and, for example, the
  // equipment of a business (P) or a mobile home (M). Only the real property is the parcel's.
  // An account written in another way is refused: it could be a second real property.
  const known = /^account\.jsp\?account=[EMOPRW]\d+$/;
  const results = $('a[href^="account.jsp?account="]').toArray();
  const accounts = results
    .map((a) => /^account\.jsp\?account=(R\d+)$/.exec($(a).attr('href'))?.[1])
    .filter(Boolean);
  const account = accounts[0];
  const found = $.root()
    .text()
    .match(/(One item|\d+ items) found(?:, displaying all items)?\./i)?.[1];
  if (
    accounts.length !== 1 ||
    results.some((a) => !known.test($(a).attr('href')) || $(a).find('font').text().trim() !== id) ||
    (/^One/i.test(found) ? 1 : parseInt(found)) !== results.length
  )
    throw Error('Missing or ambiguous tax parcel');
  await tools.capture.save('search', search);
  for (const view of ['summary', 'billing', 'tx']) {
    const url =
      base +
      'treasurerweb/account.jsp?account=' +
      account +
      (view === 'summary' ? '' : '&action=' + view);
    const r = await tools.http.get(url);
    if (
      r.status !== 200 ||
      !r.text().includes('account.jsp?account=' + account + "'") ||
      /jsessionid=/i.test(r.text())
    )
      throw Error('Unexpected account response ' + view + ' HTTP ' + r.status);
    if (view === 'summary') {
      const page = tools.cheerio.load(r.text());
      const parcel = page('.d-table-row')
        .toArray()
        .filter(
          (el) =>
            page(el).children('.label').text().replace(/\s+/g, ' ').trim() === 'Parcel Number',
        );
      if (parcel.length !== 1 || page(parcel[0]).find('fieldset').text().trim() !== id)
        throw Error('Treasurer returned a different parcel');
    }
    await tools.capture.save(view, r);
  }
}
