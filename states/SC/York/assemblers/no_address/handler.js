// The parcels that assemblers/by_account leaves out only because the county has no address for them.
// All its other rules hold here too: a parcel number of ten digits that all tables agree on, and an account of its
// own. Manufactured homes, hangars and other accounts without such a number stay out.
//
// A parcel that lost its address since the first join looks the same, and would replace its published record with less.
// So the parcels are pinned: none of these had a record on 26 December 2026. Any other list stops the join before its
// first record.
import { createHash } from 'node:crypto'

// Their number, and the SHA-256 of their sorted numbers, one a line.
const EXPECTED = { count: 7829, sha256: '4695e44e1dcd1887fc53a8cdf06afdb89751ae10cc25f04c4694379d2e9e941c' }
const SOURCE = 'patriot_no_address'
const TABLES = {
  parcels: 'AprAccNum', propmain: 'PropertyID', ownership: 'PropertyID', land: 'PropertyID', buildings: 'PropertyID',
  buildingsketcharea: 'Propertyid', sfyi: 'PropertyID', deedhistory: 'propertyid',
}

export async function assemble({ sources, params, tools, emit }) {
  const inputs = sources[SOURCE]
  if (inputs?.length !== 1 || !inputs[0].captures?.length) throw Error('Expected one York download')
  // The accounts of each page, with their rows. A page can end inside an account; the next one then starts with that
  // whole account again, so the last page that has an account is the one to use.
  function* read(table) {
    const key = TABLES[table]
    let from
    for (let n = 1; (from = inputs[0].captures.find((c) => c.name === table + '-' + n)); n++) {
      const accounts = new Map()
      JSON.parse(tools.readText(from)).features.forEach((row, at) => {
        const account = row.attributes[key]
        if (!accounts.has(account)) accounts.set(account, { from, row: at, features: [] })
        accounts.get(account).features.push(row)
      })
      yield { from, accounts }
    }
  }

  const accounts = new Map()
  for (const page of read('parcels'))
    for (const [account, { features }] of page.accounts)
      accounts.set(account, features.map(({ attributes: p }) => ({
        account, id: p.TAXMAPID, valued: p.AprTotVal > 0,
        left: features.length === 1 && p.ParcelID === p.TAXMAPID && !p.PropertyAddress?.trim(),
      })))
  const parcels = new Map()
  for (const each of [...accounts.values()].flat()) parcels.set(each.id, [...(parcels.get(each.id) ?? []), each])
  const chosen = new Map()
  for (const [id, rows] of parcels) {
    if (typeof id !== 'string' || !/^(?!0+$)\d{10}$/.test(id) || !rows.every((each) => each.left)) continue
    // One number can have two accounts, one of them empty.
    const found = rows.length > 1 ? rows.filter((each) => each.valued) : rows
    if (found.length === 1) chosen.set(found[0].account, id)
  }

  const sha256 = createHash('sha256').update([...chosen.values()].sort().join('\n')).digest('hex')
  // Optional: params.verification_ids limits a supervised run to a few parcels.
  if (!params?.verification_ids && (chosen.size !== EXPECTED.count || sha256 !== EXPECTED.sha256))
    throw Error(`The county now has ${chosen.size} parcels without an address (${sha256}), not the ${EXPECTED.count} without a record`)

  const captures = new Map([...chosen.keys()].map((account) => [account, {}]))
  for (const table of Object.keys(TABLES)) {
    let first = true
    for (const page of read(table)) {
      const start = Math.min(...page.accounts.keys())
      for (const [account, parts] of captures) {
        const found = page.accounts.get(account)
        if (found) parts[table] = found
        // Without a row: the page where it would be.
        else if (first || (account >= start && !parts[table].features.length)) parts[table] = { from: page.from, features: [] }
      }
      first = false
    }
    if (first) throw Error('No page of ' + table)
  }
  const stats = { emitted: 0, other_parcel_number: 0 }
  for (const [account, id] of [...chosen].sort(([a], [b]) => a - b)) {
    const parts = Object.entries(captures.get(account))
    if (parts.some(([, { features }]) => features.some(({ attributes: a }) => a.ParcelID != null && a.ParcelID !== id))) {
      stats.other_parcel_number++
      continue
    }
    await emit({
      record_key: id, parcel: { parcel_identifier: id },
      captures: parts.map(([name, { from, row, features }]) => ({ name, type: 'json', json: { features }, provenance: { from, ...(row === undefined ? {} : { row }) } })),
    })
    stats.emitted++
  }
  if (!stats.emitted) throw Error('No parcel without an address')
  console.log(JSON.stringify(stats))
}
