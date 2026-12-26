// City of Austin Development Services, Issued Construction Permits.
// https://data.austintexas.gov/stories/s/ranj-cccq
const url = 'https://data.austintexas.gov/resource/3syk-w9eu.json'
// Select only permit evidence. Applicant and contractor contact columns must
// never enter the capture. Reject any wider response or inline contact details.
const fields = [
  'project_id', 'permit_number', 'issue_date', 'tcad_id', 'permittype', 'permit_type_desc',
  'original_address1', 'original_city', 'original_state', 'original_zip', 'permit_location',
  'applieddate', 'completed_date', 'status_current', 'work_class', 'permit_class',
  'permit_class_mapped', 'certificate_of_occupancy', 'description', 'legal_description',
  'housing_units', 'number_of_floors', 'total_new_add_sqft', 'contractor_trade',
  'contractor_company_name', 'link',
]
function safePermit(row) {
  const contact = /[^\s@]+@[^\s@]+|(?:^|\D)(?:\+?1[ .-]*)?(?:\(\d{3}\)|\d{3})[ .-]*\d{3}[ .-]*\d{4}(?!\d)|\b\d{3}[-. ]\d{4}\b|\b(?:tel|mailto):/i
  return Object.keys(row).every((key) => {
    if (!fields.includes(key)) return false
    const value = row[key]
    if (key === 'link')
      return value == null || (
        Object.keys(value).length === 1 &&
        value.url === 'https://abc.austintexas.gov/web/permit/public-search-other?t_detail=1&t_selected_folderrsn=' + row.project_id
      )
    if (value == null) return true
    if (typeof value !== 'string') return false
    // A legal description has acres and lot numbers that look like a telephone number ("212.0789 AC").
    if (key === 'legal_description') return !/@|\b(?:tel|mailto):/i.test(value)
    return ['project_id', 'tcad_id', 'permit_number'].includes(key) || !contact.test(value)
  })
}

const pageSize = 1000
const travis = (id) => typeof id === 'string' && /^(?!0{10}$|9{10}$)\d{10}$/.test(id)

function date(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw Error('Invalid Austin issue date')
  return value
}

function check(row) {
  if (
    !row ||
    typeof row.project_id !== 'string' ||
    !/^[1-9]\d*$/.test(row.project_id) ||
    typeof row.permit_number !== 'string' ||
    !/^\d{4}-\d+ [A-Z]+$/.test(row.permit_number) ||
    typeof row.issue_date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T00:00:00\.000$/.test(row.issue_date)
  )
    throw Error('Expected a listed Austin permit')
  return date(row.issue_date.slice(0, 10))
}

export async function list({ from, to, params = {}, tools }) {
  if (Object.keys(params).length || date(from) > date(to)) throw Error('Use only an inclusive date range')
  const rows = []
  const seen = new Set()
  for (let offset = 0; ; offset += pageSize) {
    const response = await tools.http.request({
      url,
      multiValueQueryString: {
        $select: ['project_id,permit_number,issue_date,tcad_id'],
        $where: [
          "issue_date between '" + from + "T00:00:00' and '" + to + "T23:59:59.999' and tcad_id is not null",
        ],
        $order: ['issue_date,project_id'],
        $limit: [String(pageSize)],
        $offset: [String(offset)],
      },
    })
    if (response.status !== 200) throw Error('Austin permit list HTTP ' + response.status)
    const page = response.json()
    if (!Array.isArray(page) || page.length > pageSize) throw Error('Invalid Austin permit page')
    for (const entry of page) {
      // Austin spans multiple counties. Keep only Travis geographic IDs.
      if (!travis(entry.tcad_id)) continue
      const day = check(entry)
      if (day < from || day > to || seen.has(entry.project_id)) throw Error('Conflicting Austin permit list')
      seen.add(entry.project_id)
      const { project_id, permit_number, issue_date } = entry
      rows.push({ project_id, permit_number, issue_date })
    }
    if (page.length < pageSize) return rows
  }
}

export async function fetch({ input, params = {}, tools }) {
  check(input)
  if (
    Object.keys(input).sort().join() !== 'issue_date,permit_number,project_id' ||
    Object.keys(params).length
  )
    throw Error('Use an unchanged Austin permit list row')
  const select = (names) => tools.http.request({
    url,
    multiValueQueryString: {
      $select: [names.join(',')],
      project_id: [input.project_id],
      permit_number: [input.permit_number],
      issue_date: [input.issue_date],
    },
  })
  const read = (response) => {
    if (response.status !== 200) throw Error('Austin permit HTTP ' + response.status)
    const rows = response.json()
    if (
      !Array.isArray(rows) ||
      rows.length !== 1 ||
      !travis(rows[0]?.tcad_id) ||
      Object.keys(input).some((key) => rows[0][key] !== input[key])
    )
      throw Error('Missing, ambiguous or conflicting Austin permit')
    return rows[0]
  }
  let response = await select(fields)
  let permit = read(response)
  // Some descriptions hold a telephone number or an email address. Read those permits without the description.
  if (!safePermit(permit)) {
    response = await select(fields.filter((name) => name !== 'description'))
    permit = read(response)
  }
  if (!safePermit(permit) || !permit.permittype || !permit.permit_number.endsWith(' ' + permit.permittype))
    throw Error('Missing or conflicting Austin permit details')
  await tools.capture.save('permit', response)
}
