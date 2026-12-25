// The City of Orlando's whole permit dataset in pages, also permits without an issue date or a single parcel.
const url = 'https://data.cityoforlando.net/resource/ryhf-m453.csv';
const fields =
  'permit_number,application_type,worktype,application_status,parcel_number,permit_address,issue_permit_date,final_date';
// The other types are fees, licenses, meetings, reviews and flood certificates. The city also tests in its live system.
const permits =
  "application_type IN ('Building Permit','Demolition Permit','Mechanical Permit','Fire Permit','Electrical','Plumbing','GAS','History','Engineering','Move Permit','Low Voltage Stickers') AND (project_name IS NULL OR upper(project_name) NOT LIKE '%TEST CASE%')";
const limit = 50000;

export async function fetch({ params, tools }) {
  if (Object.keys(params ?? {}).length) throw Error('Unexpected parameters');
  async function get(name, query) {
    const response = await tools.http.request({
      method: 'GET',
      url,
      multiValueQueryString: { $where: [permits], ...query },
    });
    if (response.status !== 200) throw Error('Orlando permit query HTTP ' + response.status);
    await tools.capture.save(name, response);
    return response;
  }
  const count = async (name) =>
    Number((await get(name, { $select: ['count(*)'] })).text().match(/\d+/)?.[0]);
  const total = await count('start');
  if (!(total > 0)) throw Error('Invalid permit count');
  for (let offset = 0; offset < total; offset += limit)
    await get('page-' + String(offset / limit + 1).padStart(3, '0'), {
      $select: [fields],
      $order: ['permit_number'],
      $limit: [String(limit)],
      $offset: [String(offset)],
    });
  if ((await count('end')) !== total) throw Error('The permits changed during the download');
}
