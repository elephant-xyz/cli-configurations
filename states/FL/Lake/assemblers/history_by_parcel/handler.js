const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query'

export async function assemble({ sources, params, tools, emit }) {
  const { verification_ids: ids, ...other } = params ?? {}
  if (Object.keys(other).length || (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      new Set(ids).size !== ids.length || !ids.every(k => typeof k === 'string' && /^\d{7}$/.test(k)))))
    throw Error('Expected a list of distinct alternate keys for verification')
  if (sources.roll_history?.length !== 1) throw Error('Expected one Lake roll')
  const [, catalog, ...pages] = sources.roll_history[0].captures
  const { objectIds } = JSON.parse(tools.readText(catalog))
  objectIds.sort((a, b) => a - b)
  const stats = { rows: 0, invalid_id: 0, conflicting: 0, withheld: 0, emitted: 0 }
  const store = tools.createSpillStore({ buckets: 256 })
  try {
    for (const [page, capture] of pages.entries()) {
      const { url, multiValueQueryString: q } = capture.request ?? {}
      if (url !== layer || !/^CO_NO = 45 AND OBJECTID BETWEEN \d+ AND \d+$/.test(q?.where?.[0])) throw Error('Unexpected Lake roll page')
      for (const [row, { attributes }] of JSON.parse(tools.readText(capture)).features.entries()) {
        const { OBJECTID, ...facts } = attributes
        if (OBJECTID !== objectIds[stats.rows++] || facts.CO_NO !== 45) throw Error('Invalid row in the Lake roll')
        if (!/^\d{2}-\d{2}-\d{2}-[A-Z0-9]{4}-[A-Z0-9]{3}-[A-Z0-9]{5}$/.test(facts.PARCEL_ID)) stats.invalid_id++
        else store.put(facts.PARCEL_ID.replace(/-/g, ''), { page, row, facts })
      }
    }
    if (!stats.rows || stats.rows !== objectIds.length) throw Error('Incomplete Lake roll')
    for (let bucket = 0; bucket < store.bucketCount; bucket++) {
      const parcels = new Map()
      for (const { key, value } of store.readBucket(bucket)) parcels.set(key, [...parcels.get(key) ?? [], value])
      for (const [id, [first, ...others]] of parcels) {
        // A parcel of several polygons has one row each. They must state the same facts.
        if (others.some(r => JSON.stringify(r.facts) !== JSON.stringify(first.facts))) { stats.conflicting++; continue }
        if (ids && !ids.includes(first.facts.ALT_KEY)) continue
        const { S_LEGAL, PHY_ADDR1, PHY_ADDR2, PHY_CITY } = first.facts
        if (/CONFIDENTIAL|REDACTED|WITHHELD|PROTECTED|EXEMPT/i.test([S_LEGAL, PHY_ADDR1, PHY_ADDR2, PHY_CITY].join(' '))) { stats.withheld++; continue }
        await emit({
          record_key: id, parcel: { parcel_identifier: id },
          captures: [{ name: 'roll', type: 'json', json: first.facts, provenance: { from: pages[first.page], row: first.row } }],
        })
        stats.emitted++
      }
    }
    if (!stats.emitted || (ids && stats.emitted !== ids.length)) throw Error('Missing eligible Lake parcel')
    console.log(JSON.stringify(stats))
  } finally { store.close() }
}
