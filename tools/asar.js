'use strict'
// Minimal ASAR reader: list entries and extract selected paths.
// asar header: uint32(4) + uint32(headerSize) + JSON header, data starts at 8+headerSize (4-aligned).
const fs = require('fs')
const path = require('path')

const ASAR = process.argv[2]
const MODE = process.argv[3] // list | cat | get
const ARG = process.argv[4]
const OUT = process.argv[5]

const fd = fs.openSync(ASAR, 'r')
const b0 = Buffer.alloc(16)
fs.readSync(fd, b0, 0, 16, 0)
// layout: uint32(4) | uint32 picklePayload | uint32 strBytes+? | uint32 jsonBytes | json...
const headerSize = b0.readUInt32LE(12)
const headerBuf = Buffer.alloc(headerSize)
fs.readSync(fd, headerBuf, 0, headerSize, 16)
const header = JSON.parse(headerBuf.toString('utf8'))
const dataStart = Math.ceil((16 + headerSize) / 4) * 4

function walk(node, prefix, out) {
  for (const [name, entry] of Object.entries(node.files || {})) {
    const p = prefix + '/' + name
    if (entry.files) walk(entry, p, out)
    else out.push({ path: p, size: entry.size, offset: entry.offset, unpacked: !!entry.unpacked })
  }
  return out
}

if (MODE === 'list') {
  const all = walk(header, '', [])
  const re = new RegExp(ARG || '.')
  const hits = all.filter((e) => re.test(e.path))
  console.log('total entries:', all.length, '| matched:', hits.length)
  for (const h of hits) console.log((h.unpacked ? '[unpacked] ' : '') + h.path + '  ' + h.size)
} else {
  const all = walk(header, '', [])
  const entry = all.find((e) => e.path === ARG)
  if (!entry) { console.error('NOT FOUND: ' + ARG); process.exit(1) }
  let buf
  if (entry.unpacked) {
    buf = fs.readFileSync(path.join(ASAR + '.unpacked', ARG))
  } else {
    buf = Buffer.alloc(entry.size)
    fs.readSync(fd, buf, 0, entry.size, dataStart + Number(entry.offset))
  }
  if (MODE === 'cat') process.stdout.write(buf)
  else { fs.writeFileSync(OUT, buf); console.log('wrote', OUT, buf.length, 'bytes') }
}
