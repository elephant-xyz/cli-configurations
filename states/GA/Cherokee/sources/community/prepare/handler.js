// The Community "My Property" search labels REALKEY as Property ID.
const endpoint = 'https://community.spatialest.com/ga/cherokee/data/ajaxcalls/db/getData.php';
const form = (id) => 'qtype=assessment_info&field=prc_search%3Aid&value=' + id;
function record(rows, id) {
  if (!Array.isArray(rows) || rows.length !== 1) throw Error('Expected a single Cherokee assessment');
  const d = rows[0];
  if (
    d.REALKEY !== id ||
    d.property_i !== id ||
    typeof d.PARCEL_NO !== 'string' ||
    !/^\d{2}[A-Z]\d{2}[A-Z]?\d{3}(?:\d{2,3})?[A-Z]?$/.test(d.PARCEL_NO)
  )
    throw Error('Conflicting property ID or missing tax parcel number');
  if (
    !Array.isArray(d.imprv) ||
    !Array.isArray(d.saleshistory) ||
    d.imprv.some((b) => b.REALKEY !== id) ||
    d.saleshistory.some((s) => s.id !== id)
  )
    throw Error('Wrong building or transfer record');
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
  const res = await tools.http.request({
    url: endpoint,
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form(id),
  });
  if (res.status !== 200) throw Error('Community assessment HTTP ' + res.status);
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
