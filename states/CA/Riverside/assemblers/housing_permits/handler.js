// One record per building permit in the state's housing table, offline.
const elsewhere = 'CORONA' // The city's own permits are the source corstat.

// The tracking ID is a permit number, a planning case, a tract, a word such as "SFR", a date, or a list such as "PEN20-0001/BFT21-0002".
const other = /^(?:\d{1,6}(?:-\d)?|\d{4}-(?:0[1-9]|1[0-2])(?:-\d\d)?|(?:TR|TT|TM|TRACT|PLN|PEN|PP|PA|PR|MAJ|MDA|DR|DRP|DRA|MCN|P|D)-?\d.*)$/
function permitNumber(id) {
  const found = String(id ?? '').toUpperCase().split(/[/,\n]| AND /).map((part) => part.trim().replace(/^(?:BUIL\w+ )?PERMIT (?:NO\. )?| (?:J?ADU|SFR)$/g, ''))
    .filter((part) => /^(?=.*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(part) && !other.test(part))
  return found.length === 1 ? found[0] : null
}

// "BF20-0157" and "BFT20-0157", or "2018-0645" and "2018-645", on one parcel can be one permit.
const similar = (city, number, apn) => [city, String(apn ?? '').replace(/\D/g, '').replace(/^0+/, '') || number, ...number.match(/\d+/g).map(Number)].join()

export async function assemble({ sources, tools, emit }) {
  if (sources.hcd?.length !== 1) throw Error('Expected one download of the state housing table')
  const permits = new Map()
  const cities = new Map()
  const forms = new Map()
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
      const alike = similar(city, number, row.APN)
      cities.set(number, (cities.get(number) ?? new Set()).add(city))
      forms.set(alike, (forms.get(alike) ?? new Set()).add(key))
      if (!permits.has(key)) permits.set(key, { number, pages: new Map() })
      const { pages } = permits.get(key)
      if (!pages.has(from)) pages.set(from, [])
      pages.get(from).push(row)
    }
  }
  if (rows !== total) throw Error('Incomplete state housing table')
  const stats = { records: 0, not_issued: 0, used_by_two_cities: 0, unclear_number: 0 }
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
    if (all.some((row) => forms.get(similar(row.JURIS_NAME, number, row.APN)).size > 1)) {
      stats.unclear_number++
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
