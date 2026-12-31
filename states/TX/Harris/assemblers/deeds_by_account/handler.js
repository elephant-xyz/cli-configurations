// Join each real property account to its recorded deeds. Both members of the HCAD file are sorted by the 13-digit
// account, so they are read side by side. The Sales History group holds one sale per record, so each day with a deed gives
// one. An account without a deed has no recorded transfer and gives no record.
// Owner names and mailing addresses stay behind: the Sales History group has no place for them.
const accountFields = ['acct', 'yr', 'str_num', 'str', 'str_unit', 'site_addr_1', 'site_addr_2', 'site_addr_3', 'state_class', 'bld_ar', 'bld_val',
  'lgl_1', 'lgl_2', 'lgl_3', 'lgl_4']
const deedFields = ['acct', 'dos', 'clerk_yr', 'clerk_id', 'deed_id']

function* accounts(reader, columns, stats) {
  let header, last = '', group = null
  for (const { line, text } of reader) {
    if (!header) {
      header = text.split('\t')
      if (columns.some(c => !header.includes(c))) throw Error('Unexpected HCAD columns')
      continue
    }
    if (!text) continue
    const key = text.slice(0, text.indexOf('\t')).trim()
    if (!/^\d{13}$/.test(key) || key < last) throw Error('Invalid or unordered HCAD account at line ' + line)
    stats.rows++
    if (key === last) { group.lines.push({ line, text }); continue }
    if (group) yield group
    group = { key, header, lines: [{ line, text }] }
    last = key
  }
  if (group) yield group
}

// MM/DD/YYYY. HCAD writes 12/30/1899 for an unknown date.
function day(text) {
  const [, month, date, year] = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(text) ?? []
  const iso = year + '-' + month + '-' + date
  const time = new Date(iso + 'T00:00:00Z')
  return year >= 1800 && iso !== '1899-12-30' && time.getTime() && time.toISOString().slice(0, 10) === iso && time <= new Date() ? iso : null
}

function record({ header }, { text }, columns) {
  const cells = text.split('\t')
  // A mailing name can hold a tab of its own. It is the third column, before every column used here.
  if (cells.length === header.length + 1 && header[2] === 'mailto') cells.splice(2, 1)
  if (cells.length !== header.length) throw Error('Invalid HCAD row for account ' + cells[0].trim())
  return Object.fromEntries(columns.map(c => [c, cells[header.indexOf(c)].trim()]))
}

export async function assemble({ sources, params, tools, emit }) {
  const capture = sources.account_files?.[0]?.captures?.[0]
  if (sources.account_files?.length !== 1 || sources.account_files[0].captures.length !== 1 || capture.name !== 'real-acct-owner' ||
      capture.request?.url !== 'https://download.hcad.org/data/CAMA/2026/Real_acct_owner.zip') throw Error('Expected one HCAD account file')
  const { verification_ids: ids, ...extra } = params ?? {}
  if (Object.keys(extra).length || (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 60 ||
      !ids.every(id => /^\d{13}$/.test(id))))) throw Error('Expected up to 60 Harris verification accounts')
  const open = member => tools.openLines({ capture, member }, { encoding: 'latin1' })
  const stats = { records: 0, accounts_with_sales: 0, undated_deeds: 0, accounts: { rows: 0 }, deeds: { rows: 0 }, deeds_without_account: 0 }
  const accountLines = open('real_acct.txt'), deedLines = open('deeds.txt')
  try {
    const roll = accounts(accountLines, accountFields, stats.accounts)
    let account = roll.next().value
    for (const deeds of accounts(deedLines, deedFields, stats.deeds)) {
      while (account && account.key < deeds.key) account = roll.next().value
      if (account?.key !== deeds.key) { stats.deeds_without_account++; continue }
      if (account.lines.length > 1) throw Error('Repeated HCAD account ' + account.key)
      if (ids && !ids.includes(account.key)) continue
      const row = record(account, account.lines[0], accountFields)
      const days = new Map()
      for (const { line, text } of deeds.lines) {
        const deed = record(deeds, { text }, deedFields)
        const date = day(deed.dos)
        if (!date) stats.undated_deeds++
        else if (days.has(date)) days.get(date).push({ line, deed })
        else days.set(date, [{ line, deed }])
      }
      for (const [date, rows] of days) {
        await emit({
          record_key: account.key + ':' + date,
          parcel: { parcel_identifier: account.key },
          captures: [{
            name: 'account', type: 'json', json: row,
            provenance: { from: capture, member: 'real_acct.txt', line: account.lines[0].line },
          }, {
            name: 'deeds', type: 'json', json: { deeds: rows.map(({ deed }) => deed) },
            provenance: { from: capture, member: 'deeds.txt', lines: rows.map(({ line }) => line) },
          }],
        })
        stats.records++
      }
      stats.accounts_with_sales += days.size > 0
    }
    // Read the rest of the roll, so that a cut file never passes for a short one.
    while (account) account = roll.next().value
    if (stats.accounts.rows < 1500000 || stats.deeds.rows < 2000000) throw Error('Incomplete HCAD file')
    if (ids && stats.accounts_with_sales !== new Set(ids).size) throw Error('Expected a deed for every verification account')
    console.log(JSON.stringify(stats))
  } finally { accountLines.close(); deedLines.close() }
}
