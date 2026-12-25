// The state tax roll has the values and their year, but its Pasco addresses lack the street type
// ("4034 VALENCIA"). The county's weekly export has the complete address. Both use the same parcel number.
const layer = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query'
const tables = {
  site_addresses: 'PARCEL ADDRESS_NUMBER STREET_NAME STREET_SUFFIX CITY ZIP_CODE UNIT_TYPE UNIT_IDENTIFIER'.split(' '),
  legal: 'Parcel_Num Legal_Desc'.split(' '),
}
const valid = id => typeof id === 'string' && /^\d{2}-\d{2}-\d{2}-[A-Z\d]{4}-[A-Z\d]{5}-[A-Z\d]{4}$/.test(id)

// All fields are quoted, including empty cells. A shifted column must never become evidence.
function parse(text, columns) {
  const cells = text.match(/"(?:[^"]|"")*"/g) || []
  if (cells.length !== columns.length || cells.join() !== text) throw Error('Invalid Pasco row')
  return Object.fromEntries(columns.map((c, i) => [c, cells[i].slice(1, -1).replace(/""/g, '"')]))
}

export async function assemble({ sources, params, tools, emit }) {
  const { verification_ids: ids, ...other } = params ?? {}
  if (Object.keys(other).length || (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      !ids.every(valid) || new Set(ids).size !== ids.length))) throw Error('Invalid verification_ids')
  const wanted = ids && new Set(ids)
  if (sources.weekly?.length !== 1 || sources.state_roll?.length !== 1)
    throw Error('Expected one weekly export and one state roll')
  const stats = { emitted: 0, no_address: 0, not_in_roll: 0, conflicting_roll: 0 }
  const store = tools.createSpillStore({ buckets: wanted ? 4 : 256 })
  try {
    const refs = {}
    for (const [name, columns] of Object.entries(tables)) {
      const from = sources.weekly[0].captures.find(c => c.name === name.replace('_', '-'))
      const member = name + '.csv'
      if (from?.request?.url !== 'https://ftp01.pascopa.com/real_estate/' + name + '.zip' ||
          tools.listZipMembers(from).filter(f => f.name === member).length !== 1) throw Error('Missing Pasco ' + member)
      refs[name] = { from, member }
      let last = 0
      const reader = tools.openLines({ capture: from, member }, { encoding: 'latin1' })
      try {
        for (const { line, text } of reader) {
          last = line
          if (line === 1) {
            if (text !== '"' + columns.join('","') + '"') throw Error('Changed Pasco header for ' + member)
            continue
          }
          const row = parse(text, columns)
          const id = row[columns[0]]
          // A few account keys are padded with spaces. Never trim them into another parcel's group.
          if (!valid(id)) { if (/^\S{24} +$/.test(id)) continue; throw Error('Invalid parcel in ' + member + ' line ' + line) }
          if (!wanted || wanted.has(id)) store.put(id, { name, row, line })
        }
      } finally { reader.close() }
      if (last < 2) throw Error('Empty Pasco ' + member)
    }
    const [, catalog, ...pages] = sources.state_roll[0].captures
    const { objectIds } = JSON.parse(tools.readText(catalog))
    objectIds.sort((a, b) => a - b)
    let rows = 0
    for (const [page, capture] of pages.entries()) {
      const { url, multiValueQueryString: q } = capture.request ?? {}
      if (url !== layer || !/^CO_NO = 61 AND OBJECTID BETWEEN \d+ AND \d+$/.test(q?.where?.[0])) throw Error('Unexpected state roll page')
      for (const [row, { attributes }] of JSON.parse(tools.readText(capture)).features.entries()) {
        const { OBJECTID, ...facts } = attributes
        const id = facts.PARCEL_ID
        if (OBJECTID !== objectIds[rows++] || facts.CO_NO !== 61 || !valid(id)) throw Error('Invalid row in the state roll')
        if (!wanted || wanted.has(id)) store.put(id, { name: 'roll', page, row, facts })
      }
    }
    if (!rows || rows !== objectIds.length) throw Error('Incomplete state roll')

    for (let bucket = 0; bucket < store.bucketCount; bucket++) {
      const parcels = new Map()
      for (const { key, value } of store.readBucket(bucket)) {
        const parcel = parcels.get(key) ?? { roll: [], site_addresses: [], legal: [] }
        parcel[value.name].push(value)
        parcels.set(key, parcel)
      }
      for (const [id, { roll, site_addresses: sites, legal }] of parcels) {
        if (!roll.length) { stats.not_in_roll++; continue }
        if (!sites.length) { stats.no_address++; continue }
        // The first address of the file counts, and the store promises no order.
        sites.sort((a, b) => a.line - b.line)
        // A parcel of several polygons has one row each. They must state the same facts.
        if (roll.slice(1).some(r => JSON.stringify(r.facts) !== JSON.stringify(roll[0].facts))) { stats.conflicting_roll++; continue }
        const csv = (name, table, rows) => ({
          name, type: 'json', json: rows.length > 1 ? rows.map(r => r.row) : rows[0].row, provenance: { ...refs[table], lines: rows.map(r => r.line) },
        })
        await emit({
          record_key: id, parcel: { parcel_identifier: id },
          captures: [
            { name: 'roll', type: 'json', json: roll[0].facts, provenance: { from: pages[roll[0].page], row: roll[0].row } },
            csv('site', 'site_addresses', sites),
            ...(legal.length === 1 ? [csv('legal', 'legal', legal)] : []),
          ],
        })
        stats.emitted++
      }
    }
    if (!stats.emitted || (wanted && stats.emitted !== wanted.size)) throw Error('Missing eligible Pasco parcel')
    console.log(JSON.stringify(stats))
  } finally { store.close() }
}
