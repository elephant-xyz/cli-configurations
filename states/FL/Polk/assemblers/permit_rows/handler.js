// One record per permit line of the Polk appraiser's permit file, with the site address of its parcel.
const files = {
  permit: 'PARCEL_ID ID AGENCY_NAME PERMIT_NUM STATUS STATUS_DSCR DSCR PERMIT_TYPE ISSUE_DT FINAL_DT YR EST_VAL CO_DT SITE_NUM SITE_PFX SITE_STR SITE_TP SITE_APT'.split(' '),
  site: 'PARCEL_ID LN_NUM BLD_NUM STR STR_PFX STR_NUM STR_NUM_SFX STR_SFX STR_SFX_DIR STR_UNIT ZIP CITY'.split(' '),
}

// All fields are quoted, but quotes and line feeds inside a description are not escaped.
function* rows(tools, captures, name) {
  const capture = captures.find(c => c.name === name)
  if (capture?.request?.method !== 'GET' || capture.request.url !== 'https://www.polkflpa.gov/FTPPage/downloader.ashx' ||
      capture.request.multiValueQueryString?.filename?.join() !== 'ftp_' + name + '.zip')
    throw Error('Unexpected Polk ' + name + ' download')
  const member = 'FTP_CAMA/ftp_' + name + '.txt'
  const columns = files[name]
  let open = '', first, header
  for (const { line, text } of tools.openLines({ capture, member }, { encoding: 'latin1' })) {
    if (!open) first = line
    open += (open && '\n') + text
    const cells = open.slice(1, -1).split('","')
    if (cells.length < columns.length || open.at(-1) !== '"') continue
    if (cells.length > columns.length || open[0] !== '"') throw Error('Unexpected ' + name + ' line ' + first)
    open = ''
    if (!header) {
      header = cells.join()
      if (header !== columns.join()) throw Error('Unexpected header of ' + member)
      continue
    }
    const row = Object.fromEntries(columns.map((column, i) => [column, cells[i].trim()]))
    if (!/^\d{18}$/.test(row.PARCEL_ID)) throw Error('Invalid parcel number on ' + name + ' line ' + first)
    yield { line: first, row }
  }
  if (open || !header) throw Error('Incomplete ' + member)
}

// The appraiser logs his own work in the same file under the year, a date, FC (field check) or a word. Permits have the
// agency's number, also on lines typed as inspections. A year counts on a line typed NEW or ADDN that is no check.
function isPermit({ PERMIT_TYPE, PERMIT_NUM, DSCR }) {
  const number = PERMIT_NUM.toUpperCase()
  if (!/\d/.test(number) || /FC|CHE?C?K|REVIEW|SPLIT|INSP|TRIM|^DE \d{4}$|^(?:[RCL]INS|LND|AGRI|AGPM|AGLI|AGCP|EXINV)/.test(number)) return false
  const year = /^(?:199|20[0-2])\d(?!\d|[\s-]+(?!0000\d$)\d{3}|-\d+-\d)/.test(number)
  return / (?:NEW|ADDN)$/i.test(PERMIT_TYPE) ? !year || !/\b(?:RE-?)?CH?(?:EC)?K\b|REVIEW/i.test(DSCR)
    : !year && /\d.*\d/.test(number) && !/^(?:RES|COM|LAND|IMG|AG) /.test(number)
}
const isDone = row => [row.FINAL_DT, row.CO_DT].some(date => /^(?:19[2-9]|20)/.test(date) && date >= row.ISSUE_DT)

