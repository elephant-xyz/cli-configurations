const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim()

// Henry publishes its annual sale table as a tagged PDF. The CLI has no zlib
// module. Decode the bounded Flate streams directly to retain parcel digits,
// zero prices, and repeated transfers without OCR'ing the entire county.
function inflate(bytes) {
  if ((bytes[0] & 15) !== 8 || (bytes[1] & 32)) throw Error('Unexpected PDF compression')
  let cursor = 2, bits = 0, count = 0
  const output = new Uint8Array(512 * 1024)
  let length = 0
  function read(width) {
    while (count < width) {
      if (cursor >= bytes.length) throw Error('Short PDF stream')
      bits |= bytes[cursor++] << count
      count += 8
    }
    const value = bits & ((1 << width) - 1)
    bits >>>= width
    count -= width
    return value
  }
  // Canonical Huffman codes, in DEFLATE transmission order.
  function decoder(widths) {
    const max = Math.max(...widths)
    const table = new Uint32Array(1 << max)
    let code = 0
    for (let n = 1; n <= max; n++) {
      code <<= 1
      for (let symbol = 0; symbol < widths.length; symbol++) {
        if (widths[symbol] !== n) continue
        let reversed = 0
        for (let i = 0; i < n; i++) reversed = (reversed << 1) | ((code >> i) & 1)
        for (let i = reversed; i < table.length; i += 1 << n) table[i] = (symbol << 5) | n
        code++
      }
    }
    return () => {
      while (count < max) {
        if (cursor >= bytes.length) throw Error('Truncated code')
        bits |= bytes[cursor++] << count
        count += 8
      }
      const entry = table[bits & (table.length - 1)]
      if (!entry) throw Error('Bad Huffman code')
      bits >>>= entry & 31
      count -= entry & 31
      return entry >>> 5
    }
  }
  let final
  do {
    final = read(1)
    const kind = read(2)
    if (kind === 0) {
      read(count % 8)
      const size = read(16)
      if ((size ^ read(16)) !== 65535 || length + size > output.length) throw Error('Bad stored block')
      for (let i = 0; i < size; i++) output[length++] = read(8)
      continue
    }
    let literal, distance
    if (kind === 1) {
      literal = decoder(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))
      distance = decoder(Array(32).fill(5))
    } else if (kind === 2) {
      const nl = read(5) + 257, nd = read(5) + 1, nc = read(4) + 4
      const order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15]
      const widths = Array(19).fill(0)
      for (let i = 0; i < nc; i++) widths[order[i]] = read(3)
      const next = decoder(widths), lengths = []
      while (lengths.length < nl + nd) {
        const symbol = next()
        if (symbol < 16) lengths.push(symbol)
        else {
          const n = symbol === 16 ? 3 + read(2) : symbol === 17 ? 3 + read(3) : 11 + read(7)
          for (let i = 0; i < n; i++) lengths.push(symbol === 16 ? lengths.at(-1) : 0)
        }
      }
      literal = decoder(lengths.slice(0, nl))
      distance = decoder(lengths.slice(nl))
    } else throw Error('Bad block type')
    while (true) {
      const key = literal()
      if (key === 256) break
      if (length >= output.length) throw Error('PDF stream too large')
      if (key < 256) { output[length++] = key; continue }
      const l = key - 257
      const shift = (l >> 2) - 1
      const size = l < 8 ? l + 3 : l === 28 ? 258 : 3 + ((4 + (l & 3)) << shift) + read(shift)
      const d = distance()
      const extra = (d >> 1) - 1
      const back = d < 4 ? d + 1 : 1 + ((2 + (d & 1)) << extra) + read(extra)
      if (back > length || length + size > output.length || d >= 30 || l > 28) throw Error('Invalid PDF back-reference')
      for (let j = 0; j < size; j++) { output[length] = output[length - back]; length++ }
    }
  } while (!final)
  return output.subarray(0, length)
}

