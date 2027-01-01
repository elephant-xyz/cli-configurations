import test from 'node:test'
import assert from 'node:assert/strict'
import { fetch } from '../states/CO/Adams/sources/www/prepare/handler.js'
import { runCli } from './run_cli.mjs'

// All names, numbers and amounts are invented.
const ID = '0171900000001'
const REAL = 'R0000001'
const LEGAL = 'SUB:SAMPLE ESTATES FILING NO 1 BLK:2 LOT:3'
const tr = cells => '<tr>' + cells.map(c => '<td>' + c + '</td>').join('') + '</tr>'
const field = (label, value) => '<div class="d-table-row"><span class="label">' + label + '</span><fieldset>' + value + '</fieldset></div>'
const count = n => n === 1 ? 'One item found.' : n + ' items found, displaying all items.'

// The search page lists each account of the parcel. An account may be written as [number, parcel].
const search = (accounts, found = count(accounts.length)) => '<html><body><span>' + found + '</span><table><tbody>' + accounts.map(a => {
  const [account, parcel] = [a, ID].flat()
  return '<tr><td><strong>ACCOUNT<br/>' + account + "</strong></td><td><a href='account.jsp?account=" + account + "'><table><tr><td><b><font>" + parcel
    + '<br></font></b><b>Balance: 0.00</b></td><td><b>' + (account === REAL ? '100 SAMPLE ST' : '900 OTHER ST') + '</b><br/><b></b></td><td>SAMPLE OWNER</td><td>' + (account === REAL ? LEGAL : '') + '</td></tr></table></a></td></tr>'
}).join('') + '</tbody></table></body></html>'
const view = (account, action) => '<html><body><div id="accountLinks"><a href=\'../treasurerweb/account.jsp?account=' + account + "'>Account Summary</a></div>" + {
  summary: field('Account Id', account) + field('Parcel Number', ID) + field('Situs Address', '100 SAMPLE ST') + field('Legal', LEGAL) + '<div id="middle">Total Billed $300.00</div>',
  billing: '<h2>Tax Billed at 2025 Rates</h2>' + field('Account Number', account) + '<table class="account">' + [
    ['SAMPLE SCHOOL', '001', 'School', '20.0000000', '$200.00'], ['GENERAL', '002', 'Non-School', '10.0000000', '$100.00'], ['Taxes Billed 2025', '', '', '30.0000000', '$300.00'],
    ['SINGLE FAMILY RES', 'School', '$150,000.00', '$10,000.00'], ['SINGLE FAMILY RES', 'Non-School', '$150,000.00', '$10,000.00'],
    ['Total', 'School', '$150,000.00', '$10,000.00'], ['Total', 'Non-School', '$150,000.00', '$10,000.00'],
  ].map(tr).join('') + '</table>',
  tx: '<table class="account">' + tr(['2025', 'Tax Charge', '1/8/26', '$300.00', '$0.00']) + '</table>',
}[action] + '</body></html>'

// The host gives cheerio to the download. This stand-in reads the flat synthetic pages above.
const text = html => html.replace(/<[^>]*>/g, '')
const inside = (html, tag) => html.match(new RegExp('<' + tag + '\\b[^>]*>(.*?)</' + tag + '>', 's'))?.[1] ?? ''
const load = html => {
  const node = part => ({ attr: () => part.match(/href='([^']*)'/)?.[1], text: () => text(part), find: tag => node(inside(part, tag)), children: () => node(inside(part, 'span')) })
  const $ = target => {
    const found = { input: /<input name="guest" value="true">/g, a: /<a href='account\.jsp\?account=.*?<\/a>/gs, '.': /<div class="d-table-row">.*?<\/div>/gs }[/^(?:input|a|\.)/.exec(target)?.[0]]
    if (!found || target.startsWith('<')) return node(target)
    const parts = html.match(found) ?? []
    return { length: parts.length, toArray: () => parts }
  }
  $.root = () => node(html)
  return $
}

// Download the parcel, and give the saved pages to the transform.
async function download(page) {
  const saved = {}
  const reply = (url, body, status = 200, headers = {}) => ({ url, status, headers, text: () => body })
  const http = {
    get: async url => {
      const { pathname, searchParams } = new URL(url)
      if (pathname.endsWith('login.jsp')) return reply(url, '<input name="guest" value="true">')
      if (pathname.endsWith('searchResults.jsp')) return reply(url, page)
      return reply(url, view(searchParams.get('account'), searchParams.get('action') ?? 'summary'))
    },
    request: async ({ url }) => reply(url, '', 302, { location: 'searchResults.jsp?searchId=1' }),
  }
  await fetch({ input: { parcel_id: ID }, tools: { cheerio: { load }, http, capture: { save: async (name, r) => {
    const { origin, pathname, searchParams } = new URL(r.url)
    saved[name] = { request: { method: 'GET', url: origin + pathname, multiValueQueryString: Object.fromEntries([...searchParams].map(([k, v]) => [k, [v]])) }, body: r.text() }
  } } } })
  return saved
}
const transform = captures => runCli('CO/Adams/transforms/tax_www', 'Tax', captures)

test('Adams tax: the bill of the real property is read when the parcel has other accounts', async () => {
  for (const accounts of [[REAL], [REAL, 'P0000002'], ['P0000002', 'P0000003', REAL], ['M0000002', REAL], ['E0000002', REAL, 'W0000002']]) {
    const captures = await download(search(accounts))
    assert.deepEqual(captures.summary.request.multiValueQueryString.account, [REAL])
    const { files } = transform(captures)
    assert.deepEqual([files.property.parcel_identifier, files.normalized_address.street_name, files.tax.yearly_tax_amount], [ID, 'SAMPLE', 300], accounts.join())
  }
})

test('Adams tax: a parcel without exactly one real property, or an incomplete list, is refused', async () => {
  const good = await download(search([REAL]))
  for (const page of [
    search([], 'No accounts found'), search(['P0000002']), search([REAL, 'R0000002']), search([REAL, 'R0000002', 'P0000002']),
    search([REAL, 'R0000002A']), search([REAL, 'r0000002']), search([REAL, 'X0000002']), search([REAL, 'P0000002&x=R0000002']),
    search([REAL, ['P0000002', '0171900000002']]), search([[REAL, '0171900000002'], 'P0000002']),
    search([REAL, 'P0000002'], '12 items found, displaying all items.'), search([REAL, 'P0000002'], '12 items found, displaying 1 to 2.'), search([REAL, 'P0000002'], '2 items found, displaying 1 to 2.'),
    search([REAL, 'P0000002'], count(1)), search([REAL], '2 items found, displaying all items.'), search([REAL, 'P0000002'], ''),
  ]) {
    await assert.rejects(download(page), /Missing or ambiguous tax parcel/, page.slice(0, 80))
    assert.throws(() => transform({ ...good, search: { ...good.search, body: page } }), /Ambiguous parcel search result/, page.slice(0, 80))
  }
})
