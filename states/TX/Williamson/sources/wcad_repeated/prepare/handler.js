// Williamson County, TX: the accounts that the certified roll repeats, from the same open data tables as
// sources/wcad (Socrata, data.wcad.org), asked for by their quick reference ids:
//   certified - "Property - Certified" (ai3c-c9pf): the certified appraisal roll.
//   parcels   - "Parcels" (an3x-cnmw): site address and boundary.
// Owner and postal (mailing) columns are never requested.
const SITE = 'https://data.wcad.org/resource/'
const CERTIFIED = 'quickrefid,propertyid,tax_year,propertytypekey,propertystatuscode,situsaddress,streetnumber,' +
  'city,state,zip,legaldescription,propertylegaltype,legallocationdesc,subblock,sublot,totalpropmktvalue,' +
  'totallandmktvalue,totalimpmktvalue,totalassessedvalue,totalagusevalue,datadate'
const PARCELS = 'parcelid,propertyid,siteaddress,usecd,usedscrp,cnvyname,nghbrhdcd,assessedacres,geometry'
const BATCH = 100
const LIMIT = '50000'
// The host's robots.txt asks for one second between requests.
const pause = () => new Promise((resolve) => setTimeout(resolve, 1100))
const among = (key, ids) => `${key} in (${ids.map((id) => `'${id}'`).join(',')})`

export async function fetch({ params, tools }) {
  // Optional: params.verification_ids limits a supervised run to a few accounts.
  const { verification_ids: only, ...rest } = params ?? {}
  if (Object.keys(rest).length) throw Error('Unknown params: ' + Object.keys(rest).join(', '))
  let asked = false
  async function query(table, multiValueQueryString) {
    if (asked) await pause()
    asked = true
    const response = await tools.http.request({ method: 'GET', url: SITE + table + '.json', multiValueQueryString })
    if (response.status !== 200) throw Error(`${table}: HTTP ${response.status}`)
    const rows = response.json()
    if (!Array.isArray(rows)) throw Error(`${table}: the answer is not a list of rows`)
    return { response, rows }
  }

  const { rows: repeated } = await query('ai3c-c9pf', {
    $select: ['quickrefid,count(*) as n'], $where: [only ? among('quickrefid', only) : "quickrefid like 'R______'"],
    $group: ['quickrefid'], $having: ['count(*) > 1'], $order: ['quickrefid'], $limit: [LIMIT],
  })
  const accounts = repeated.filter((row) => /^R\d{6}$/.test(row.quickrefid))
  if (!accounts.length) throw Error('The roll repeats no account')
  for (let at = 0; at < accounts.length; at += BATCH) {
    const batch = accounts.slice(at, at + BATCH), ids = batch.map((row) => row.quickrefid)
    const page = String(at / BATCH + 1).padStart(4, '0')
    const certified = await query('ai3c-c9pf', {
      $select: [CERTIFIED], $where: [among('quickrefid', ids)], $order: ['quickrefid,:id'], $limit: [LIMIT],
    })
    if (certified.rows.length !== batch.reduce((sum, row) => sum + Number(row.n), 0))
      throw Error('The certified roll changed while it was read')
    await tools.capture.save('certified-' + page, certified.response)
    const parcels = await query('an3x-cnmw', {
      $select: [PARCELS], $where: [among('parcelid', ids)], $order: ['parcelid,:id'], $limit: [LIMIT],
    })
    await tools.capture.save('parcels-' + page, parcels.response)
  }
}
