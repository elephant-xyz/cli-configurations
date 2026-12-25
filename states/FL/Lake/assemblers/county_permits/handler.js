const header = 'PERMIT_NBR,TYPE,STATUS,APPL_DATE,ISSD_DATE,FINL_DATE,MASTER_NBR,MASTER_SUB,JOB_DESC,FCC_CODE,FCC_DESC,' +
  'LIVING_SQFT,NONLIV_SQFT,TOTAL_SQFT,APPL_TYPE,APPL_NAME,OWN_NAME,OWN_ADDR,OWN_ADDR_CITY,OWN_ADDR_STATE,OWN_ADDR_ZIP,' +
  'CERT_NBR,STATE_NBR,NAME,DBA,MAIL_ADDR,MAIL_ADDR_CITY,MAIL_ADDR_STATE,MAIL_ADDR_ZIP,PHONE,FAX,ADDR,FOLIO_NBR,ALT_KEY,' +
  'LOT,BLOCK,SUBDIV_NBR,SUBDIV_NAME,RANGE,TWNSHIP,SECTION,JOB_VALUE,FEES_PAID,TOTAL_PAID'
const columns = header.split(',')
// The other columns name persons with their addresses and phone numbers, or are of no use to a permit record.
const kept = ['PERMIT_NBR', 'TYPE', 'STATUS', 'APPL_DATE', 'ISSD_DATE', 'FINL_DATE', 'APPL_TYPE', 'ADDR', 'FOLIO_NBR', 'ALT_KEY', 'SECTION']

// Only a text with a comma is in quotes. A quote inside it is written \", but a backslash of its own stays single.
const text = String.raw`("(?:[^"\\]|\\"|\\(?!")|\\(?=",))*"|[^,]*)`
const date = String.raw`((?:\d\d?/\d\d?/\d{4} \d\d?:\d\d:\d\d [AP]M)?)`
const number = String.raw`([\d.-]*)`
const row = RegExp('^' + columns.map(name => /_DATE$/.test(name) ? date
  : /_SQFT$|_VALUE$|_PAID$/.test(name) ? number : text).join(',') + '$')

export function parse(line) {
  const cells = row.exec(line)?.slice(1)
  return cells && Object.fromEntries(columns.map((name, i) =>
    [name, cells[i].startsWith('"') ? cells[i].slice(1, -1).replace(/\\"/g, '"') : cells[i]]))
}

export async function assemble({ sources, params, tools, emit }) {
  const [file, ...others] = sources.county_permits ?? []
  if (!file?.captures.length || others.length || Object.keys(params ?? {}).length)
    throw Error('Expected one export of the Lake County permits')
  let left_out = 0
  for (const capture of file.captures) {
    const year = /^permits-(\d{4})$/.exec(capture.name)?.[1]
    if (!year) throw Error('Unexpected capture ' + capture.name)
    let first = true
    for (const { text, line } of tools.openLines(capture, { encoding: 'latin1' })) {
      if (first) {
        if (text !== header) throw Error('The columns of the permit file changed')
        first = false
        continue
      }
      const permit = parse(text)
      if (!/^\d+$/.test(permit?.PERMIT_NBR) || !permit.APPL_DATE)
        throw Error('Unreadable permit in ' + capture.name + ' line ' + line)
      // The next file has the permits of January 1 too. The first file has all years up to its own.
      if (permit.APPL_DATE.split(/[/ ]/)[2] > year) continue
      if (/\bSAMPLE\b|^\W*(?:(?:PERMIT|THIS|IS|JUST|A|ANOTHER)\W+)*(?:TEST(?:ING)?|DUMMY)\b|OF ANY STRUCTURE +TEST|\(TEST/i.test(permit.JOB_DESC) ||
          permit.FCC_DESC === 'NON-PERMIT') {
        left_out++
        continue
      }
      await emit({
        record_key: permit.PERMIT_NBR,
        captures: [{
          name: 'permit', type: 'json',
          json: {
            ...Object.fromEntries(kept.map(name => [name, permit[name]])),
            // Some plan reviews have the type of the house or pool in the plan.
            MASTER_PLAN: permit.FCC_DESC === 'MASTER PLAN REVIEW' || /^\W*(?:POOL )?MASTER PLAN\b/i.test(permit.JOB_DESC),
            // Any other name may be a private person: null if there is one, empty if the county has none.
            DBA: !permit.DBA.trim() ? '' : /\b(?:LLC|PLLC|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LP|LLP)\.?$/.test(permit.DBA.trim()) ? permit.DBA : null,
          },
          provenance: { from: capture, line },
        }],
      })
    }
    if (first) throw Error('Empty permit file ' + capture.name)
  }
  console.log(JSON.stringify({ left_out_tests: left_out }))
}
