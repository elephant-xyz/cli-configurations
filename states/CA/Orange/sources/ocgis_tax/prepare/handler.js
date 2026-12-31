const layer = 'https://www.ocgis.com/arcpub/rest/services/Treasurer_Tax_Collector/TTC/MapServer/0'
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
        b?.assessment !== id ||
        ['situs', 'alv', 'aiv', 'tav', 'ta', 'apn2', 'VPB'].some((k) => b[k] !== a[k]),
    ) ||
    a.apn2 !== id.replace(/-/g, '') ||
    (a.VPB && a.VPB !== 'http://tax.ocgov.com/tcweb/search_parcel.asp?t_parcel_no=' + id)
  )
    throw Error('Missing, incomplete or conflicting parcel')
  const address = situs(a.situs)
  return { a, address, pieces: outlines(features) }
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
function rollYear(data) {
  const m = /^(\d{4})-(\d{4}) Secured Property Tax Information$/.exec(data.name)
  if (
    data.error ||
    data.id !== 0 ||
    !m ||
    +m[2] !== +m[1] + 1 ||
    data.displayField !== 'assessment'
  )
    throw Error('Missing secured tax year')
  return Number(m[1])
}
export async function fetch({ input, params, tools }) {
  if (
    Object.keys(params ?? {}).length ||
    !input ||
    Object.keys(input).join() !== 'parcel_id' ||
    typeof input.parcel_id !== 'string' ||
    !/^(?:\d{8}|\d{3}-\d{3}-\d{2})$/.test(input.parcel_id)
  )
    throw Error('Expected only a string parcel_id')
  const id = input.parcel_id.replace(/^(\d{3})(\d{3})(\d{2})$/, '$1-$2-$3')
  if (id === '000-000-00') throw Error('Invalid parcel identifier')
  const response = await tools.http.get(
    layer +
      '/query?where=' +
      encodeURIComponent("assessment='" + id + "'") +
      '&outFields=*&returnGeometry=true&outSR=4326&f=json',
  )
  if (response.status !== 200) throw Error('OCGIS HTTP ' + response.status)
  record(response.json(), id)
  const roll = await tools.http.get(layer + '?f=json')
  if (roll.status !== 200) throw Error('Missing roll metadata')
  rollYear(roll.json())
  await tools.capture.save('roll', roll)
  await tools.capture.save('parcel', response)
}
