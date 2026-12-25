import test from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from './run_cli.mjs'

const APN = '101010010'
const GROUPS = { property: 'County', sales: 'Sales History', taxes: 'Tax' }
const run = (transform, situs, date = '01/15/2024', price = '$250,000') => runCli('AZ/Pinal/transforms/' + transform, GROUPS[transform], {
  'parcel-detail': {
    request: { method: 'GET', url: 'https://app1.pinal.gov/Search/Parcel-Details.aspx', multiValueQueryString: { parcel_ID: [APN] } },
    body: `<form id="form1" action="./Parcel-Details.aspx?parcel_ID=${APN}"><span id="lblParcelNum">101-01-0010</span>
      <span id="lblPropAddress">${situs}</span><select id="ddlTaxYear"><option selected value="2026">2026</option></select>
      <span id="lblSTR">10/06S/06E</span><span id="lblLot">5</span><div id="valInfo"><span id="lblFCV">$240,000</span></div>
      <div class="row"><span id="lblRecDate">${date}</span><span id="lblSaleAmt">${price}</span></div></form>`,
  },
})

for (const transform of Object.keys(GROUPS)) {
  test('Pinal ' + transform + ': streets without a type or with a type word in their name', () => {
    for (const [situs, name, type, city] of [
      ['100 E AVENIDA SAMPLE  CASA GRANDE, AZ 85122', 'AVENIDA SAMPLE', null, 'CASA GRANDE'],
      ['100 N SAMPLE OAK TRCE QUEEN CREEK, AZ 85144', 'SAMPLE OAK', 'Trce', 'QUEEN CREEK'],
      ['100 N SAMPLE COVE SAN TAN VALLEY, AZ 85144', 'SAMPLE', 'Cv', 'SAN TAN VALLEY'],
      ['100 N SAMPLE RUN RD QUEEN CREEK, AZ 85144', 'SAMPLE RUN', 'Rd', 'QUEEN CREEK'],
      ['100 N SAMPLE RUN TRCE QUEEN CREEK, AZ 85144', 'SAMPLE RUN', 'Trce', 'QUEEN CREEK'],
      ['100 N SAMPLE COVE OAK DR ELOY, AZ 85131', 'SAMPLE COVE OAK', 'Dr', 'ELOY'],
      ['100 N SAMPLE OAK  AVE MARICOPA, AZ 85138', 'SAMPLE OAK', 'Ave', 'MARICOPA'],
      ['100 N SAMPLE TRAIL VIEW RD, ELOY, AZ 85131', 'SAMPLE TRAIL VIEW', 'Rd', 'ELOY'],
      ['100 EAST AVENIDA SAMPLE  CASA GRANDE, AZ 85122', 'AVENIDA SAMPLE', null, 'CASA GRANDE'],
      ['100 N OLD HWY 84 RD ELOY, AZ 85131', 'OLD HWY 84', 'Rd', 'ELOY'],
      ['100 W CAMINO SAMPLE  ORACLE, AZ 85623', 'CAMINO SAMPLE', null, 'ORACLE'],
      ['100 S SAMPLE TRAIL DR SADDLEBROOKE, AZ 85739', 'SAMPLE TRAIL', 'Dr', 'SADDLEBROOKE'],
      ['100 S SAMPLE TERRACE DR SADDLEBROOKE, AZ 85739', 'SAMPLE TERRACE', 'Dr', 'SADDLEBROOKE'],
      ['100 N SAMPLE PARKWAY AVE FLORENCE, AZ 85132', 'SAMPLE PARKWAY', 'Ave', 'FLORENCE'],
      ['100 S AVENUE B  SAN MANUEL, AZ 85631', 'AVENUE B', null, 'SAN MANUEL'],
      ['100 E AVENUE I  SAN MANUEL, AZ 85631', 'AVENUE I', null, 'SAN MANUEL'],
      ['100 N HIGHWAY 77  MAMMOTH, AZ 85618', 'HIGHWAY 77', null, 'MAMMOTH'],
      ['100 S OLD HIGHWAY 77  MAMMOTH, AZ 85618', 'OLD HIGHWAY 77', null, 'MAMMOTH'],
      ["100 N SAMPLE'S OAK RD FLORENCE, AZ 85132", "SAMPLE'S OAK", 'Rd', 'FLORENCE'],
    ]) {
      const { files } = run(transform, situs)
      const address = files?.normalized_address
      assert.deepEqual([address?.street_name, address?.street_suffix_type, address?.city_name], [name, type, city], situs)
    }
    for (const situs of ['100 E AVENIDA SAMPLE CASA GRANDE, AZ 85122', '100 E SAMPLE  XING MARICOPA, AZ 85138', '100 E SAMPLE UNIT B  CASA GRANDE, AZ 85122',
      '100 E SAMPLE 5  CASA GRANDE, AZ 85122', '100 N SAMPLE RD OAK LN ELOY, AZ 85131', '100 N SAMPLE RD AND OAK LN ELOY, AZ 85131',
      '100 N SAMPLE COVE AND OAK TRCE ELOY, AZ 85131', '100 N SAMPLE CV AND OAK TRCE ELOY, AZ 85131', '100 N NOT GIVEN  ELOY, AZ 85131', '100 N NO ADDRESS  ELOY, AZ 85131', '100 E SAMPLE SPC B  ELOY, AZ 85131', '100 E SAMPLE B  ELOY, AZ 85131', '100 N SAMPLE CV  ELOY, AZ 85131', '100 N SAMPLE XING  ELOY, AZ 85131', '100 N SAMPLE CV AT OAK TRCE ELOY, AZ 85131', '100 E SAMPLE COVE OAK  ELOY, AZ 85131', '100 S AVENUE E  SAN MANUEL, AZ 85631', '100 S AVENUE B SAN MANUEL, AZ 85631',
      '100 N HIGHWAY  MAMMOTH, AZ 85618', '100 N HIGHWAY 77 5  MAMMOTH, AZ 85618', '100 N HIGHWAY 77 MAMMOTH, AZ 85618', '100 N SAMPLE HIGHWAY 77  MAMMOTH, AZ 85618', "100 N SAMPLE'S RD FLORENCE, AZ 85132", "100 N SAMPLE'S OAK RD SPC B FLORENCE, AZ 85132",
      '100 E SAMPLE COVE OAK ELOY, AZ 85131'])
      assert.equal(run(transform, situs).reason, 'INVALID_SITUS_ADDRESS', situs)
  })
}

test('Pinal sales: a transfer without a price keeps its recording date', () => {
  const sale = (date, price) => {
    const { files, reason } = run('sales', '100 N SAMPLE OAK RD, CASA GRANDE, AZ 85122', date, price)
    return files?.sales_history ?? reason
  }
  const { source_http_request, request_identifier, ...priceless } = sale('01/15/2024', 'Not Given')
  assert.deepEqual(priceless, { ownership_transfer_date: '2024-01-15' })
  assert.equal(sale('01/15/2024', '$250,000').ownership_transfer_date, null)
  assert.equal(sale('01/15/2024', '$250,000').purchase_price_amount, 250000)
  assert.equal(sale('Not Given', '$250,000'), 'INCOMPLETE_SALE_RECORD')
  assert.equal(sale('01/15/2024', '$0'), 'NO_QUALIFYING_SALE')
})
