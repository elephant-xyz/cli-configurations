// The Property Improvement archive that Atlas published for Lake on 2026-11-12 (Atlas pull request 114), as one CAR file.
// Its permits came from Clermont's eTRAKiT site and the county's permit_report.ashx, which this source never contacts.
// The address names the content, so the file cannot change. The assembler checks every block against its CID.
export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'permit_archive') ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length)
    throw Error('Expected {} or the Lake permit_archive bulk selector')
  await tools.capture.download('archive', {
    url: 'https://ipfs.filebase.io/ipfs/bafybeiehwg6ivnnlp5cxsbow3yzkkmu4nzaava4qrvtmzwpchspaqdjzn4',
  })
}
