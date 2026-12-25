// Henry publishes one annual report. Never request a copy per parcel.
export async function fetch({ input, params, tools }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      (Object.keys(input).length && input.request_identifier !== 'sales_2025') ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length) throw Error('Expected the Henry annual report selector')
  const response = await tools.http.get('https://content.civicplus.com/api/assets/ga-henrycounty/c6bb7e03-7afa-47f0-b03e-4c5b2b2d5b44?cache=1800')
  if (response.status !== 200 || response.body.subarray(0, 5).toString() !== '%PDF-')
    throw Error('Expected the Henry assessor sales PDF')
  await tools.capture.save('report', response)
}
