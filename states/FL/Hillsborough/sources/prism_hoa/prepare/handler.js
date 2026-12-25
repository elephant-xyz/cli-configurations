// Hillsborough County, FL — Prism HOA source file (bulk).
// Prism publishes its own HOA objects for the county to IPFS, the way a county publishes a roll: one gzipped JSON line per home
// with the HOA membership evidence and the monthly fee, each fee marked observed (HOA-Fees.com listing) or predicted (Prism rule).
// This handler only downloads that one immutable file by its CID; it never guesses a CID and never looks anywhere else.
//   params.cid — required: the CIDv1 of prism-hoa-12057.jsonl.gz (base32, starts with "baf").

const SOURCE_ID = 'prism_hoa';
const CAPTURE_NAME = 'prism-hoa';
const GATEWAY_HOST = 'ipfs.filebase.io';
const RUN_RE = /^bulk-[0-9a-f]{40}$/;
const CID_RE = /^baf[a-z2-7]{50,60}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateInput(input) {
  if (!isPlainObject(input)) throw new Error(`Expected bulk fetch input object for ${SOURCE_ID}`);
  for (const key of Object.keys(input)) {
    if (key !== 'request_identifier' && key !== 'run') throw new Error(`Unexpected input field "${key}" for ${SOURCE_ID}`);
  }
  if (input.request_identifier !== SOURCE_ID) throw new Error(`Expected input.request_identifier to equal "${SOURCE_ID}"`);
  if (input.run !== undefined && (typeof input.run !== 'string' || !RUN_RE.test(input.run))) {
    throw new Error(`Invalid input.run for ${SOURCE_ID}`);
  }
}

export async function fetch({ input, params, tools }) {
  validateInput(input);
  const p = params || {};
  for (const key of Object.keys(p)) {
    if (key !== 'cid') throw new Error(`Unknown parameter "${key}" for ${SOURCE_ID}`);
  }
  if (typeof p.cid !== 'string' || !CID_RE.test(p.cid)) {
    throw new Error(`params.cid must be the base32 CIDv1 of the Prism HOA source file for ${SOURCE_ID}`);
  }
  if (!tools?.capture?.download) throw new Error(`Bulk source ${SOURCE_ID} requires tools.capture.download(name, spec)`);
  // Path form https://<gateway>/ipfs/<cid>: matches the lexicon source_http_request.url pattern (no query string).
  await tools.capture.download(CAPTURE_NAME, { url: `https://${GATEWAY_HOST}/ipfs/${p.cid}` });
}

export default { fetch };
