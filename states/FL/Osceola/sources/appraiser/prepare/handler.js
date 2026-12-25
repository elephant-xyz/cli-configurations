function parcelId(row) {
  if (Object.keys(row).length !== 1 ||
      (row.parcel && (Object.keys(row.parcel).length !== 1 || !row.parcel.parcel_identifier))) {
    throw Error('Expected a single direct parcel selector')
  }
  const raw = row.parcel_id ?? row.parcel?.parcel_identifier ?? row.request_identifier
  if (typeof raw !== 'string' || !/^\d{6}[A-Z0-9]{12}$|^\d{2}-\d{2}-\d{2}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(raw.trim())) {
    throw Error('Invalid Osceola parcel ID')
  }
  const id = raw.trim().toUpperCase().replace(/-/g, '')
  if (/^0+$/.test(id)) throw Error('Missing Osceola parcel ID')
  return id
}

// Keep the three original responses and their exact requests in a single parcel archive.
export async function fetch({ input, params, tools }) {
  if (Object.keys(params ?? {}).length) throw Error('Unexpected parameters')
  const id = parcelId(input)
  const query = (endpoint, options) => tools.http.request({
    method: 'GET', url: 'https://search.property-appraiser.org/api/v1/' + endpoint, multiValueQueryString: options,
  })
  for (const [name, endpoint] of [
    ['parcel', 'ParcelMarket'],
    ['values', 'PropertyValues'],
    ['sales', 'sales'],
  ]) {
    const response = await query(endpoint, { $filter: ["strap eq '" + id + "'"] })
    if (response.status !== 200) throw Error(endpoint + ' HTTP ' + response.status)
    const result = response.json()
    // More than one page of sales is saved as it is.
    // The sales transform rejects it, the other groups do not need it.
    if ((result['@odata.nextLink'] && name !== 'sales') || !Array.isArray(result.value)) throw Error('Incomplete ' + endpoint)
    // The site writes some recent sales with a lower-case parcel number.
    if (result.value.some(r => typeof r?.strap !== 'string' || r.strap.trim().toUpperCase() !== id)) {
      throw Error('Inconsistent parcel IDs in ' + endpoint)
    }
    if (name === 'parcel' && result.value.length > 1) throw Error('Expected one matching parcel')
    // The transforms skip a parcel that is no longer on the current roll. The roll itself must not be empty.
    if (name === 'parcel' && !result.value.length) {
      const roll = await query(endpoint, { $top: ['1'] })
      if (roll.status !== 200 || !roll.json().value?.length) throw Error('The current roll is empty')
    }
    // An empty history is evidence for its own reader and must not suppress sibling groups.
    await tools.capture.save(name, response)
  }
}
