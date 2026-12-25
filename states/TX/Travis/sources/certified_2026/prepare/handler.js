// TCAD's published July 2026 certified roll. Later supplements are separate editions.
export async function fetch({input, params, tools}) {
  if (!input || input.request_identifier !== 'certified_2026' ||
      Object.keys(input).some(k => !['request_identifier', 'run'].includes(k)) ||
      ('run' in input && (typeof input.run !== 'string' || !/^bulk-[a-f0-9]{40}$/.test(input.run))) ||
      Object.keys(params ?? {}).length) throw Error('Expected the TCAD 2026 bulk selector')
  await tools.capture.download('certified', {
    url: 'https://traviscad.org/wp-content/largefiles/2026%20Certified%20Appraisal%20Export%20Supp%200_07182026.zip',
  })
}
