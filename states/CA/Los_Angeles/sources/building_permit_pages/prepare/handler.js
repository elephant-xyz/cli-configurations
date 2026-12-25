// Building permits of the City of Los Angeles (LADBS) in pages. The windows leave out the issue dates that source
// `permits` reads one by one, so that no permit comes from both. Change them only together with its `periods`.
const datasets = [
  ['e67z-kt2n', "issue_date < '2010-01-01'"],
  ['dyxf-7hc4', "issue_date < '2019-01-01'"],
  ['pi9x-tg5x', "issue_date >= '2024-01-24' AND issue_date < '2026-12-12'"],
];
const fields =
  'permit_nbr,primary_address,zip_code,apn,permit_group,permit_type,submitted_date,issue_date,status_desc,status_date,work_desc,solar';
const limit = 50000;

export async function fetch({ params, tools }) {
  if (Object.keys(params ?? {}).length) throw Error('Unexpected parameters');
  for (const [dataset, where] of datasets) {
    async function get(name, query) {
      const response = await tools.http.request({
        method: 'GET',
        url: 'https://data.lacity.org/resource/' + dataset + '.csv',
        multiValueQueryString: { $where: [where], ...query },
      });
      if (response.status !== 200) throw Error('LADBS HTTP ' + response.status);
      await tools.capture.save(dataset + '-' + name, response);
      return response;
    }
    // The city writes its datasets anew once a week. The time shows it even if the count stays the same.
    const state = async name => (await get(name, { $select: ['count(*),max(:updated_at)'] })).text();
    const start = await state('start');
    const total = Number(/\d+/.exec(start)?.[0]);
    if (!(total > 0)) throw Error('Invalid permit count');
    for (let offset = 0; offset < total; offset += limit)
      await get('page-' + String(offset / limit + 1).padStart(3, '0'), {
        $select: [fields], $order: ['permit_nbr'], $limit: [String(limit)], $offset: [String(offset)],
      });
    if (await state('end') !== start) throw Error('The permits changed during the download');
  }
}
