// One record per permit of one trade: its paged LADBS datasets until 2009, until 2019 and since 2020.
function* rows(text) {
  let header, cells = [];
  // Text is quoted and can hold line feeds. Dates and missing values are not quoted.
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n|$)/gy)) {
    cells.push(quoted?.replaceAll('""', '"') ?? plain);
    if (end === ',') continue;
    if (cells.length === 1 && !cells[0]) break;
    if (!header) header = cells;
    else if (cells.length !== header.length) throw Error('Broken permit row');
    else yield Object.fromEntries(header.map((name, i) => [name, cells[i].trim()]));
    cells = [];
  }
}

export async function assemble({ sources, tools, emit }) {
  const captures = Object.values(sources).flat()[0]?.captures ?? [];
  const counts = {};
  for (const from of captures) {
    const [, dataset, part] = /^(\w{4}-\w{4})-(start|end|page)/.exec(from.name);
    if (from.request?.url !== 'https://data.lacity.org/resource/' + dataset + '.csv') throw Error('Unexpected LADBS request');
    const count = counts[dataset] ??= { page: 0 };
    for (const row of rows(tools.readText(from))) {
      if (part !== 'page') { count[part] = Number(row.count); continue; }
      // The pages are in the order of the number, so this also finds a permit that is there twice.
      if (row.permit_nbr <= count.last) throw Error('Permits of ' + dataset + ' are not in order');
      count.last = row.permit_nbr;
      count.page++;
      await emit({
        record_key: row.permit_nbr,
        captures: [{ name: 'permit-' + dataset, type: 'json', json: row, provenance: { from, row: row.permit_nbr } }],
      });
    }
  }
  for (const [dataset, { start, page, end }] of Object.entries(counts))
    if (start !== page || end !== page) throw Error(`Expected ${start} permits of ${dataset}, got ${page}`);
  if (Object.keys(counts).length !== 3) throw Error('Expected three permit datasets');
}
