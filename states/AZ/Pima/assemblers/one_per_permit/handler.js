// Splits the Tucson permit layers into exactly one record per permit number, offline.
export async function assemble({ sources, tools, emit }) {
  const inputs = sources.tucson
  if (inputs?.length !== 1) throw Error('Expected one Tucson permit download')
  const pages = { history: [], commercial: [] }
  const counts = {}
  for (const capture of inputs[0].captures) {
    const [, layer, part] = /^(history|commercial)-(count|\d{6})$/.exec(capture.name) ?? []
    if (!layer) throw Error('Unexpected Tucson capture ' + capture.name)
    if (part === 'count') counts[layer] = JSON.parse(tools.readText(capture)).count
    else pages[layer].push(capture)
  }
  function* rows(layer) {
    let last = 0
    let total = 0
    for (const from of pages[layer]) {
      for (const [row, { attributes }] of JSON.parse(tools.readText(from)).features.entries()) {
        const number = attributes.NUMBER?.trim()
        if (!number || !(attributes.OBJECTID > last)) throw Error('Invalid Tucson permit row in ' + from.name)
        last = attributes.OBJECTID
        total++
        yield { number, attributes, provenance: { from, row } }
      }
    }
    if (total !== counts[layer]) throw Error('Incomplete Tucson permit layer ' + layer)
  }

  const refreshed = new Map()
  for (const entry of rows('commercial')) {
    if (refreshed.has(entry.number)) throw Error('Permit number repeated in the commercial layer')
    refreshed.set(entry.number, entry)
  }
  const repeats = new Map()
  for (const { number } of rows('history')) repeats.set(number, (repeats.get(number) ?? 0) + 1)

  const stats = { records: 0, commercial: 0, ambiguous: 0 }
  // One permit can cover several addresses. Take the one the city marks as the main address.
  // Without that mark no address is more right than the others, so the permit is left out.
  const facts = ({ attributes: { OBJECTID, MAINADDRESS, ...row } }) => JSON.stringify(Object.entries(row).sort())
  const marked = (group, mark) => group.filter((entry) => String(entry.attributes.MAINADDRESS) === mark)
  function choose(group, now) {
    const main = marked(group, '1')
    // The refreshed row wins unless it names an address the city marks as a secondary one.
    // It often adds a building or suite to an address that has none in the history.
    const at = (entries) => entries.some(({ attributes: row }) =>
      row.ADDRESS === now.attributes.ADDRESS && row.PARCEL === now.attributes.PARCEL &&
      (!row.UNITORSUITE || row.UNITORSUITE === now.attributes.UNITORSUITE))
    if (now && (at(main) || !at(marked(group, '0')))) return now
    if (group.length === 1 || new Set(group.map(facts)).size === 1) return group[0]
    return main.length === 1 ? main[0] : null
  }
  async function send(entry) {
    if (!entry) return stats.ambiguous++
    const { number, attributes, provenance } = entry
    stats.records++
    if (entry === refreshed.get(number)) stats.commercial++
    await emit({ record_key: number, captures: [{ name: 'permit', type: 'json', json: attributes, provenance }] })
  }
  const groups = new Map()
  for (const entry of rows('history')) {
    const { number } = entry
    const group = groups.get(number) ?? []
    group.push(entry)
    if (group.length < repeats.get(number)) {
      groups.set(number, group)
      continue
    }
    groups.delete(number)
    await send(choose(group, refreshed.get(number)))
  }
  for (const [number, entry] of refreshed) if (!repeats.has(number)) await send(entry)
  if (!stats.records) throw Error('No Tucson permits')
  console.log(JSON.stringify(stats))
}