function table(bytes) {
  // Preserve byte offsets in the PDF container. Only page content streams
  // and the font maps use this dictionary, excluding images and object indexes.
  let pdf = ''
  for (let i = 0; i < bytes.length; i += 4096) pdf += String.fromCharCode(...bytes.subarray(i, i + 4096))
  const streams = /<<\/Filter\/FlateDecode\/Length (\d+)>>stream\r?\n/g
  let match, pageCount = 0, content = '', hasMap = false
  while ((match = streams.exec(pdf))) {
    const offset = streams.lastIndex
    streams.lastIndex += Number(match[1])
    const stream = Buffer.from(inflate(bytes.subarray(offset, streams.lastIndex))).toString()
    if (stream.startsWith('/CIDInit')) {
      if (stream.includes('<001D> <002C>') && stream.includes('<0024> <003D> <0041>')) hasMap = true
    } else if (stream.startsWith('/Artifact') || stream.includes('/MCID ')) {
      if (stream.startsWith('/Artifact')) pageCount++
      content += stream
    }
  }
  if (pageCount !== 242 || !hasMap) throw Error('Unknown Henry assessor report layout')
  return content
}

function cell(tag) {
  let value = ''
  for (const hex of tag.matchAll(/<([A-F0-9]+)>/g)) {
    for (let n = 0; n < hex[1].length; n += 4) {
      const code = parseInt(hex[1].slice(n, n + 4), 16)
      // Embedded Lato Identity-H map, including the fi and fl ligatures.
      value += code === 3 ? ' ' : code === 7 ? '$' : code === 216 ? 'fi' : code === 217 ? 'fl' : String.fromCharCode(code + 29)
    }
  }
  return clean(value)
}

export async function assemble({ sources, params, tools, emit }) {
  const files = sources.sales_2025
  const report = files?.[0]?.captures?.[0]
  if (files?.length !== 1 || files[0].captures.length !== 1 || report.name !== 'report' ||
      report.request?.method !== 'GET' || report.request.url !== 'https://content.civicplus.com/api/assets/ga-henrycounty/c6bb7e03-7afa-47f0-b03e-4c5b2b2d5b44' || Object.keys(params ?? {}).length)
    throw Error('Expected one Henry sales PDF')
  const bytes = Buffer.concat([...tools.openChunks(report, { chunkBytes: 1048576 })].map(chunk => chunk.bytes))
  const content = table(bytes)
  // Partition at each Link so a short row can never borrow fields from the next parcel.
  const tags = /\/(\w+) <<\/MCID \d+ >>BDC\s*([\s\S]*?)EMC/g
  const byId = new Map(), ambiguous = new Set()
  const id = /^[A-Z0-9]{3}[A-Z0-9-][0-9]{8}$/
  let tag, current, ordinal = 0
  while ((tag = tags.exec(content))) {
    if (tag[1] === 'Link') {
      current = null
      ordinal++
      const parcel = cell(tag[2])
      if (!id.test(parcel)) {
        for (const part of parcel.split(' ')) if (id.test(part)) ambiguous.add(part)
        continue
      }
      current = { parcel, ordinal, fields: [] }
      if (!byId.has(parcel)) byId.set(parcel, [])
      byId.get(parcel).push(current)
    } else if (current) {
      if (tag[1] === 'TD') current.fields.push(cell(tag[2]))
      else current = null
    }
  }
  let emitted = 0, rows = 0
  for (const [key, sales] of byId) {
    // Blank trailing cells can disappear. The four leading cells must stay
    // aligned. Reject the whole parcel if even one linked row is ambiguous.
    if (ambiguous.has(key) || sales.some(s => s.fields.length < 7 || s.fields.length > 10 ||
        !/^\d{1,2}\/\d{1,2}\/2025$/.test(s.fields[1]))) continue
    await emit({
      record_key: key, parcel: { parcel_identifier: key },
      captures: [{ name: 'sales', type: 'json', json: sales,
        provenance: { from: report, selector: 'Link ordinals ' + sales.map(s => s.ordinal).join(',') } }],
    })
    rows += sales.length
    emitted++
  }
  if (!emitted) throw Error('No complete Henry sales rows')
  console.log(JSON.stringify({ rows, emitted, ambiguous_or_short: byId.size - emitted }))
}
