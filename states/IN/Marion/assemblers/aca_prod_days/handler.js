// Splits the export of a day into its issued permits. Each keeps the header and its own line, as exported.
const header = 'Date|Case Number|Case Type|Status|Address|Short Notes|'

function parse(text) {
  const rows = []
  let quoted = false, row = [], field = '', start = 0
  const end = (at) => {
    row.push(field.trim())
    rows.push({ fields: row, text: text.slice(start, at) })
    row = []
    field = ''
    start = at + 1
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && c === ',') {
      row.push(field.trim())
      field = ''
    } else if (!quoted && c === '\n') end(i)
    else field += c
  }
  if (quoted) throw Error('Truncated permit export')
  if (field.trim() || row.length) end(text.length)
  if (rows[0]?.fields.join('|') !== header) throw Error('Unexpected Indy CSV header')
  return rows
}

// The export includes licenses, temporary applications, reviews and enforcement.
// Require both a permit number and a consistent, issued permit category.
const types = {
  ELE: /^Electrical - /, HTG: /^Heating & Cooling - /, PLM: /^Plumbing - /, WRK: /^Wrecking Permit-/, STR: /^Structural - /,
  ROW: /^Right of Way Permit-(Excavation|Use)$/, DRV: /^Driveway Permit-/, ILP: /^Improvement Location Permit-/,
  FLD: /^Flood Permit-/, SGN: /^Sign Permit-/, DRN: /^Drainage Permit-/,
}
const issued = ([, number, type, status]) =>
  ['Issued', 'Complete'].includes(status) && types[/^([A-Z]{3})\d{2}-\d{5}$/.exec(number)?.[1]]?.test(type)

export async function assemble({ sources, params, tools, emit }) {
  if (!sources.aca_prod_days?.length || Object.keys(params ?? {}).length) throw Error('Expected the days of Indianapolis permits')
  const known = new Set()
  for (const { request_identifier: day, captures } of sources.aca_prod_days) {
    const from = captures.find((capture) => capture.name === 'permits')
    if (!from) continue // a day without a case
    const [head, ...rows] = parse(tools.readText(from))
    const date = day.replace(/(....)-(..)-(..)/, '$2/$3/$1')
    const times = {}
    for (const { fields } of rows) times[fields[1]] = (times[fields[1]] ?? 0) + 1
    for (const [index, { fields, text }] of rows.entries()) {
      const number = fields[1]
      // The export of a day with a single case has the days before too.
      if (fields[0] !== date || !issued(fields)) continue
      if (fields.length !== 7 || times[number] > 1 || known.has(number)) {
        console.warn('Unclear permit left out: ' + number + ' on ' + day)
        continue
      }
      known.add(number)
      await emit({
        record_key: number,
        captures: [{ name: 'permit', type: 'csv', text: head.text + '\n' + text + '\n', provenance: { from, row: index + 1 } }],
      })
    }
  }
}
