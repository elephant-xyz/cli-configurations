// Splits the Tucson permit layers into exactly one record per permit number, offline.
// "history" and "current" (a residential or commercial row) stay separate captures.
export async function assemble({ sources, tools, emit }) {
  const inputs = sources.tucson
  if (inputs?.length !== 1) throw Error('Expected one Tucson permit download')
  const pages = { history: [], residential: [], commercial: [] }
  const counts = {}
  for (const capture of inputs[0].captures) {
    const [, layer, part] = /^(history|residential|commercial)-(count|\d{6})$/.exec(capture.name) ?? []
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

  const current = new Map()
  for (const layer of ['residential', 'commercial'])
    for (const entry of rows(layer)) {
      if (current.has(entry.number)) throw Error('Permit number repeated in the current Tucson layers')
      current.set(entry.number, entry)
    }
  const repeats = new Map()
  for (const { number } of rows('history')) repeats.set(number, (repeats.get(number) ?? 0) + 1)

  const stats = { records: 0, current_only: 0, ambiguous: 0 }
  const send = async (number, history) => {
    const now = current.get(number)
    // An older row for another address, unit or parcel does not support the current one.
    if (now && history && ['ADDRESS', 'UNITORSUITE', 'PARCEL'].some((key) => history.attributes[key] !== now.attributes[key]))
      history = null
    const captures = []
    for (const [name, entry] of [['history', history], ['current', now]])
      if (entry) captures.push({ name, type: 'json', json: entry.attributes, provenance: entry.provenance })
    if (!captures.length) return stats.ambiguous++
    stats.records++
    await emit({ record_key: number, captures })
  }
  // One permit can cover several addresses. Take the one the city marks as the main address.
  // Without that mark no address is more right than the others, so the history row is left out.
  const facts = ({ attributes: { OBJECTID, MAINADDRESS, ...row } }) => JSON.stringify(Object.entries(row).sort())
  const choose = (group) => {
    if (group.length === 1 || new Set(group.map(facts)).size === 1) return group[0]
    const main = group.filter(({ attributes }) => Number(attributes.MAINADDRESS) === 1)
    return main.length === 1 ? main[0] : null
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
    await send(number, choose(group))
  }
  for (const number of current.keys())
    if (!repeats.has(number)) {
      stats.current_only++
      await send(number)
    }
  if (!stats.records) throw Error('No Tucson permits')
  console.log(JSON.stringify(stats))
}
