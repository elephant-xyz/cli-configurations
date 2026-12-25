// Groups every building permit of the Property Appraiser's Access export by parcel, offline.
const PAGE = 4096
const url = 'https://vcpa.vcgov.org/files/database/CAMA_DATA_EXPORT.zip'
const wantedColumns = {
  PERMITS:
    'PARID TAXYR NUM PERMDT ISSUED_BY STATUS FLAG WHY SUB_TYPE WORK_TYPE WORK_DESC CONTRACTOR AMOUNT OCC_CERT_NBR OCC_DATE COMPL_DATE',
  PARCEL: 'PARID ROLLTYPE ALT_ID LUC APRBLDG LIVUNIT',
  SITUS: 'PARID OWNSEQ ADRNO ADRADD ADRDIR ADRSTR ADRSUF ADRSUF2 UNITNO CITYNAME ZIP1',
}
const catalogPage = 2 // the definition of MSysObjects, which names all other tables
const longValues = 0x4c41564c // "LVAL" where a data page has the number of its table

const u16 = (b, i) => b[i] | (b[i + 1] << 8)
const u32 = (b, i) => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0

function text(b, from, to) {
  // FF FE marks compressed text: one byte per character. A zero byte switches to two, or back.
  const compressed = b[from] === 0xff && b[from + 1] === 0xfe && to - from >= 2
  let narrow = compressed
  let out = ''
  for (let i = compressed ? from + 2 : from; i < to;) {
    if (compressed && b[i] === 0) {
      narrow = !narrow
      i++
    } else {
      check(narrow || i + 1 < to)
      out += String.fromCharCode(narrow ? b[i] : u16(b, i))
      i += narrow ? 1 : 2
    }
  }
  return out
}

/** The named columns of a table definition, and how many rows the table must have. */
function definition(page, names) {
  if (!page || u32(page, 4)) throw Error('Unsupported table definition')
  const count = u16(page, 45)
  const types = 63 + u32(page, 51) * 12
  const columns = {}
  let fixedEnd = 0
  for (let i = 0, at = types + count * 25; i < count; i++) {
    const c = types + i * 25
    const length = u16(page, at)
    if (page[c + 15] & 1 && page[c] !== 1)
      fixedEnd = Math.max(fixedEnd, u16(page, c + 21) + u16(page, c + 23))
    columns[text(page, at + 2, at + 2 + length)] = {
      type: page[c],
      number: u16(page, c + 5),
      variable: page[c + 15] & 1 ? null : u16(page, c + 7),
      fixed: u16(page, c + 21),
    }
    at += 2 + length
  }
  for (const name of names) if (!columns[name]) throw Error('The export has no column ' + name)
  return {
    columns: names.map((name) => [name, columns[name]]),
    count,
    variables: u16(page, 43),
    fixedEnd,
    rows: u32(page, 16),
    read: 0,
  }
}

function check(valid) {
  if (!valid) throw Error('The export has a damaged row')
}

function bounds(page, row) {
  const start = u16(page, 14 + row * 2)
  if (start & 0x4000) throw Error('A row was moved to another page')
  const from = start & 0x1fff
  const end = row ? u16(page, 12 + row * 2) & 0x1fff : PAGE
  check(row < u16(page, 12) && from >= 14 + u16(page, 12) * 2 && from <= end && end <= PAGE)
  return { deleted: !!(start & 0x8000), from, end }
}

function read(type, page, from, to, memos) {
  const view = new DataView(page.buffer, page.byteOffset, page.length)
  if (type === 4) return view.getInt32(from, true)
  if (type === 7) return view.getFloat64(from, true)
  // Days since 1899-12-30
  if (type === 8)
    return new Date(Math.round((view.getFloat64(from, true) - 25569) * 86400000))
      .toISOString()
      .slice(0, 10)
  if (type === 10) return text(page, from, to)
  if (type !== 12) throw Error('Unexpected column type ' + type)
  check(to - from >= 12)
  const size = u32(page, from)
  const length = size & 0x3fffffff
  if (size & 0x80000000) {
    check(length === to - from - 12)
    return text(page, from + 12, to)
  }
  const memo = memos.get(u32(page, from + 4) >>> 8)
  if (!(size & 0x40000000) || !memo) throw Error('Unsupported long text')
  const { deleted, from: start, end } = bounds(memo, page[from + 4])
  check(!deleted && length === end - start)
  return text(memo, start, end)
}

function* rowsOf(page, table, memos) {
  for (let row = 0, rows = u16(page, 12); row < rows; row++) {
    const { deleted, from, end } = bounds(page, row)
    if (deleted) continue
    const count = u16(page, from)
    const present = end - Math.ceil(count / 8)
    check(count === table.count && present - 2 >= from + 2)
    const variables = u16(page, present - 2)
    check(variables === table.variables)
    // The variable values lie between the fixed ones and the list of their offsets.
    const list = present - 4 - variables * 2
    check(list >= from + 2)
    const offset = (i) => from + u16(page, list + (variables - i) * 2)
    check(offset(0) === from + 2 + table.fixedEnd && offset(variables) === list)
    const record = {}
    for (const [name, { type, number, variable, fixed }] of table.columns) {
      record[name] = null
      if (!(page[present + (number >> 3)] & (1 << (number & 7)))) {
        check(variable === null || offset(variable) === offset(variable + 1))
        continue
      }
      const start = variable === null ? from + 2 + fixed : offset(variable)
      const stop = variable === null ? start + (type === 4 ? 4 : 8) : offset(variable + 1)
      check(start >= from + 2)
      check(start <= stop && stop <= (variable === null ? offset(0) : list))
      record[name] = read(type, page, start, stop, memos)
    }
    table.read++
    yield record
  }
}

