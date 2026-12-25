const land = 'https://lrcpwa.ncptscloud.com/api/'
const headers = { 'X-Tenant': 'guilford' }

// NCPTS omits .000 and prints the other PIN extensions after a dot.
function matchesPin(formattedPin, id) {
  const base = id.slice(0, 4) + '-' + id.slice(4, 6) + '-' + id.slice(6, 10)
  return formattedPin === base + '.' + id.slice(11) ||
    (id.endsWith('-000') && formattedPin === base)
}

export async function fetch({ input, params, tools }) {
  const keys = Object.keys(input || {})
  const selector = input?.[keys[0]]
  if (Object.keys(params || {}).length) throw Error('Unexpected parameters')
  if (keys.length !== 1 || !['parcel_id', 'request_identifier'].includes(keys[0]) ||
      typeof selector !== 'string' || !/^\d{10}-\d{3}(?::\d+)?$/.test(selector))
    throw Error('INVALID_PARCEL_SELECTOR')
  const [id, reid] = selector.split(':')
  // The CLI preserves request_identifier in captures.json for offline verification.
  if (reid && keys[0] !== 'request_identifier') throw Error('INVALID_PARCEL_SELECTOR')
  let search, row, response
  if (reid) {
    // Optional PIN-EXT:REID from the appraisal roll. Check both on the live card.
    response = await tools.http.request({
      url: land + 'GetParcelDetailsByQueryParam',
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      json: { searchKey: 'reid', searchValue: reid },
    })
  } else {
    // A direct PIN lookup silently picks one record when a PIN is duplicated.
    search = await tools.http.request({
      url: land + 'SimpleParcelSearch?query=' + id + '&pageIndex=0&pageSize=50',
      method: 'GET',
      headers,
    })
    if (search.status !== 200) throw Error('Parcel search HTTP ' + search.status)
    const { results, totalCount } = search.json()
    const rows = results?.filter(r => matchesPin(r.formattedPin, id))
    if (results?.length !== totalCount || rows?.length !== 1 ||
        typeof rows[0].id !== 'string' || !/^\d+$/.test(rows[0].id))
      throw Error('Ambiguous parcel search')
    row = rows[0]
    response = await tools.http.request({
      url: land + 'getParcelDetails?ParcelId=' + row.id,
      method: 'GET',
      headers,
    })
  }
  if (response.status !== 200) throw Error('Land record HTTP ' + response.status)
  const p = response.json()
  if (
    p.pin + '-' + p.pinExt !== id || !matchesPin(p.formattedPin, id) ||
    typeof p.id !== 'string' || !/^\d+$/.test(p.id) ||
    typeof p.reid !== 'string' || !/^\d+$/.test(p.reid) ||
    p.parcelId !== p.reid || (reid && p.reid !== reid) ||
    !p.propertyAddress1 || p.physicalAddressState !== 'NC' ||
    p.isPending || p.nonMappedParcels?.length ||
    (row && (row.id !== p.id || row.reid !== p.reid || row.formattedPin !== p.formattedPin ||
      row.propertyAddress1 !== p.propertyAddress1 || row.propertyAddress2 !== p.propertyAddress2 ||
      row.isPending || row.hasNonMappedParcels))
  ) throw Error('Parcel or situs mismatch')
  if (search) await tools.capture.save('search', search)
  await tools.capture.save('parcel', response)
}
