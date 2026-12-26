// Splits the export of a day into its issued permits. Each keeps the header and its own line, as exported.
const header = 'Date|Case Number|Case Type|Status|Address|Short Notes'

// Each line has six fields, a comma after each, and an end. A quoted field can have line breaks.
function parse(text) {
  const lines = text.match(/(?:(?:"[^"]*(?:""[^"]*)*"|[^",\r\n]*),){6}\r?\n/g) || []
  const rows = lines.map((line) => ({
    line,
    fields: Array.from(line.matchAll(/(?:"([^"]*(?:""[^"]*)*)"|([^",\r\n]*)),/g), (m) => (m[1] ?? m[2]).replaceAll('""', '"').trim()),
  }))
  if (lines.join('') !== text || rows[0]?.fields.join('|') !== header ||
      rows.slice(1).some(({ fields }) => !/^\d\d\/\d\d\/\d{4}$/.test(fields[0])))
    throw Error('Unexpected or truncated Indy CSV')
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
  const cases = new Map() // a number that has two different rows has none
  for (const { request_identifier: day, captures } of sources.aca_prod_days) {
    const from = captures.find((capture) => capture.name === 'permits')
    if (!from) continue // a day without a case
    const [head, ...rows] = parse(tools.readText(from))
    const date = day.replace(/(....)-(..)-(..)/, '$2/$3/$1')
    // The export of a day with a single case has the days around it too.
    if (!rows.some(({ fields }) => fields[0] === date)) throw Error('Export of another day: ' + day)
    for (const [index, { fields, line }] of rows.entries()) {
      if (fields[0] !== date) continue
      const number = fields[1], text = head.line + line
      const same = !cases.has(number) || cases.get(number)?.text === text
      cases.set(number, same ? { text, issued: issued(fields), provenance: { from, row: index + 1 } } : null)
    }
  }
  for (const [number, found] of cases) {
    if (!found) console.warn('Unclear permit left out: ' + number)
    else if (found.issued)
      await emit({ record_key: number, captures: [{ name: 'permit', type: 'csv', text: found.text, provenance: found.provenance }] })
  }
}
