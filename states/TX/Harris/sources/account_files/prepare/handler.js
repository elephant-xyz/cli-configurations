// The Harris Central Appraisal District publishes its real property accounts, owners and recorded deeds in one ZIP file
// per tax year (https://hcad.org/pdata/pdata-property-downloads.html). It is served again every week or so.
const url = 'https://download.hcad.org/data/CAMA/2026/Real_acct_owner.zip'

export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.request_identifier !== 'account_files' ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      ('run' in input && !/^bulk-[a-f0-9]{40}$/.test(input.run)) || Object.keys(params ?? {}).length)
    throw Error('Expected a Harris bulk selector')
  await tools.capture.download('real-acct-owner', { url })
}
