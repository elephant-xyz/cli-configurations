// The accounts that got no tax record only because the certified roll repeats their row.
// assemblers/by_account once left the roll out of an account with more than one row on it, equal rows too, and
// joined an account only when the parcel table had exactly one row for it. The same rule finds these accounts
// here, so none of them has a tax record. The roll repeats a property for each section of a manufactured home;
// those rows are equal in every column, so equal rows are one row.
//
// For one use, on a node whose first join is older than #865. Since then by_account keeps the roll of these accounts,
// so any other node would have their tax records twice. Without the assembly setting
// params: {only_missing_from_first_join: true} nothing is joined.
import { createHash } from 'node:crypto'

const SOURCE = 'wcad_repeated'
// The accounts of the first download without a tax record for this reason: their number, and the SHA-256 of
// their sorted ids, one a line. Tax records have no identity, so a second one for another account would stay
// beside its first: any other list stops the join.
const EXPECTED = { count: 1902, sha256: '748504b8b93f587cbc30b23f619d9019cebdc79ef0d636b6168f3c76c457039e' }

export async function assemble({ sources, params, tools, emit }) {
  if (params?.only_missing_from_first_join !== true) return console.log('only_missing_from_first_join is not set: nothing to join')
  const inputs = sources[SOURCE]
  if (inputs?.length !== 1 || !inputs[0].captures?.length) throw Error('Expected one bulk download')
  // Id -> its rows, with the page and the place of each.
  const read = (table, key) => {
    const rows = new Map()
    for (const from of inputs[0].captures.filter((c) => c.name.startsWith(table + '-')))
      JSON.parse(tools.readText(from)).forEach((row, index) => {
        if (!rows.has(row[key])) rows.set(row[key], [])
        rows.get(row[key]).push({ row, from, index })
      })
    return rows
  }
  const parcels = read('parcels', 'parcelid')
  const found = []
  for (const [id, rows] of read('certified', 'quickrefid')) {
    if (rows.length < 2) throw Error(`The roll has one row for ${id}: it has a tax record already`)
    const equal = rows.every((each) => JSON.stringify(each.row) === JSON.stringify(rows[0].row))
    if (equal && parcels.get(id)?.length === 1) found.push({ id, certified: rows[0], parcel: parcels.get(id)[0] })
  }
  found.sort((a, b) => (a.id < b.id ? -1 : 1))
  const sha256 = createHash('sha256').update(found.map((each) => each.id).join('\n')).digest('hex')
  // Optional: params.verification_ids limits a supervised run to a few accounts.
  if (!params?.verification_ids && (found.length !== EXPECTED.count || sha256 !== EXPECTED.sha256))
    throw Error(`The roll now repeats ${found.length} accounts with one parcel (${sha256}), not the ${EXPECTED.count} without a tax record`)
  for (const { id, ...parts } of found)
    await emit({
      record_key: id,
      parcel: { parcel_identifier: id },
      captures: Object.entries(parts).map(([name, { row, from, index }]) => ({ name, type: 'json', json: [row], provenance: { from, row: index } })),
    })
}
