const url = 'https://seshat.datasd.org/development_permits/approvals_issued_datasd.csv'

// The city's own street codes.
const suffixes = { ST: 'St', AV: 'Ave', DR: 'Dr', RD: 'Rd', CT: 'Ct', WY: 'Way', BL: 'Blvd', PL: 'Pl', LN: 'Ln', CR: 'Cir',
  TR: 'Ter', TL: 'Trl', PY: 'Pkwy', PT: 'Pt', RW: 'Row', SQ: 'Sq', CV: 'Cv', WK: 'Walk', HY: 'Hwy', ML: 'Mall', PZ: 'Plz', LP: 'Loop' }
const direction = /^(?:N|S|E|W|NE|NW|SE|SW)$/

// "904 05TH AV Unit #7 [Pending]" or "904 05th Av, Unit 7, San Diego, CA 92101".
function parseAddress(text) {
  const line = text.toUpperCase().replace(/\s*\[PENDING\]\s*$/, '').replace(/\s+/g, ' ').trim()
  const [, site, city, zip, plus4] = /^(.*?)(?:, ([A-Z ]+?) ?, CA(?: (\d{5})(?:-(\d{4}))?)?)?$/.exec(line)
  const [, street, printed] = /^(.*?)(?:,? UNIT\b(.*)|, ((?:SUITE|STE|APT|BLDG|FLOOR)\b.*))?$/.exec(site).flatMap((part) => part ?? [])
  const unit = printed?.replace(/^(?:(?:STE|SUITE|UNIT|APT)\b|[#. -])+|[ .]+$/g, '').replace(/^BLDG\b[ .#]*/, 'BLDG ')
  // Several units, or a number of units, are not one unit.
  if (printed !== undefined && (/^\d+ \d+$|\b(?:THRU|TO|AND|PLEX|UNITS)\b/.test(unit) || !/^[A-Z0-9]+(?:[ .-]+[A-Z0-9]+)*$/.test(unit)))
    return null
  const [, number, rest] = /^([1-9]\d*[A-Z]?(?: [1-9]\/[1-9])?) ([A-Z0-9 '-]+)$/.exec(street) ?? []
  if (!number) return null
  const words = rest.split(' ')
  // "SANTALUZ VILLAGE GREEN E" or "EVENING CREEK N DR".
  const last = () => (words.length > 1 && direction.test(words.at(-1)) ? words.pop() : null)
  let post = last()
  const suffix = Object.hasOwn(suffixes, words.at(-1)) ? suffixes[words.pop()] : null
  post ??= last()
  const pre = words.length > 1 && direction.test(words[0]) ? words.shift() : null
  const name = words.join(' ').replace(/^0+(?=\d+(?:ST|ND|RD|TH)\b)/, '')
  if (!/[A-Z]/.test(name) || words.some((word) => direction.test(word))) return null
  return {
    street_number: number, street_pre_directional_text: pre, street_name: name, street_suffix_type: suffix,
    street_post_directional_text: post, unit_identifier: unit ?? null, route_number: null,
    city_name: city ?? null, county_name: 'San Diego', state_code: 'CA', country_code: 'US',
    postal_code: zip ?? null, plus_four_postal_code: plus4 ?? null,
  }
}

function permitType(type, job) {
  if (/photovoltaic|\bPV\b/i.test(type)) return 'Solar'
  if (/combination mech/i.test(type)) return null
  if (/\belec/i.test(type)) return 'Electrical'
  if (/plumbing/i.test(type)) return 'Plumbing'
  if (/mechanical/i.test(type)) return 'MechanicalHVAC'
  if (/^(?:approval - construction - )?fire/i.test(type)) return 'FireProtectionSystem'
  if (/grading/i.test(type)) return 'SiteDevelopment'
  if (/demolition/i.test(type)) return 'Demolition'
  if (!/building|combination/i.test(type)) return null
  if (/^demo of/i.test(job)) return 'Demolition'
  if (/^pool or spa/i.test(job)) return 'PoolSpaInstallation'
  if (/mobile home/i.test(job)) return 'MobileHomeRV'
  if (/^(?:one|two|three or four|five or more) family/i.test(job)) return 'ResidentialConstruction'
  return 'GeneralBuilding'
}

const statuses = {
  Completed: 'Completed', Finaled: 'Completed', Issued: 'Permitted', Inspecting: 'InProgress', 'Inspection Followup': 'InProgress',
  Cancelled: 'Cancelled', 'Cancelled Utilization Not Met': 'Cancelled', Withdrawn: 'Cancelled',
}

export async function handler({ input, readCapture, writeJson, writeRelationship, reject }) {
  const captures = input.captures.captures
  const request = captures[0]?.request
  if (captures.length !== 1 || captures[0].name !== 'permit' || request?.method !== 'GET' || request.url !== url)
    return reject('INVALID_PERMIT_REQUEST')
  const row = JSON.parse(await readCapture('permit'))
  const number = row.APPROVAL_ID
  if (number !== input.captures.request_identifier) return reject('PERMIT_CAPTURE_MISMATCH')
  const address = parseAddress(row.GIS_ADDRESS)
  if (!address) return reject('INVALID_SITUS_ADDRESS')
  const [applied, issued, closed] = [row.APPROVAL_CREATE_DATE, row.APPROVAL_ISSUE_DATE, row.APPROVAL_CLOSE_DATE]
  const valid = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day)
  if (!valid(applied) || !valid(issued) || (closed && !valid(closed)) || applied > issued || (closed && closed < issued))
    return reject('INCONSISTENT_PERMIT_DATES')
  const status = statuses[row.APPROVAL_STATUS] ?? null

  const link = (type, from, to) => writeRelationship({ type, name: 'rel_' + from + '_to_' + to, from, to })
  await writeJson('source_http_request_permit', request)
  await link('source_http_request_has_source_document', 'source_http_request_permit', input.capture_documents.permit)
  await writeJson('normalized_address', address)
  await writeJson('property_improvement', {
    permit_number: number,
    improvement_type: permitType(row.APPROVAL_TYPE, row.JOB_BC_CODE_DESCRIPTION),
    improvement_status: status,
    application_received_date: applied,
    permit_issue_date: issued,
    permit_close_date: closed || null,
    // A permit also closes when it expires or is cancelled.
    completion_date: status === 'Completed' && closed ? closed : null,
    contractor_type: null,
  })
  await link('property_improvement_has_address', 'property_improvement', 'normalized_address')
  for (const name of ['normalized_address', 'property_improvement'])
    await link(name + '_has_source_http_request', name, 'source_http_request_permit')
  const apn = row.GIS_APN.trim()
  if (!/^(?!0+$)\d{10}$/.test(apn)) return
  await writeJson('parcel', { parcel_identifier: apn })
  await link('parcel_has_source_http_request', 'parcel', 'source_http_request_permit')
  await link('parcel_has_property_improvement', 'parcel', 'property_improvement')
}
