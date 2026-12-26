// City of Canton GIS, Property Value with Percentage Change (CC BY-NC-ND 4.0).
// Review the item license and county GIS terms before redistribution.
const endpoint =
  'https://services6.arcgis.com/dpaY3zboICQILFY5/arcgis/rest/services/Property_Value_TY2024/FeatureServer/0/query';
function record(j, id) {
  if (j.error || j.exceededTransferLimit || j.features?.length !== 1)
    throw Error('Expected one Canton property');
  const t = j.features[0].attributes;
  const parcel_identifier = t.TINNoSpace;
  if (
    String(t.PropertyReal_ID) !== id ||
    t.Real_ID_Link?.split('/').at(-1) !== id ||
    typeof parcel_identifier !== 'string' ||
    !/^\d{2}[A-Z]\d{2}[A-Z]?\d{3}(?:\d{2,3})?[A-Z]?$/.test(parcel_identifier) ||
    t.Tax_Link?.split('map_code=').at(-1)?.replaceAll(' ', '') !== parcel_identifier ||
    [t.TIN, t.parcel_no].some((n) => n?.replaceAll(' ', '') !== parcel_identifier) ||
    !/^\d\d-\d{4}-\d{4}$/.test(t.PIN) ||
    t.PIN !== t.PARCEL_NO2 ||
    t.PIN !== [t.LandDistrict, t.LandLot, t.UniqueID].join('-')
  )
    throw Error('Conflicting Canton identifiers');
}

function selector(input, params) {
  if (
    !input ||
    Object.keys(input).join() !== 'parcel_id' ||
    typeof input.parcel_id !== 'string' ||
    !/^[1-9]\d{0,8}$/.test(input.parcel_id) ||
    Object.keys(params ?? {}).length
  )
    throw Error('Expected only parcel_id as a Cherokee Property ID string');
  return input.parcel_id;
}

async function acquireParcel({ input, tools, params }) {
  const id = selector(input, params);
  const res = await tools.http.get(
    endpoint + '?f=json&outFields=*&returnGeometry=false&where=PropertyReal_ID%3D' + id,
  );
  if (res.status !== 200) throw Error('Canton HTTP ' + res.status);
  record(res.json(), id);
  await tools.capture.save('property', res);
}

// Direct CSV selectors remain strings, including padding and leading zeroes.
export async function fetch(context) {
  const row = context.input
  const keys = row && typeof row === 'object' && !Array.isArray(row) ? Object.keys(row) : []
  if (keys.length !== 1 || !['request_identifier', 'parcel_id'].includes(keys[0]) ||
      typeof row[keys[0]] !== 'string' || !row[keys[0]].trim()) {
    throw Error('INVALID_PARCEL_SELECTOR')
  }
  return acquireParcel({ ...context, input: { parcel_id: row[keys[0]] } })
}
