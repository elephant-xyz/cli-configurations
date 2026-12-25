// All permits of the City of Los Angeles (LADBS) in pages. The windows leave out the issue dates that source
// `permits` reads one by one, so that no permit comes from both. Change them only together with its `periods`.
const datasets = [
  ['e67z-kt2n', "issue_date < '2010-01-01'"],
  ['dyxf-7hc4', "issue_date < '2019-01-01'"],
  ['pi9x-tg5x', "issue_date >= '2024-01-24' AND issue_date < '2026-12-12'"],
  ['h8me-eag6', "issue_date < '2010-01-01'"],
  ['yaaf-cyfa', "issue_date < '2020-01-01'"],
  ['ysqd-apz7', "issue_date < '2026-12-12'"],
  ['mcip-sa6g', "issue_date < '2010-01-01'"],
  ['5m3t-xjex', "issue_date < '2020-01-01'"],
  ['67is-svtd', "issue_date < '2026-12-12'"],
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
    const count = async name =>
      Number((await get(name, { $select: ['count(*)'] })).text().match(/\d+/)?.[0]);
    const total = await count('start');
    if (!(total > 0)) throw Error('Invalid permit count');
    for (let offset = 0; offset < total; offset += limit)
      await get('page-' + String(offset / limit + 1).padStart(3, '0'), {
        $select: [fields], $order: ['permit_nbr'], $limit: [String(limit)], $offset: [String(offset)],
      });
    if (await count('end') !== total) throw Error('The permits changed during the download');
  }
}