const unitOf = text => text.toUpperCase().replace(/^(?:#|APT|UNIT|STE\.?|LOT)\s*#?/, '').trim()
// The permit's column for the unit also holds ZIP codes and the end of the street.
function permitUnit({ SITE_APT, SITE_STR }) {
  const unit = unitOf(SITE_APT) || / (?:(?:APT|UNIT|SUITE|STE|LOT|BLDG) #?|# ?)([A-Z0-9-]+)$/.exec(SITE_STR.toUpperCase())?.[1]
  return /^(?!33\d{3}$).*\d|^[^NESW]$/.test(unit) ? unit : null
}

// What the parcel's site lines for this permit agree on. A number, unit or direction that is not on the parcel gives no site.
function siteOf(permit, unit, sites) {
  // A range is not one house number, and a longer number starts the parcel number.
  const [, number, part] = /^([1-9]\d{0,5})(?:[ -]?([A-Z]|\d\/\d))?[`-]*$/i.exec(permit.SITE_NUM) ?? /^([1-9]\d*) /.exec(permit.SITE_STR) ?? []
  const way = /^(?:[NS][EW]?|[EW])$/.test(permit.SITE_PFX) && permit.SITE_PFX
  let found = sites.filter(row => (!number || row.STR_NUM === number) &&
    (!part || row.STR_NUM_SFX === part) &&
    (!way || !(row.STR_PFX || row.STR_SFX_DIR) || [row.STR_PFX, row.STR_SFX_DIR].includes(way)))
  if (unit) {
    const same = found.filter(row => unitOf(row.STR_UNIT) === unit)
    found = same.length ? same : found.filter(row => !row.STR_UNIT)
  }
  if (!found.length) return null
  const site = { ...found[0] }
  for (const row of found) for (const column in site) if (row[column] !== site[column]) site[column] = ''
  return site
}

export async function assemble({ sources, params, tools, emit }) {
  const captures = sources.permit_file?.[0]?.captures
  if (sources.permit_file?.length !== 1 || captures?.length !== 2) throw Error('Expected one Polk permit download')
  const ids = params?.verification_ids
  if (Object.keys(params ?? {}).some(key => key !== 'verification_ids') ||
      (ids !== undefined && !(Array.isArray(ids) && ids.length && ids.every(id => /^\d{18}$/.test(id)))))
    throw Error('Expected only verification_ids')
  const from = captures.find(c => c.name === 'permit')
  const siteRequest = captures.find(c => c.name === 'site')?.request
  const kept = new Set()
  const voided = []
  const seen = new Set()
  const stats = { lines: 0, not_a_permit: 0, void: 0, records: 0 }
  const store = tools.createSpillStore({ buckets: 256 })
  const keep = entry => {
    const { PARCEL_ID, PERMIT_NUM } = entry.permit
    // BLD numbers are Lakeland's. The city's own list, source `permits`, calls its evidence `permit`. The same name on
    // one line of that number makes the publication keep one of the two. See publication_identities.
    entry.name = /^BLD\d\d-\d+$/.test(PERMIT_NUM) && !kept.has(PERMIT_NUM) ? 'permit' : 'permit-' + PARCEL_ID + '-' + entry.permit.ID
    kept.add(PERMIT_NUM)
    if (!ids || ids.includes(PARCEL_ID)) store.put(PARCEL_ID, entry)
  }
  try {
    for (const { line, row } of rows(tools, captures, 'permit')) {
      stats.lines++
      const key = row.PARCEL_ID + '-' + row.ID
      if (!/^\d+$/.test(row.ID) || seen.has(key)) throw Error('Repeated permit line ' + line)
      seen.add(key)
      if (!isPermit(row)) stats.not_a_permit++
      else if (row.STATUS_DSCR === 'Void') voided.push({ line, permit: row })
      else keep({ line, permit: row })
    }
    // A void line counts when its work was finished and no other line has the permit.
    for (const entry of voided)
      if (isDone(entry.permit) && !kept.has(entry.permit.PERMIT_NUM)) keep(entry)
      else stats.void++
    for (const { row } of rows(tools, captures, 'site'))
      if (!ids || ids.includes(row.PARCEL_ID)) store.put(row.PARCEL_ID, row)
    for (let bucket = 0; bucket < store.bucketCount; bucket++) {
      const sites = new Map()
      const permits = []
      for (const { key, value } of store.readBucket(bucket)) {
        if (value.permit) permits.push(value)
        else if (sites.has(key)) sites.get(key).push(value)
        else sites.set(key, [value])
      }
      for (const { line, name, permit } of permits) {
        const key = permit.PARCEL_ID + '-' + permit.ID
        const unit = permitUnit(permit)
        await emit({
          record_key: key,
          parcel: { parcel_identifier: permit.PARCEL_ID },
          captures: [{
            name, type: 'json',
            json: { permit, unit, site: siteOf(permit, unit, sites.get(permit.PARCEL_ID) ?? []), site_request: siteRequest },
            provenance: { from, member: 'FTP_CAMA/ftp_permit.txt', line, note: 'site: ftp_site.zip, PARCEL_ID ' + permit.PARCEL_ID },
          }],
        })
        stats.records++
      }
    }
    if (!stats.records) throw Error('No Polk permits')
    console.log(JSON.stringify(stats))
  } finally { store.close() }
}
