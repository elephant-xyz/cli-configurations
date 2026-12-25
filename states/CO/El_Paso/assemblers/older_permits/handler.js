// One record per permit number, offline.
export async function assemble({ sources, tools, emit }) {
  if (sources.older_permits?.length !== 1) throw Error('Expected one download of the older permits')
  const permits = new Map()
  let unreadable = 0
  for (const from of sources.older_permits[0].captures) {
    for (const { attributes: row } of JSON.parse(tools.readText(from)).features) {
      if (!/^[A-Z0-9]+$/.test(row.PermitNum)) {
        unreadable++
        continue
      }
      if (!permits.has(row.PermitNum)) permits.set(row.PermitNum, new Map())
      const pages = permits.get(row.PermitNum)
      if (!pages.has(from)) pages.set(from, [])
      pages.get(from).push(row)
    }
  }
  if (!permits.size) throw Error('No older permits')
  for (const [number, pages] of permits) {
    await emit({
      record_key: number,
      captures: [...pages].map(([from, json], i) => ({ name: 'permit-' + (i + 1), type: 'json', json, provenance: { from, rows: json.map((row) => row.OBJECTID) } })),
    })
  }
  console.log(JSON.stringify({ records: permits.size, unreadable }))
}
