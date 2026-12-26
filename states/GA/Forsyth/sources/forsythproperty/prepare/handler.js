const root = 'https://forsythproperty.assurancegov.com/Property/'
const PARCEL = /^[A-Z0-9]{3,5} +[A-Z0-9]{3,6}$/
const LISTED = ['parcel_id', 'parcel_info_id', 'account', 'tax_year', 'bill_number']
const checkParams = (params) => {
  if (Object.keys(params).some((k) => k !== 'skip_tax_bill' || params[k] !== true)) throw Error('Unknown parameter')
}
async function searchParcels(tools, year, criteria) {
  const search = await tools.http.request({
    url: root + 'Search',
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body:
      'PropertySearchYear=' + year + '&PropertySearchType=parcel&SearchCriteria.Criteria1=' +
      encodeURIComponent(criteria),
  })
  if (search.status !== 200) throw Error('HTTP ' + search.status)
  const raw = /"data":\{"Data":(\[.*?\]),"Total":(\d+)\s*[,}]/.exec(search.body.toString())
  if (!raw) throw Error('Missing public tax history')
  let rows
  try {
    rows = JSON.parse(raw[1])
  } catch {
    // The parser's own message would quote the answer, with owner names.
    throw Error('Unreadable parcel search')
  }
  if (rows.length !== Number(raw[2])) throw Error('Incomplete parcel search')
  return { search, rows }
}

// The site allows 120 searches an hour, but one search can return thousands of parcels.
// This lists the paid bills of the tax year of `from`, by the first two characters of the
// parcel number, as rows for fetch. A parcel that is not listed needs a search of its own.
// The node reads direct sources from a file and never calls this. To write that file:
// elephant-cli prepare list --prepare-zip <this handler.js as a ZIP> --from 2026-01-01 --to 2026-12-31 --output-jsonl rows.jsonl --timeout-ms 1200000
export async function list({ from, to, params = {}, tools }) {
  const { prefixes = ['0', '1', '2', '3', 'C'].flatMap((a) => [...'0123456789'].map((b) => a + b)), ...other } = params
  if (
    Object.keys(other).length ||
    from.slice(0, 4) !== to.slice(0, 4) ||
    !Array.isArray(prefixes) ||
    !prefixes.every((p) => /^[A-Z0-9]{2,3}$/.test(p))
  )
    throw Error('Expected one tax year and optional parcel number prefixes')
  const listed = new Map()
  let total = 0
  for (const prefix of prefixes) {
    const { rows } = await searchParcels(tools, from.slice(0, 4), prefix + '%')
    if (rows.some((r) => !r.ParcelNumber?.startsWith(prefix) || r.tyYEAR !== Number(from.slice(0, 4))))
      throw Error('Search returned other parcels')
    total += rows.length
    for (const r of rows) listed.set(r.ParcelNumber, [...(listed.get(r.ParcelNumber) ?? []), r])
  }
  const rows = [...listed.values()]
    .filter(
      ([r, second]) =>
        !second && r.BalanceDue === 0 && r.PropertyType === 'Real' && PARCEL.test(r.ParcelNumber) &&
        /^[A-Z0-9]+$/.test(r.Account) && Number.isSafeInteger(r.ParcelInfoID) && /^\d+$/.test(r.BillNum),
    )
    .map(([r]) => ({
      parcel_id: r.ParcelNumber, parcel_info_id: String(r.ParcelInfoID), account: r.Account,
      tax_year: String(r.tyYEAR), bill_number: r.BillNum,
    }))
  return { rows, portal_total: total, listed_count: rows.length, truncated: false, gaps: [] }
}

async function page(tools, name, { parcel_info_id, account }) {
  const result = await tools.http.get(root + name + '?pcliID=' + parcel_info_id + '&pan=' + account)
  if (result.status !== 200 || /__RequestVerificationToken/i.test(result.text()))
    throw Error('Cannot archive public ' + name)
  return result
}

// The Summary's own year selector lists every bill with its ids. The opened bill must be its newest one,
// and the tax history must show the same years.
function isNewestBill(html, bill, years) {
  const [, opened, list] = /"value":"([^"]*)","dataSource":(\[\{.*?\}\])/.exec(html) ?? []
  const bills = JSON.parse(list ?? '[]').sort((a, b) => b.TaxYear - a.TaxYear)
  return (
    opened === bill && bills[0]?.YearData === bill && bills.every((b) => b.TaxYearBilling === b.TaxYear) &&
    bills.map((b) => b.TaxYear).join() === years.join()
  )
}

