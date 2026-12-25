/** One record for every permit with a parcel number of the city. The others have only an address. */
export async function assemble({ sources, params, tools, emit }) {
  const [list, ...others] = sources.eustis_permits ?? []
  if (!list?.captures.length || others.length || Object.keys(params ?? {}).length)
    throw Error('Expected one list of the Eustis permits')
  const permits = new Map()
  for (const from of list.captures) {
    for (const [row, { columns, record }] of JSON.parse(tools.readText(from)).data.getViewsDataForViewDashboard[0].rows.entries()) {
      // Record, type, address, parcel, submitted, issued, status
      if (columns.length !== 7) throw Error('The columns of the permit list changed')
      const place = record.mainBackwardsCompatibleLocationInformation
      const json = {
        number: record.issuedIdentifier, type: record.recordTemplate.name, status: record.status.name,
        submitted: columns[4]?.[0]?.dateTime ?? null, issued: columns[5]?.[0]?.dateTime ?? null, closed: record.closedAt,
        address: place?.address?.str ?? null, parcel: place?.parcelDisplayName ?? null,
      }
      // The city gave a number twice, so that the number is no key. A permit that was issued during the download is on two pages.
      if (!permits.get(record.uuid)?.json.issued) permits.set(record.uuid, { test: record.isTest, json, provenance: { from, row } })
    }
  }
  let left_out = 0
  for (const [record_key, { test, json, provenance }] of permits) {
    if (test || !json.parcel) { left_out++; continue }
    await emit({ record_key, captures: [{ name: 'permit', type: 'json', json, provenance }] })
  }
  console.log(JSON.stringify({ permits: permits.size, left_out_without_parcel: left_out }))
}
