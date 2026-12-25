const base = 'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/'
const tables = ['Parcels', 'PropMain', 'Ownership', 'Land', 'Buildings', 'BuildingSketchArea', 'Sfyi', 'DeedHistory']
function table(name) {
  const parcel = name === 'Parcels'
  const url = base + (parcel ? name : 'Patriot_YCGIS_' + name) + '/FeatureServer/0'
  const key = parcel ? 'AprAccNum' : name === 'DeedHistory' ? 'propertyid' :
    name === 'BuildingSketchArea' ? 'Propertyid' : 'PropertyID'
  return { url, key, parcel, label: name.toLowerCase() }
}

// Each reader holds just the current page. When a page ends mid-account,
// the fetcher repeats that entire account at the start of the next page.
function reader(name, all, tools, requested) {
  const { key, label, url, parcel } = table(name)
  const pages = all.filter(c => c.name.startsWith(label + '-'))
  function read(c, args) {
    const r = c?.request
    const q = r?.multiValueQueryString
    if (r?.method !== 'GET' || r.url !== url + '/query' ||
        Object.keys(q ?? {}).length !== Object.keys(args).length + 1 ||
        !Object.entries({ f: 'json', ...args }).every(([k,v]) =>
          Array.isArray(q[k]) && q[k].length === 1 && q[k][0] === String(v)))
      throw Error('Unexpected York query for ' + name)
    const data = JSON.parse(tools.readText(c))
    if (!data || data.error) throw Error('Invalid response for ' + name)
    return data
  }
  const header = pages.find(c => c.name === label + '-count')
  const filter = header?.request?.multiValueQueryString?.where?.[0]
  if (filter !== key + ' > 0') {
    if (parcel) {
      if (!/^TAXMAPID IN \('\d{10}'(?:,'\d{10}'){0,49}\)$/.test(filter))
        throw Error('Invalid York parcel selector')
      for (const id of filter.match(/\d{10}/g)) requested.add(id)
    } else if (!requested.size || !filter?.startsWith(key + ' IN (') ||
        !/^\d+(,\d+)*\)$/.test(filter.slice(key.length + 5)))
      throw Error('Invalid York account selector')
  } else if (requested.size) throw Error('Mixed York scopes')
  const { count } = read(header, { where: filter, returnCountOnly: true })
  if (!Number.isSafeInteger(count) || count < 0 || (parcel && requested.size && count !== requested.size))
    throw Error('Invalid count for ' + name)
  let index = 0, total = 0, next = 0, rows, at, page
  const load = () => {
    const where = next ? filter + ' AND ' + key + ' >= ' + next : filter
    index++
    page = pages.find(c => c.name === label + '-' + index)
    const data = read(page, { where, outFields: '*', returnGeometry: parcel,
      ...(parcel ? { outSR: 4326 } : {}), orderByFields: key + ' ASC,OBJECTID ASC', resultRecordCount: 2000 })
    rows = data.features
    if (!Array.isArray(rows) || rows.length > 2000 || (!rows.length && count))
      throw Error('Missing rows in ' + name)
    let prior = next, oid = 0
    for (const { attributes: a } of rows) {
      if (!Number.isSafeInteger(a[key]) || a[key] < 1 || a[key] < prior ||
          !Number.isSafeInteger(a.OBJECTID) || (a[key] === prior && a.OBJECTID <= oid))
        throw Error('Unordered rows in ' + name)
      prior = a[key]
      oid = a.OBJECTID
    }
    if (next && rows[0].attributes[key] !== next) throw Error('Broken page boundary')
    if (total + rows.length < count) {
      next = prior
      while (rows.length && rows.at(-1).attributes[key] === next) rows.pop()
      if (!rows.length) throw Error('Oversize account in ' + name)
    } else {
      if (total + rows.length !== count || index + 1 !== pages.length || data.exceededTransferLimit)
        throw Error('Unexpected end of ' + name)
      next = 0
    }
    total += rows.length
    at = 0
  }
  load()
  const peek = () => rows[at]?.attributes[key] ?? null
  const take = account => {
    while (next && account >= next) load()
    while (peek() !== null && peek() < account) at++
    const start = at
    while (peek() === account) at++
    return { name: label, type: 'json', json: { features: rows.slice(start, at) },
      provenance: { from: page, ...(at > start ? { row: start } : {}) } }
  }
  return { filter, take, end() { while (next) load() },
    head() { if (peek() === null && next) load(); return peek() } }
}

export async function assemble({ sources, params, tools, emit }) {
  const files = sources.patriot_pages
  if (files?.length !== 1 || !files[0].captures?.length || Object.keys(params ?? {}).length)
    throw Error('Expected one York download')
  const requested = new Set()
  const all = files[0].captures
  if (new Set(all.map(c => c.name)).size !== all.length ||
      all.some(c => !tables.some(t => c.name.startsWith(t.toLowerCase() + '-'))))
    throw Error('Duplicate or unrecognized York capture')
  // The assessor key can be shared, and the direct lookup refuses repeated
  // TAXMAPIDs. Count both before emitting so a duplicate cannot be published.
  const unique = new Map()
  const scan = reader('Parcels', all, tools, new Set())
  for (let n; (n = scan.head()) !== null;) {
    const rows = scan.take(n).json.features
    for (const {attributes: p} of rows)
      unique.set(p.TAXMAPID, rows.length === 1 && !unique.has(p.TAXMAPID))
  }
  const [parcels, ...tablesById] = tables.map(name => reader(name, all, tools, requested))
  const stats = { emitted: 0, excluded: 0 }
  const accounts = []
  for (let account; (account = parcels.head()) !== null;) {
    const row = parcels.take(account)
    const features = row.json.features
    const p = features[0].attributes, id = p.TAXMAPID
    if (!unique.get(id) || typeof id !== 'string' || !/^(?!0+$)\d{10}$/.test(id) ||
        id !== p.ParcelID || !p.PropertyAddress?.trim()) {
      stats.excluded += features.length
      continue
    }
    if (requested.size && !requested.has(id)) throw Error('Unexpected York parcel')
    if (requested.size) accounts.push(account)
    const captures = [row, ...tablesById.map(t => t.take(account))]
    if (captures.slice(1).some(c => c.json.features.some(f =>
        f.attributes.ParcelID != null && f.attributes.ParcelID !== id))) {
      stats.excluded++
      continue
    }
    await emit({ record_key: id, parcel: { parcel_identifier: id }, captures })
    stats.emitted++
  }
  for (const [i,t] of tablesById.entries()) {
    t.end()
    if (requested.size && t.filter !== table(tables[i+1]).key + ' IN (' + accounts.join(',') + ')')
      throw Error('Different York account sets')
  }
  if (!stats.emitted || (requested.size && stats.emitted !== requested.size))
    throw Error('Incomplete York selection')
  console.log(JSON.stringify(stats))
}
