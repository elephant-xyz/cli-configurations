// Public CSV form on https://www.pcpao.gov/tools-data/data-downloads/raw-database-files
export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'sales_catalog') ||
      ('run' in input && !/^bulk-[a-f0-9]{40}$/.test(input.run)) || Object.keys(params || {}).length)
    throw Error('Expected the Pinellas sales selector without parameters')
  await tools.capture.download('rp-sales-history', {
    url: 'https://www.pcpao.gov/dal/databasefile/downloadDatabaseFile',
    form: { fields: { hdn_tbl_name: 'RP_SALES_HISTORY', hdn_ftype: 'csv' }, filename: 'RP_SALES_HISTORY_csv.zip' }
  })
}
