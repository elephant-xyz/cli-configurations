// St. Lucie County, FL — offline splitter for the Prism HOA source file (single bulk source, no joins).
// Input: one prepared archive from source prism_hoa holding one capture, prism-hoa-12111.jsonl.gz.
//   Line 1 is a header ({"kind":"header", "fips":"12111", ...}); every other line is one home ({"kind":"home", ...}).
// Output: one prepared archive per home, record_key = parcel_identifier, carrying that home's line byte-for-byte as JSON
// plus provenance (the source capture and its 0-based line number). Nothing is matched, enriched or invented here.

const SOURCE_ID = 'prism_hoa';
const FIPS = '12111';
const PID_RE = /^[0-9]{4}-[0-9]{3}-[0-9]{4}-[0-9]{3}-[0-9]$/; // parcel ids in the published County group (Dec 31, every record checked)

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getCapture(sources) {
  const inputs = sources[SOURCE_ID];
  if (!Array.isArray(inputs) || inputs.length !== 1) {
    throw new Error(`Source "${SOURCE_ID}" requires exactly one prepared bulk archive (received ${Array.isArray(inputs) ? inputs.length : 0})`);
  }
  const caps = inputs[0].captures;
  if (!Array.isArray(caps) || caps.length !== 1) {
    throw new Error(`Source "${SOURCE_ID}" requires exactly one capture (received ${Array.isArray(caps) ? caps.length : 0})`);
  }
  const cap = caps[0];
  if (!cap.request || typeof cap.request.url !== 'string') {
    throw new Error(`Source "${SOURCE_ID}" capture "${cap.name}" is missing a valid originating request`);
  }
  return cap;
}

export async function assemble({ sources, params, emit, tools }) {
  if (params !== undefined && params !== null && !(isPlainObject(params) && Object.keys(params).length === 0)) {
    throw new Error('hoa_by_parcel takes no parameters');
  }
  const cap = getCapture(sources);
  // The file is ~300 MB unzipped: stream it line by line (tools.readText is capped at 64 MiB).
  const reader = tools.openLines(cap, { encoding: 'utf8', gunzip: true });
  let header = null;
  const seen = new Set();
  try {
    for await (const { line, text } of reader) {
      if (!text) continue;
      let obj;
      try {
        obj = JSON.parse(text);
      } catch (err) {
        throw new Error(`${SOURCE_ID}: line ${line} is not valid JSON (${err?.message ?? err})`);
      }
      if (header === null) {
        if (!isPlainObject(obj) || obj.kind !== 'header' || obj.fips !== FIPS) {
          throw new Error(`${SOURCE_ID}: first line must be the header for FIPS ${FIPS}`);
        }
        header = obj;
        continue;
      }
      if (!isPlainObject(obj) || obj.kind !== 'home') throw new Error(`${SOURCE_ID}: line ${line} is not a home object`);
      const pid = obj.parcel_identifier;
      if (typeof pid !== 'string' || !PID_RE.test(pid)) throw new Error(`${SOURCE_ID}: line ${line} has an invalid parcel_identifier`);
      if (seen.has(pid)) throw new Error(`${SOURCE_ID}: parcel ${pid} appears twice`);
      seen.add(pid);
      await emit({
        record_key: pid,
        parcel: { parcel_identifier: pid },
        captures: [
          {
            name: 'prism-hoa-home',
            type: 'json',
            json: { source: SOURCE_ID, fee_rule: header.fee_rule ?? null, fee_methods: header.fee_methods ?? null, home: obj },
            provenance: { from: cap, line },
          },
        ],
      });
    }
  } finally {
    reader.close();
  }
  if (header === null) throw new Error(`${SOURCE_ID}: empty source file`);
}

export default { assemble };
