// The Property Appraiser's own export of its whole database: one ZIP with one Access file.
export async function fetch({ params, tools }) {
  if (Object.keys(params || {}).length) throw Error('The Volusia CAMA export takes no parameters')
  await tools.capture.download('cama', {
    url: 'https://vcpa.vcgov.org/files/database/CAMA_DATA_EXPORT.zip',
  })
}
