// One record per building permit in the state's housing table, offline.
const elsewhere = 'CORONA' // The city's own permits are the source corstat.

// The tracking ID is a permit number, a planning case, a tract, a word such as "SFR", or a list such as "PEN20-0001/BFT21-0002".
const other = /^(?:\d{1,6}(?:-\d)?|\d{4}-\d\d|(?:TR|TT|TM|TRACT|PLN|PEN|PP|PA|PR|MAJ|MDA|DR|DRP|DRA|MCN|P|D)-?\d.*)$/
function permitNumber(id) {
  const found = String(id ?? '').toUpperCase().split(/[/,\n]| AND /).map((part) => part.trim())
    .filter((part) => /^(?=.*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(part) && !other.test(part))
  return found.length === 1 ? found[0] : null
}

export async function assemble({ sources, tools, emit }) {
  if (sources.hcd?.length !== 1) throw Error('Expected one download of the state housing table')
  const permits = new Map()
  let rows = 0, total
  for (const from of sources.hcd[0].captures) {
    const { result } = JSON.parse(tools.readText(from))
    total = result.total
    rows += result.records.length
    for (const row of result.records) {
      const number = permitNumber(row.JURS_TRACKING_ID)
      if (!number || row.JURIS_NAME === elsewhere) continue
      const pages = permits.get(number) ?? permits.set(number, new Map()).get(number)
      pages.set(from, [...(pages.get(from) ?? []), row])
    }
  }
  if (rows !== total) throw Error('Incomplete state housing table')
  const stats = { records: 0, not_issued: 0 }
  for (const [number, pages] of permits) {
    if (![...pages.values()].flat().some((row) => row.BP_ISSUE_DT1)) {
      stats.not_issued++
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