const sortKey = ({ PERMDT, NUM }) => (PERMDT ?? '') + ' ' + (NUM ?? '')
const byDateAndNumber = (a, b) => (sortKey(a) < sortKey(b) ? -1 : Number(sortKey(a) > sortKey(b)))

export async function assemble({ sources, params, tools, emit }) {
  const captures = sources.cama_export?.[0]?.captures
  const file = captures?.[0]
  if (
    sources.cama_export?.length !== 1 ||
    captures.length !== 1 ||
    file.request?.method !== 'GET' ||
    file.request.url !== url
  )
    throw Error('Expected one Volusia CAMA export')
  const ids = params?.verification_ids
  if (
    Object.keys(params || {}).some((k) => k !== 'verification_ids') ||
    (ids !== undefined && (!Array.isArray(ids) || !ids.length))
  )
    throw Error('Invalid verification_ids')
  const members = tools.listZipMembers(file)
  if (members.length !== 1 || !/\.accdb$/i.test(members[0].name))
    throw Error('Expected one Access file in the export')
  const member = members[0].name

  function* pages() {
    let number = 0
    for (const { bytes } of tools.openChunks({ capture: file, member }, { chunkBytes: 4 << 20 }))
      for (let at = 0; at < bytes.length; at += PAGE)
        yield [number++, bytes.subarray(at, at + PAGE)]
    if (number * PAGE !== members[0].size) throw Error('The Access file is cut off')
  }

  // First pass: table definitions, table names and the pages with long texts.
  const definitions = new Map()
  const memos = new Map()
  const names = []
  for (const [number, page] of pages()) {
    if (!number) {
      if (String.fromCharCode(...page.subarray(4, 19)) !== 'Standard ACE DB')
        throw Error('Expected an Access 2007 database')
    } else if (page[0] === 2) definitions.set(number, page.slice())
    else if (page[0] !== 1) continue
    else if (u32(page, 4) === longValues) memos.set(number, page.slice())
    else if (u32(page, 4) === catalogPage) names.push(page.slice())
  }
  const catalog = definition(definitions.get(catalogPage), ['Id', 'Name', 'DateCreate'])
  const tables = new Map()
  let exported
  for (const page of names)
    for (const { Id, Name, DateCreate } of rowsOf(page, catalog)) {
      const name = Name.replace(/^VCPA_CAMA_/, '')
      if (!Object.hasOwn(wantedColumns, name) || !definitions.has(Id)) continue
      tables.set(Id, { name, ...definition(definitions.get(Id), wantedColumns[name].split(' ')) })
      if (name === 'PERMITS') exported = DateCreate
    }
  if (
    [...tables.values()]
      .map(({ name }) => name)
      .sort()
      .join() !== Object.keys(wantedColumns).sort().join()
  )
    throw Error('Expected one table each of ' + Object.keys(wantedColumns).join(', '))

  const wanted = ids && new Set(ids)
  const stats = { permits: 0, parcels: 0, permits_without_a_parcel: 0 }
  const store = tools.createSpillStore({ buckets: 256 })
  try {
    for (const [, page] of pages()) {
      const table = page[0] === 1 && tables.get(u32(page, 4))
      if (!table) continue
      for (const row of rowsOf(page, table, memos)) {
        row.PARID = String(row.PARID)
        if (table.name !== 'PARCEL' || row.ROLLTYPE === 'REAL')
          store.put(row.PARID, [table.name, row])
      }
    }
    for (const { name, rows, read } of tables.values())
      if (rows !== read) throw Error(`${name} has ${rows} rows, but ${read} were read`)

    for (let bucket = 0; bucket < store.bucketCount; bucket++) {
      const groups = new Map()
      for (const {
        key,
        value: [name, row],
      } of store.readBucket(bucket)) {
        if (!groups.has(key)) groups.set(key, { PERMITS: [], PARCEL: [], SITUS: [] })
        groups.get(key)[name].push(row)
      }
      for (const [PARID, { PERMITS, PARCEL, SITUS }] of groups) {
        if (!PERMITS.length) continue
        if (PARCEL.length > 1) throw Error('A parcel is listed twice')
        PERMITS.sort(byDateAndNumber)
        // Rows without a number are further addresses; the county's own map shows the first number.
        SITUS.sort((a, b) => (a.OWNSEQ ?? 1e9) - (b.OWNSEQ ?? 1e9))
        const parcel = PARCEL[0] ?? null
        const save = async (record_key, permits) => {
          if (wanted && !wanted.delete(record_key)) return
          await emit({
            record_key,
            parcel: { parcel_identifier: parcel?.ALT_ID ?? PARID },
            captures: [
              {
                name: 'permits',
                type: 'json',
                json: { exported, parcel, situs: SITUS, permits },
                provenance: { from: file, member, selector: 'PARID = ' + PARID },
              },
            ],
          })
          stats.permits += permits.length
        }
        if (parcel) {
          await save(parcel.ALT_ID, PERMITS)
          stats.parcels++
        } else {
          // The lexicon links a permit to a bare parcel number only one at a time.
          for (const [i, permit] of PERMITS.entries()) await save(`${PARID}-${i + 1}`, [permit])
          stats.permits_without_a_parcel += PERMITS.length
        }
      }
    }
  } finally {
    store.close()
  }
  const total = [...tables.values()].find(({ name }) => name === 'PERMITS').rows
  if (wanted?.size) throw Error(`${wanted.size} verification_ids have no permits`)
  if (!wanted && stats.permits !== total)
    throw Error(`${stats.permits} of ${total} permits were grouped`)
  console.log(JSON.stringify(stats))
}
