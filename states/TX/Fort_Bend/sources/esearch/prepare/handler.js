// This public detail service uses the real property Quick Ref ID.
// It closes every night at about 2:00 Central time, for up to an hour, and then answers every address with a redirect.
export const config = { timeoutMs: 270000 }
const tidy = s => s.replace(/\s+/g, ' ').trim()

async function acquireParcel({ input, params, tools }) {
  if (!input || Object.keys(input).length !== 1 || typeof input.parcel_id !== 'string' ||
      !/^R\d+$/.test(input.parcel_id) || Object.keys(params || {}).length)
    throw Error('Expected only parcel_id as a Fort Bend real property Quick Ref ID')
  const url = 'https://esearch.fbcad.org/Property-Detail/PropertyQuickRefID/' + input.parcel_id
  let response = await tools.http.get(url)
  // Waiting here keeps the closure from failing the whole list, one record after the other.
  for (let n = 0; n < 3 && response.status === 302; n++) {
    await new Promise((resolve) => setTimeout(resolve, 75000))
    response = await tools.http.get(url)
  }
  if (response.status !== 200) throw Error('Fort Bend CAD HTTP ' + response.status)
  const html = response.text()
  const $ = tools.cheerio.load(html)
  const field = key => {
    const cell = $('[id$="_View_td' + key + '"]')
    if (cell.length > 1) throw Error('Ambiguous CAD field ' + key)
    return tidy(cell.text())
  }
  if (field('PropertyID') !== input.parcel_id || !field('GILegalDescription'))
    throw Error('Missing or conflicting CAD parcel or legal description')
  const id = field('PropertyID')
  // The payment controls repeat the same parcel and situs in inline
  // JavaScript. Check for conflicts without executing the page.
  for (const [, value] of html.matchAll(/(?:PropertyQuickRefID:|"data-quickRefID",)\s*"([^"]*)"/g)) {
    if (value !== id) throw Error('Conflicting Quick Ref ID on appraisal page')
  }
  for (const [, value] of html.matchAll(/(?:SitusAddress:|"data-situsAddress",)\s*"([^"]*)"/g)) {
    if (tidy(value).toUpperCase() !== field('PropertyAddress').toUpperCase())
      throw Error('Conflicting situs on appraisal page')
  }
  await tools.capture.save('appraisal', response)
}

// Direct CSV selectors remain strings, including padding and leading zeroes.
export async function fetch(context) {
  const row = context.input
  const keys = row && typeof row === 'object' && !Array.isArray(row) ? Object.keys(row) : []
  if (keys.length !== 1 || !['request_identifier', 'parcel_id'].includes(keys[0]) ||
      typeof row[keys[0]] !== 'string' || !row[keys[0]].trim()) {
    throw Error('INVALID_PARCEL_SELECTOR')
  }
  return acquireParcel({ ...context, input: { parcel_id: row[keys[0]] } })
}
