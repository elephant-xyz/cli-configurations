// Run one transform handler through `elephant-cli transform --offline` on in-memory captures. For handlers that
// import packages the CLI bundles (cheerio); others use run_handler.mjs. Same captures, same result without links.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const WRAPPER = `import { handler as real } from './real.js'
const outcome = kind => reason => { throw Error('OUTCOME:' + kind + ':' + reason) }
export const handler = context => real({ ...context, reject: outcome('reject'), skip: outcome('skip'), block: outcome('block') })
`
const PACK = `import json, sys, zipfile
folder, source = sys.argv[1:]
data = json.load(sys.stdin)
with zipfile.ZipFile(folder + '/handler.zip', 'w') as z:
    z.write(source, 'real.js')
    z.writestr('handler.js', data['wrapper'])
with zipfile.ZipFile(folder + '/input.zip', 'w') as z:
    for name, text in data['files'].items():
        z.writestr(name, text)
`
const UNPACK = `import json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps({n.split('/')[-1][:-5]: json.loads(z.read(n)) for n in z.namelist() if n.endswith('.json')}))
`

export function runCli(path, group, captures, input = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'transform-test-'))
  try {
    const files = { 'address.json': '{}', 'parcel.json': '{}' }
    files['captures.json'] = JSON.stringify({ ...input.captures, captures: Object.entries(captures).map(([name, { request, body }]) => {
      const text = typeof body === 'string'
      const file = 'captures/' + name + (text ? '.html' : '.json')
      files[file] = text ? body : JSON.stringify(body)
      return { name, path: file, request }
    }) })
    const source = fileURLToPath(new URL('../states/' + path + '/handler.js', import.meta.url))
    execFileSync('python3', ['-c', PACK, folder, source], { input: JSON.stringify({ wrapper: WRAPPER, files }) })
    const { status, stdout, stderr, error } = spawnSync('elephant-cli', ['transform', '--offline', '--json', '--embed-captures', '--validate',
      '--data-group', group, '--input-zip', folder + '/input.zip', '--transform-zip', folder + '/handler.zip', '--output-zip', folder + '/output.zip'],
    { encoding: 'utf8' })
    if (status === 0) return { kind: 'completed', files: JSON.parse(execFileSync('python3', ['-c', UNPACK, folder + '/output.zip'], { encoding: 'utf8' })) }
    const [, kind, reason] = /OUTCOME:(\w+):(\w+)/.exec(stdout + stderr) ?? []
    if (!kind) throw error ?? Error(stdout + stderr)
    return { kind, reason }
  } finally {
    rmSync(folder, { recursive: true })
  }
}