// What a tax bill says about itself: the whole field with its number, and the parameters of the link to its
// payment history, sorted and as printed.
function billIdentity(html, $) {
  const fields = $('*').toArray().filter((el) => el.children.some((n) => n.type === 'text' && n.data.includes('Bill No:')))
  const links = [...html.replaceAll('&amp;', '&').matchAll(/TaxHistory\?([^'"]*)/g)]
  return [...new Set([
    ...fields.map((el) => $(el).text().trim().replace(/\s+/g, ' ')),
    ...links.map((m) => m[1].split('&').sort().join('&')),
  ])].join(' ')
}

// The bill was found by a wide search. No search page is stored with it, so the pages themselves
// must show that they are exactly the listed bill and the newest one of this parcel.
async function acquireListed({ input, params = {}, tools }) {
  if (
    !PARCEL.test(input.parcel_id) || !/^[1-9]\d*$/.test(input.parcel_info_id) || !/^[A-Z0-9]+$/.test(input.account) ||
    !/^\d{4}$/.test(input.tax_year) || !/^\d+$/.test(input.bill_number)
  )
    throw Error('Expected ' + LISTED.join(', ') + ' of one bill')
  checkParams(params)
  const summary = await page(tools, 'Summary', input)
  const $ = tools.cheerio.load(summary.text())
  const fact = (name) =>
    $('#collapseParcelInfo tr').filter((_, tr) => $(tr).children('th').text().trim() === name).children('td').text().trim()
  const bill = input.parcel_info_id + ',' + input.account
  const years = $('#collapseTaxHistory tr').toArray().map((tr) => $(tr).children().first().text().trim()).filter((y) => /^\d{4}$/.test(y))
  if (
    fact('PARCEL') !== input.parcel_id ||
    fact('ACCOUNT NUMBER') !== input.account ||
    fact('BILL NUMBER') !== input.bill_number ||
    years[0] !== input.tax_year ||
    !isNewestBill(summary.text(), bill, years) ||
    // Exactly one tax row: bill number, year.
    $('#collapseTaxInfo tbody tr').toArray().map((tr) => $(tr).children().toArray().slice(0, 2).map((td) => $(td).text().trim()).join()).join(' ') !==
      input.bill_number + ',' + input.tax_year
  )
    throw Error('Not the listed newest bill of this parcel')
  const taxbill = params.skip_tax_bill ? null : await page(tools, 'TaxBill', input)
  if (
    taxbill &&
    billIdentity(taxbill.text(), tools.cheerio.load(taxbill.text())) !==
      'Bill No: ' + input.tax_year + '-' + input.bill_number + ' pan=' + input.account + '&pcliID=' + input.parcel_info_id
  )
    throw Error('Not the tax bill of this parcel')
  await tools.capture.save('summary', summary)
  if (taxbill) await tools.capture.save('taxbill', taxbill)
}

async function acquireParcel({ input, params = {}, tools }) {
  if (
    !input ||
    Object.keys(input).join() !== 'parcel_id' ||
    typeof input.parcel_id !== 'string' ||
    !PARCEL.test(input.parcel_id)
  )
    throw Error('Expected only the original string parcel_id')
  checkParams(params)
  const id = input.parcel_id
  const { search, rows } = await searchParcels(tools, 0, id)
  if (
    !rows.length ||
    rows.some((r) => r.ParcelNumber !== id || r.PropertyType !== 'Real')
  )
    throw Error('Incomplete or ambiguous parcel search')

  // Open balances add a session-specific payment form to both detail pages.
  // A settled year's Summary still contains the entire assessment history.
  const sorted = rows.sort((a, b) => b.tyYEAR - a.tyYEAR)
  const settled = sorted.find((r) => r.BalanceDue === 0)
  if (!settled || !/^[A-Z0-9]+$/.test(settled.Account) || !Number.isSafeInteger(settled.ParcelInfoID))
    throw Error('No public settled summary')
  if (/__RequestVerificationToken/i.test(search.text())) throw Error('Session-specific search form')
  await tools.capture.save('history', search)
  // Without the bill a parcel needs one request less and loses the current year's levies, exemptions and value
  // split, and for an exempt parcel its only market value.
  const bill = { parcel_info_id: settled.ParcelInfoID, account: settled.Account }
  for (const name of settled === sorted[0] && !params.skip_tax_bill ? ['Summary', 'TaxBill'] : ['Summary'])
    await tools.capture.save(name.toLowerCase(), await page(tools, name, bill))
}

// Direct CSV selectors remain strings, including padding and leading zeroes.
export async function fetch(context) {
  const row = context.input
  const keys = row && typeof row === 'object' && !Array.isArray(row) ? Object.keys(row) : []
  if (keys.join() === LISTED.join() && keys.every((k) => typeof row[k] === 'string')) {
    // A parcel that the wide search did not list has the other columns empty.
    if (LISTED.slice(1).some((k) => row[k])) return acquireListed(context)
    return acquireParcel({ ...context, input: { parcel_id: row.parcel_id } })
  }
  if (keys.length !== 1 || !['request_identifier', 'parcel_id'].includes(keys[0]) ||
      typeof row[keys[0]] !== 'string' || !row[keys[0]].trim()) {
    throw Error('INVALID_PARCEL_SELECTOR')
  }
  return acquireParcel({ ...context, input: { parcel_id: row[keys[0]] } })
}
