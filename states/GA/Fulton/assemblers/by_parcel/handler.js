// Group the three layers by the exact Fulton ParcelID. Some hold two blanks ("17 0047  LL1149"), so the text is never
// trimmed or collapsed. A parcel's years are spread over the pages of the history layer. Each portion stays linked to
// the request it came from. Parcels that are not in the 2026 digest are retired and have no current site address.
const base = 'https://services1.arcgis.com/AQDHTHDrZzfsFsB5/arcgis/rest/services/'
const layers = [
  ['digest', 'Tax_Parcels_2026/FeatureServer/1', 'OBJECTID', '1=1'],
  ['points', 'Address_Points/FeatureServer/0', 'OBJECTID', "Status = 'Active' AND ParcelID <> ''"],
  ['history', 'Sync_GlobalSearch_view/FeatureServer/2', 'ID', '1=1'],
]

export async function assemble({ sources, params, tools, emit }) {
  const pages = sources.tax_layers?.[0]?.captures
  if (sources.tax_layers?.length !== 1 || !pages?.length) throw Error('Expected one Fulton layer archive')
  const ids = params?.verification_ids
  const stats = { records: 0, without_history: 0, retired: 0, unplaced_points: 0 }
  const store = tools.createSpillStore({ buckets: ids ? 4 : 256 })
  try {
    for (const [name, path, oid, all] of layers) {
      const where = ids ? '(' + all + ') AND ParcelID IN (' + ids.map(id => "'" + id + "'").join(',') + ')' : all
      const check = (capture, clause) => {
        const { method, url, multiValueQueryString: query } = capture?.request ?? {}
        if (method !== 'GET' || url !== base + path + '/query' || query?.where?.length !== 1 || query.where[0] !== clause)
          throw Error('Invalid Fulton request for ' + name)
      }
      const count = pages.find(c => c.name === name + '-count')
      check(count, where)
      const expected = JSON.parse(tools.readText(count)).count
      if (!Number.isSafeInteger(expected) || count.request.multiValueQueryString.returnCountOnly?.[0] !== 'true')
        throw Error('Invalid ' + name + ' count')
      let last = -1, rows = 0, page = 0
      for (const [index, capture] of pages.entries()) {
        if (!capture.name.startsWith(name + '-') || capture === count) continue
        check(capture, page ? '(' + where + ') AND ' + oid + ' > ' + last : where)
        const { features } = JSON.parse(tools.readText(capture))
        if (capture.name !== name + '-' + String(++page).padStart(6, '0') || !features?.length)
          throw Error('Invalid or missing ' + name + ' page')
        for (const [row, { attributes }] of features.entries()) {
          if (!Number.isSafeInteger(attributes?.[oid]) || attributes[oid] <= last ||
              typeof attributes.ParcelID !== 'string' || !attributes.ParcelID.trim())
            throw Error('Unexpected or unordered ' + name + ' row')
          last = attributes[oid]
          rows++
          store.put(attributes.ParcelID, { name, index, row, attributes })
        }
      }
      if (rows !== expected) throw Error('Incomplete ' + name + ' layer')
      stats[name] = rows
    }

    for (let b = 0; b < store.bucketCount; b++) {
      const parcels = new Map()
      for (const { key, value } of store.readBucket(b)) {
        if (!parcels.has(key)) parcels.set(key, { digest: [], points: [], history: new Map() })
        const parcel = parcels.get(key)
        if (value.name !== 'history') parcel[value.name].push(value)
        else if (parcel.history.has(value.index)) parcel.history.get(value.index).push(value)
        else parcel.history.set(value.index, [value])
      }
      for (const [id, { digest, points, history }] of parcels) {
        if (!digest.length) { stats[history.size ? 'retired' : 'unplaced_points']++; continue }
        if (digest.length > 1) throw Error('Repeated digest parcel ' + id)
        const captures = [{
          name: 'digest', type: 'json', json: { features: [{ attributes: digest[0].attributes }] },
          provenance: { from: pages[digest[0].index], row: digest[0].row },
        }]
        if (points.length) {
          // Keep only what every active address point of the parcel agrees on.
          const { index, row, attributes } = points[0]
          const agreed = Object.fromEntries(Object.entries(attributes).filter(([field, value]) =>
            field === 'OBJECTID' || points.every(p => p.attributes[field] === value)))
          captures.push({
            name: 'points', type: 'json', json: { features: [{ attributes: agreed }] },
            provenance: { from: pages[index], row, note: 'values shared by all ' + points.length + ' active address points of the parcel' },
          })
        }
        let part = 0
        for (const [index, rows] of history) captures.push({
          name: 'history_' + ++part, type: 'json', json: { features: rows.map(({ attributes }) => ({ attributes })) },
          provenance: { from: pages[index], rows: rows.map(({ row }) => row) },
        })
        if (!part) stats.without_history++
        await emit({ record_key: id, parcel: { parcel_identifier: id }, captures })
        stats.records++
      }
    }
    if (ids && stats.records !== ids.length) throw Error('Expected every verification parcel in the 2026 digest')
    console.log(JSON.stringify(stats))
  } finally { store.close() }
}
