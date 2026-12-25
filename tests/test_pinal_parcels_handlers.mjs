import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const REPO = resolve(import.meta.dirname, '..')
const APN = '101010010'

function makeAssessorHtml(impRowsHtml, { saleDate = '01/15/2024', saleAmt = '$250,000.00' } = {}) {
  return `<!DOCTYPE html>
<html>
<body>
<form id="form1" action="./Parcel-Details.aspx?parcel_ID=${APN}">
  <input id="hfCopy" value="https://app1.pinal.gov/Search/Parcel-Details.aspx?parcel_ID=${APN}" />
  <span id="lblParcelNum">101-01-0010</span>
  <span id="lblPropAddress">100 N SAMPLE OAK RD, CASA GRANDE, AZ 85122</span>
  <a id="hlAddressLocation" href="https://www.google.com/maps?q=100%20N%20SAMPLE%20OAK%20RD%2C%20CASA%20GRANDE%2C%20AZ%2085122">Map</a>
  <select id="ddlTaxYear"><option selected value="2026">2026</option></select>
  <table id="gvImps">
    <tr><th>IMP</th><th>ITEM</th><th>CONST YEAR</th><th>GRND FLR PERIM</th><th>STORIES</th><th>TOTAL SQ. FT.</th></tr>
    ${impRowsHtml}
  </table>
  <span id="lblPropDesc">LOT 1 SAMPLE ESTATES</span>
  <span id="lblSubdivision">SAMPLE ESTATES</span>
  <span id="lblSTR">10/06S/06E</span>
  <span id="lblBlock">1</span>
  <span id="lblLot">5</span>
  <span id="lblParcelSize">0.20</span>
  <span id="lblSizeIndicator">Acres</span>
  <span id="lblOwner1">SAMPLE PROPERTIES LLC</span>
  <div id="valInfo">
    <span id="lblFCV">$240,000</span>
    <span id="lblAssessedLPV">$21,000</span>
  </div>
  <a id="hlTaxAreaCode" href="https://app1.pinal.gov/Search/TaxArea.aspx?taxyear=2026">0401</a>
  <a id="hlTaxInfo" href="https://treasurer.pinal.gov/ParcelInquiry?parcelnumber=${APN}">Tax Info</a>
  <div class="row">
    <span id="lblRecDate">${saleDate}</span>
    <span id="lblSaleAmt">${saleAmt}</span>
  </div>
</form>
</body>
</html>`
}

