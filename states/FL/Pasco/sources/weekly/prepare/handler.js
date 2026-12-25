// Weekly county exports listed at https://downloads.pascopa.com/
export async function fetch({ input, params, tools }) {
  if (!input || input.request_identifier !== 'weekly' ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length) throw Error('Expected the Pasco weekly bulk selector');
  for (const name of ['parcel', 'site_addresses', 'sales', 'legal', 'land', 'building']) {
    await tools.capture.download(name.replace('_', '-'), {
      url: 'https://ftp01.pascopa.com/real_estate/' + name + '.zip',
    });
  }
}
