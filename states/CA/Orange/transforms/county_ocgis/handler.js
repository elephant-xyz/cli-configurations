const layer = 'https://www.ocgis.com/arcpub/rest/services/Map_Layers/Parcels/FeatureServer/0'
// Many streets have no type (VIA SAMPLE) and many units no mark (SAMPLE ST 5).
function ending(parts, post, unit) {
  const types = {
    STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', DRIVE: 'Dr', COURT: 'Ct', PLACE: 'Pl', LANE: 'Ln',
    CIRCLE: 'Cir', BOULEVARD: 'Blvd', BND: 'Bnd', RDG: 'Rdg', IS: 'Is',
  }
  const at = parts.findLastIndex((p, i) => i > 0 && (types[p] || suffixOf(p)))
  if (at > 0) {
    const suffix = types[parts[at]] ?? suffixOf(parts[at])
    const rest = parts.splice(at).slice(1).join(' ')
    if (!rest) return { suffix, post, unit }
    if (!post && !unit && /^(?:NORTH|SOUTH|EAST|WEST)$/.test(rest))
      return { suffix, post: rest[0], unit }
    if (!post && !unit && /^(?!9\d{4}$)(?:[A-Z]|(?:[A-Z]-?|[A-DF-MO-RT-VX-Z] )?\d{1,5}[A-Z]?)$/.test(rest))
      return { suffix, post, unit: rest }
  } else if (
    // ST SAMPLE is a saint. ST OF THE SAMPLE is a cut name.
    parts.every((p) => /^[A-Z][A-Z'-]*[A-Z]$/.test(p) && (/[AEIOUY]/.test(p) || (p === 'ST' && parts[1] !== 'OF'))) &&
    !(parts.length === 1 && (suffixOf(parts[0]) || /^(?:VIA|CALLE|AVENIDA|CAMINO|PASEO)$/.test(parts[0])))
  )
    return { suffix: null, post, unit }
  throw Error('Unrecognized street suffix or unmarked unit')
}
const suffixOf = (word) =>
  'St Ave Way Rd Dr Ct Pl Ln Cir Blvd Pkwy Trl Hwy Ter Loop Sq Aly Vis Plz Path Cv Pt Grv Holw Cor Row Walk Park'
    .split(' ')
    .find((v) => v.toUpperCase() === word)
function street(raw, city, zip = null) {
  const line = raw.trim().toUpperCase().replace(/\s+/g, ' ')
  const match = /^([1-9]\d*(?: 1\/2)?) ([A-Z0-9' -]+?)(?: (?:(?:APT |UNIT |STE |# ?)([A-Z0-9-]+)|(BLDG (?:[A-Z]|[A-Z]?[1-9]\d{0,3}[A-Z]?))))?$/.exec(line)
  if (
    !match ||
    /\b(?:UNKNOWN|UNK|UNASSIGNED|UNAVAILABLE|VACANT|NONE|NULL|TBD|SITUS|ADDRESS|PENDING|UNNAMED|UNDETERMINED|NOT ASSIGNED|NO STREET|NO NAME|NA|PO BOX|MULTIPLE|VARIOUS|TEST)\b/.test(
      match[2],
    ) ||
    /\b(?:APT|UNIT|STE|SUITE|LOT|BLDG)\b/.test(match[2]) ||
    /^(?:NONE|NA|UNKNOWN|0+)$/.test(match[3])
  )
    throw Error('Missing or ambiguous situs')
  const parts = match[2].split(' ')
  const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/
  const pre = parts.length > 1 && direction.test(parts[0]) ? parts.shift() : null
  let post = parts.length > 2 && direction.test(parts[parts.length - 1]) ? parts.pop() : null
  let suffix = suffixOf(parts[parts.length - 1])
  let unit = match[3] ?? match[4] ?? null
  if (suffix && parts.length > 1) parts.pop()
  else ({ suffix, post, unit } = ending(parts, post, unit))
  if (parts.some((p) => direction.test(p) || !/[A-Z]/.test(p)))
    throw Error('Ambiguous street or unit')
  return {
    country_code: 'US',
    state_code: 'CA',
    county_name: 'Orange',
    city_name: city,
    street_number: match[1],
    street_name: parts.join(' '),
    street_pre_directional_text: pre,
    street_post_directional_text: post,
    street_suffix_type: suffix,
    postal_code: zip,
    plus_four_postal_code: null,
    unit_identifier: unit,
    route_number: null,
  }
}
// The situs includes the city but has no postal code. Require a literal city
// after the street, including for multi-word cities and unincorporated places.
// The county joins both with a space: a value that ends with it has no city.
function situs(value) {
  const text = value?.trim().toUpperCase().replace(/\s+/g, ' ')
  if (/\S $/.test(value)) return street(text, null)
  const city =
    / (ALISO VIEJO|ANAHEIM|BREA|BUENA PARK|COSTA MESA|CYPRESS|DANA POINT|FOUNTAIN VALLEY|FULLERTON|GARDEN GROVE|HUNTINGTON BEACH|IRVINE|LA HABRA|LA PALMA|LAGUNA BEACH|LAGUNA HILLS|LAGUNA NIGUEL|LAGUNA WOODS|LAKE FOREST|LOS ALAMITOS|MISSION VIEJO|MODJESKA|NEWPORT BEACH|ORANGE|PLACENTIA|RANCHO SANTA MARGARITA|SAN CLEMENTE|SAN JUAN CAPISTRANO|SANTA ANA|SEAL BEACH|STANTON|TUSTIN|VILLA PARK|WESTMINSTER|YORBA LINDA|ROSSMOOR|LADERA RANCH|MIDWAY CITY|TRABUCO CANYON|SILVERADO|NORTH TUSTIN|COTO DE CAZA|RANCHO MISSION VIEJO|NEWPORT COAST|CORONA DEL MAR|CAPISTRANO BEACH|SUNSET BEACH|FOOTHILL RANCH|PORTOLA HILLS|EAST IRVINE|EL TORO|SANTA ANA HEIGHTS)$/.exec(
      text,
    )
  if (!city) throw Error('Missing or unknown situs city')
  return street(text.slice(0, city.index), city[1])
}
// The layer draws some parcels in several pieces: one row each, with the same values.
function record(data, id) {
  const features = data.features ?? []
  const a = features[0]?.attributes
  if (
    data.error ||
    data.exceededTransferLimit ||
    !features.length ||
    data.spatialReference?.wkid !== 4326 ||
    data.geometryType !== 'esriGeometryPolygon' ||
    !/^\d{3}-\d{3}-\d{2}$/.test(id) ||
    id === '000-000-00' ||
    features.some(
      ({ attributes: b }) =>
        b?.ASSESSMENT_NO !== id ||
        ['SITE_ADDRESS', 'YEAR_BUILT', 'NBR_BEDROOMS'].some((k) => b[k] !== a[k]),
    )
  )
    throw Error('Missing, incomplete or conflicting parcel')
  const address = situs(a.SITE_ADDRESS)
  return { a, address, pieces: outlines(features), centroid: features[0].centroid }
}
// Every different outline with its place in the page. A row with several rings can have a
// hole, which the format cannot express: then none is published.
function outlines(features) {
  const pieces = new Map()
  for (const [i, { geometry }] of features.entries()) {
    if (!geometry?.rings?.length) throw Error('Missing parcel boundary')
    for (const ring of geometry.rings) {
      if (
        ring.length < 4 ||
        ring.some(([x, y]) => !inCounty(x, y)) ||
        ring[0].join() !== ring[ring.length - 1].join()
      )
        throw Error('Expected closed parcel boundaries')
      if (!pieces.has(ring.join())) pieces.set(ring.join(), { ring, at: i })
    }
  }
  return features.some(({ geometry }) => geometry.rings.length > 1) ? [] : [...pieces.values()]
}
// Broad coordinate bounds guard against malformed coordinates and wrong SRs.
function inCounty(x, y) {
  return (
    Number.isFinite(x) && Number.isFinite(y) && x > -118.4 && x < -117.2 && y > 33.3 && y < 34.1
  )
}
// Record that parcel feature value `path` fed `entity.field` in the work ledger. Call it only for written fields.
const attribution = (map) => (path, entity, ...fields) => {
  for (const field of fields) map('parcel', ['features', 0, ...path], { entity, field })
}
export async function handler({ input, readCapture, writeJson, writeRelationship, map }) {
  const from = attribution(map)
  const link = (type, from, to) =>
    writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  async function source(name, url) {
    const c = input.captures.captures.filter((c) => c.name === name)
    if (c.length !== 1 || c[0].request?.method !== 'GET' || c[0].request.url !== url)
      throw Error('Incorrect source request')
    const key = 'source_http_request_' + name
    await writeJson(key, c[0].request)
    await link('source_http_request_has_source_document', key, input.capture_documents[name])
    return c[0].request.multiValueQueryString
  }
  const query = await source('parcel', layer + '/query')
  const id = /^ASSESSMENT_NO='(\d{3}-\d{3}-\d{2})'$/.exec(query.where?.[0])?.[1]
  if (query.where?.length !== 1 || !id || query.outSR?.join() !== '4326')
    throw Error('Unexpected APN query')
  const { a, address, pieces, centroid } = record(JSON.parse(await readCapture('parcel')), id)
  const gis = 'source_http_request_parcel'
  const year = a.YEAR_BUILT
  // A year such as `91` or `1` does not say which one it is, and is left out.
  const unclear = /^(?:0+|\d{1,2})$/.test(year ?? '')
  if (
    year &&
    !unclear &&
    (!/^(?:18|19|20)\d{2}$/.test(year) || +year > new Date().getUTCFullYear())
  )
    throw Error('Invalid year built')
  const built = unclear ? null : Number(year) || null
  await writeJson('property', {
    parcel_identifier: id,
    property_type: 'LandParcel',
    property_legal_description_text: null,
    ...(built && { build_status: 'Improved', property_structure_built_year: built }),
  })
  from(['attributes', 'ASSESSMENT_NO'], 'property', 'parcel_identifier')
  if (built) from(['attributes', 'YEAR_BUILT'], 'property', 'build_status', 'property_structure_built_year')
  await writeJson('normalized_address', address)
  from(['attributes', 'SITE_ADDRESS'], 'normalized_address', ...Object.keys(address).filter(
    (k) => address[k] != null && !['country_code', 'state_code', 'county_name'].includes(k)))
  await link('normalized_address_has_source_http_request', 'normalized_address', gis)
  await link('property_has_address', 'property', 'normalized_address')
  await link('property_has_source_http_request', 'property', gis)
  // Only a parcel with one outline has one place: in a hole, the middle is outside the parcel.
  const one = pieces.length === 1 ? pieces[0] : null
  const { x, y } = one ? centroid : { x: null, y: null }
  if (
    one &&
    (!inCounty(x, y) ||
      x < Math.min(...one.ring.map((p) => p[0])) ||
      x > Math.max(...one.ring.map((p) => p[0])) ||
      y < Math.min(...one.ring.map((p) => p[1])) ||
      y > Math.max(...one.ring.map((p) => p[1])))
  )
    throw Error('Missing or conflicting parcel centroid')
  await writeJson('location', {
    longitude: x,
    latitude: y,
    township: null,
    range: null,
    section: null,
    block: null,
    lot: null,
  })
  await link('property_has_location', 'property', 'location')
  if (one) {
    from(['centroid', 'x'], 'location', 'longitude')
    from(['centroid', 'y'], 'location', 'latitude')
    // A location without a value from the page does not cite it.
    await link('location_has_source_http_request', 'location', gis)
  }
  await writeJson('parcel', { parcel_identifier: id })
  from(['attributes', 'ASSESSMENT_NO'], 'parcel', 'parcel_identifier')
  await link('parcel_has_source_http_request', 'parcel', gis)
  await link('property_has_parcel', 'property', 'parcel')
  for (const [n, { ring, at }] of pieces.entries()) {
    const geometry = one ? 'geometry' : 'geometry_' + (n + 1)
    await writeJson(geometry, {
      ...(one && { longitude: x, latitude: y }),
      polygon: ring.map(([longitude, latitude]) => ({ longitude, latitude })),
    })
    if (one) {
      from(['centroid', 'x'], geometry, 'longitude')
      from(['centroid', 'y'], geometry, 'latitude')
    }
    map('parcel', ['features', at, 'geometry', 'rings'], { entity: geometry, field: 'polygon' })
    await link('parcel_has_geometry', 'parcel', geometry)
    await link('geometry_has_source_http_request', geometry, gis)
  }
  // A layout would require a finish flag that the parcel layer does not report.
  const rooms = a.NBR_BEDROOMS
  if (rooms != null && (!Number.isInteger(rooms) || rooms < 0)) throw Error('Invalid bedroom count')
  await writeJson('file', {
    name: 'OCGIS parcel ' + id + (rooms == null ? '' : ' — recorded bedroom count ' + rooms),
    original_url:
      layer +
      '/query?where=' +
      encodeURIComponent(query.where[0]).replace(/'/g, '%27') +
      '&outFields=%2A&returnGeometry=true&returnCentroid=true&outSR=4326&f=json',
  })
  await link('property_has_file', 'property', 'file')
  await link('file_has_source_http_request', 'file', gis)
}
