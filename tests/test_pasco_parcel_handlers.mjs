import test from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from './run_cli.mjs'

const ID = '01-23-45-0010-00000-0050'
const DEED = ['1/2/2000', 'Warranty Deed', '$5,000']
const card = ({ situs, sales = [DEED] }) => `<span id="lblParcelID">${ID}</span><span id="lblPhysicalAddress">${situs}</span>
<span id="lblLegalDescription">SAMPLE ESTATES PB 1 PG 2 LOT 5</span><table id="tblSaleLines"><tbody>${sales.map(([date, type, price, i = date.length, page = i]) =>
    `<tr><th>${date}</th><td><a href="https://app.pascoclerk.com/public-pa-results-or-image-view.asp?instrument=20000000${i + 10}">1 / ${page}</a></td><td>${type}</td><td></td><td>V</td><td>${price}</td></tr>`).join('')}</tbody></table>`
const history = `<span id="ContentPlaceHolder1_lblParcelID">${ID}</span><table id="tblHistory"><caption>Property Value History for Parcel ${ID}</caption></table>`
const request = path => ({ method: 'GET', url: 'https://search.pascopa.com/' + path, multiValueQueryString: { parcel: [ID] } })
const run = (transform, group, fields) => runCli('FL/Pasco/transforms/' + transform, group, {
  parcel: { request: request('parcel.aspx'), body: card(fields) },
  ...(transform === 'tax' ? { history: { request: request('assessment-history.aspx'), body: history } } : {}),
})

test('Pasco: a unit without a comma before the city is a unit', () => {
  for (const [transform, group] of [['county', 'County'], ['sales_history', 'Sales History']])
    for (const [situs, unit, city] of [
      ['100 SAMPLE ROAD, UNIT 2505 DADE CITY, FL 33525', '2505', 'DADE CITY'], ['100 SAMPLE ROAD, UNIT 5A ST LEO, FL 33525', '5A', 'ST LEO'],
      ['100 SAMPLE ROAD, UNIT 5, DADE CITY, FL 33525', '5', 'DADE CITY'], ['100 SAMPLE ROAD, DADE CITY, FL 33525', null, 'DADE CITY'],
    ]) {
      const { files, reason } = run(transform, group, { situs })
      const address = files?.normalized_address
      assert.deepEqual([address?.street_number, address?.street_name, address?.unit_identifier, address?.city_name], ['100', 'SAMPLE', unit, city], situs + ' ' + reason)
    }
  // The tax card is read after the address, so a missing history shows that the address was accepted.
  assert.equal(run('tax', 'Tax', { situs: '100 SAMPLE ROAD, UNIT 2505 DADE CITY, FL 33525' }).reason, 'MISSING_ASSESSMENT_ROWS')
  for (const situs of ['100 SAMPLE ROAD, UNIT DADE CITY, FL 33525', '100 SAMPLE ROAD, UNIT 5 BUILDING A DADE CITY, FL 33525', '100 SAMPLE ROAD, UNIT 5 BLD A DADE CITY, FL 33525', '100 SAMPLE ROAD, UNIT 5 TOWER A DADE CITY, FL 33525', '100 SAMPLE ROAD, UNIT 5 B DADE CITY, FL 33525', 'No Physical Address'])
    for (const [transform, group] of [['county', 'County'], ['sales_history', 'Sales History'], ['tax', 'Tax']])
      assert.equal(run(transform, group, { situs }).reason, 'INVALID_SITUS', situs)
})

test('Pasco sales: an old row without an instrument type is no deed', () => {
  const sales = rows => run('sales_history', 'Sales History', { situs: '100 SAMPLE ROAD, DADE CITY, FL 33525', sales: rows })
  const { files } = sales([['1/1975', '', '$9,000'], DEED])
  assert.deepEqual(Object.keys(files).filter(name => /^sales_history_\d+$/.test(name)), ['sales_history_1'])
  assert.deepEqual(files.sales_history_1, { ownership_transfer_date: '2000-01-02', purchase_price_amount: 5000 })
  assert.equal(sales([['1/1975', '', '$9,000']]).reason, 'NO_QUALIFYING_SALE')
  assert.equal(sales([['1/2000', '', '$9,000', 1], ['1/2000', 'Warranty Deed', '$5,000', 1]]).reason, 'CONFLICTING_SALE_REFERENCES')
  // Different instruments, same book and page.
  assert.equal(sales([['1/2000', 'Warranty Deed', '$5,000', 2, 6], ['1/2000', 'Warranty Deed', '$5,000', 2, 7], ['1/2000', '', '$9,000', 1, 7]]).reason, 'CONFLICTING_SALE_REFERENCES')
  assert.equal(sales([['1/2000', '', '$9,000', 1, 7], ['1/2000', 'Warranty Deed', '$5,000', 2, 7]]).reason, 'CONFLICTING_SALE_REFERENCES')
})
