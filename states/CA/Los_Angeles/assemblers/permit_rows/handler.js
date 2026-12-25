// One record per permit of the paged LADBS datasets.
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
  const captures = sources.permit_pages?.[0]?.captures ?? [];
  let expected = 0, records = 0;
  for (const from of captures) {
    const [, dataset, part] = /^(\w{4}-\w{4})-(start|end|page)/.exec(from.name);
    if (from.request?.url !== 'https://data.lacity.org/resource/' + dataset + '.csv') throw Error('Unexpected LADBS request');
    if (part === 'start') expected += Number([...rows(tools.readText(from))][0].count);
    if (part !== 'page') continue;
    for (const row of rows(tools.readText(from))) {
      records++;
      await emit({
        record_key: row.permit_nbr,
        captures: [{ name: 'permit-' + dataset, type: 'json', json: row, provenance: { from, row: row.permit_nbr } }],
      });
    }
  }
  if (!records || records !== expected) throw Error('Expected ' + expected + ' permits, got ' + records);
  console.log(JSON.stringify({ records }));
}
