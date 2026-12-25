const rest = 'MAIL_STREET,MAIL_CITY,SITUS_STREET,SITUS_CITY,STREET_NUMBER,STREET_PREDIRECTION,STREET_NAME,' +
  'STREET_TYPE,STREET_SUFFIX,UNIT_NUMBER,CITY,ZIP_CODE,CLASS_CODE,MULTIPLE,SUBDIVISION_NAME,ACREAGE,' +
  'RECORDER_MAP_TYPE,BOOK,PAGE,MAP_BOOK_PAGE,COUNTY_CODE,LOT_TYPE,LOT,BLOCK,CAME_FROM,TAX_RATE_AREA,' +
  'LAND,STRUCTURES,SHAPESTArea,SHAPESTLength'
// The item, the header and the fewest rows of a complete file.
const files = {
  parcels: ['47ad3e55e5c94243b1ecf1629d210452_50', 'OBJECTID,APN,FLAG,' + rest, 840000],
  condominiums: ['f7a19782e3c84c6893f3469963283d06_30', 'OBJECTID,APN,CONDO_FLOOR,' + rest, 65000],
}
// Mailing addresses are personal data. LAND and STRUCTURES carry no roll year:
// they equal the county's unfinished roll for the next year.
const omitted = new Set(['MAIL_STREET', 'MAIL_CITY', 'LAND', 'STRUCTURES', 'CAME_FROM'])

function cells(line) {
  const values = []
  const cell = /(?:"((?:""|[^"])*)"|([^",]*))(?:,|$)/y
  while (cell.lastIndex < line.length) {
    const match = cell.exec(line)
    if (!match) return null
    values.push(match[1] === undefined ? match[2] : match[1].replace(/""/g, '"'))
  }
  if (line.endsWith(',')) values.push('')
  return values
}

export async function assemble({ sources, params, tools, emit }) {
  const captures = sources.open_parcels?.[0]?.captures ?? []
  if (sources.open_parcels?.length !== 1 || captures.length !== 2 || !Object.entries(files).every(([name, [item]]) =>
    captures.find((c) => c.name === name)?.request?.url.split('?')[0] === `https://hub.arcgis.com/api/v3/datasets/${item}/downloads/data`))
    throw Error('Expected the parcel and condominium files of one download')
  const { verification_ids: ids, ...unknown } = params ?? {}
  if (Object.keys(unknown).length || (ids !== undefined &&
      (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length ||
       !ids.every((id) => typeof id === 'string' && /^\d{9}$/.test(id)))))
    throw Error('Expected only an optional list of distinct verification_ids')

  function* rows() {
    for (const capture of captures) {
      const reader = tools.openLines(capture)
      try {
        for (const { line, text } of reader) {
          if (line === 1) {
            if (text.replace(/^\uFEFF/, '') !== files[capture.name][1]) throw Error('Unexpected ' + capture.name + ' header')
            continue
          }
          const apn = /^\d+,(\d{9}),/.exec(text)?.[1]
          if (!apn) throw Error('Invalid APN in ' + capture.name + ' line ' + line)
          yield { capture, line, text, apn }
        }
      } finally { reader.close() }
    }
  }
  // An APN with several rows, in one file or across both, has no single situs.
  const single = new Map()
  const stats = { parcels: 0, condominiums: 0, repeated_apn: 0, no_house_number: 0, records: 0 }
  for (const { capture, apn } of rows()) {
    single.set(apn, !single.has(apn))
    stats[capture.name]++
  }
  for (const [name, [, , fewest]] of Object.entries(files))
    if (stats[name] < fewest) throw Error('Incomplete ' + name + ' file: ' + stats[name] + ' rows')

  for (const { capture, line, text, apn } of rows()) {
    if (ids && !ids.includes(apn)) continue
    if (!single.get(apn)) { stats.repeated_apn++; continue }
    const columns = files[capture.name][1].split(',')
    const values = cells(text)
    if (values?.length !== columns.length) throw Error('Unexpected columns in ' + capture.name + ' line ' + line)
    const row = Object.fromEntries(columns.map((column, i) => [column, values[i]]).filter(([column]) => !omitted.has(column)))
    // Every County record needs a street address.
    if (!/[1-9]/.test(row.STREET_NUMBER)) { stats.no_house_number++; continue }
    await emit({
      record_key: apn,
      parcel: { parcel_identifier: apn },
      captures: [{ name: 'parcel', type: 'json', json: row, provenance: { from: capture, line, selector: 'APN=' + apn } }],
    })
    stats.records++
  }
  if (!stats.records || (ids && stats.records !== ids.length))
    throw Error('Missing Riverside parcels ' + JSON.stringify(stats))
  console.log(JSON.stringify(stats))
}
