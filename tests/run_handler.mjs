// Run one transform handler in Node on in-memory captures: { name: { request, body } }.
export async function runHandler(path, captures, input = {}) {
  const { handler } = await import(new URL('../states/' + path + '/handler.js', import.meta.url))
  const files = {}
  const links = []
  const mapped = []
  const outcome = kind => reason => ({ kind, reason })
  const list = Object.entries(captures)
  const result = await handler({
    input: {
      ...input,
      captures: { ...input.captures, captures: list.map(([name, { body, ...capture }]) => ({ name, ...capture })) },
      capture_documents: Object.fromEntries(list.map(([name]) => [name, 'document_' + name])),
    },
    readCapture: async name => {
      const { body } = captures[name]
      return typeof body === 'string' ? body : JSON.stringify(body)
    },
    readCaptureBytes: name => captures[name].body,
    writeJson: async (name, data) => { files[name] = data },
    writeRelationship: async ({ from, to }) => { links.push(from + ' > ' + to) },
    // Record work-ledger attributions; the host would return the selected source text.
    map: (capture, selector, target) => { mapped.push({ capture, selector, ...target }) },
    skip: outcome('skip'), reject: outcome('reject'), block: outcome('block'),
  })
  return result ?? { kind: 'completed', files, links, mapped }
}
