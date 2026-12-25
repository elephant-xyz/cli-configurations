// One record per building permit in the state's housing table, offline.
const elsewhere = 'CORONA' // The city's own permits are the source corstat.

// The tracking ID is a permit number, a planning case, a tract, a word such as "SFR", a number that became a date, or a list such as "PEN20-0001/BFT21-0002".
const other = /^(?:\d{1,6}(?:-\d)?|\d{4}-\d\d(?:-\d\d)?|(?:TR|TT|TM|TRACT|PLN|PEN|PP|PA|PR|MAJ|MDA|DR|DRP|DRA|MCN|P|D)-?\d.*)$/
function permitNumber(id) {
  const found = String(id ?? '').toUpperCase().split(/[/,\n]| AND /).map((part) => part.trim().replace(/^(?:BUIL\w+ )?PERMIT (?:NO\. )?/, ''))
    .filter((part) => /^(?=.*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(part) && !other.test(part))
  return found.length === 1 ? found[0] : null
}

export async function assemble({ sources, tools, emit }) {
  if (sources.hcd?.length !== 1) throw Error('Expected one download of the state housing table')
  const permits = new Map()
  const cities = new Map()
  let rows = 0, total
  for (const from of sources.hcd[0].captures) {
    const { result } = JSON.parse(tools.readText(from))
    total = result.total
    rows += result.records.length
    for (const row of result.records) {
      const number = permitNumber(row.JURS_TRACKING_ID)
      if (!number) continue
      const city = row.JURIS_NAME
      // Some years leave out the hyphens.
      const key = city + ' ' + number.replaceAll('-', '')
      cities.set(number, (cities.get(number) ?? new Set()).add(city))
      if (!permits.has(key)) permits.set(key, { number, pages: new Map() })
      const { pages } = permits.get(key)
      if (!pages.has(from)) pages.set(from, [])
      pages.get(from).push(row)
    }
  }
  if (rows !== total) throw Error('Incomplete state housing table')
  const stats = { records: 0, not_issued: 0, used_by_two_cities: 0 }
  for (const { number, pages } of permits.values()) {
    const all = [...pages.values()].flat()
    if (all[0].JURIS_NAME === elsewhere) continue
    if (!all.some((row) => row.BP_ISSUE_DT1)) {
      stats.not_issued++
      continue
    }
    if (cities.get(number).size > 1) {
      stats.used_by_two_cities++
      continue
    }
    stats.records++
    await emit({
      record_key: number,
      captures: [...pages].map(([from, json], i) => ({ name: 'permit-' + (i + 1), type: 'json', json, provenance: { from, rows: json.map((row) => row._id) } })),
    })
  }
  if (!stats.records) throw Error('No permits in the state housing table')
  console.log(JSON.stringify(stats))
}