function runPinalTransform(transformName, dataGroup, html) {
  const dir = mkdtempSync(join(tmpdir(), 'pinal-test-'))
  try {
    const handlerPath = join(REPO, 'states/AZ/Pinal/transforms', transformName, 'handler.js')
    const handlerZip = join(dir, 'handler.zip')
    const inputZip = join(dir, 'input.zip')
    const outputZip = join(dir, 'output.zip')

    const pyScript = `
import json, sys, zipfile
h_zip, h_src, in_zip, apn = sys.argv[1:5]
wrapper = """import { handler as realHandler } from './real_handler.js';
export async function handler(ctx) {
  return realHandler({
    ...ctx,
    reject: ctx.reject ?? ((r) => { throw Error('OUTCOME:reject:' + r); }),
    skip: ctx.skip ?? ((r) => { throw Error('OUTCOME:skip:' + r); }),
    block: ctx.block ?? ((r) => { throw Error('OUTCOME:block:' + r); }),
  });
}
"""
with zipfile.ZipFile(h_zip, 'w') as z:
    z.write(h_src, 'real_handler.js')
    z.writestr('handler.js', wrapper)
html = sys.stdin.read()
captures = {
    'request_identifier': apn,
    'captures': [{
        'name': 'parcel-detail',
        'path': 'captures/parcel-detail.html',
        'request': {
            'method': 'GET',
            'url': 'https://app1.pinal.gov/Search/Parcel-Details.aspx',
            'multiValueQueryString': {'parcel_ID': [apn]},
        },
    }],
}
with zipfile.ZipFile(in_zip, 'w') as z:
    z.writestr('address.json', '{}')
    z.writestr('parcel.json', json.dumps({'parcel_identifier': apn}))
    z.writestr('captures.json', json.dumps(captures))
    z.writestr('captures/parcel-detail.html', html)
`
    execFileSync('python3', ['-c', pyScript, handlerZip, handlerPath, inputZip, APN], {
      input: html,
      encoding: 'utf8',
    })

    const { status, stdout = '', stderr = '' } = spawnSync(
      'elephant-cli',
      [
        'transform',
        '--offline',
        '--json',
        '--embed-captures',
        '--data-group',
        dataGroup,
        '--input-zip',
        inputZip,
        '--transform-zip',
        handlerZip,
        '--output-zip',
        outputZip,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const exitCode = status ?? 1

    let entities = {}
    if (exitCode === 0) {
      const readPy = `
import json, sys, zipfile
out = {}
with zipfile.ZipFile(sys.argv[1]) as z:
    for n in z.namelist():
        if n.endswith('.json'):
            out[n] = json.loads(z.read(n).decode('utf-8'))
print(json.dumps(out))
`
      entities = JSON.parse(execFileSync('python3', ['-c', readPy, outputZip], { encoding: 'utf8' }))
    }
    let outcome = null
    const match = /OUTCOME:(reject|skip|block):([A-Z0-9_]+)/.exec(stderr + '\n' + stdout)
    if (match) outcome = { kind: match[1], reason: match[2] }
    return { exitCode, stdout, stderr, entities, outcome }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('Pinal property transform accepts assessor zero-placeholder gvImps row as LandParcel', () => {
  const html = makeAssessorHtml(
    '<tr><td>0</td><td></td><td>0</td><td>0</td><td>0</td><td>0</td></tr>',
  )
  const res = runPinalTransform('property', 'County', html)
  assert.equal(res.exitCode, 0, `expected success, got exit=${res.exitCode} stderr=${res.stderr}`)
  assert.equal(res.entities['data/property.json'].property_type, 'LandParcel')
  assert.equal(res.entities['data/property.json'].parcel_identifier, APN)
})

test('Pinal taxes and sales transforms accept shared IMP mobile-home/yard rows and IMP=0 mobile rows', () => {
  const html = makeAssessorHtml([
    '<tr><td>0</td><td>Mobile Home Yard Improvements</td><td>1995</td><td>0</td><td>0</td><td>-1</td></tr>',
    '<tr><td>1</td><td>Mobile Home</td><td>1995</td><td>0</td><td>1</td><td>1</td></tr>',
    '<tr><td>1</td><td>Mobile Home Yard Improvements</td><td>2005</td><td>1</td><td>1</td><td>-1</td></tr>',
  ].join(''))

  const taxRes = runPinalTransform('taxes', 'Tax', html)
  assert.equal(taxRes.exitCode, 0, `taxes failed: ${taxRes.stderr}`)
  assert.equal(taxRes.entities['data/tax.json'].tax_year, 2026)
  assert.equal(taxRes.entities['data/tax.json'].property_market_value_amount, 240000)

  const salesRes = runPinalTransform('sales', 'Sales History', html)
  assert.equal(salesRes.exitCode, 0, `sales failed: ${salesRes.stderr}`)
  assert.equal(salesRes.entities['data/sales_history.json'].purchase_price_amount, 250000)
})

test('Pinal property transform identifies a unique residential building alongside distinct yard IMP', () => {
  const html = makeAssessorHtml([
    '<tr><td>1</td><td>Single Family Residential</td><td>1998</td><td>140</td><td>1</td><td>1850</td></tr>',
    '<tr><td>2</td><td>Mobile Home Yard Improvements</td><td>2000</td><td>0</td><td>0</td><td>-1</td></tr>',
  ].join(''))
  const res = runPinalTransform('property', 'County', html)
  assert.equal(res.exitCode, 0, res.stderr)
  assert.equal(res.entities['data/property.json'].property_type, 'Building')
  assert.equal(res.entities['data/property.json'].property_structure_built_year, 1998)
  assert.equal(res.entities['data/property.json'].property_usage_type, 'Residential')
  assert.equal(res.entities['data/structure.json'].number_of_stories, 1)
})

test('Pinal transforms reject conflicting/duplicated building IMP cards and IMP=0 building rows', () => {
  const badTables = [
    // Two residential rows with conflicting years on the same IMP
    '<tr><td>1</td><td>Single Family Residential</td><td>1986</td><td>140</td><td>1</td><td>1500</td></tr>' +
      '<tr><td>1</td><td>Single Family Residential</td><td>2001</td><td>140</td><td>1</td><td>1500</td></tr>',
    // Identical duplicated residential row on the same IMP
    '<tr><td>1</td><td>Single Family Residential</td><td>1998</td><td>140</td><td>1</td><td>1850</td></tr>' +
      '<tr><td>1</td><td>Single Family Residential</td><td>1998</td><td>140</td><td>1</td><td>1850</td></tr>',
    // Primary building sharing IMP with Mobile Home
    '<tr><td>1</td><td>Mobile Home</td><td>2014</td><td>0</td><td>1</td><td>1290</td></tr>' +
      '<tr><td>1</td><td>Single Family Residential</td><td>1986</td><td>146</td><td>1</td><td>1290</td></tr>',
    // IMP=0 and leading-zero IMP=00 primary building rows
    '<tr><td>0</td><td>Single Family Residential</td><td>0</td><td>0</td><td>0</td><td>0</td></tr>',
    '<tr><td>00</td><td>Single Family Residential</td><td>1998</td><td>140</td><td>1</td><td>1850</td></tr>',
    // Two Mobile Home rows sharing an IMP with conflicting years
    '<tr><td>1</td><td>Mobile Home</td><td>1973</td><td>0</td><td>1</td><td>1</td></tr>' +
      '<tr><td>1</td><td>Mobile Home</td><td>1980</td><td>0</td><td>1</td><td>1</td></tr>',
    // Two unrecognized non-building cards sharing an IMP
    '<tr><td>1</td><td>Storage Warehouse</td><td>1990</td><td>0</td><td>1</td><td>800</td></tr>' +
      '<tr><td>1</td><td>Storage Warehouse</td><td>2005</td><td>0</td><td>1</td><td>900</td></tr>',
  ]
  for (const rows of badTables) {
    for (const [tr, group] of [['property', 'County'], ['taxes', 'Tax'], ['sales', 'Sales History']]) {
      const res = runPinalTransform(tr, group, makeAssessorHtml(rows))
      assert.deepEqual(res.outcome, { kind: 'reject', reason: 'AMBIGUOUS_IMPROVEMENT_ROW' })
    }
  }
})

test('Pinal transforms still reject malformed gvImps rows and empty-situs parcels', () => {
  const badCols = runPinalTransform(
    'property',
    'County',
    makeAssessorHtml('<tr><td>1</td><td>Single Family Residential</td><td>2000</td></tr>'),
  )
  assert.deepEqual(badCols.outcome, { kind: 'reject', reason: 'AMBIGUOUS_IMPROVEMENT_ROW' })

  const badImp = runPinalTransform(
    'taxes',
    'Tax',
    makeAssessorHtml('<tr><td>Total</td><td>Single Family Residential</td><td>2000</td><td>0</td><td>1</td><td>1500</td></tr>'),
  )
  assert.deepEqual(badImp.outcome, { kind: 'reject', reason: 'AMBIGUOUS_IMPROVEMENT_ROW' })

  const emptyItem = runPinalTransform(
    'sales',
    'Sales History',
    makeAssessorHtml('<tr><td>1</td><td></td><td>2005</td><td>100</td><td>1</td><td>1200</td></tr>'),
  )
  assert.deepEqual(emptyItem.outcome, { kind: 'reject', reason: 'AMBIGUOUS_IMPROVEMENT_ROW' })

  const emptySitusHtml = makeAssessorHtml(
    '<tr><td>0</td><td></td><td>0</td><td>0</td><td>0</td><td>0</td></tr>',
  )
    .replace('100 N SAMPLE OAK RD, CASA GRANDE, AZ 85122', '')
    .replace(
      'https://www.google.com/maps?q=100%20N%20SAMPLE%20OAK%20RD%2C%20CASA%20GRANDE%2C%20AZ%2085122',
      'https://www.google.com/maps?q=%20%20%20%20,%20%200',
    )
  const emptySitus = runPinalTransform('property', 'County', emptySitusHtml)
  assert.deepEqual(emptySitus.outcome, { kind: 'reject', reason: 'CONFLICTING_PROPERTY_LOCATION' })
})

// The page the assessor serves for a parcel it has no record of, without its layout.
function makeEmptyAssessorHtml() {
  return `<html><body><h2>Assessor Parcel Search</h2>
<form id="form1" action="./Parcel-Details.aspx?parcel_ID=${APN}">
  <div>PARCEL DETAILS</div> Comparable properties Tax Information Parcel Map Viewer Tax Year Chart
  <a id="hlAddressLocation">Property Address Location</a> Share this parcel
  <input id="hfCopy" value="https://app1.pinal.gov/Search/Parcel-Details.aspx?parcel_ID=${APN}" />
  Print Details PROPERTY INFORMATION Parcel NUMBER <span id="lblParcelNum">Parcel Number</span>
  S/T/R <span id="lblSTR"></span> PROPERTY DESCRIPTION SUBDIVISION UNIT BLOCK LOT PHASE CABINET SLIDE
  OWNER INFORMATION PRIMARY OWNER <span id="lblOwner1"></span> NAME 2 IN C/O TAX BILL MAILING ADDRESS
  PROPERTY ADDRESS(LOCATION) <span id="lblPropAddress"></span> PARCEL ALERT LIST DATE OF RECORDING
  SALE AMOUNT DOCUMENT(S) VALUATION INFORMATION Previous year valuations are subject to change as
  prescribed in the Arizona Revised Statutes. All changes in value may not be reflected in this data.
  For updated/correct figures, please refer to the Treasurer's Office website. Tax Year:
  <select id="ddlTaxYear"><option selected value="2027">2027</option><option value="2026">2026</option></select>
  <span id="lblValInfoMessage">There is no Valuation Information available for the selected year.</span>
  IMPROVEMENTS Attached Personal Property EXEMPTIONS WIDOW WIDOWER SENIOR FREEZE NON-PROFIT
  DISCLAIMER The data presented on this website is deemed reliable but not guaranteed. This information
  should be used for informational use only and does not constitute a legal document for the description
  of these properties. The Pinal County Assessor's Office disclaims any responsibility or liability for
  any direct or indirect damages resulting from the use of this data.
</form></body></html>`
}

// Runs the assessor fetch in the CLI with a canned page instead of the network.
function runPinalFetch(html, apn = APN) {
  const dir = mkdtempSync(join(tmpdir(), 'pinal-test-'))
  try {
    const zip = join(dir, 'workflow.zip')
    const wrapper = `import { fetch as realFetch } from './real_handler.js'
export async function fetch({ input, tools }) {
  const page = { status: 200, text: () => ${JSON.stringify(html)} }
  let saved
  await realFetch({ input, tools: { cheerio: tools.cheerio, http: { get: async () => page },
    capture: { save: async (name, response) => { if (response === page) saved = name } } } })
  throw Error('OUTCOME:saved:' + saved)
}`
    execFileSync('python3', ['-c', `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    z.write(sys.argv[2], 'real_handler.js')
    z.writestr('handler.js', sys.stdin.read())
`, zip, join(REPO, 'states/AZ/Pinal/sources/assessor/prepare/handler.js')], { input: wrapper })
    const input = join(dir, 'input.json')
    writeFileSync(input, JSON.stringify({ parcel_id: apn }))
    const { stdout, stderr } = spawnSync('elephant-cli', ['prepare', 'fetch', '--json',
      '--prepare-zip', zip, '--input', input, '--output-zip', join(dir, 'out.zip')], { encoding: 'utf8' })
    return /OUTCOME:saved:[a-z-]+|Missing or mismatched Pinal parcel/.exec(stdout + stderr)?.[0] ?? stdout + stderr
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('Pinal fetch saves the page of a parcel the assessor has no record of', () => {
  assert.equal(runPinalFetch(makeAssessorHtml('')), 'OUTCOME:saved:parcel-detail')
  assert.equal(runPinalFetch(makeEmptyAssessorHtml()), 'OUTCOME:saved:parcel-detail')
})

test('Pinal fetch still fails on pages that do not prove a missing record', () => {
  const empty = makeEmptyAssessorHtml()
  const pages = {
    'owner printed': empty.replace('"lblOwner1">', '"lblOwner1">SAMPLE PROPERTIES LLC'),
    'address link': empty.replace('<a id="hlAddressLocation"', '$& href="https://www.google.com/maps?q=1"'),
    'years not loaded': empty.replace(/<option.*<\/option>/, '<option value="">Unable to load</option>'),
    'outage notice': empty.replace('</h2>', '$&<div>Try again later.</div>'),
    'error script': empty.replace('</form>', '<script>alert(1)</script>$&'),
    'share link of another parcel': empty.replace(`aspx?parcel_ID=${APN}" />`, 'aspx?parcel_ID=101010020" />'),
    'truncated': empty.slice(0, empty.indexOf('IMPROVEMENTS')),
    'error page': '<html><body>Service unavailable</body></html>',
  }
  for (const [name, page] of Object.entries(pages)) {
    assert.notEqual(page, empty, name)
    assert.equal(runPinalFetch(page), 'Missing or mismatched Pinal parcel', name)
  }
  assert.equal(runPinalFetch(empty, '101010020'), 'Missing or mismatched Pinal parcel')
})

test('Pinal transforms skip a parcel the assessor has no record of', () => {
  for (const [tr, group] of [['property', 'County'], ['taxes', 'Tax'], ['sales', 'Sales History']]) {
    const res = runPinalTransform(tr, group, makeEmptyAssessorHtml())
    assert.deepEqual(res.outcome, { kind: 'skip', reason: 'PARCEL_NOT_FOUND' })
  }
})
