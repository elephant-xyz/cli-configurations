import { createHash } from 'crypto'

// CountyIndex v1 of the archive: 30,608 parcels with 72,190 permits.
const root = 'baguqeerazxzsvfmtpcz4on6jiimtagn6vswe37opywi6wxipb5sep5o6hcja'

function base32(bytes) {
  let text = 'b'
  let bits = 0
  let held = 0
  for (const byte of bytes) {
    held = held << 8 | byte
    for (bits += 8; bits >= 5; bits -= 5) text += 'abcdefghijklmnopqrstuvwxyz234567'[held >> bits - 5 & 31]
    held &= (1 << bits) - 1
  }
  return bits ? text + 'abcdefghijklmnopqrstuvwxyz234567'[held << 5 - bits & 31] : text
}

/** A reader of the CAR's blocks by CID. Every block must match the hash in its CID. */
export function readArchive(bytes) {
  let at = 0
  function varint() {
    let n = 0
    for (let scale = 1; ; scale *= 128) {
      if (at >= bytes.length) throw Error('The archive is cut short')
      const byte = bytes[at++]
      n += (byte & 127) * scale
      if (byte < 128) return n
    }
  }
  const header = varint()
  at += header
  const blocks = new Map()
  while (at < bytes.length) {
    const size = varint()
    const end = at + size
    if (end > bytes.length) throw Error('The archive is cut short')
    const start = at + 37
    // CIDv1, dag-json, sha2-256 of 32 bytes
    if (size < 38 || bytes.subarray(at, at + 5).toString('hex') !== '01a9021220') throw Error('Unexpected block type')
    if (createHash('sha256').update(bytes.subarray(start, end)).digest('hex') !== bytes.subarray(at + 5, start).toString('hex'))
      throw Error('A block does not match its hash')
    blocks.set(base32(bytes.subarray(at, start)), [start, end])
    at = end
  }
  return cid => {
    const range = blocks.get(cid)
    if (!range) throw Error('Missing block ' + cid)
    return JSON.parse(bytes.subarray(...range).toString())
  }
}

/** Every permit with the blocks that state it, unchanged. */
export function* permits(read, from = root) {
  const block = link => ({ cid: link['/'], data: read(link['/']) })
  const index = read(from)
  if (index.label !== 'CountyIndex' || index.version !== 1) throw Error('Expected a CountyIndex v1')
  let properties = 0
  for (const shard of index.shards) {
    for (const { data_groups: links } of read(shard['/']).properties) {
      properties++
      const groups = Object.values(links).map(link => read(link['/']))
      const relations = label => groups.find(g => g.label === label).relationships
      const site = read(relations('Seed').address_has_parcel['/'])
      const [address, parcel] = [block(site.from), block(site.to)]
      const { property_has_property_improvement: improvements, property_improvement_has_contractor: hired } =
        relations('Property Improvement')
      const contractors = new Map((hired ?? []).map(link => read(link['/'])).map(({ from, to }) => [from['/'], to]))
      for (const link of improvements) {
        const { from: property, to } = read(link['/'])
        const permit = block(to)
        const id = parcel.data.parcel_identifier
        if (read(property['/']).parcel_identifier !== id) throw Error('A permit names another parcel')
        const contractor = contractors.get(permit.cid)
        // The city marks some private persons this way.
        const person = contractor && /\/INDIVIDUAL|\(OWNER\)|OWNER.BUILDER./.test(read(contractor['/']).name)
        yield {
          key: id.replace(/-/g, '') + '/' + permit.data.permit_number,
          blocks: { permit, parcel, address, ...(contractor && !person && { contractor: block(contractor) }) },
        }
      }
    }
  }
  if (properties !== index.properties) throw Error('Incomplete archive index')
}

export async function assemble({ sources, params, tools, emit }) {
  const files = sources.permit_archive
  const archive = files?.[0]?.captures?.[0]
  if (files?.length !== 1 || files[0].captures.length !== 1 || archive.name !== 'archive' || Object.keys(params ?? {}).length)
    throw Error('Expected one Lake permit archive')
  const bytes = Buffer.concat([...tools.openChunks(archive, { chunkBytes: 4194304 })].map(chunk => chunk.bytes))
  for (const { key, blocks } of permits(readArchive(bytes))) {
    await emit({
      record_key: key,
      captures: [{
        name: 'permit', type: 'json', json: { county_index: root, blocks },
        provenance: { from: archive, selector: blocks.permit.cid },
      }],
    })
  }
}
