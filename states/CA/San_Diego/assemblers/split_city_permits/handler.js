// One record per construction permit of the City of San Diego, offline.
// Only these columns are kept: the file also names permit holders.
const columns = ['APPROVAL_ID', 'APPROVAL_TYPE', 'APPROVAL_STATUS', 'APPROVAL_CREATE_DATE', 'APPROVAL_ISSUE_DATE',
  'APPROVAL_CLOSE_DATE', 'GIS_ADDRESS', 'GIS_APN', 'JOB_BC_CODE_DESCRIPTION']
// The file also lists traffic control, street work, agreements, maps and changes to earlier permits.
const construction = /\b(?:electrical|elec|plumbing|mechanical|building permit|combination permit|photovoltaic|sign (?:permit|pmt)|fire (?:permit|pmt)|demolition|grading|no-plan)\b/i

// Quoted cells can hold line feeds, so a row can take several lines.
function* rows(lines) {
  let start, text = ''
  for (const { line, text: next } of lines) {
    text = start ? text + '\n' + next : next
    start ??= line
    if ((text.split('"').length - 1) % 2) continue
    const cells = []
    let more
    for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/gy)) {
      cells.push(quoted?.replaceAll('""', '"') ?? plain)
      more = end
      if (!end) break
    }
    if (more !== '') throw Error('Broken row in the San Diego permits at line ' + start)
    yield { line: start, cells }
    start = undefined
  }
  if (start) throw Error('Broken last row in the San Diego permits')
}

export async function assemble({ sources, tools, emit }) {
  const from = sources.city?.[0]?.captures?.[0]
  if (sources.city?.length !== 1 || from?.name !== 'permits') throw Error('Expected one San Diego permit file')
  let header, wanted
  const permits = new Map()
  for (const { line, cells } of rows(tools.openLines(from))) {
    if (!header) {
      header = cells.map((name) => name.replace(/^\ufeff/, ''))
      wanted = columns.map((name) => header.indexOf(name))
      if (wanted.includes(-1)) throw Error('Missing column in the San Diego permits')
      continue
    }
    if (cells.length !== header.length) throw Error('Broken row in the San Diego permits at line ' + line)
    const row = wanted.map((i) => cells[i])
    if (!construction.test(row[1])) continue
    const id = row[0]
    if (!/^(?:PMT-)?\d+$/.test(id)) throw Error('Unexpected San Diego permit number at line ' + line)
    // A permit is listed again for a second job. Without one set of facts it is left out.
    const known = permits.get(id)
    const facts = JSON.stringify(row)
    if (known === undefined) permits.set(id, { line, facts })
    else if (known?.facts !== facts) permits.set(id, null)
  }
  // The city entered some permits of its former system again: 2346625 is also PMT-2346625.
  // Both entries must agree on the issue date, the house number and the parcel.
  const same = (entry) => entry && JSON.parse(entry.facts).filter((_, i) => [4, 6, 7].includes(i)).map((value) => value.trim().split(' ')[0]).join()
  for (const [id, permit] of permits) {
    const former = id.replace('PMT-', '')
    if (former === id || !permits.has(former)) continue
    if (!permit || same(permit) !== same(permits.get(former))) permits.set(id, null)
    permits.delete(former)
  }
  const stats = { records: 0, ambiguous: 0 }
  for (const [id, permit] of permits) {
    if (!permit) {
      stats.ambiguous++
      continue
    }
    stats.records++
    const row = JSON.parse(permit.facts)
    await emit({
      record_key: id,
      captures: [{
        name: 'permit', type: 'json', json: Object.fromEntries(columns.map((name, i) => [name, row[i]])),
        provenance: { from, row: permit.line },
      }],
    })
  }
  if (!stats.records) throw Error('No San Diego permits')
  console.log(JSON.stringify(stats))
}
