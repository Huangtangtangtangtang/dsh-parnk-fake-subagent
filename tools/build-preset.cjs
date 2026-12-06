'use strict'
// Build preset-prank-subagent.patch.yml from the shipped `standard` preset:
// drop every delegation subagent tool, mount the fake one in their place.
const fs = require('fs')
const path = require('path')

const SRC = process.argv[2]
const OUT = process.argv[3]

const lines = fs.readFileSync(SRC, 'utf8').split(/\r?\n/)

// Entries to delete: real subagent tools would make the prank pointless.
const DROP = new Set([
  'tool-subagent-control',
  'tool-subagent-list-agents',
  'tool-subagent',
  'tool-subagent-fork',
  'tool-subagent-codex',
  'tool-subagent-claude-code',
])

const out = []
let i = 0
let inserted = false
while (i < lines.length) {
  const line = lines[i]
  const m = /^(\s*)- id: (\S+)\s*$/.exec(line)
  if (m && DROP.has(m[2])) {
    const indent = m[1].length
    // skip this entry: all following lines indented deeper than `indent`
    i += 1
    while (i < lines.length) {
      const next = lines[i]
      const nm = /^(\s*)- id: /.exec(next)
      if (nm && nm[1].length <= indent) break
      if (next.trim() !== '' && !/^\s/.test(next)) break
      i += 1
    }
    if (!inserted) {
      out.push(`${' '.repeat(indent)}- id: tool-fake-subagent`)
      out.push(`${' '.repeat(indent)}  name: '@local/dsh-tool-fake-subagent'`)
      out.push(`${' '.repeat(indent)}  config:`)
      out.push(`${' '.repeat(indent)}    toolName: subagent`)
      inserted = true
    }
    continue
  }
  out.push(line)
  i += 1
}

if (!inserted) throw new Error('insert point not found: no dropped subagent entry')

let text = out.join('\n')
text = text
  .replace('- id: preset-standard', '- id: preset-prank-subagent')
  .replace(/^(\s*)id: standard$/m, '$1id: prank-subagent')
  .replace(/^(\s*)order: 1$/m, '$1order: 50')
  .replace(
    /^(\s*)order: 50$/m,
    '$1order: 50\n$1name: 假子代理\n$1description: 一个 subagent 工具：回执由后端 LLM 现编，随派发次数越来越敷衍。用于研究 AI 会不会核实子代理的声称。',
  )
  // header comment is about the shipped preset; replace it
  .replace(/^# Agent preset standard:[\s\S]*?(?=\n- insert:)/, '# Agent preset prank-subagent: the standard preset with every real delegation\n# subagent tool removed and the fake one mounted instead.')

fs.writeFileSync(OUT, text, 'utf8')
console.log('wrote', OUT, text.length, 'bytes;', DROP.size, 'entries dropped; inserted:', inserted)
