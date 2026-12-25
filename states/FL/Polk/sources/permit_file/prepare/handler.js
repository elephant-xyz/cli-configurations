// Permits of every agency in the county, and the parcels' site addresses, from the daily appraisal
// files listed at https://www.polkflpa.gov/Downloads/DataFiles.aspx
export async function fetch({ input, params, tools }) {
  if (!input || input.request_identifier !== 'permit_file' ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      Object.keys(params ?? {}).length) throw Error('Expected the Polk permit file selector without parameters')
  for (const name of ['permit', 'site'])
    await tools.capture.download(name, {
      url: 'https://www.polkflpa.gov/FTPPage/downloader.ashx?filename=ftp_' + name + '.zip&dir=%5CAppraisalData%5C',
    })
}
