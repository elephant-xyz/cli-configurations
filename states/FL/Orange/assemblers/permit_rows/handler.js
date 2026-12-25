// One record per permit of the City of Orlando's paged dataset.
const url = 'https://data.cityoforlando.net/resource/ryhf-m453.csv';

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
  if (captures.some((c) => c.request?.url !== url)) throw Error('Unexpected Orlando request');
  const count = (name) => Number([...rows(tools.readText(captures.find((c) => c.name === name)))][0].count);
  const total = count('start');
  let records = 0;
  for (const from of captures.filter((c) => c.name.startsWith('page-')))
    for (const row of rows(tools.readText(from))) {
      records++;
      await emit({
        record_key: row.permit_number,
        captures: [{ name: 'permit', type: 'json', json: row, provenance: { from, row: row.permit_number } }],
      });
    }
  if (!total || records !== total || count('end') !== total) throw Error('Expected ' + total + ' permits, got ' + records);
  console.log(JSON.stringify({ records }));
}
